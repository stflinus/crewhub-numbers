\set ON_ERROR_STOP 1
-- Local checks for the shared Numbers permission foundation.
-- Run after every file in migrations/, including 20261202150100_shared_permission_foundation.sql.

insert into auth.users (id) values
  ('a1111111-1111-4111-8111-111111111111'),
  ('a2222222-2222-4222-8222-222222222222'),
  ('a3333333-3333-4333-8333-333333333333'),
  ('a4444444-4444-4444-8444-444444444444'),
  ('a5555555-5555-4555-8555-555555555555'),
  ('a6666666-6666-4666-8666-666666666666'),
  ('a7777777-7777-4777-8777-777777777777')
on conflict (id) do nothing;

insert into public.employees (id, employee_id) values
  ('b1111111-1111-4111-8111-111111111111', 'PHASE1-LEAD'),
  ('b2222222-2222-4222-8222-222222222222', 'PHASE1-LATE'),
  ('b3333333-3333-4333-8333-333333333333', 'PHASE1-ADMIN'),
  ('b4444444-4444-4444-8444-444444444444', 'PHASE1-SUPPORT'),
  ('b5555555-5555-4555-8555-555555555555', 'PHASE1-TRAVEL'),
  ('b6666666-6666-4666-8666-666666666666', 'PHASE1-FINAL'),
  ('b7777777-7777-4777-8777-777777777777', 'PHASE1-CALL')
on conflict (id) do nothing;

insert into public.employee_private (employee_id, auth_user_id, given_name, family_name)
select employee.id, login.auth_id, login.given_name, login.family_name
from (
  values
    ('PHASE1-LEAD', 'a1111111-1111-4111-8111-111111111111'::uuid, 'Pat', 'Lead'),
    ('PHASE1-LATE', 'a2222222-2222-4222-8222-222222222222'::uuid, 'Late', 'Join'),
    ('PHASE1-ADMIN', 'a3333333-3333-4333-8333-333333333333'::uuid, 'Ada', 'Admin'),
    ('PHASE1-SUPPORT', 'a4444444-4444-4444-8444-444444444444'::uuid, 'Sam', 'Support'),
    ('PHASE1-TRAVEL', 'a5555555-5555-4555-8555-555555555555'::uuid, 'Terry', 'Travel'),
    ('PHASE1-FINAL', 'a6666666-6666-4666-8666-666666666666'::uuid, 'Finn', 'Final'),
    ('PHASE1-CALL', 'a7777777-7777-4777-8777-777777777777'::uuid, 'Casey', 'Call')
) as login(employee_id, auth_id, given_name, family_name)
join public.employees as employee on employee.employee_id = login.employee_id
on conflict (employee_id) do nothing;

insert into public.employee_roles (employee_id, role)
select employee.id, login.role::public.employee_role
from (
  values
    ('PHASE1-LEAD', 'team_lead'),
    ('PHASE1-LATE', 'team_lead'),
    ('PHASE1-ADMIN', 'admin'),
    ('PHASE1-SUPPORT', 'support'),
    ('PHASE1-TRAVEL', 'travel_manager'),
    ('PHASE1-FINAL', 'final_approver'),
    ('PHASE1-CALL', 'call_center')
) as login(employee_id, role)
join public.employees as employee on employee.employee_id = login.employee_id
on conflict do nothing;

insert into public.teams (id, name)
values ('c1111111-1111-4111-8111-111111111111', 'Phase 1 Road')
on conflict (id) do nothing;

insert into public.team_memberships (team_id, employee_id)
select 'c1111111-1111-4111-8111-111111111111', employee.id
from public.employees as employee
where employee.employee_id = 'PHASE1-LEAD'
on conflict do nothing;

insert into public.shows (id, name)
values ('d1111111-1111-4111-8111-111111111111', 'Phase 1 Show')
on conflict (id) do nothing;

begin;
insert into public.tours (
  id, show_id, source_spreadsheet_id, source_sheet_id, booking_id, source_row,
  show_code, attended
) values (
  'e1111111-1111-4111-8111-111111111111',
  'd1111111-1111-4111-8111-111111111111',
  'phase1-sheet',
  1,
  'PHASE1-KEEP',
  1,
  'YES',
  true
) on conflict (id) do nothing;

insert into public.tour_assignments (tour_id, position, source_name, employee_id, resolution)
values (
  'e1111111-1111-4111-8111-111111111111',
  1,
  'Pat Lead',
  'b1111111-1111-4111-8111-111111111111',
  'resolved'
) on conflict do nothing;

insert into public.deals (id, tour_id, sale_price)
values (
  'f1111111-1111-4111-8111-111111111111',
  'e1111111-1111-4111-8111-111111111111',
  100
) on conflict (id) do nothing;

insert into public.tour_road_teams (tour_id, team_id)
values (
  'e1111111-1111-4111-8111-111111111111',
  'c1111111-1111-4111-8111-111111111111'
) on conflict do nothing;
commit;

insert into public.team_memberships (team_id, employee_id)
select 'c1111111-1111-4111-8111-111111111111', employee.id
from public.employees as employee
where employee.employee_id = 'PHASE1-LATE'
on conflict do nothing;

do $$
declare
  names text;
begin
  if has_table_privilege('authenticated', 'public.role_permissions', 'select')
    or has_table_privilege('anon', 'public.retained_member_assignments', 'select') then
    raise exception 'permission tables are readable by clients';
  end if;

  perform set_config('request.jwt.claim.sub', 'a1111111-1111-4111-8111-111111111111', true);
  if not public.numbers_can('deals.own') or not public.numbers_can('deals.team') then
    raise exception 'team lead did not inherit rep access';
  end if;
  if public.numbers_can('directory.legal_names') or public.numbers_can('commission.final_approve')
    or public.numbers_can('people.manage') then
    raise exception 'team lead received a permission outside rep and team lead';
  end if;
  if not exists (select 1 from public.team_deals() where booking_id = 'PHASE1-KEEP') then
    raise exception 'original team member cannot see the retained deal';
  end if;
  select string_agg(coalesce(given_name, ''), '') into names from public.employee_directory();
  if names is null or names <> '' then
    raise exception 'team lead directory exposed a legal name: %', names;
  end if;

  perform set_config('request.jwt.claim.sub', 'a2222222-2222-4222-8222-222222222222', true);
  if exists (select 1 from public.team_deals() where booking_id = 'PHASE1-KEEP') then
    raise exception 'a member who joined later can see the retained deal';
  end if;
  if exists (
    select 1
    from public.retained_member_assignments as retained
    join public.employees as employee on employee.id = retained.employee_id
    where employee.employee_id = 'PHASE1-LATE'
      and retained.tour_id = 'e1111111-1111-4111-8111-111111111111'
  ) then
    raise exception 'later member was copied into the retained snapshot';
  end if;

  perform set_config('request.jwt.claim.sub', 'a3333333-3333-4333-8333-333333333333', true);
  if not public.numbers_can('commission.first_approve') or not public.numbers_can('expense.first_approve') then
    raise exception 'admin is missing first approval';
  end if;
  if public.numbers_can('commission.final_approve') then
    raise exception 'admin received final approval';
  end if;
  if not exists (
    select 1 from public.employee_directory()
    where employee_id = 'PHASE1-LEAD' and given_name = 'Pat'
  ) then
    raise exception 'admin directory did not include the legal name';
  end if;

  perform set_config('request.jwt.claim.sub', 'a4444444-4444-4444-8444-444444444444', true);
  if not public.numbers_can('commission.first_approve') or public.numbers_can('people.manage')
    or public.numbers_can('commission.final_approve') or exists (select 1 from public.employee_directory()) then
    raise exception 'support first approval granted an unrelated permission';
  end if;

  perform set_config('request.jwt.claim.sub', 'a5555555-5555-4555-8555-555555555555', true);
  if not public.numbers_can('commission.first_approve') or public.numbers_can('deals.all')
    or public.numbers_can('commission.final_approve') then
    raise exception 'travel manager first approval is not limited';
  end if;

  perform set_config('request.jwt.claim.sub', 'a6666666-6666-4666-8666-666666666666', true);
  if not public.numbers_can('commission.final_approve') or public.numbers_can('commission.first_approve')
    or public.numbers_can('deals.own') then
    raise exception 'final approver does not stay limited to final approval and own sections';
  end if;

  perform set_config('request.jwt.claim.sub', 'a7777777-7777-4777-8777-777777777777', true);
  if public.numbers_can('deals.all') or public.numbers_can('travel.view')
    or public.numbers_can('commission.first_approve') or not public.numbers_can('pay.own') then
    raise exception 'call center was treated as support or lost own pay';
  end if;

  delete from public.role_permissions
  where provisional
    and role = 'support'
    and permission in ('commission.first_approve', 'expense.first_approve');
  perform set_config('request.jwt.claim.sub', 'a4444444-4444-4444-8444-444444444444', true);
  if public.numbers_can('commission.first_approve') then
    raise exception 'deleting the provisional support row did not remove first approval';
  end if;
  perform set_config('request.jwt.claim.sub', 'a3333333-3333-4333-8333-333333333333', true);
  if not public.numbers_can('commission.first_approve') then
    raise exception 'removing support first approval also removed admin first approval';
  end if;
  insert into public.role_permissions (role, permission, provisional) values
    ('support', 'commission.first_approve', true),
    ('support', 'expense.first_approve', true)
  on conflict do nothing;

  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;
