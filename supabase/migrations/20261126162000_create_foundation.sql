-- CrewHub foundation.
-- Rep-visible employee IDs stay on public.employees.
-- Names and login links stay on public.employee_private.
-- Roles are assigned by the server. This script creates no people and no financial rules.
-- Run this whole script once, after the app_health migration. It commits on success.

begin;

create type public.employee_role as enum (
  'rep',
  'team_lead',
  'support',
  'admin',
  'final_approver'
);

comment on type public.employee_role is
  'Server-managed roles. final_approver is the final-approval role, not a person record.';

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = pg_catalog.now();
  return new;
end;
$$;

revoke all on function public.set_updated_at() from public, anon, authenticated;
grant execute on function public.set_updated_at() to service_role;

-- Security definer so the guard can read auth.uid() without granting clients use of the auth schema.
-- The body only accepts or rejects the row.
create function public.reject_client_role_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- auth.uid() is null for SQL and service-role work. A signed-in client has a uid.
  if auth.uid() is not null then
    raise exception 'employee role assignments are server-managed'
      using errcode = '42501';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  return new;
end;
$$;

revoke all on function public.reject_client_role_assignment() from public, anon, authenticated;
grant execute on function public.reject_client_role_assignment() to service_role;

create table public.employees (
  id uuid primary key default gen_random_uuid(),
  employee_id text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint employees_employee_id_key unique (employee_id),
  constraint employees_employee_id_not_blank check (char_length(btrim(employee_id)) > 0)
);

comment on table public.employees is
  'Rep-visible employee IDs. Names and login accounts are not stored here.';

comment on column public.employees.employee_id is
  'Unique employee ID that reps may see.';

create table public.employee_private (
  employee_id uuid primary key references public.employees (id) on delete cascade,
  auth_user_id uuid unique references auth.users (id) on delete set null,
  given_name text not null,
  family_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint employee_private_given_name_not_blank check (char_length(btrim(given_name)) > 0),
  constraint employee_private_family_name_not_blank check (char_length(btrim(family_name)) > 0)
);

comment on table public.employee_private is
  'Restricted legal names and the login-account link. One auth user can belong to only one employee.';

comment on column public.employee_private.auth_user_id is
  'auth.users id. Null until the server links a login. Not a rep-visible employee ID.';

create table public.employee_roles (
  employee_id uuid not null references public.employees (id) on delete cascade,
  role public.employee_role not null,
  assigned_at timestamptz not null default now(),
  primary key (employee_id, role)
);

comment on table public.employee_roles is
  'Server-managed role assignments. Clients cannot grant roles to themselves.';

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint teams_name_key unique (name),
  constraint teams_name_not_blank check (char_length(btrim(name)) > 0)
);

comment on table public.teams is
  'Named teams. No commission or payroll rules are stored here.';

create table public.team_memberships (
  team_id uuid not null references public.teams (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (team_id, employee_id)
);

comment on table public.team_memberships is
  'Which employees belong to which teams. An employee may belong to more than one team.';

create table public.shows (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shows_name_not_blank check (char_length(btrim(name)) > 0),
  constraint shows_time_order check (
    ends_at is null or starts_at is null or ends_at >= starts_at
  )
);

comment on table public.shows is
  'Shows. Schedule only; no sales, commission, or expense amounts.';

create index employee_roles_role_idx on public.employee_roles (role);
create index team_memberships_employee_id_idx on public.team_memberships (employee_id);
create index shows_starts_at_idx on public.shows (starts_at);

create trigger employees_set_updated_at
before update on public.employees
for each row
execute function public.set_updated_at();

create trigger employee_private_set_updated_at
before update on public.employee_private
for each row
execute function public.set_updated_at();

create trigger teams_set_updated_at
before update on public.teams
for each row
execute function public.set_updated_at();

create trigger shows_set_updated_at
before update on public.shows
for each row
execute function public.set_updated_at();

create trigger employee_roles_reject_client_assignment
before insert or update or delete on public.employee_roles
for each row
execute function public.reject_client_role_assignment();

alter table public.employees enable row level security;
alter table public.employee_private enable row level security;
alter table public.employee_roles enable row level security;
alter table public.teams enable row level security;
alter table public.team_memberships enable row level security;
alter table public.shows enable row level security;

alter table public.employees force row level security;
alter table public.employee_private force row level security;
alter table public.employee_roles force row level security;
alter table public.teams force row level security;
alter table public.team_memberships force row level security;
alter table public.shows force row level security;

revoke all on table public.employees from public, anon, authenticated;
revoke all on table public.employee_private from public, anon, authenticated;
revoke all on table public.employee_roles from public, anon, authenticated;
revoke all on table public.teams from public, anon, authenticated;
revoke all on table public.team_memberships from public, anon, authenticated;
revoke all on table public.shows from public, anon, authenticated;

-- Server role only. On Supabase, service_role also bypasses RLS.
grant select, insert, update, delete on table
  public.employees,
  public.employee_private,
  public.employee_roles,
  public.teams,
  public.team_memberships,
  public.shows
to service_role;

-- Private receipt files. No storage.objects policies are created here.
-- Planned ownership and access, not enforced yet:
--   path: receipts/{employees.id}/{object name}
--   the folder is the internal employee id, not the rep-visible employee_id and not a name
--   the owning employee, matched through employee_private.auth_user_id = auth.uid(),
--     will be able to read and write only that folder
--   admin and final_approver will be able to read receipts for approval, not change them
--   reps will not read another employee's receipts
--   team_lead and support get no receipt access until a later decision
--   anon stays closed
insert into storage.buckets (id, name, public)
values ('receipts', 'receipts', false);

commit;
