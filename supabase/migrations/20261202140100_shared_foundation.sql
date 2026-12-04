-- Shared employee, role, permission, and team foundation.
-- Existing people.id values stay the canonical employee ids.
-- Existing auth links stay on people.user_id.
-- This does not match Numbers employees, generate replacement ids, or delete rows.
-- Single-login integration is not part of this migration.

-- ---------------------------------------------------------------------------
-- Identity extras that schedules must not expose.
-- employee_code is the existing Numbers employee id, stored only when an
-- explicit link provides it.
-- ---------------------------------------------------------------------------
create table public.person_private (
  person_id uuid primary key references public.people (id) on delete cascade,
  employee_code text,
  given_name text,
  family_name text,
  constraint person_private_employee_code_not_blank check (
    employee_code is null or char_length(btrim(employee_code)) > 0
  ),
  constraint person_private_given_name_not_blank check (
    given_name is null or char_length(btrim(given_name)) > 0
  ),
  constraint person_private_family_name_not_blank check (
    family_name is null or char_length(btrim(family_name)) > 0
  ),
  constraint person_private_employee_code_key unique (employee_code)
);

comment on table public.person_private is
  'Legal names and the existing Numbers employee id. Not a schedule directory.';

create table public.person_roles (
  person_id uuid not null references public.people (id) on delete cascade,
  role public.app_role not null,
  assigned_at timestamptz not null default now(),
  primary key (person_id, role)
);

comment on table public.person_roles is
  'Every role a person holds. final_approver is never added because another role is present.';

create index person_roles_role_idx on public.person_roles (role);

-- Copy the role already stored on each person. This is the same row, not a match.
insert into public.person_roles (person_id, role)
select id, role from public.people
on conflict do nothing;

create or replace function public.tg_person_roles_from_role()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.role is not distinct from old.role then
    return new;
  end if;

  if new.role in ('admin', 'travel_manager', 'team_lead', 'rep', 'call_center') then
    delete from public.person_roles
    where person_id = new.id
      and role in ('admin', 'travel_manager', 'team_lead', 'rep', 'call_center')
      and role is distinct from new.role;
  end if;

  insert into public.person_roles (person_id, role)
  values (new.id, new.role)
  on conflict do nothing;
  return new;
end;
$$;

create trigger person_roles_from_role
after insert or update of role on public.people
for each row execute function public.tg_person_roles_from_role();

-- ---------------------------------------------------------------------------
-- Explicit links to records that already exist. Nothing here is inferred.
-- ---------------------------------------------------------------------------
create table public.identity_links (
  person_id uuid not null references public.people (id) on delete cascade,
  source text not null check (source in ('crewhub_people', 'numbers_employee')),
  source_id text not null check (char_length(btrim(source_id)) > 0),
  source_employee_code text,
  linked_at timestamptz not null default now(),
  primary key (source, source_id),
  constraint identity_links_one_source_per_person unique (person_id, source)
);

comment on table public.identity_links is
  'Operator-supplied links. crewhub_people uses the existing people.id. numbers_employee is inserted only by link_existing_record.';

insert into public.identity_links (person_id, source, source_id)
select id, 'crewhub_people', id::text
from public.people;

create or replace function public.tg_identity_link_person()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.identity_links (person_id, source, source_id)
  values (new.id, 'crewhub_people', new.id::text)
  on conflict do nothing;
  return new;
end;
$$;

create trigger identity_link_person
after insert on public.people
for each row execute function public.tg_identity_link_person();

revoke all on function public.tg_identity_link_person() from public, anon, authenticated;

create or replace function public.link_existing_record(
  target_person uuid,
  source text,
  source_id text,
  source_employee_code text
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if target_person is null or source is null or source_id is null or btrim(source_id) = '' then
    raise exception 'link_existing_record requires an existing person and source id'
      using errcode = '22023';
  end if;
  if source not in ('crewhub_people', 'numbers_employee') then
    raise exception 'unknown identity source'
      using errcode = '22023';
  end if;
  if not exists (select 1 from public.people where id = target_person) then
    raise exception 'person does not exist'
      using errcode = '23503';
  end if;
  if source = 'numbers_employee' and (source_employee_code is null or btrim(source_employee_code) = '') then
    raise exception 'a numbers link requires the existing employee id code'
      using errcode = '22023';
  end if;
  if source = 'crewhub_people' and source_id is distinct from target_person::text then
    raise exception 'a crewhub link must use that person id'
      using errcode = '22023';
  end if;

  insert into public.identity_links (person_id, source, source_id, source_employee_code)
  values (target_person, source, btrim(source_id), nullif(btrim(coalesce(source_employee_code, '')), ''));

  if source = 'numbers_employee' then
    insert into public.person_private (person_id, employee_code)
    values (target_person, btrim(source_employee_code))
    on conflict (person_id) do update
      set employee_code = excluded.employee_code
      where person_private.employee_code is null
         or person_private.employee_code = excluded.employee_code;
    if not exists (
      select 1 from public.person_private
      where person_id = target_person
        and employee_code = btrim(source_employee_code)
    ) then
      raise exception 'that person already has a different employee id code'
        using errcode = '23505';
    end if;
  end if;
end;
$$;

comment on function public.link_existing_record(uuid, text, text, text) is
  'Stores a link the operator already knows. It does not search by name or email and does not create a person or an employee id.';

revoke all on function public.link_existing_record(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.link_existing_record(uuid, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Permissions. Team-lead inheritance is calculated, not copied into role rows.
-- Provisional first approval is a row that can be deleted on its own.
-- ---------------------------------------------------------------------------
create table public.permissions (
  key text primary key,
  description text not null
);

create table public.role_permissions (
  role public.app_role not null,
  permission text not null references public.permissions (key) on delete cascade,
  provisional boolean not null default false,
  primary key (role, permission)
);

comment on table public.role_permissions is
  'Direct grants. app_can also gives a team lead every rep permission. final_approver is not granted by admin, support, or travel manager. Delete provisional support and travel_manager rows to remove their first approval without changing admin.';

insert into public.permissions (key, description) values
  ('schedule.names', 'Names on schedules, staffing, and trips'),
  ('contact.read_own', 'Own email and phone'),
  ('contact.read_all', 'Email and phone for account administration'),
  ('directory.ids', 'Rep-visible employee ids, without legal names'),
  ('directory.legal_names', 'Legal names in the Numbers directory'),
  ('pay.own', 'Own pay section'),
  ('expense.own', 'Own expenses section'),
  ('deals.own', 'Deals assigned to this person'),
  ('deals.team', 'Deals for a retained team assignment'),
  ('deals.all', 'Every deal'),
  ('deals.change', 'Change office deal status'),
  ('reports.delayed', 'Performance reports on the delayed schedule'),
  ('reports.current', 'Current performance reports'),
  ('commission.first_approve', 'First approval of commission. This does not finalize pay.'),
  ('expense.first_approve', 'First approval of a reimbursement. This does not finalize it.'),
  ('commission.final_approve', 'Final approval of commission. Requires the final_approver role.'),
  ('expense.final_approve', 'Final approval of a reimbursement. Requires the final_approver role.'),
  ('travel.view', 'Travel schedules'),
  ('travel.manage', 'Create and edit travel'),
  ('people.manage', 'Create and manage employee accounts'),
  ('teams.manage', 'Manage the shared team list'),
  ('activity.read', 'Activity log'),
  ('errors.manage', 'Error log'),
  ('helpdesk.manage', 'Help desk queue');

insert into public.role_permissions (role, permission, provisional) values
  ('rep', 'schedule.names', false),
  ('rep', 'contact.read_own', false),
  ('rep', 'directory.ids', false),
  ('rep', 'pay.own', false),
  ('rep', 'expense.own', false),
  ('rep', 'deals.own', false),
  ('rep', 'reports.delayed', false),
  ('rep', 'travel.view', false),
  ('team_lead', 'schedule.names', false),
  ('team_lead', 'contact.read_own', false),
  ('team_lead', 'pay.own', false),
  ('team_lead', 'expense.own', false),
  ('team_lead', 'deals.team', false),
  ('team_lead', 'travel.view', false),
  ('support', 'schedule.names', false),
  ('support', 'contact.read_own', false),
  ('support', 'pay.own', false),
  ('support', 'expense.own', false),
  ('support', 'deals.all', false),
  ('support', 'deals.change', false),
  ('support', 'commission.first_approve', true),
  ('support', 'expense.first_approve', true),
  ('admin', 'schedule.names', false),
  ('admin', 'contact.read_own', false),
  ('admin', 'contact.read_all', false),
  ('admin', 'directory.ids', false),
  ('admin', 'directory.legal_names', false),
  ('admin', 'pay.own', false),
  ('admin', 'expense.own', false),
  ('admin', 'deals.all', false),
  ('admin', 'deals.change', false),
  ('admin', 'reports.delayed', false),
  ('admin', 'reports.current', false),
  ('admin', 'commission.first_approve', false),
  ('admin', 'expense.first_approve', false),
  ('admin', 'travel.view', false),
  ('admin', 'travel.manage', false),
  ('admin', 'people.manage', false),
  ('admin', 'teams.manage', false),
  ('admin', 'activity.read', false),
  ('admin', 'errors.manage', false),
  ('admin', 'helpdesk.manage', false),
  ('travel_manager', 'schedule.names', false),
  ('travel_manager', 'contact.read_own', false),
  ('travel_manager', 'pay.own', false),
  ('travel_manager', 'expense.own', false),
  ('travel_manager', 'travel.view', false),
  ('travel_manager', 'travel.manage', false),
  ('travel_manager', 'commission.first_approve', true),
  ('travel_manager', 'expense.first_approve', true),
  ('call_center', 'schedule.names', false),
  ('call_center', 'contact.read_own', false),
  ('call_center', 'pay.own', false),
  ('call_center', 'expense.own', false),
  ('final_approver', 'schedule.names', false),
  ('final_approver', 'contact.read_own', false),
  ('final_approver', 'pay.own', false),
  ('final_approver', 'expense.own', false),
  ('final_approver', 'commission.final_approve', false),
  ('final_approver', 'expense.final_approve', false);

-- ---------------------------------------------------------------------------
-- One shared team list. people.team_id remains the home team.
-- Membership can include more than the home team.
-- Retained snapshots do not change when membership changes later.
-- ---------------------------------------------------------------------------
create table public.team_memberships (
  team_id uuid not null references public.teams (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (team_id, person_id)
);

comment on table public.team_memberships is
  'Current shared-team membership. Scheduling teams and Numbers road teams use this list.';

insert into public.team_memberships (team_id, person_id)
select team_id, id from public.people where team_id is not null
on conflict do nothing;

insert into public.team_memberships (team_id, person_id)
select id, lead_id from public.teams where lead_id is not null
on conflict do nothing;

create or replace function public.tg_sync_home_team()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.team_id is not distinct from old.team_id then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.team_id is not null and old.team_id is distinct from new.team_id then
    delete from public.team_memberships
    where person_id = new.id and team_id = old.team_id;
  end if;
  if new.team_id is not null then
    insert into public.team_memberships (team_id, person_id)
    values (new.team_id, new.id)
    on conflict do nothing;
  end if;
  return new;
end;
$$;

create trigger people_sync_home_team
after insert or update of team_id on public.people
for each row execute function public.tg_sync_home_team();

create table public.retained_team_snapshots (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams (id) on delete restrict,
  subject_type text not null check (subject_type in ('tour', 'deal')),
  subject_id uuid not null,
  retained_at timestamptz not null default now(),
  unique (team_id, subject_type, subject_id)
);

comment on table public.retained_team_snapshots is
  'The moment a team was retained for a tour or deal. Later membership inserts do not add a snapshot.';

create table public.retained_member_assignments (
  snapshot_id uuid not null references public.retained_team_snapshots (id) on delete cascade,
  person_id uuid not null references public.people (id) on delete cascade,
  primary key (snapshot_id, person_id)
);

comment on table public.retained_member_assignments is
  'People who belonged to the team when it was retained. Deal access uses this list, not whoever joins later.';

create or replace function public.retain_team_snapshot(
  target_team uuid,
  p_subject_type text,
  p_subject_id uuid
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  snapshot uuid;
begin
  if target_team is null or p_subject_id is null or p_subject_type not in ('tour', 'deal') then
    raise exception 'retain_team_snapshot requires a team and a tour or deal'
      using errcode = '22023';
  end if;
  if not exists (select 1 from public.teams where id = target_team) then
    raise exception 'team does not exist' using errcode = '23503';
  end if;

  insert into public.retained_team_snapshots (team_id, subject_type, subject_id)
  values (target_team, p_subject_type, p_subject_id)
  on conflict (team_id, subject_type, subject_id) do nothing
  returning id into snapshot;

  if snapshot is null then
    select id into snapshot
    from public.retained_team_snapshots
    where team_id = target_team
      and subject_type = p_subject_type
      and subject_id = p_subject_id;
    return snapshot;
  end if;

  insert into public.retained_member_assignments (snapshot_id, person_id)
  select snapshot, membership.person_id
  from public.team_memberships as membership
  where membership.team_id = target_team;
  return snapshot;
end;
$$;

comment on function public.retain_team_snapshot(uuid, text, uuid) is
  'Copies current members once. A later membership change does not add people to this snapshot.';

revoke all on function public.retain_team_snapshot(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.retain_team_snapshot(uuid, text, uuid) to service_role;
revoke all on function public.tg_person_roles_from_role() from public, anon, authenticated;
revoke all on function public.tg_sync_home_team() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Role checks. Existing policies call app_is_admin and app_is_travel.
-- ---------------------------------------------------------------------------
create or replace function public.app_has_role(target public.app_role)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.person_roles as held
    where held.person_id = public.app_me()
      and held.role = target
  )
$$;

create or replace function public.app_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.app_has_role('admin')
$$;

create or replace function public.app_is_travel()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.app_has_role('admin') or public.app_has_role('travel_manager')
$$;

create or replace function public.app_my_team_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select p.team_id from public.people p
   where p.id = public.app_me() and p.team_id is not null
  union
  select membership.team_id from public.team_memberships as membership
   where membership.person_id = public.app_me()
  union
  select t.team_id from public.temp_assignments t
   where t.person_id = public.app_me()
     and public.app_today() between t.start_date and t.end_date
  union
  select tm.id from public.teams tm where tm.lead_id = public.app_me()
$$;

create or replace function public.app_can(permission text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.app_me() is not null and exists (
    select 1
    from public.person_roles as held
    join public.role_permissions as granted
      on granted.permission = app_can.permission
     and (
       granted.role = held.role
       or (held.role = 'team_lead' and granted.role = 'rep')
     )
    where held.person_id = public.app_me()
  )
$$;

comment on function public.app_can(text) is
  'Permission check. A team lead inherits rep permissions. Holding admin does not grant final approval.';

drop policy time_off_read on public.time_off;
create policy time_off_read on public.time_off for select to authenticated using (
  public.app_me() is not null and (
    person_id = public.app_me()
    or public.app_is_admin()
    or status = 'approved'
    or (public.app_has_role('team_lead')
        and person_id in (select p.id from public.people p where p.team_id in (select public.app_my_team_ids())))
  ));

create or replace function public.my_profile()
returns table (
  id uuid,
  full_name text,
  email text,
  phone text,
  team_id uuid,
  staff_status public.staff_status,
  account_status public.account_status,
  role public.app_role,
  roles public.app_role[],
  employee_code text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.id,
    p.full_name,
    p.email,
    p.phone,
    p.team_id,
    p.staff_status,
    p.account_status,
    p.role,
    coalesce((
      select array_agg(held.role order by held.role)
      from public.person_roles as held
      where held.person_id = p.id
    ), '{}'::public.app_role[]),
    private.employee_code,
    p.created_at
  from public.people as p
  left join public.person_private as private on private.person_id = p.id
  where p.id = public.app_me()
$$;

comment on function public.my_profile() is
  'The signed-in person, including that person''s own contact details and every role. Takes no id.';

create or replace function public.person_contacts()
returns table (
  person_id uuid,
  email text,
  phone text,
  user_id uuid
)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.email, p.phone, p.user_id
  from public.people as p
  where public.app_can('contact.read_all')
$$;

comment on function public.person_contacts() is
  'Email, phone, and login id for account administration. Other signed-in people receive no rows.';

create or replace function public.numbers_directory()
returns table (
  employee_code text,
  given_name text,
  family_name text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    private.employee_code,
    case when public.app_can('directory.legal_names') then private.given_name else null end,
    case when public.app_can('directory.legal_names') then private.family_name else null end
  from public.person_private as private
  where private.employee_code is not null
    and (public.app_can('directory.ids') or public.app_can('directory.legal_names'))
  order by private.employee_code
$$;

comment on function public.numbers_directory() is
  'Employee ids for reps and team leads. Legal names are returned only for directory.legal_names. Takes no id.';

create or replace function public.app_has_retained_assignment(subject_type text, subject_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.app_me() is not null and exists (
    select 1
    from public.retained_member_assignments as assigned
    join public.retained_team_snapshots as snapshot on snapshot.id = assigned.snapshot_id
    where assigned.person_id = public.app_me()
      and snapshot.subject_type = app_has_retained_assignment.subject_type
      and snapshot.subject_id = app_has_retained_assignment.subject_id
  )
$$;

comment on function public.app_has_retained_assignment(text, uuid) is
  'True when this person was on the team at the time it was retained. Joining the team later does not make this true.';

revoke all on function public.my_profile() from public, anon, authenticated;
revoke all on function public.person_contacts() from public, anon, authenticated;
revoke all on function public.numbers_directory() from public, anon, authenticated;
revoke all on function public.app_can(text) from public, anon, authenticated;
revoke all on function public.app_has_role(public.app_role) from public, anon, authenticated;
revoke all on function public.app_has_retained_assignment(text, uuid) from public, anon, authenticated;
grant execute on function public.my_profile() to authenticated;
grant execute on function public.person_contacts() to authenticated;
grant execute on function public.numbers_directory() to authenticated;
grant execute on function public.app_can(text) to authenticated;
grant execute on function public.app_has_role(public.app_role) to authenticated;
grant execute on function public.app_has_retained_assignment(text, uuid) to authenticated;

-- Schedule directory keeps names. Email, phone, and the login id do not.
revoke select on public.people from authenticated;
grant select (
  id,
  full_name,
  role,
  team_id,
  staff_status,
  account_status,
  created_at,
  updated_at
) on public.people to authenticated;

alter table public.person_private enable row level security;
alter table public.person_private force row level security;
alter table public.person_roles enable row level security;
alter table public.person_roles force row level security;
alter table public.identity_links enable row level security;
alter table public.identity_links force row level security;
alter table public.team_memberships enable row level security;
alter table public.team_memberships force row level security;
alter table public.retained_team_snapshots enable row level security;
alter table public.retained_team_snapshots force row level security;
alter table public.retained_member_assignments enable row level security;
alter table public.retained_member_assignments force row level security;
alter table public.permissions enable row level security;
alter table public.permissions force row level security;
alter table public.role_permissions enable row level security;
alter table public.role_permissions force row level security;

revoke all on table
  public.person_private,
  public.person_roles,
  public.identity_links,
  public.team_memberships,
  public.retained_team_snapshots,
  public.retained_member_assignments,
  public.permissions,
  public.role_permissions
from public, anon, authenticated;

grant select on public.team_memberships to authenticated;
grant select, insert, update, delete on public.team_memberships to service_role;
create policy team_memberships_read on public.team_memberships
  for select to authenticated using (public.app_me() is not null);
create policy team_memberships_write on public.team_memberships
  for all to authenticated
  using (public.app_is_admin()) with check (public.app_is_admin());

grant select on public.permissions, public.role_permissions to authenticated;
create policy permissions_read on public.permissions
  for select to authenticated using (public.app_me() is not null);
create policy role_permissions_read on public.role_permissions
  for select to authenticated using (public.app_me() is not null);

grant select, insert, update, delete on table
  public.person_private,
  public.person_roles,
  public.identity_links,
  public.team_memberships,
  public.retained_team_snapshots,
  public.retained_member_assignments,
  public.permissions,
  public.role_permissions
to service_role;
