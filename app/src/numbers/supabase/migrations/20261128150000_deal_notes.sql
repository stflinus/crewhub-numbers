-- Permanent deal notes.
-- The author is the signed-in employee. Clients cannot choose another author,
-- set the timestamp, edit a note, or delete a note. A correction is a new note.
-- Reps use their own deals. Team leads use a road team retained on the tour.
-- Support and admins can note every deal. final_approver adds no access.
-- Support's note functions do not return client name, email, or cell.
-- Run this whole script once, after the RLS helper revoke. It commits on success.

begin;

create table public.deal_notes (
  id uuid primary key default gen_random_uuid(),
  deal_id uuid not null references public.deals (id) on delete cascade,
  body text not null,
  author_employee_id uuid not null references public.employees (id) on delete restrict,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  constraint deal_notes_body_trimmed check (body = btrim(body)),
  constraint deal_notes_body_length check (char_length(body) between 1 and 2000)
);

comment on table public.deal_notes is
  'Append-only notes for one written deal. Corrections are new rows. Clients cannot edit or delete them.';

comment on column public.deal_notes.author_employee_id is
  'Employee who wrote the note, derived from auth.uid(). Not a client-supplied author.';

comment on column public.deal_notes.created_at is
  'Server time when the note was stored. Clients cannot choose this value.';

create index deal_notes_deal_created_idx
  on public.deal_notes (deal_id, created_at, id);

create function public.protect_deal_note()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  signed_in uuid;
begin
  if tg_op = 'UPDATE' then
    raise exception 'deal notes are permanent'
      using errcode = '42501';
  end if;

  if tg_op = 'DELETE' then
    if (select auth.uid()) is not null then
      raise exception 'deal notes are permanent'
        using errcode = '42501';
    end if;
    return old;
  end if;

  new.created_at := pg_catalog.clock_timestamp();
  new.body := pg_catalog.btrim(coalesce(new.body, ''));

  if (select auth.uid()) is not null then
    select person.employee_id
    into signed_in
    from public.employee_private as person
    where person.auth_user_id = (select auth.uid());

    if new.author_employee_id is distinct from signed_in then
      raise exception 'deal note authors are server-managed'
        using errcode = '42501';
    end if;
  end if;

  if char_length(new.body) < 1 or char_length(new.body) > 2000 then
    raise exception 'deal note text must be 1 to 2000 characters'
      using errcode = '22023';
  end if;

  return new;
end;
$$;

comment on function public.protect_deal_note() is
  'Keeps deal notes append-only. A signed-in insert must use that employee as the author.';

create trigger deal_notes_protect
before insert or update or delete on public.deal_notes
for each row
execute function public.protect_deal_note();

create function public.deal_note_allowed(target_deal uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.employee_private as person
    join public.employees as employee on employee.id = person.employee_id
    where (select auth.uid()) is not null
      and person.auth_user_id = (select auth.uid())
      and exists (
        select 1
        from public.deals as deal
        where deal.id = target_deal
      )
      and (
        exists (
          select 1
          from public.employee_roles as role_row
          where role_row.employee_id = employee.id
            and role_row.role in ('support'::public.employee_role, 'admin'::public.employee_role)
        )
        or exists (
          select 1
          from public.employee_roles as role_row
          join public.deals as deal on deal.id = target_deal
          join public.tour_assignments as assigned
            on assigned.tour_id = deal.tour_id
            and assigned.employee_id = employee.id
            and assigned.resolution = 'resolved'
          where role_row.employee_id = employee.id
            and role_row.role = 'rep'::public.employee_role
        )
        or exists (
          select 1
          from public.employee_roles as role_row
          join public.deals as deal on deal.id = target_deal
          join public.tour_road_teams as stored on stored.tour_id = deal.tour_id
          join public.team_memberships as membership
            on membership.team_id = stored.team_id
            and membership.employee_id = employee.id
          where role_row.employee_id = employee.id
            and role_row.role = 'team_lead'::public.employee_role
        )
      )
  )
$$;

comment on function public.deal_note_allowed(uuid) is
  'Internal note access. Rep assignment, retained road team, support, or admin. final_approver adds none.';

create function public.deal_notes(target_deal uuid)
returns table (
  note_id uuid,
  deal_id uuid,
  note_text text,
  created_at timestamptz,
  author_employee_id text,
  author_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.deal_note_allowed(target_deal) then
    raise exception 'deal notes are not available for this account'
      using errcode = '42501';
  end if;

  return query
  select
    note.id as note_id,
    note.deal_id,
    note.body as note_text,
    note.created_at,
    employee.employee_id as author_employee_id,
    case
      when exists (
        select 1
        from public.employee_private as caller
        join public.employee_roles as role_row on role_row.employee_id = caller.employee_id
        where caller.auth_user_id = (select auth.uid())
          and role_row.role = 'admin'::public.employee_role
      ) then employee.employee_id || ' ' || person.given_name || ' ' || person.family_name
      else null
    end as author_name
  from public.deal_notes as note
  join public.employees as employee on employee.id = note.author_employee_id
  join public.employee_private as person on person.employee_id = employee.id
  where note.deal_id = target_deal
  order by note.created_at, note.id;
end;
$$;

comment on function public.deal_notes(uuid) is
  'Notes for one deal the signed-in employee may see. Takes the deal id and no author. Admin receives author names.';

create function public.note_deals()
returns table (
  deal_id uuid,
  booking_id text,
  show_name text,
  confirmed_status text
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    deal.id as deal_id,
    tour.booking_id,
    show.name as show_name,
    deal.confirmed_status::text as confirmed_status
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  join public.shows as show on show.id = tour.show_id
  where public.deal_note_allowed(deal.id)
  order by show.name, tour.booking_id
$$;

comment on function public.note_deals() is
  'Deals the signed-in employee may annotate. Returns no client name, email, or cell.';

create function public.add_deal_note(target_deal uuid, note_body text)
returns table (
  note_id uuid,
  deal_id uuid,
  note_text text,
  created_at timestamptz,
  author_employee_id text,
  author_name text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  author_id uuid;
  created_id uuid;
  trimmed text := pg_catalog.btrim(coalesce(note_body, ''));
begin
  if (select auth.uid()) is null or not public.deal_note_allowed(target_deal) then
    raise exception 'deal notes are not available for this account'
      using errcode = '42501';
  end if;

  if char_length(trimmed) < 1 or char_length(trimmed) > 2000 then
    raise exception 'deal note text must be 1 to 2000 characters'
      using errcode = '22023';
  end if;

  select person.employee_id
  into author_id
  from public.employee_private as person
  where person.auth_user_id = (select auth.uid());

  if author_id is null then
    raise exception 'deal notes are not available for this account'
      using errcode = '42501';
  end if;

  insert into public.deal_notes (deal_id, body, author_employee_id)
  values (target_deal, trimmed, author_id)
  returning id into created_id;

  return query
  select
    stored.note_id,
    stored.deal_id,
    stored.note_text,
    stored.created_at,
    stored.author_employee_id,
    stored.author_name
  from public.deal_notes(target_deal) as stored
  where stored.note_id = created_id;
end;
$$;

comment on function public.add_deal_note(uuid, text) is
  'Adds one permanent note. The author and timestamp come from the server. Takes no author id.';

alter table public.deal_notes enable row level security;
alter table public.deal_notes force row level security;

revoke all on table public.deal_notes from public, anon, authenticated;
grant select, insert, update, delete on table public.deal_notes to service_role;

revoke all on function public.protect_deal_note() from public, anon, authenticated;
revoke all on function public.deal_note_allowed(uuid) from public, anon, authenticated;
revoke all on function public.deal_notes(uuid) from public, anon, authenticated;
revoke all on function public.note_deals() from public, anon, authenticated;
revoke all on function public.add_deal_note(uuid, text) from public, anon, authenticated;

grant execute on function public.deal_notes(uuid) to authenticated;
grant execute on function public.note_deals() to authenticated;
grant execute on function public.add_deal_note(uuid, text) to authenticated;

commit;
