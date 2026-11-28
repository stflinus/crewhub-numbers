-- Synthetic checks for tours, assignments, deals, and deal reads.
-- Run after 20261128120000_tours_and_deals.sql on a local database.
-- The script rolls back. It does not keep fixtures.
-- Do not run it against the hosted database.

begin;

do $$
declare
  executable text[];
begin
  select array_agg(p.proname order by p.proname)
  into executable
  from pg_proc as p
  join pg_namespace as n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and has_function_privilege('authenticated', p.oid, 'execute');

  if executable <> array['all_deals', 'current_employee', 'employee_directory', 'my_deals', 'team_deals']::text[] then
    raise exception 'Unexpected authenticated functions: %', executable;
  end if;

  if has_function_privilege('anon', 'public.my_deals()', 'execute') then
    raise exception 'anon can execute my_deals';
  end if;

  if has_function_privilege('authenticated', 'public.apply_tour_import(jsonb)', 'execute') then
    raise exception 'authenticated can execute apply_tour_import';
  end if;

  if not has_function_privilege('service_role', 'public.apply_tour_import(jsonb)', 'execute') then
    raise exception 'service_role cannot execute apply_tour_import';
  end if;

  if has_table_privilege('authenticated', 'public.tours', 'select')
    or has_table_privilege('authenticated', 'public.deals', 'insert')
    or has_table_privilege('authenticated', 'public.deals', 'update')
    or has_table_privilege('authenticated', 'public.tour_overrides', 'select')
    or has_table_privilege('authenticated', 'public.tour_source_flags', 'select')
    or has_table_privilege('authenticated', 'public.tour_road_teams', 'select')
    or has_table_privilege('anon', 'public.tours', 'select') then
    raise exception 'Client table access is open';
  end if;

  if exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename in (
        'tours',
        'tour_assignments',
        'deals',
        'tour_overrides',
        'employee_source_names',
        'tour_source_flags',
        'tour_road_teams'
      )
  ) then
    raise exception 'Deal tables have client policies';
  end if;

  if (
    select count(*)
    from pg_class as c
    join pg_namespace as n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname in (
        'tours',
        'tour_assignments',
        'deals',
        'tour_overrides',
        'employee_source_names',
        'tour_source_flags',
        'tour_road_teams'
      )
      and c.relrowsecurity
      and c.relforcerowsecurity
  ) <> 7 then
    raise exception 'Deal tables are not fully locked';
  end if;

  if pg_get_function_identity_arguments('public.my_deals()'::regprocedure) <> ''
    or pg_get_function_identity_arguments('public.team_deals()'::regprocedure) <> ''
    or pg_get_function_identity_arguments('public.all_deals()'::regprocedure) <> '' then
    raise exception 'Deal reads must take no arguments';
  end if;
end;
$$;

do $$
begin
  if public.sale_price_amount('1200') <> 1200
    or public.sale_price_amount('1200.5') <> 1200.50
    or public.sale_price_amount('$1,200') <> 1200
    or public.sale_price_amount('$1,200.50') <> 1200.50
    or public.sale_price_amount('0.50') <> 0.50 then
    raise exception 'Valid sale prices were rejected';
  end if;

  if public.sale_price_amount('') is not null
    or public.sale_price_amount('0') is not null
    or public.sale_price_amount('$0.00') is not null
    or public.sale_price_amount('NQ') is not null
    or public.sale_price_amount('1,20') is not null
    or public.sale_price_amount('1200.555') is not null
    or public.sale_price_amount('-5') is not null then
    raise exception 'Invalid sale prices were accepted';
  end if;
end;
$$;

do $$
declare
  joined text;
  token_count integer;
begin
  select string_agg(token.source_name, '|' order by token.token_position)
  into joined
  from public.salesman_tokens('Ada Lane / Ben Cole ' || chr(92) || ' Casey & Drew') as token;

  if joined <> 'Ada Lane|Ben Cole|Casey|Drew' then
    raise exception 'Separator split returned %', joined;
  end if;

  select count(*) into token_count from public.salesman_tokens('Ada and Ben');
  if token_count <> 1 then
    raise exception 'The word and was treated as a separator';
  end if;

  select count(*) into token_count from public.salesman_tokens('Ada, Ben');
  if token_count <> 1 then
    raise exception 'A comma was treated as a separator';
  end if;

  select count(*) into token_count from public.salesman_tokens('   ');
  if token_count <> 0 then
    raise exception 'A blank salesman cell produced tokens';
  end if;

  select string_agg(token.source_name, '|' order by token.token_position)
  into joined
  from public.salesman_tokens('Ada Lane ' || chr(92) || ' Ben Cole') as token;
  if joined <> 'Ada Lane|Ben Cole' then
    raise exception 'Backslash split returned %', joined;
  end if;
end;
$$;

insert into auth.users (id)
values
  ('11111111-1111-4111-8111-111111111111'),
  ('22222222-2222-4222-8222-222222222222'),
  ('33333333-3333-4333-8333-333333333333'),
  ('44444444-4444-4444-8444-444444444444'),
  ('55555555-5555-4555-8555-555555555555'),
  ('66666666-6666-4666-8666-666666666666'),
  ('77777777-7777-4777-8777-777777777777'),
  ('88888888-8888-4888-8888-888888888888');

insert into public.employees (employee_id)
values
  ('FIX-ADA'),
  ('FIX-BEN'),
  ('FIX-NORTH'),
  ('FIX-SOUTH'),
  ('FIX-ADMIN'),
  ('FIX-SUPPORT'),
  ('FIX-FINAL'),
  ('FIX-PHONE'),
  ('FIX-R1'),
  ('FIX-R2'),
  ('FIX-R3'),
  ('FIX-R4'),
  ('FIX-R5');

insert into public.employee_private (employee_id, auth_user_id, given_name, family_name)
select employee.id, people.auth_id, people.given_name, people.family_name
from (
  values
    ('FIX-ADA', '11111111-1111-4111-8111-111111111111'::uuid, 'Ada', 'Lane'),
    ('FIX-BEN', '22222222-2222-4222-8222-222222222222'::uuid, 'Ben', 'Cole'),
    ('FIX-NORTH', '33333333-3333-4333-8333-333333333333'::uuid, 'Lila', 'North'),
    ('FIX-SOUTH', '44444444-4444-4444-8444-444444444444'::uuid, 'Omar', 'South'),
    ('FIX-ADMIN', '55555555-5555-4555-8555-555555555555'::uuid, 'Casey', 'Admin'),
    ('FIX-SUPPORT', '66666666-6666-4666-8666-666666666666'::uuid, 'Sam', 'Support'),
    ('FIX-FINAL', '77777777-7777-4777-8777-777777777777'::uuid, 'Fran', 'Final'),
    ('FIX-PHONE', '88888888-8888-4888-8888-888888888888'::uuid, 'Pat', 'Phone'),
    ('FIX-R1', null::uuid, 'Rep', 'One'),
    ('FIX-R2', null::uuid, 'Rep', 'Two'),
    ('FIX-R3', null::uuid, 'Rep', 'Three'),
    ('FIX-R4', null::uuid, 'Rep', 'Four'),
    ('FIX-R5', null::uuid, 'Rep', 'Five')
) as people(employee_id, auth_id, given_name, family_name)
join public.employees as employee on employee.employee_id = people.employee_id;

insert into public.employee_roles (employee_id, role)
select employee.id, people.role::public.employee_role
from (
  values
    ('FIX-ADA', 'rep'),
    ('FIX-BEN', 'rep'),
    ('FIX-NORTH', 'team_lead'),
    ('FIX-SOUTH', 'team_lead'),
    ('FIX-ADMIN', 'admin'),
    ('FIX-SUPPORT', 'support'),
    ('FIX-FINAL', 'final_approver'),
    ('FIX-PHONE', 'team_lead')
) as people(employee_id, role)
join public.employees as employee on employee.employee_id = people.employee_id;

insert into public.teams (name)
values ('North Road'), ('South Road'), ('Phone West');

insert into public.team_memberships (team_id, employee_id)
select team.id, employee.id
from (
  values
    ('North Road', 'FIX-ADA'),
    ('North Road', 'FIX-NORTH'),
    ('South Road', 'FIX-BEN'),
    ('South Road', 'FIX-SOUTH'),
    ('Phone West', 'FIX-PHONE')
) as membership(team_name, employee_id)
join public.teams as team on team.name = membership.team_name
join public.employees as employee on employee.employee_id = membership.employee_id;

insert into public.employee_source_names (source_name, employee_id)
select mapping.source_name, employee.id
from (
  values
    ('Ada Lane', 'FIX-ADA'),
    ('Ben Cole', 'FIX-BEN'),
    ('Rep One', 'FIX-R1'),
    ('Rep Two', 'FIX-R2'),
    ('Rep Three', 'FIX-R3'),
    ('Rep Four', 'FIX-R4'),
    ('Rep Five', 'FIX-R5'),
    ('Alex Twin', 'FIX-ADA'),
    ('Alex Twin', 'FIX-BEN')
) as mapping(source_name, employee_id)
join public.employees as employee on employee.employee_id = mapping.employee_id;

create function pg_temp.tour_record(
  source_row integer,
  booking_id text,
  show_code text,
  salesman text,
  sale_price text,
  first_name text,
  email text,
  conf_cxl text default ''
)
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'sourceRow', source_row,
    'bookingId', booking_id,
    'showCode', show_code,
    'salesman', salesman,
    'salePrice', sale_price,
    'firstName', first_name,
    'lastName', 'Guest',
    'email', email,
    'cell', '555-0100',
    'confCxl', conf_cxl,
    'callCenterTeam', 'Phone West'
  )
$$;

create temp table import_one as
select import.booking_id, import.outcome
from public.apply_tour_import(jsonb_build_object(
  'spreadsheetId', 'fixture-spreadsheet',
  'sheetId', 501,
  'tabTitle', 'Fixture Show',
  'records', jsonb_build_array(
    pg_temp.tour_record(10, 'B-YES', 'YES', 'Ada Lane', '$1,200.00', 'Jamie', 'jamie.guest@example.com', 'CXL'),
    pg_temp.tour_record(11, 'B-POP', 'POP', 'Ben Cole', '800', 'Riley', 'riley.guest@example.com', 'CONF'),
    pg_temp.tour_record(12, 'B-NQ', 'NQ', 'Ada Lane', '', 'Casey', 'casey.visitor@example.com'),
    pg_temp.tour_record(13, 'B-MISS', 'YES', 'Pat Unknown', '100', 'Missing', 'missing.guest@example.com'),
    pg_temp.tour_record(14, 'B-AMB', 'YES', 'Alex Twin', '100', 'Ambiguous', 'ambiguous.guest@example.com'),
    pg_temp.tour_record(15, 'B-FIVE', 'YES', 'Rep One / Rep Two / Rep Three / Rep Four / Rep Five', '100', 'Five', 'five.guest@example.com'),
    pg_temp.tour_record(16, 'B-FOUR', 'YES', 'Rep One / Rep Two / Rep Three / Rep Four', '100', 'Four', 'four.guest@example.com'),
    pg_temp.tour_record(17, 'B-REPEAT', 'YES', 'Ada Lane / Ada Lane', '100', 'Repeat', 'repeat.guest@example.com'),
    pg_temp.tour_record(18, 'B-EMPTY', 'YES', 'Ada Lane / / Ben Cole', '100', 'Empty', 'empty.guest@example.com'),
    pg_temp.tour_record(19, 'B-ZERO', 'YES', 'Ada Lane', '$0.00', 'Zero', 'zero.guest@example.com'),
    pg_temp.tour_record(20, 'B-SPLIT', 'POP', 'Ada Lane & Ben Cole', '2500', 'Sky', 'sky.guest@example.com'),
    pg_temp.tour_record(21, 'B-LATER', 'maybe-later', 'Ada Lane', '50', 'Later', 'later.guest@example.com'),
    pg_temp.tour_record(22, 'B-ATTEND', 'YES', '', '100', 'Unassigned', 'unassigned.guest@example.com'),
    pg_temp.tour_record(23, 'B-SLASH', 'NQ', 'Ada Lane ' || chr(92) || ' Ben Cole', '', 'Slash', 'slash.guest@example.com'),
    pg_temp.tour_record(3, 'B-DUPID', 'YES', 'Ada Lane', '60', 'Dup', 'dup.guest@example.com'),
    pg_temp.tour_record(24, 'B-CASE', 'yes', 'Ada Lane', '10', 'Case', 'case.guest@example.com')
  )
)) as import;

insert into public.tour_overrides (tour_id, field_name, override_value, approved_at)
select tour.id, 'client_given_name', 'Approved Name', now()
from public.tours as tour
where tour.booking_id = 'B-YES'
  and tour.source_sheet_id = 501;

update public.deals as deal
set confirmed_status = 'canceled'
from public.tours as tour
where tour.id = deal.tour_id
  and tour.booking_id = 'B-YES'
  and tour.source_sheet_id = 501;

create temp table import_two as
select import.booking_id, import.outcome
from public.apply_tour_import(jsonb_build_object(
  'spreadsheetId', 'fixture-spreadsheet',
  'sheetId', 501,
  'tabTitle', 'Fixture Show Renamed',
  'records', jsonb_build_array(
    pg_temp.tour_record(40, 'B-YES', 'YES', 'Ada Lane', '$1,200.00', 'Jamie Moved', 'jamie.guest@example.com', 'CXL'),
    pg_temp.tour_record(8, 'B-NEW', 'YES', 'Ben Cole', '75', 'New', 'new.guest@example.com'),
    pg_temp.tour_record(9, 'B-DUPID', 'YES', 'Ben Cole', '75', 'Taken', 'taken.guest@example.com'),
    pg_temp.tour_record(10, 'B-DUPID', 'YES', 'Ada Lane', '75', 'Other', 'other.guest@example.com'),
    pg_temp.tour_record(11, '   ', 'YES', 'Ada Lane', '75', 'Blank', 'blank.guest@example.com')
  )
)) as import;

create temp table import_price as
select import.booking_id, import.outcome
from public.apply_tour_import(jsonb_build_object(
  'spreadsheetId', 'fixture-spreadsheet',
  'sheetId', 501,
  'tabTitle', 'Fixture Show Renamed',
  'records', jsonb_build_array(
    pg_temp.tour_record(30, 'B-POP', 'POP', 'Ben Cole', '$900.00', 'Riley', 'riley.guest@example.com', 'CONF')
  )
)) as import;

create temp table import_hold as
select import.booking_id, import.outcome
from public.apply_tour_import(jsonb_build_object(
  'spreadsheetId', 'fixture-spreadsheet',
  'sheetId', 501,
  'tabTitle', 'Fixture Show Renamed',
  'records', jsonb_build_array(
    pg_temp.tour_record(31, 'B-POP', 'POP', 'Pat Unknown', 'NQ', 'Riley', 'riley.guest@example.com', 'CONF')
  )
)) as import;

create temp table import_other as
select import.booking_id, import.outcome
from public.apply_tour_import(jsonb_build_object(
  'spreadsheetId', 'fixture-other',
  'sheetId', 502,
  'tabTitle', 'Other Show',
  'records', jsonb_build_array(
    pg_temp.tour_record(2, 'B-YES', 'YES', 'Ben Cole', '80', 'Other', 'other.sheet@example.com')
  )
)) as import;

do $$
declare
  tour_count integer;
  deal_count integer;
  hold text;
  stored_name text;
  stored_row integer;
  stored_price numeric;
  stored_status public.deal_status;
  stored_conf text;
  stored_salesman text;
  assignee text;
  override_value text;
  show_count integer;
  show_name text;
begin
  if (select count(*) from import_one where outcome = 'applied') <> 11
    or (select count(*) from import_one where outcome = 'flagged') <> 5 then
    raise exception 'Unresolved attended rows were not flagged separately from applied tours';
  end if;

  if (select count(*) from import_two where outcome = 'rejected_duplicate') <> 2
    or (select count(*) from import_two where outcome = 'rejected_blank') <> 1
    or (select count(*) from import_two where outcome = 'applied') <> 2 then
    raise exception 'Duplicate and blank bookings were not rejected cleanly';
  end if;

  select count(*) into tour_count from public.tours;
  if tour_count <> 13 then
    raise exception 'Expected 13 tours, found %', tour_count;
  end if;

  select count(*) into deal_count from public.deals;
  if deal_count <> 9 then
    raise exception 'Expected 9 deals, found %', deal_count;
  end if;

  select count(*), min(tour.source_row), min(tour.client_given_name)
  into tour_count, stored_row, stored_name
  from public.tours as tour
  where tour.source_spreadsheet_id = 'fixture-spreadsheet'
    and tour.source_sheet_id = 501
    and tour.booking_id = 'B-YES';

  if tour_count <> 1 or stored_row <> 40 or stored_name <> 'Jamie Moved' then
    raise exception 'Moved booking changed identity: count %, row %, name %', tour_count, stored_row, stored_name;
  end if;

  select deal.sale_price, deal.confirmed_status, tour.conf_cxl
  into stored_price, stored_status, stored_conf
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  where tour.booking_id = 'B-YES'
    and tour.source_sheet_id = 501;

  if stored_price <> 1200 or stored_status <> 'canceled' or stored_conf <> 'CXL' then
    raise exception 'Appointment CXL changed the deal or the status was reset';
  end if;

  select override.override_value
  into override_value
  from public.tour_overrides as override
  join public.tours as tour on tour.id = override.tour_id
  where tour.booking_id = 'B-YES'
    and tour.source_sheet_id = 501;

  if override_value <> 'Approved Name' then
    raise exception 'Import changed an override row';
  end if;

  select count(*), min(tour.source_row), min(tour.client_given_name)
  into tour_count, stored_row, stored_name
  from public.tours as tour
  where tour.booking_id = 'B-DUPID';

  if tour_count <> 1 or stored_row <> 3 or stored_name <> 'Dup' then
    raise exception 'Ambiguous duplicate overwrote a client';
  end if;

  select count(*) into show_count
  from public.shows
  where source_spreadsheet_id = 'fixture-spreadsheet';
  select name into show_name
  from public.shows
  where source_sheet_id = 501;
  if show_count <> 1 or show_name <> 'Fixture Show Renamed' then
    raise exception 'Sheet identity did not stay on one show';
  end if;

  select tour.sale_price_text, deal.sale_price, deal.confirmed_status, tour.salesman_text, tour.assignment_hold
  into stored_name, stored_price, stored_status, stored_salesman, hold
  from public.tours as tour
  join public.deals as deal on deal.tour_id = tour.id
  where tour.booking_id = 'B-POP';

  if stored_name <> 'NQ'
    or stored_price <> 900
    or stored_status <> 'pending'
    or stored_salesman <> 'Pat Unknown'
    or hold not like 'source_not_applied%missing_mapping%' then
    raise exception 'Invalid reimport changed the written deal: % % % % %',
      stored_name, stored_price, stored_status, stored_salesman, hold;
  end if;

  select employee.employee_id
  into assignee
  from public.tour_assignments as assignment
  join public.employees as employee on employee.id = assignment.employee_id
  join public.tours as tour on tour.id = assignment.tour_id
  where tour.booking_id = 'B-POP';

  if assignee <> 'FIX-BEN' then
    raise exception 'Invalid reimport replaced the resolved rep';
  end if;

  if exists (select 1 from public.deals as deal join public.tours as tour on tour.id = deal.tour_id where tour.booking_id in ('B-NQ', 'B-MISS', 'B-AMB', 'B-FIVE', 'B-REPEAT', 'B-EMPTY', 'B-ZERO', 'B-ATTEND', 'B-SLASH')) then
    raise exception 'A tour without a valid price or 1–4 resolved employees became a deal';
  end if;

  select tour.assignment_hold into hold from public.tours as tour where tour.booking_id = 'B-FIVE';
  if hold <> 'more_than_four' or (select count(*) from public.tour_assignments as assignment join public.tours as tour on tour.id = assignment.tour_id where tour.booking_id = 'B-FIVE') <> 5 then
    raise exception 'Five resolved reps were not stored without a deal';
  end if;

  if exists (
    select 1
    from public.tours
    where booking_id in ('B-MISS', 'B-AMB', 'B-REPEAT', 'B-EMPTY', 'B-ATTEND')
  ) then
    raise exception 'An unresolved attended source became an active tour';
  end if;

  if (
    select count(*)
    from public.tour_source_flags
    where booking_id in ('B-MISS', 'B-AMB', 'B-REPEAT', 'B-EMPTY', 'B-ATTEND')
  ) <> 5 then
    raise exception 'Unresolved attended rows were not all flagged';
  end if;

  select flagged.flag_reason into hold
  from public.tour_source_flags as flagged
  where flagged.booking_id = 'B-AMB';
  if hold <> 'ambiguous_mapping' then
    raise exception 'An ambiguous mapping was not flagged';
  end if;

  select flagged.flag_reason into hold
  from public.tour_source_flags as flagged
  where flagged.booking_id = 'B-MISS';
  if hold <> 'missing_mapping' then
    raise exception 'A missing mapping was not flagged';
  end if;

  select flagged.flag_reason into hold
  from public.tour_source_flags as flagged
  where flagged.booking_id = 'B-REPEAT';
  if hold <> 'duplicate_token' then
    raise exception 'A repeated token was not flagged';
  end if;

  select flagged.flag_reason into hold
  from public.tour_source_flags as flagged
  where flagged.booking_id = 'B-EMPTY';
  if hold not like '%empty_token%' then
    raise exception 'An empty token was not flagged';
  end if;

  select flagged.flag_reason into hold
  from public.tour_source_flags as flagged
  where flagged.booking_id = 'B-ATTEND';
  if hold <> 'attended_unassigned' then
    raise exception 'An attended row without a rep was not flagged';
  end if;

  if exists (
    select 1 from public.tours
    where booking_id = 'B-CASE'
      and (attended or show_code <> 'yes')
  ) then
    raise exception 'A lowercase yes was treated as attended';
  end if;

  if exists (
    select 1 from public.tours
    where booking_id = 'B-LATER'
      and (attended or show_code <> 'maybe-later')
  ) then
    raise exception 'A non-category SHOW value was changed';
  end if;

  if not exists (
    select 1 from public.tours
    where booking_id = 'B-NQ' and attended and assignment_hold is null
  ) or exists (
    select 1 from public.deals as deal
    join public.tours as tour on tour.id = deal.tour_id
    where tour.booking_id = 'B-NQ'
  ) then
    raise exception 'An attended non-buyer was not stored without a deal';
  end if;

  select count(distinct assignment.employee_id)
  into tour_count
  from public.tour_assignments as assignment
  join public.tours as tour on tour.id = assignment.tour_id
  join public.deals as deal on deal.tour_id = tour.id
  where tour.booking_id = 'B-FOUR';
  if tour_count <> 4 then
    raise exception 'A four-rep deal was not stored';
  end if;

  select client_given_name into stored_name
  from public.tours
  where source_spreadsheet_id = 'fixture-spreadsheet'
    and booking_id = 'B-YES';
  if stored_name <> 'Jamie Moved' then
    raise exception 'Another sheet overwrote the original client';
  end if;
end;
$$;

insert into auth.users (id)
values ('99999999-9999-4999-8999-999999999999');

insert into public.employees (employee_id)
values ('FIX-WEST');

insert into public.employee_private (employee_id, auth_user_id, given_name, family_name)
select employee.id, '99999999-9999-4999-8999-999999999999'::uuid, 'Wes', 'West'
from public.employees as employee
where employee.employee_id = 'FIX-WEST';

insert into public.employee_roles (employee_id, role)
select employee.id, 'team_lead'::public.employee_role
from public.employees as employee
where employee.employee_id = 'FIX-WEST';

insert into public.teams (name)
values ('West Road');

insert into public.team_memberships (team_id, employee_id)
select team.id, employee.id
from public.teams as team
join public.employees as employee
  on employee.employee_id in ('FIX-ADA', 'FIX-WEST')
where team.name = 'West Road'
   or (team.name = 'South Road' and employee.employee_id = 'FIX-ADA');

create temp table import_retain as
select import.booking_id, import.outcome
from public.apply_tour_import(jsonb_build_object(
  'spreadsheetId', 'fixture-spreadsheet',
  'sheetId', 501,
  'tabTitle', 'Fixture Show Renamed',
  'records', jsonb_build_array(
    pg_temp.tour_record(40, 'B-YES', 'YES', 'Ada Lane', '$1,200.00', 'Jamie Moved', 'jamie.guest@example.com', 'CXL')
  )
)) as import;

create temp table import_multi as
select import.booking_id, import.outcome
from public.apply_tour_import(jsonb_build_object(
  'spreadsheetId', 'fixture-spreadsheet',
  'sheetId', 501,
  'tabTitle', 'Fixture Show Renamed',
  'records', jsonb_build_array(
    pg_temp.tour_record(42, 'B-MULTI', 'YES', 'Ada Lane', '40', 'Multi', 'multi.guest@example.com')
  )
)) as import;

do $$
declare
  road text;
  hold text;
begin
  select string_agg(team.name, ', ' order by team.name)
  into road
  from public.tour_road_teams as stored
  join public.teams as team on team.id = stored.team_id
  join public.tours as tour on tour.id = stored.tour_id
  where tour.booking_id = 'B-YES'
    and tour.source_sheet_id = 501;

  if road <> 'North Road' then
    raise exception 'Retained road team changed to %', road;
  end if;

  select tour.assignment_hold
  into hold
  from public.tours as tour
  where tour.booking_id = 'B-MULTI';

  if hold <> 'ambiguous_road_team' or exists (
    select 1
    from public.tour_road_teams as stored
    join public.tours as tour on tour.id = stored.tour_id
    where tour.booking_id = 'B-MULTI'
  ) then
    raise exception 'A rep on several road teams established a tour team';
  end if;
end;
$$;

create function pg_temp.deals_for(auth_id text, list_name text)
returns table (
  booking_id text,
  client_given_name text,
  client_email text,
  show_code text,
  sale_price text,
  confirmed_status text,
  appointment_conf_cxl text,
  call_center_team text,
  road_teams text,
  assignee_ids text,
  assignee_names text
)
language plpgsql
as $$
begin
  perform set_config('request.jwt.claim.sub', auth_id, true);
  set local role authenticated;
  if list_name = 'my' then
    return query
    select
      deal.booking_id,
      deal.client_given_name,
      deal.client_email,
      deal.show_code,
      deal.sale_price,
      deal.confirmed_status,
      deal.appointment_conf_cxl,
      deal.call_center_team,
      deal.road_teams,
      deal.assignee_ids,
      deal.assignee_names
    from public.my_deals() as deal;
  elsif list_name = 'team' then
    return query
    select
      deal.booking_id,
      deal.client_given_name,
      deal.client_email,
      deal.show_code,
      deal.sale_price,
      deal.confirmed_status,
      deal.appointment_conf_cxl,
      deal.call_center_team,
      deal.road_teams,
      deal.assignee_ids,
      deal.assignee_names
    from public.team_deals() as deal;
  elsif list_name = 'all' then
    return query
    select
      deal.booking_id,
      deal.client_given_name,
      deal.client_email,
      deal.show_code,
      deal.sale_price,
      deal.confirmed_status,
      deal.appointment_conf_cxl,
      deal.call_center_team,
      deal.road_teams,
      deal.assignee_ids,
      deal.assignee_names
    from public.all_deals() as deal;
  else
    raise exception 'Unknown deal list %', list_name;
  end if;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
exception
  when others then
    reset role;
    perform set_config('request.jwt.claim.sub', '', true);
    raise;
end;
$$;

do $$
declare
  ids text[];
begin
  select coalesce(array_agg(deal.booking_id order by deal.booking_id), '{}')
  into ids
  from pg_temp.deals_for('11111111-1111-4111-8111-111111111111', 'my') as deal;
  if ids <> array['B-CASE', 'B-DUPID', 'B-LATER', 'B-MULTI', 'B-SPLIT', 'B-YES'] then
    raise exception 'Ada deals %', ids;
  end if;

  if exists (
    select 1
    from pg_temp.deals_for('11111111-1111-4111-8111-111111111111', 'my') as deal
    where deal.client_email = 'riley.guest@example.com'
      or deal.assignee_names is not null
  ) then
    raise exception 'Ada saw another client or a legal name';
  end if;

  if not exists (
    select 1
    from pg_temp.deals_for('11111111-1111-4111-8111-111111111111', 'my') as deal
    where deal.booking_id = 'B-YES'
      and deal.client_given_name = 'Jamie Moved'
      and deal.client_email = 'jamie.guest@example.com'
      and deal.call_center_team = 'Phone West'
      and deal.road_teams = 'North Road'
      and deal.appointment_conf_cxl = 'CXL'
      and deal.confirmed_status = 'canceled'
      and deal.sale_price = '1200.00'
      and deal.assignee_ids = 'FIX-ADA'
  ) then
    raise exception 'Ada did not see her own client details';
  end if;

  select coalesce(array_agg(deal.booking_id order by deal.booking_id), '{}')
  into ids
  from pg_temp.deals_for('22222222-2222-4222-8222-222222222222', 'my') as deal;
  if ids <> array['B-NEW', 'B-POP', 'B-SPLIT', 'B-YES'] then
    raise exception 'Ben deals %', ids;
  end if;

  if exists (
    select 1
    from pg_temp.deals_for('22222222-2222-4222-8222-222222222222', 'my') as deal
    where deal.client_email = 'jamie.guest@example.com'
  ) then
    raise exception 'Ben saw Ada’s client';
  end if;

  select coalesce(array_agg(deal.booking_id order by deal.booking_id), '{}')
  into ids
  from pg_temp.deals_for('33333333-3333-4333-8333-333333333333', 'team') as deal;
  if ids <> array['B-CASE', 'B-DUPID', 'B-LATER', 'B-SPLIT', 'B-YES'] then
    raise exception 'North team deals %', ids;
  end if;

  if exists (
    select 1
    from pg_temp.deals_for('33333333-3333-4333-8333-333333333333', 'team') as deal
    where deal.client_email in ('riley.guest@example.com', 'new.guest@example.com', 'other.sheet@example.com')
  ) then
    raise exception 'North lead saw another road team';
  end if;

  select coalesce(array_agg(deal.booking_id order by deal.booking_id), '{}')
  into ids
  from pg_temp.deals_for('44444444-4444-4444-8444-444444444444', 'team') as deal;
  if ids <> array['B-NEW', 'B-POP', 'B-SPLIT', 'B-YES'] then
    raise exception 'South team deals %', ids;
  end if;

  if exists (
    select 1
    from pg_temp.deals_for('44444444-4444-4444-8444-444444444444', 'team') as deal
    where deal.client_email = 'jamie.guest@example.com'
  ) then
    raise exception 'South lead saw the north client';
  end if;

  if exists (
    select 1
    from pg_temp.deals_for('88888888-8888-4888-8888-888888888888', 'team') as deal
  ) then
    raise exception 'Call-center text granted road-team access';
  end if;

  if exists (
    select 1
    from pg_temp.deals_for('99999999-9999-4999-8999-999999999999', 'team') as deal
  ) or exists (
    select 1
    from pg_temp.deals_for('33333333-3333-4333-8333-333333333333', 'team') as deal
    where deal.client_email = 'multi.guest@example.com'
  ) or exists (
    select 1
    from pg_temp.deals_for('44444444-4444-4444-8444-444444444444', 'team') as deal
    where deal.client_email in ('jamie.guest@example.com', 'multi.guest@example.com')
  ) then
    raise exception 'An extra road-team membership broadened team-lead access';
  end if;

  select coalesce(array_agg(deal.client_email order by deal.client_email), '{}')
  into ids
  from pg_temp.deals_for('55555555-5555-4555-8555-555555555555', 'all') as deal;
  if ids <> array[
    'case.guest@example.com',
    'dup.guest@example.com',
    'four.guest@example.com',
    'jamie.guest@example.com',
    'later.guest@example.com',
    'multi.guest@example.com',
    'new.guest@example.com',
    'other.sheet@example.com',
    'riley.guest@example.com',
    'sky.guest@example.com'
  ] then
    raise exception 'Admin deal emails %', ids;
  end if;

  if exists (
    select 1
    from pg_temp.deals_for('55555555-5555-4555-8555-555555555555', 'all') as deal
    where deal.assignee_names is null
      or deal.assignee_names = ''
  ) then
    raise exception 'Admin deal list hid assignee names';
  end if;

  if not exists (
    select 1
    from pg_temp.deals_for('55555555-5555-4555-8555-555555555555', 'all') as deal
    where deal.client_email = 'jamie.guest@example.com'
      and deal.assignee_names = 'FIX-ADA Ada Lane'
  ) then
    raise exception 'Admin did not see the assignee legal name';
  end if;

  if exists (select 1 from pg_temp.deals_for('55555555-5555-4555-8555-555555555555', 'my') as deal)
    or exists (select 1 from pg_temp.deals_for('11111111-1111-4111-8111-111111111111', 'all') as deal)
    or exists (select 1 from pg_temp.deals_for('11111111-1111-4111-8111-111111111111', 'team') as deal)
    or exists (select 1 from pg_temp.deals_for('66666666-6666-4666-8666-666666666666', 'all') as deal)
    or exists (select 1 from pg_temp.deals_for('77777777-7777-4777-8777-777777777777', 'all') as deal)
    or exists (select 1 from pg_temp.deals_for('', 'my') as deal) then
    raise exception 'An unauthorized session received deals';
  end if;

  if (
    select deal.road_teams
    from pg_temp.deals_for('55555555-5555-4555-8555-555555555555', 'all') as deal
    where deal.client_email = 'sky.guest@example.com'
  ) <> 'North Road, South Road' then
    raise exception 'Split deal did not keep both road teams';
  end if;
end;
$$;

do $$
begin
  set local role authenticated;
  begin
    perform 1 from public.tours;
    raise exception 'authenticated read tours';
  exception
    when insufficient_privilege then
      null;
  end;
  begin
    perform public.apply_tour_import('{}'::jsonb);
    raise exception 'authenticated imported tours';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;
end;
$$;

do $$
declare
  show_id uuid;
begin
  select show.id
  into show_id
  from public.shows as show
  where show.source_sheet_id = 501;

  insert into public.tours (
    show_id,
    source_spreadsheet_id,
    source_sheet_id,
    booking_id,
    source_row,
    show_code,
    attended
  )
  values (show_id, 'fixture-spreadsheet', 501, 'B-BARE', 1, 'YES', true);

  set constraints all immediate;
  raise exception 'An attended tour without reps was accepted';
exception
  when check_violation then
    null;
end;
$$;

do $$
begin
  insert into public.tour_assignments (tour_id, position, source_name, resolution)
  select tour.id, 2, 'Pat Unknown', 'missing'
  from public.tours as tour
  where tour.booking_id = 'B-YES'
    and tour.source_sheet_id = 501;

  set constraints all immediate;
  raise exception 'An unresolved token was stored on an attended tour';
exception
  when check_violation then
    null;
end;
$$;

do $$
begin
  insert into public.deals (tour_id, sale_price)
  select tour.id, 10
  from public.tours as tour
  where tour.booking_id = 'B-FIVE';
  raise exception 'A five-rep deal was accepted';
exception
  when check_violation then
    null;
end;
$$;

do $$
begin
  if exists (select 1 from public.tours where booking_id = 'B-MISS') then
    raise exception 'A missing mapping became an active tour';
  end if;
end;
$$;

do $$
begin
  delete from public.tour_assignments as assignment
  using public.tours as tour
  where tour.id = assignment.tour_id
    and tour.booking_id = 'B-YES'
    and tour.source_sheet_id = 501;
  set constraints all immediate;
  raise exception 'Deal assignments were removed';
exception
  when check_violation then
    null;
end;
$$;

set constraints all immediate;

rollback;
