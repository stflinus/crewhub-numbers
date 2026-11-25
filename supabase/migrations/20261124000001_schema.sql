-- CrewHub database schema (Supabase / Postgres 15+)
-- Run once on a new Supabase project: Dashboard -> SQL Editor -> paste -> Run.
-- Every table has Row Level Security turned on. What each role can see or change
-- is enforced here in the database, not only hidden in the app.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.app_role as enum ('admin', 'travel_manager', 'team_lead', 'rep', 'call_center');
create type public.staff_status as enum ('active', 'inactive');
create type public.account_status as enum ('not_invited', 'invited', 'active', 'disabled');
create type public.item_status as enum ('missing', 'in_progress', 'complete', 'not_required');
create type public.hotel_status as enum ('none', 'selected', 'booked', 'not_required');
create type public.time_off_status as enum ('pending', 'approved', 'denied', 'cancelled');
create type public.pay_kind as enum ('paystub', 'deals_paid');

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.teams (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  color       text not null default '#1E6FD9',
  lead_id     uuid,
  target_size int check (target_size is null or target_size >= 0),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index teams_name_key on public.teams (lower(name));

create table public.people (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid unique references auth.users (id) on delete set null,
  full_name      text not null check (length(trim(full_name)) > 0),
  email          text not null check (position('@' in email) > 1),
  phone          text,
  role           public.app_role not null default 'rep',
  team_id        uuid references public.teams (id) on delete set null,
  staff_status   public.staff_status not null default 'active',
  account_status public.account_status not null default 'not_invited',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create unique index people_email_key on public.people (lower(email));
create index people_team_idx on public.people (team_id);

alter table public.teams
  add constraint teams_lead_fk foreign key (lead_id) references public.people (id) on delete set null;

-- Someone helping another team for a date range. Their usual team stays the same.
create table public.temp_assignments (
  id         uuid primary key default gen_random_uuid(),
  person_id  uuid not null references public.people (id) on delete cascade,
  team_id    uuid not null references public.teams (id) on delete cascade,
  start_date date not null,
  end_date   date not null,
  note       text,
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create index temp_assignments_dates_idx on public.temp_assignments (start_date, end_date);

create table public.trips (
  id                 uuid primary key default gen_random_uuid(),
  team_id            uuid references public.teams (id) on delete set null,
  city               text not null,
  state              text,
  start_date         date not null,
  end_date           date not null,
  venue_name         text,
  venue_address      text,
  venue_status       public.item_status not null default 'missing',
  hotel_name         text,
  hotel_address      text,
  hotel_phone        text,
  hotel_confirmation text,
  hotel_status       public.hotel_status not null default 'none',
  beo_status         public.item_status not null default 'missing',
  cc_auth_status     public.item_status not null default 'missing',
  flights_required   boolean not null default false,
  notes              text,
  created_by         uuid references public.people (id) on delete set null,
  updated_by         uuid references public.people (id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (end_date >= start_date)
);
create index trips_dates_idx on public.trips (start_date, end_date);
create index trips_team_idx on public.trips (team_id);

-- Who is going on a trip. Defaults to the team's members when the trip is created.
create table public.trip_members (
  trip_id   uuid not null references public.trips (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  primary key (trip_id, person_id)
);

create table public.trip_flights (
  id             uuid primary key default gen_random_uuid(),
  trip_id        uuid not null references public.trips (id) on delete cascade,
  person_id      uuid references public.people (id) on delete set null,
  direction      text not null default 'outbound' check (direction in ('outbound', 'return', 'other')),
  airline        text,
  flight_number  text,
  depart_airport text,
  arrive_airport text,
  depart_at      timestamptz,
  arrive_at      timestamptz,
  confirmation   text,
  status         text not null default 'booked' check (status in ('needed', 'booked', 'changed', 'cancelled')),
  created_at     timestamptz not null default now()
);
create index trip_flights_trip_idx on public.trip_flights (trip_id);

create table public.trip_documents (
  id           uuid primary key default gen_random_uuid(),
  trip_id      uuid not null references public.trips (id) on delete cascade,
  storage_path text not null unique,
  file_name    text not null,
  doc_type     text not null default 'other' check (doc_type in ('beo', 'cc_auth', 'hotel', 'contract', 'other')),
  uploaded_by  uuid references public.people (id) on delete set null,
  uploaded_at  timestamptz not null default now()
);
create index trip_documents_trip_idx on public.trip_documents (trip_id);

create table public.events (
  id               uuid primary key default gen_random_uuid(),
  title            text not null check (length(trim(title)) > 0),
  event_type       text not null default 'event'
                   check (event_type in ('event', 'meeting', 'training', 'deadline', 'team_day')),
  starts_at        timestamptz not null,
  ends_at          timestamptz,
  all_day          boolean not null default false,
  team_id          uuid references public.teams (id) on delete cascade, -- null = everyone
  location         text,
  description      text,
  reminder_minutes int check (reminder_minutes is null or reminder_minutes between 0 and 20160),
  reminder_sent_at timestamptz,
  cancelled        boolean not null default false,
  created_by       uuid references public.people (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (ends_at is null or ends_at >= starts_at)
);
create index events_starts_idx on public.events (starts_at);

create table public.time_off (
  id         uuid primary key default gen_random_uuid(),
  person_id  uuid not null references public.people (id) on delete cascade,
  start_date date not null,
  end_date   date not null,
  status     public.time_off_status not null default 'pending',
  decided_by uuid references public.people (id) on delete set null,
  decided_at timestamptz,
  created_by uuid references public.people (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create index time_off_dates_idx on public.time_off (start_date, end_date);

-- Kept in its own table so only the requester and admins can ever read it.
create table public.time_off_reasons (
  time_off_id uuid primary key references public.time_off (id) on delete cascade,
  reason      text not null
);

create table public.pay_documents (
  id           uuid primary key default gen_random_uuid(),
  kind         public.pay_kind not null,
  person_id    uuid references public.people (id) on delete cascade,
  team_id      uuid references public.teams (id) on delete cascade,
  pay_period   date,
  title        text,
  file_name    text not null,
  storage_path text not null unique,
  uploaded_by  uuid references public.people (id) on delete set null,
  uploaded_at  timestamptz not null default now(),
  check ((kind = 'paystub' and person_id is not null) or (kind = 'deals_paid' and team_id is not null))
);
create index pay_documents_person_idx on public.pay_documents (person_id);
create index pay_documents_team_idx on public.pay_documents (team_id);

create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  person_id  uuid not null references public.people (id) on delete cascade,
  title      text not null,
  body       text,
  link       text,
  read_at    timestamptz,
  pushed_at  timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_push_idx on public.notifications (created_at) where pushed_at is null;
create index notifications_person_idx on public.notifications (person_id, created_at desc);

create table public.activity_log (
  id          bigint generated always as identity primary key,
  actor_id    uuid references public.people (id) on delete set null,
  actor_name  text,
  event       text not null,
  module      text not null,
  description text,
  outcome     text not null default 'success',
  created_at  timestamptz not null default now()
);
create index activity_log_created_idx on public.activity_log (created_at desc);

create table public.error_log (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique default ('CH-' || upper(substr(md5(gen_random_uuid()::text), 1, 6))),
  area        text not null,
  message     text not null,
  details     jsonb,
  person_id   uuid references public.people (id) on delete set null,
  user_agent  text,
  url         text,
  status      text not null default 'open' check (status in ('open', 'resolved')),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.people (id) on delete set null
);
create index error_log_created_idx on public.error_log (created_at desc);

create table public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  person_id  uuid not null references public.people (id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Helper functions used by the access rules
-- (security definer so they can read people without recursing into its RLS)
-- ---------------------------------------------------------------------------

-- "Today" in the company's time zone. Change the zone here if needed.
create or replace function public.app_today() returns date
language sql stable set search_path = public as $$
  select (now() at time zone 'America/Chicago')::date
$$;

-- The signed-in person's id. Null if they're not linked, inactive, or disabled,
-- which makes every access rule below deny them.
create or replace function public.app_me() returns uuid
language sql stable security definer set search_path = public as $$
  select p.id from public.people p
  where p.user_id = auth.uid()
    and p.staff_status = 'active'
    and p.account_status <> 'disabled'
$$;

create or replace function public.app_role() returns public.app_role
language sql stable security definer set search_path = public as $$
  select p.role from public.people p where p.id = public.app_me()
$$;

create or replace function public.app_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.app_role() = 'admin', false)
$$;

create or replace function public.app_is_travel() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.app_role() in ('admin', 'travel_manager'), false)
$$;

-- Teams the signed-in person belongs to today: their usual team, any team they're
-- temporarily helping, and any team they lead.
create or replace function public.app_my_team_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select p.team_id from public.people p where p.id = public.app_me() and p.team_id is not null
  union
  select t.team_id from public.temp_assignments t
   where t.person_id = public.app_me() and public.app_today() between t.start_date and t.end_date
  union
  select tm.id from public.teams tm where tm.lead_id = public.app_me()
$$;

create or replace function public.app_can_see_trip(p_trip uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.app_me() is not null and (
    public.app_is_travel()
    or exists (select 1 from public.trips t
                where t.id = p_trip and t.team_id in (select public.app_my_team_ids()))
    or exists (select 1 from public.trip_members m
                where m.trip_id = p_trip and m.person_id = public.app_me())
  )
$$;

create or replace function public.app_person_name(p uuid) returns text
language sql stable security definer set search_path = public as $$
  select full_name from public.people where id = p
$$;

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------
create or replace function public.tg_touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger touch_teams before update on public.teams for each row execute function public.tg_touch_updated_at();
create trigger touch_people before update on public.people for each row execute function public.tg_touch_updated_at();
create trigger touch_events before update on public.events for each row execute function public.tg_touch_updated_at();
create trigger touch_time_off before update on public.time_off for each row execute function public.tg_touch_updated_at();

create or replace function public.tg_trip_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := public.app_me();
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, public.app_me());
  end if;
  return new;
end $$;
create trigger stamp_trips before insert or update on public.trips for each row execute function public.tg_trip_stamp();

-- New trips start with the team's current members on them.
create or replace function public.tg_trip_default_members() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.team_id is not null then
    insert into public.trip_members (trip_id, person_id)
    select new.id, p.id from public.people p
     where p.team_id = new.team_id and p.staff_status = 'active'
    on conflict do nothing;
  end if;
  return new;
end $$;
create trigger trip_default_members after insert on public.trips for each row execute function public.tg_trip_default_members();

-- ---------------------------------------------------------------------------
-- Time off: only admins can approve or deny, and the decision is stamped here
-- ---------------------------------------------------------------------------
create or replace function public.tg_time_off_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- No signed-in user = the system itself (data import, scheduled jobs): trust the values given.
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    new.created_by := public.app_me();
    if not public.app_is_admin() then
      new.status := 'pending';
      new.decided_by := null;
      new.decided_at := null;
    elsif new.status in ('approved', 'denied') then
      new.decided_by := public.app_me();
      new.decided_at := now();
    end if;
    return new;
  end if;

  if new.status is distinct from old.status then
    if new.status in ('approved', 'denied') then
      if not public.app_is_admin() then
        raise exception 'Only an administrator can approve or deny time off' using errcode = '42501';
      end if;
      new.decided_by := public.app_me();
      new.decided_at := now();
    elsif new.status = 'pending' then
      new.decided_by := null;
      new.decided_at := null;
    end if;
  end if;
  -- Changing the dates of an approved request sends it back for approval unless an admin did it.
  if not public.app_is_admin() and old.status = 'approved'
     and (new.start_date <> old.start_date or new.end_date <> old.end_date) then
    new.status := 'pending';
    new.decided_by := null;
    new.decided_at := null;
  end if;
  return new;
end $$;
create trigger time_off_guard before insert or update on public.time_off for each row execute function public.tg_time_off_guard();

-- Non-admins can't change their own role, team or account status (belt and braces on top of RLS).
create or replace function public.tg_people_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.app_is_admin()
     and coalesce(current_setting('app.linking_account', true), '') <> 'on' then
    raise exception 'Only an administrator can change people' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger people_guard before insert or update or delete on public.people
  for each row execute function public.tg_people_guard();

-- ---------------------------------------------------------------------------
-- Activity log: written by the database on every change, so it can't be skipped
-- or fail silently in the browser.
-- ---------------------------------------------------------------------------
create or replace function public.log_activity_row(p_event text, p_module text, p_description text, p_outcome text default 'success')
returns void language plpgsql security definer set search_path = public as $$
declare v_me uuid := public.app_me();
begin
  if coalesce(current_setting('app.skip_activity', true), '') = 'on' then return; end if;
  insert into public.activity_log (actor_id, actor_name, event, module, description, outcome)
  values (v_me, coalesce(public.app_person_name(v_me), case when auth.uid() is null then 'System' else 'Unknown user' end),
          p_event, p_module, p_description, p_outcome);
end $$;

create or replace function public.tg_activity() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r record;
  verb text := case tg_op when 'INSERT' then 'added' when 'UPDATE' then 'updated' else 'deleted' end;
  ev text;
  mod text;
  descr text;
begin
  r := case when tg_op = 'DELETE' then old else new end;
  case tg_table_name
    when 'people' then
      mod := 'People';
      if tg_op = 'UPDATE' and new.role is distinct from old.role then
        ev := 'Role changed';
        descr := format('%s: %s → %s', new.full_name, old.role, new.role);
      elsif tg_op = 'UPDATE' and new.account_status is distinct from old.account_status then
        ev := 'Account status changed';
        descr := format('%s: %s → %s', new.full_name, old.account_status, new.account_status);
      elsif tg_op = 'UPDATE' and new.staff_status is distinct from old.staff_status then
        ev := 'Staff status changed';
        descr := format('%s: %s → %s', new.full_name, old.staff_status, new.staff_status);
      elsif tg_op = 'UPDATE' and new.team_id is distinct from old.team_id then
        ev := 'Team changed';
        descr := format('%s moved to %s', new.full_name,
                        coalesce((select name from public.teams where id = new.team_id), 'no team'));
      else
        ev := 'Person ' || verb;
        descr := r.full_name;
      end if;
    when 'teams' then
      mod := 'Teams'; ev := 'Team ' || verb; descr := r.name;
    when 'temp_assignments' then
      mod := 'Teams'; ev := 'Temporary assignment ' || verb;
      descr := format('%s → %s, %s to %s', public.app_person_name(r.person_id),
                      (select name from public.teams where id = r.team_id), r.start_date, r.end_date);
    when 'trips' then
      mod := 'Travel'; ev := 'Trip ' || verb;
      descr := format('%s%s, %s to %s', r.city, coalesce(', ' || r.state, ''), r.start_date, r.end_date);
      if tg_op = 'UPDATE' and new.hotel_status is distinct from old.hotel_status then
        ev := 'Hotel updated';
        descr := descr || format(' — hotel %s → %s', old.hotel_status, new.hotel_status);
      end if;
    when 'trip_flights' then
      mod := 'Travel'; ev := 'Flight ' || verb;
      descr := format('%s %s for %s', coalesce(r.airline, ''), coalesce(r.flight_number, ''),
                      coalesce(public.app_person_name(r.person_id), 'trip'));
    when 'trip_documents' then
      mod := 'Travel'; ev := 'Document ' || case tg_op when 'INSERT' then 'uploaded' else 'deleted' end;
      descr := r.file_name;
    when 'events' then
      mod := 'Calendar';
      ev := case when tg_op = 'UPDATE' and new.cancelled and not old.cancelled then 'Event cancelled'
                 else 'Event ' || verb end;
      descr := r.title;
    when 'time_off' then
      mod := 'Time Off';
      ev := case when tg_op = 'UPDATE' and new.status is distinct from old.status
                 then 'Time off ' || new.status else 'Time off ' || verb end;
      descr := format('%s, %s to %s', public.app_person_name(r.person_id), r.start_date, r.end_date);
    when 'pay_documents' then
      mod := 'Pay';
      ev := case r.kind when 'paystub' then 'Paystub ' else 'Deals Paid sheet ' end
            || case tg_op when 'INSERT' then 'uploaded' else 'deleted' end;
      descr := format('%s — %s', r.file_name,
                      coalesce(public.app_person_name(r.person_id), (select name from public.teams where id = r.team_id)));
    else
      mod := tg_table_name; ev := tg_table_name || ' ' || verb; descr := null;
  end case;

  perform public.log_activity_row(ev, mod, descr);
  return null;
end $$;

create trigger activity_people after insert or update or delete on public.people for each row execute function public.tg_activity();
create trigger activity_teams after insert or update or delete on public.teams for each row execute function public.tg_activity();
create trigger activity_temp after insert or update or delete on public.temp_assignments for each row execute function public.tg_activity();
create trigger activity_trips after insert or update or delete on public.trips for each row execute function public.tg_activity();
create trigger activity_flights after insert or update or delete on public.trip_flights for each row execute function public.tg_activity();
create trigger activity_trip_docs after insert or delete on public.trip_documents for each row execute function public.tg_activity();
create trigger activity_events after insert or update or delete on public.events for each row execute function public.tg_activity();
create trigger activity_time_off after insert or update or delete on public.time_off for each row execute function public.tg_activity();
create trigger activity_pay after insert or delete on public.pay_documents for each row execute function public.tg_activity();

-- Events the app reports itself (sign-in, sign-out, password change, opening a pay document).
create or replace function public.log_client_activity(p_event text, p_description text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.app_me() is null then return; end if;
  if p_event not in ('Signed in', 'Signed out', 'Password changed', 'Pay document opened', 'Trip document opened') then
    raise exception 'Unknown activity event' using errcode = '22023';
  end if;
  perform public.log_activity_row(p_event, case when p_event like 'Pay%' then 'Pay'
                                                when p_event like 'Trip%' then 'Travel' else 'Account' end,
                                  left(p_description, 300));
end $$;

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------
create or replace function public.notify(p_person uuid, p_title text, p_body text, p_link text)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications (person_id, title, body, link)
  select p_person, p_title, p_body, p_link
  where p_person is not null and (p_person is distinct from public.app_me())
$$;

create or replace function public.tg_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare pid uuid;
begin
  if tg_table_name = 'time_off' then
    if tg_op = 'INSERT' and new.status = 'pending' then
      for pid in select id from public.people where role = 'admin' and staff_status = 'active' loop
        perform public.notify(pid, 'Time off request',
          format('%s requested %s to %s', public.app_person_name(new.person_id), new.start_date, new.end_date), '/time-off');
      end loop;
    elsif tg_op = 'UPDATE' and new.status is distinct from old.status and new.status in ('approved', 'denied') then
      perform public.notify(new.person_id, 'Time off ' || new.status,
        format('Your time off %s to %s was %s', new.start_date, new.end_date, new.status), '/time-off');
    end if;
  elsif tg_table_name = 'pay_documents' and tg_op = 'INSERT' then
    if new.kind = 'paystub' then
      perform public.notify(new.person_id, 'New paystub', new.file_name, '/pay');
    else
      perform public.notify((select lead_id from public.teams where id = new.team_id),
                            'New Deals Paid sheet', new.file_name, '/pay');
    end if;
  elsif tg_table_name = 'trips' then
    if tg_op = 'INSERT' then
      for pid in select p.id from public.people p where p.team_id = new.team_id and p.staff_status = 'active' loop
        perform public.notify(pid, 'New trip: ' || new.city,
          format('%s to %s', new.start_date, new.end_date), '/travel/' || new.id);
      end loop;
    elsif new.start_date <> old.start_date or new.end_date <> old.end_date
          or new.hotel_status is distinct from old.hotel_status then
      for pid in select m.person_id from public.trip_members m where m.trip_id = new.id loop
        perform public.notify(pid, 'Trip updated: ' || new.city,
          format('%s to %s · hotel: %s', new.start_date, new.end_date, new.hotel_status), '/travel/' || new.id);
      end loop;
    end if;
  end if;
  return null;
end $$;

create trigger notify_time_off after insert or update on public.time_off for each row execute function public.tg_notify();
create trigger notify_pay after insert on public.pay_documents for each row execute function public.tg_notify();
create trigger notify_trips after insert or update on public.trips for each row execute function public.tg_notify();

-- ---------------------------------------------------------------------------
-- Accounts
-- ---------------------------------------------------------------------------

-- Links a new login to the matching person (by email) the moment the login is created.
create or replace function public.tg_link_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.people
     set user_id = new.id,
         account_status = case when account_status = 'not_invited' then 'invited' else account_status end
   where lower(email) = lower(new.email) and user_id is null;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.tg_link_new_user();

-- Called by the app after a successful sign-in: links the login if needed and marks the account active.
create or replace function public.link_my_account() returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null then return null; end if;
  perform set_config('app.linking_account', 'on', true);
  update public.people
     set user_id = auth.uid(),
         account_status = case when account_status in ('not_invited', 'invited') then 'active' else account_status end
   where (user_id = auth.uid() or (user_id is null and lower(email) = lower(auth.jwt() ->> 'email')))
     and account_status <> 'disabled'
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Errors reported by the app
-- ---------------------------------------------------------------------------
create or replace function public.log_error(p_area text, p_message text, p_details jsonb default null,
                                            p_user_agent text default null, p_url text default null)
returns text language plpgsql security definer set search_path = public as $$
declare v_code text;
begin
  if auth.uid() is null then return null; end if;
  insert into public.error_log (area, message, details, person_id, user_agent, url)
  values (left(p_area, 80), left(p_message, 1000), p_details, public.app_me(), left(p_user_agent, 400), left(p_url, 400))
  returning code into v_code;
  return v_code;
end $$;

-- Resolved errors are removed after 14 days (scheduled in the setup guide).
create or replace function public.purge_resolved_errors() returns void
language sql security definer set search_path = public as $$
  delete from public.error_log where status = 'resolved' and resolved_at < now() - interval '14 days'
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.teams              enable row level security;
alter table public.people             enable row level security;
alter table public.temp_assignments   enable row level security;
alter table public.trips              enable row level security;
alter table public.trip_members       enable row level security;
alter table public.trip_flights       enable row level security;
alter table public.trip_documents     enable row level security;
alter table public.events             enable row level security;
alter table public.time_off           enable row level security;
alter table public.time_off_reasons   enable row level security;
alter table public.pay_documents      enable row level security;
alter table public.notifications      enable row level security;
alter table public.activity_log       enable row level security;
alter table public.error_log          enable row level security;
alter table public.push_subscriptions enable row level security;

-- Teams & people: everyone signed in can see the directory; only admins change it.
create policy teams_read on public.teams for select to authenticated using (public.app_me() is not null);
create policy teams_write on public.teams for all to authenticated
  using (public.app_is_admin()) with check (public.app_is_admin());

create policy people_read on public.people for select to authenticated using (public.app_me() is not null);
create policy people_write on public.people for all to authenticated
  using (public.app_is_admin()) with check (public.app_is_admin());

create policy temp_read on public.temp_assignments for select to authenticated using (public.app_me() is not null);
create policy temp_write on public.temp_assignments for all to authenticated
  using (public.app_is_admin()) with check (public.app_is_admin());

-- Travel: admins and travel managers see and manage everything; everyone else
-- sees only trips for their teams or that they're on.
create policy trips_read on public.trips for select to authenticated using (public.app_can_see_trip(id));
create policy trips_write on public.trips for all to authenticated
  using (public.app_is_travel()) with check (public.app_is_travel());

create policy trip_members_read on public.trip_members for select to authenticated using (public.app_can_see_trip(trip_id));
create policy trip_members_write on public.trip_members for all to authenticated
  using (public.app_is_travel()) with check (public.app_is_travel());

create policy trip_flights_read on public.trip_flights for select to authenticated
  using (public.app_can_see_trip(trip_id) or person_id = public.app_me());
create policy trip_flights_write on public.trip_flights for all to authenticated
  using (public.app_is_travel()) with check (public.app_is_travel());

create policy trip_docs_read on public.trip_documents for select to authenticated using (public.app_can_see_trip(trip_id));
create policy trip_docs_write on public.trip_documents for all to authenticated
  using (public.app_is_travel()) with check (public.app_is_travel());

-- Calendar events: company-wide events for everyone; team events for that team.
create policy events_read on public.events for select to authenticated
  using (public.app_me() is not null and
         (team_id is null or public.app_is_travel() or team_id in (select public.app_my_team_ids())));
create policy events_write on public.events for all to authenticated
  using (public.app_is_travel()) with check (public.app_is_travel());

-- Time off: your own, all approved (for the calendar and staffing), your team's if
-- you're a team lead, everything if admin. You can only file and edit your own
-- pending requests; approval is admin-only (enforced by tg_time_off_guard too).
create policy time_off_read on public.time_off for select to authenticated using (
  public.app_me() is not null and (
    person_id = public.app_me()
    or public.app_is_admin()
    or status = 'approved'
    or (public.app_role() = 'team_lead'
        and person_id in (select p.id from public.people p where p.team_id in (select public.app_my_team_ids())))
  ));
create policy time_off_insert on public.time_off for insert to authenticated
  with check (public.app_is_admin() or (person_id = public.app_me() and status = 'pending'));
create policy time_off_update on public.time_off for update to authenticated
  using (public.app_is_admin() or (person_id = public.app_me() and status in ('pending', 'approved')))
  with check (public.app_is_admin() or (person_id = public.app_me() and status in ('pending', 'cancelled')));
create policy time_off_delete on public.time_off for delete to authenticated
  using (public.app_is_admin() or (person_id = public.app_me() and status = 'pending'));

create policy time_off_reasons_rw on public.time_off_reasons for all to authenticated
  using (public.app_is_admin()
         or exists (select 1 from public.time_off t where t.id = time_off_id and t.person_id = public.app_me()))
  with check (public.app_is_admin()
         or exists (select 1 from public.time_off t where t.id = time_off_id and t.person_id = public.app_me()));

-- Pay: each person sees only their own paystubs. Deals Paid sheets are visible to
-- the lead of that team. Admins see and manage everything.
create policy pay_read on public.pay_documents for select to authenticated using (
  public.app_is_admin()
  or (kind = 'paystub' and person_id = public.app_me())
  or (kind = 'deals_paid' and public.app_me() is not null
      and exists (select 1 from public.teams t where t.id = team_id and t.lead_id = public.app_me()))
);
create policy pay_write on public.pay_documents for all to authenticated
  using (public.app_is_admin()) with check (public.app_is_admin());

create policy notifications_own on public.notifications for select to authenticated using (person_id = public.app_me());
create policy notifications_mark_read on public.notifications for update to authenticated
  using (person_id = public.app_me()) with check (person_id = public.app_me());
create policy notifications_delete on public.notifications for delete to authenticated using (person_id = public.app_me());

create policy activity_read on public.activity_log for select to authenticated using (public.app_is_admin());

create policy errors_read on public.error_log for select to authenticated using (public.app_is_admin());
create policy errors_resolve on public.error_log for update to authenticated
  using (public.app_is_admin()) with check (public.app_is_admin());

create policy push_own on public.push_subscriptions for all to authenticated
  using (person_id = public.app_me()) with check (person_id = public.app_me());

-- Lock down direct access for the anonymous (not signed-in) role.
revoke all on all tables in schema public from anon;
revoke execute on all functions in schema public from anon;

-- Only these functions are callable from the app.
revoke execute on function public.notify(uuid, text, text, text) from public, authenticated;
revoke execute on function public.log_activity_row(text, text, text, text) from public, authenticated;
revoke execute on function public.purge_resolved_errors() from public, authenticated;

-- ---------------------------------------------------------------------------
-- Live updates (the app refreshes when someone else changes something)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table
      public.teams, public.people, public.temp_assignments, public.trips, public.trip_members,
      public.trip_flights, public.events, public.time_off, public.pay_documents, public.notifications;
  end if;
end $$;
