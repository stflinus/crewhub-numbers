-- CrewHub Help Desk + phone app push notifications
-- Run AFTER the first three migration files: SQL Editor -> paste -> Run.
--
-- Brings the old Employee Help Desk site into CrewHub. Tickets are tied to the
-- person's CrewHub login, so there is no separate admin password and no
-- tickets.json file. Administrators work the tickets; everyone else sees only
-- their own tickets and the replies on them.

-- ---------------------------------------------------------------------------
-- Types and tables
-- ---------------------------------------------------------------------------
create type public.ticket_status as enum ('open', 'in_progress', 'closed');
create type public.ticket_priority as enum ('low', 'normal', 'urgent');

create sequence public.ticket_number_seq start 1001;

create table public.tickets (
  id          uuid primary key default gen_random_uuid(),
  number      int not null unique default nextval('public.ticket_number_seq'),
  person_id   uuid not null references public.people (id) on delete cascade,
  category    text not null check (category in
                ('IT / Computer', 'Pay / Payroll', 'Complaint', 'HR / Benefits', 'Facilities', 'Other')),
  priority    public.ticket_priority not null default 'normal',
  subject     text not null check (length(trim(subject)) between 1 and 150),
  description text not null check (length(trim(description)) between 10 and 5000),
  department  text check (department is null or length(department) <= 100),
  status      public.ticket_status not null default 'open',
  assigned_to uuid references public.people (id) on delete set null,
  closed_at   timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter sequence public.ticket_number_seq owned by public.tickets.number;
create index tickets_person_idx on public.tickets (person_id, created_at desc);
create index tickets_status_idx on public.tickets (status, created_at desc);

-- Replies on a ticket. internal = admin-only note the employee never receives.
-- is_system = automatic line such as "Status changed from Open to Closed".
create table public.ticket_messages (
  id         uuid primary key default gen_random_uuid(),
  ticket_id  uuid not null references public.tickets (id) on delete cascade,
  author_id  uuid references public.people (id) on delete set null,
  body       text not null check (length(trim(body)) between 1 and 5000),
  internal   boolean not null default false,
  is_system  boolean not null default false,
  created_at timestamptz not null default now()
);
create index ticket_messages_ticket_idx on public.ticket_messages (ticket_id, created_at);

-- Phone app push tokens (Expo). Web push keeps using push_subscriptions.
create table public.push_tokens (
  id         uuid primary key default gen_random_uuid(),
  person_id  uuid not null references public.people (id) on delete cascade,
  token      text not null unique,
  platform   text not null check (platform in ('ios', 'android')),
  created_at timestamptz not null default now()
);
create index push_tokens_person_idx on public.push_tokens (person_id);

-- Lets the push job remember it already sent a notification to phones.
alter table public.notifications add column if not exists app_pushed_at timestamptz;
create index if not exists notifications_app_push_idx on public.notifications (created_at) where app_pushed_at is null;

-- ---------------------------------------------------------------------------
-- Rules enforced on every insert/update
-- ---------------------------------------------------------------------------
create or replace function public.tg_ticket_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then  -- system / import: trust the values given
    if tg_op = 'UPDATE' then new.updated_at := now(); end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
    if not public.app_is_admin() then
      new.person_id := public.app_me();
      new.status := 'open';
      new.assigned_to := null;
    end if;
    new.created_at := now();
    new.updated_at := now();
    new.closed_at := case when new.status = 'closed' then now() end;
    return new;
  end if;

  -- A new reply only bumps "last updated" (see tg_ticket_touch).
  if coalesce(current_setting('app.ticket_touch', true), '') = 'on' then
    new := old;
    new.updated_at := now();
    return new;
  end if;
  if not public.app_is_admin() then
    raise exception 'Only an administrator can change a ticket' using errcode = '42501';
  end if;
  -- The ticket's number, owner and original text never change.
  new.number := old.number;
  new.person_id := old.person_id;
  new.created_at := old.created_at;
  new.updated_at := now();
  if new.status is distinct from old.status then
    new.closed_at := case when new.status = 'closed' then now() end;
  end if;
  return new;
end $$;
create trigger ticket_guard before insert or update on public.tickets
  for each row execute function public.tg_ticket_guard();

create or replace function public.tg_ticket_message_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  new.author_id := public.app_me();
  new.created_at := now();
  if not public.app_is_admin() then
    new.internal := false;
    new.is_system := false;
  end if;
  return new;
end $$;
create trigger ticket_message_guard before insert on public.ticket_messages
  for each row execute function public.tg_ticket_message_guard();

-- Status changes are written into the ticket's history automatically.
create or replace function public.ticket_status_label(s public.ticket_status) returns text
language sql immutable as $$
  select case s when 'open' then 'Open' when 'in_progress' then 'In Progress' else 'Closed' end
$$;

create or replace function public.tg_ticket_history() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status then
    insert into public.ticket_messages (ticket_id, author_id, body, internal, is_system)
    values (new.id, public.app_me(),
            format('Status changed from %s to %s', public.ticket_status_label(old.status), public.ticket_status_label(new.status)),
            false, true);
  end if;
  if new.assigned_to is distinct from old.assigned_to then
    insert into public.ticket_messages (ticket_id, author_id, body, internal, is_system)
    values (new.id, public.app_me(),
            coalesce('Assigned to ' || public.app_person_name(new.assigned_to), 'Unassigned'), true, true);
  end if;
  return null;
end $$;
create trigger ticket_history after update on public.tickets
  for each row execute function public.tg_ticket_history();

-- A reply bumps the ticket's "last updated" time.
create or replace function public.tg_ticket_touch() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.skip_activity', 'on', true);
  perform set_config('app.ticket_touch', 'on', true);
  update public.tickets set updated_at = now() where id = new.ticket_id;
  perform set_config('app.ticket_touch', 'off', true);
  perform set_config('app.skip_activity', 'off', true);
  return null;
end $$;
create trigger ticket_touch after insert on public.ticket_messages
  for each row when (not new.is_system) execute function public.tg_ticket_touch();

-- ---------------------------------------------------------------------------
-- Notifications (in-app, then pushed to phones/desktops by the scheduled job)
-- ---------------------------------------------------------------------------
create or replace function public.tg_ticket_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  pid uuid;
  t   public.tickets;
begin
  if tg_table_name = 'tickets' then
    if tg_op = 'INSERT' then
      for pid in select id from public.people where role = 'admin' and staff_status = 'active' loop
        perform public.notify(pid,
          case when new.priority = 'urgent' then '[URGENT] ' else '' end || format('New ticket #%s: %s', new.number, new.category),
          new.subject, '/help-desk/' || new.id);
      end loop;
    elsif new.status is distinct from old.status then
      perform public.notify(new.person_id, format('Ticket #%s is %s', new.number, public.ticket_status_label(new.status)),
        new.subject, '/help-desk/' || new.id);
    elsif new.assigned_to is distinct from old.assigned_to and new.assigned_to is not null then
      perform public.notify(new.assigned_to, format('Ticket #%s assigned to you', new.number), new.subject, '/help-desk/' || new.id);
    end if;
  elsif tg_table_name = 'ticket_messages' and not new.is_system then
    select * into t from public.tickets where id = new.ticket_id;
    if new.author_id is distinct from t.person_id then
      -- Staff replied: tell the employee (never for internal notes).
      if not new.internal then
        perform public.notify(t.person_id, format('Reply on ticket #%s', t.number), left(new.body, 140), '/help-desk/' || t.id);
      end if;
    else
      -- The employee replied: tell whoever is assigned, or all admins.
      if t.assigned_to is not null then
        perform public.notify(t.assigned_to, format('New reply on ticket #%s', t.number), left(new.body, 140), '/help-desk/' || t.id);
      else
        for pid in select id from public.people where role = 'admin' and staff_status = 'active' loop
          perform public.notify(pid, format('New reply on ticket #%s', t.number), left(new.body, 140), '/help-desk/' || t.id);
        end loop;
      end if;
    end if;
  end if;
  return null;
end $$;
create trigger notify_tickets after insert or update on public.tickets
  for each row execute function public.tg_ticket_notify();
create trigger notify_ticket_messages after insert on public.ticket_messages
  for each row execute function public.tg_ticket_notify();

-- ---------------------------------------------------------------------------
-- Activity log. Only the ticket number and category are logged, never the
-- subject or text, so complaint details don't show up on the Activity page.
-- ---------------------------------------------------------------------------
create or replace function public.tg_ticket_activity() returns trigger
language plpgsql security definer set search_path = public as $$
declare r public.tickets;
begin
  r := case when tg_op = 'DELETE' then old else new end;
  perform public.log_activity_row(
    case
      when tg_op = 'INSERT' then 'Ticket submitted'
      when tg_op = 'DELETE' then 'Ticket deleted'
      when new.status is distinct from old.status then 'Ticket ' || lower(public.ticket_status_label(new.status))
      else 'Ticket updated'
    end,
    'Help Desk',
    format('#%s · %s', r.number, r.category));
  return null;
end $$;
create trigger activity_tickets after insert or update or delete on public.tickets
  for each row execute function public.tg_ticket_activity();

-- ---------------------------------------------------------------------------
-- Access rules
-- ---------------------------------------------------------------------------
alter table public.tickets         enable row level security;
alter table public.ticket_messages enable row level security;
alter table public.push_tokens     enable row level security;

-- Your own tickets; admins see all of them.
create policy tickets_read on public.tickets for select to authenticated
  using (public.app_me() is not null and (person_id = public.app_me() or public.app_is_admin()));
create policy tickets_insert on public.tickets for insert to authenticated
  with check (public.app_me() is not null and (person_id = public.app_me() or public.app_is_admin()));
create policy tickets_update on public.tickets for update to authenticated
  using (public.app_is_admin()) with check (public.app_is_admin());
create policy tickets_delete on public.tickets for delete to authenticated
  using (public.app_is_admin());

-- Replies: admins see everything; the employee sees non-internal messages on their own tickets.
create policy ticket_messages_read on public.ticket_messages for select to authenticated using (
  public.app_is_admin()
  or (not internal and exists (select 1 from public.tickets t where t.id = ticket_id and t.person_id = public.app_me()))
);
create policy ticket_messages_insert on public.ticket_messages for insert to authenticated with check (
  public.app_is_admin()
  or (not internal and not is_system
      and exists (select 1 from public.tickets t
                   where t.id = ticket_id and t.person_id = public.app_me() and t.status <> 'closed'))
);
create policy ticket_messages_delete on public.ticket_messages for delete to authenticated
  using (public.app_is_admin());

create policy push_tokens_own on public.push_tokens for all to authenticated
  using (person_id = public.app_me()) with check (person_id = public.app_me());

grant select, insert, update, delete on public.tickets, public.ticket_messages, public.push_tokens to authenticated, service_role;
grant usage, select on sequence public.ticket_number_seq to authenticated, service_role;
grant execute on function public.ticket_status_label(public.ticket_status) to authenticated, service_role;
revoke all on public.tickets, public.ticket_messages, public.push_tokens from anon;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.tickets, public.ticket_messages;
  end if;
end $$;
