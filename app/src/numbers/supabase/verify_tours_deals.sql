-- Synthetic checks for tours, assignments, deals, deal reads, notes, and deal status.
-- Run after 20261128120000_tours_and_deals.sql on a local database.
-- The script rolls back. It does not keep fixtures.
-- Tour and deal totals count only this script's fixture spreadsheets.
-- Tours, deals, and notes already stored stay in place when it rolls back.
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

  if executable <> array[
    'add_deal_note',
    'all_deals',
    'confirmed_report_road_teams',
    'current_employee',
    'deal_commission_review',
    'deal_notes',
    'employee_directory',
    'manifest_potential_review',
    'my_deals',
    'my_potential_commission',
    'note_deals',
    'numbers_can',
    'set_deal_pay_inputs',
    'set_deal_status',
    'team_deals'
  ]::text[] then
    raise exception 'Unexpected authenticated functions: %', executable;
  end if;

  if has_function_privilege('anon', 'public.my_deals()', 'execute')
    or has_function_privilege('anon', 'public.set_deal_status(uuid, text)', 'execute') then
    raise exception 'anon can execute a deal function';
  end if;

  if has_function_privilege('authenticated', 'public.apply_tour_import(jsonb)', 'execute') then
    raise exception 'authenticated can execute apply_tour_import';
  end if;

  if not has_function_privilege('service_role', 'public.apply_tour_import(jsonb)', 'execute') then
    raise exception 'service_role cannot execute apply_tour_import';
  end if;

  if has_function_privilege(
    'authenticated',
    'public.set_manifest_pay_inputs(text, bigint, text, text, text, text, numeric, integer, integer, boolean, boolean, boolean)',
    'execute'
  ) then
    raise exception 'authenticated can store manifest pay inputs';
  end if;

  if not has_function_privilege(
    'service_role',
    'public.set_manifest_pay_inputs(text, bigint, text, text, text, text, numeric, integer, integer, boolean, boolean, boolean)',
    'execute'
  ) then
    raise exception 'service_role cannot store manifest pay inputs';
  end if;

  if has_function_privilege('authenticated', 'public.import_verified_manifest_deals(jsonb)', 'execute')
    or has_function_privilege('anon', 'public.import_verified_manifest_deals(jsonb)', 'execute') then
    raise exception 'A browser role can import manifest deals';
  end if;

  if not has_function_privilege('service_role', 'public.import_verified_manifest_deals(jsonb)', 'execute') then
    raise exception 'service_role cannot import manifest deals';
  end if;

  if has_table_privilege('authenticated', 'public.tours', 'select')
    or has_table_privilege('authenticated', 'public.deals', 'insert')
    or has_table_privilege('authenticated', 'public.deals', 'update')
    or has_table_privilege('authenticated', 'public.tour_overrides', 'select')
    or has_table_privilege('authenticated', 'public.tour_source_flags', 'select')
    or has_table_privilege('authenticated', 'public.tour_road_teams', 'select')
    or has_table_privilege('authenticated', 'public.deal_notes', 'select')
    or has_table_privilege('authenticated', 'public.deal_notes', 'insert')
    or has_table_privilege('authenticated', 'public.deal_notes', 'update')
    or has_table_privilege('authenticated', 'public.deal_notes', 'delete')
    or has_table_privilege('authenticated', 'public.deal_deeds', 'select')
    or has_table_privilege('authenticated', 'public.deal_deeds', 'insert')
    or has_table_privilege('authenticated', 'public.deal_pay_inputs', 'select')
    or has_table_privilege('authenticated', 'public.deal_pay_inputs', 'update')
    or has_table_privilege('authenticated', 'public.manifest_pay_deals', 'select')
    or has_table_privilege('authenticated', 'public.manifest_pay_deeds', 'insert')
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
        'tour_road_teams',
        'deal_notes',
        'deal_deeds',
        'deal_pay_inputs',
        'manifest_pay_deals',
        'manifest_pay_deeds'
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
        'tour_road_teams',
        'deal_notes',
        'deal_deeds',
        'deal_pay_inputs',
        'manifest_pay_deals',
        'manifest_pay_deeds'
      )
      and c.relrowsecurity
      and c.relforcerowsecurity
  ) <> 12 then
    raise exception 'Deal tables are not fully locked';
  end if;

  if pg_get_function_identity_arguments('public.my_deals()'::regprocedure) <> ''
    or pg_get_function_identity_arguments('public.team_deals()'::regprocedure) <> ''
    or pg_get_function_identity_arguments('public.all_deals()'::regprocedure) <> ''
    or pg_get_function_identity_arguments('public.set_deal_status(uuid, text)'::regprocedure)
      <> 'target_deal uuid, next_status text'
    or pg_get_function_identity_arguments('public.my_potential_commission()'::regprocedure) <> ''
    or pg_get_function_identity_arguments('public.deal_commission_review()'::regprocedure) <> ''
    or pg_get_function_identity_arguments(
      'public.set_deal_pay_inputs(uuid, integer, integer, boolean, boolean, boolean)'::regprocedure
    ) <> 'target_deal uuid, paid_off_count integer, mortgaged_count integer, credit_card_preauthorization boolean, check_overnighted_before_friday boolean, rescission_cleared boolean'
    or pg_get_function_identity_arguments('public.manifest_potential_review()'::regprocedure) <> ''
    or pg_get_function_identity_arguments(
      'public.set_manifest_pay_inputs(text, bigint, text, text, text, text, numeric, integer, integer, boolean, boolean, boolean)'::regprocedure
    ) <> 'spreadsheet_id text, sheet_id bigint, show_name text, booking_id text, salesman_text text, show_code text, sale_price numeric, paid_off_count integer, mortgaged_count integer, credit_card_preauthorization boolean, check_overnighted_before_friday boolean, rescission_cleared boolean'
    then
    raise exception 'Deal functions accept an unexpected argument';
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

  select count(*) into tour_count
  from public.tours as tour
  where tour.source_spreadsheet_id in ('fixture-spreadsheet', 'fixture-other');
  if tour_count <> 13 then
    raise exception 'Expected 13 tours, found %', tour_count;
  end if;

  select count(*) into deal_count
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  where tour.source_spreadsheet_id in ('fixture-spreadsheet', 'fixture-other');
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
  where tour.source_spreadsheet_id = 'fixture-spreadsheet'
    and tour.booking_id = 'B-DUPID';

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
    or stored_status <> 'canceled'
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
    where source_spreadsheet_id in ('fixture-spreadsheet', 'fixture-other')
      and booking_id in ('B-MISS', 'B-AMB', 'B-REPEAT', 'B-EMPTY', 'B-ATTEND')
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
  support_client boolean;
  support_private boolean;
begin
  update public.tours as tour
  set
    location_text = 'Lobby',
    appointment_time = 'Wednesday 3PM',
    resort_name = 'Lake Resort',
    caller_name = 'Pat Caller',
    booking_date = '2026-11-01',
    source_notes = 'Ask for Jamie'
  where tour.booking_id = 'B-YES'
    and tour.source_sheet_id = 501;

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

  if (
    select count(*)
    from pg_temp.deals_for('55555555-5555-4555-8555-555555555555', 'all')
  ) <> (
    select count(*)
    from public.deals
  ) then
    raise exception 'Admin did not see every written deal';
  end if;

  select coalesce(array_agg(deal.client_email order by deal.client_email), '{}')
  into ids
  from pg_temp.deals_for('55555555-5555-4555-8555-555555555555', 'all') as deal
  where deal.booking_id in (
    'B-CASE',
    'B-DUPID',
    'B-FOUR',
    'B-LATER',
    'B-MULTI',
    'B-NEW',
    'B-POP',
    'B-SPLIT',
    'B-YES'
  );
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
    where deal.booking_id in (
      'B-CASE',
      'B-DUPID',
      'B-FOUR',
      'B-LATER',
      'B-MULTI',
      'B-NEW',
      'B-POP',
      'B-SPLIT',
      'B-YES'
    )
      and (
        deal.assignee_names is null
        or deal.assignee_names = ''
      )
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
    or exists (select 1 from pg_temp.deals_for('33333333-3333-4333-8333-333333333333', 'all') as deal)
    or exists (select 1 from pg_temp.deals_for('66666666-6666-4666-8666-666666666666', 'my') as deal)
    or exists (select 1 from pg_temp.deals_for('66666666-6666-4666-8666-666666666666', 'team') as deal)
    or exists (select 1 from pg_temp.deals_for('77777777-7777-4777-8777-777777777777', 'all') as deal)
    or exists (select 1 from pg_temp.deals_for('', 'my') as deal) then
    raise exception 'An unauthorized session received deals';
  end if;

  select coalesce(array_agg(deal.client_email order by deal.client_email), '{}')
  into ids
  from pg_temp.deals_for('66666666-6666-4666-8666-666666666666', 'all') as deal
  where deal.booking_id in (
    'B-CASE',
    'B-DUPID',
    'B-FOUR',
    'B-LATER',
    'B-MULTI',
    'B-NEW',
    'B-POP',
    'B-SPLIT',
    'B-YES'
  );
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
    raise exception 'Support deal emails %', ids;
  end if;

  perform set_config('request.jwt.claim.sub', '66666666-6666-4666-8666-666666666666', true);
  set local role authenticated;
  select exists (
    select 1
    from public.all_deals() as deal
    where deal.client_email = 'jamie.guest@example.com'
      and deal.client_given_name = 'Jamie Moved'
      and deal.client_family_name = 'Guest'
      and deal.client_cell = '555-0100'
      and deal.location_text = 'Lobby'
      and deal.appointment_time = 'Wednesday 3PM'
      and deal.resort_name = 'Lake Resort'
      and deal.caller_name = 'Pat Caller'
      and deal.booking_date = '2026-11-01'
      and deal.source_notes = 'Ask for Jamie'
      and deal.assignee_ids = 'FIX-ADA'
      and deal.assignee_names is null
      and deal.assignee_list = jsonb_build_array(jsonb_build_object('employee_id', 'FIX-ADA'))
  )
  into support_client;
  select exists (
    select 1
    from public.all_deals() as deal
    where deal.assignee_names is not null
      or exists (
        select 1
        from jsonb_array_elements(deal.assignee_list) as rep
        where rep ? 'source_name'
      )
  )
    or exists (select 1 from public.employee_directory())
  into support_private;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  if not support_client or support_private then
    raise exception 'Support client access was incomplete or exposed an employee name';
  end if;

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  set local role authenticated;
  if not exists (
    select 1
    from public.all_deals() as deal
    where deal.client_email = 'jamie.guest@example.com'
      and deal.location_text = 'Lobby'
      and deal.assignee_names = 'FIX-ADA Ada Lane'
      and deal.assignee_list = jsonb_build_array(
        jsonb_build_object('employee_id', 'FIX-ADA', 'source_name', 'Ada Lane')
      )
  ) then
    reset role;
    perform set_config('request.jwt.claim.sub', '', true);
    raise exception 'Admin did not see the stored client details and assignee legal name';
  end if;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);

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
declare
  north_id uuid;
  south_id uuid;
  yes_list jsonb;
  yes_text text;
  split_list jsonb;
  split_text text;
  multi_list jsonb;
  multi_text text;
  admin_split jsonb;
  is_definer boolean;
  config text[];
begin
  select routine.prosecdef, routine.proconfig
  into is_definer, config
  from pg_proc as routine
  join pg_namespace as namespace on namespace.oid = routine.pronamespace
  where namespace.nspname = 'public'
    and routine.proname = 'all_deals';

  if not is_definer
    or config is null
    or not (config @> array['search_path=""']::text[])
    or pg_get_function_identity_arguments('public.all_deals()'::regprocedure) <> ''
    or pg_get_function_result('public.all_deals()'::regprocedure) not like '%road_team_list jsonb%'
    or pg_get_function_result('public.all_deals()'::regprocedure) not like '%assignee_list jsonb%'
    or pg_get_function_result('public.all_deals()'::regprocedure) not like '%road_teams text%'
    or pg_get_function_result('public.my_deals()'::regprocedure) like '%road_team_list%'
    or pg_get_function_result('public.my_deals()'::regprocedure) like '%assignee_list%'
    or pg_get_function_result('public.team_deals()'::regprocedure) like '%road_team_list%'
    or pg_get_function_result('public.team_deals()'::regprocedure) like '%assignee_list%' then
    raise exception 'all_deals road team list changed the existing deal reads';
  end if;

  select id into north_id from public.teams where name = 'North Road';
  select id into south_id from public.teams where name = 'South Road';

  perform set_config('request.jwt.claim.sub', '66666666-6666-4666-8666-666666666666', true);
  set local role authenticated;
  select deal.road_team_list, deal.road_teams
  into yes_list, yes_text
  from public.all_deals() as deal
  where deal.client_email = 'jamie.guest@example.com';

  select deal.road_team_list, deal.road_teams
  into split_list, split_text
  from public.all_deals() as deal
  where deal.client_email = 'sky.guest@example.com';

  select deal.road_team_list, deal.road_teams
  into multi_list, multi_text
  from public.all_deals() as deal
  where deal.client_email = 'multi.guest@example.com';

  if exists (
    select 1
    from public.all_deals() as deal
    cross join lateral jsonb_array_elements(deal.road_team_list) as entry
    where (entry ? 'given_name')
      or (entry ? 'family_name')
      or (entry ? 'employee_id')
      or (entry ? 'client_email')
      or deal.assignee_names is not null
  ) then
    raise exception 'Road team ids exposed an employee name or client contact';
  end if;
  reset role;

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  set local role authenticated;
  select deal.road_team_list
  into admin_split
  from public.all_deals() as deal
  where deal.client_email = 'sky.guest@example.com';
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);

  if yes_text <> 'North Road'
    or yes_list <> jsonb_build_array(
      jsonb_build_object('team_id', north_id, 'team_name', 'North Road')
    )
    or split_text <> 'North Road, South Road'
    or split_list <> jsonb_build_array(
      jsonb_build_object('team_id', north_id, 'team_name', 'North Road'),
      jsonb_build_object('team_id', south_id, 'team_name', 'South Road')
    )
    or split_list <> admin_split
    or multi_text <> ''
    or multi_list <> '[]'::jsonb then
    raise exception 'Road team ids did not match the retained teams';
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

do $$
declare
  ada_deal uuid;
  ben_deal uuid;
  multi_deal uuid;
  ada_employee uuid;
  ben_employee uuid;
  deal_count integer;
  first_body text;
  first_created timestamptz;
  forged_created timestamptz;
  support_names integer;
  admin_name text;
begin
  if pg_get_function_identity_arguments('public.add_deal_note(uuid, text)'::regprocedure)
    <> 'target_deal uuid, note_body text'
    or pg_get_function_identity_arguments('public.deal_notes(uuid)'::regprocedure) <> 'target_deal uuid'
    or pg_get_function_identity_arguments('public.note_deals()'::regprocedure) <> '' then
    raise exception 'Deal note functions accept an unexpected argument';
  end if;

  if has_function_privilege('anon', 'public.add_deal_note(uuid, text)', 'execute')
    or has_function_privilege('authenticated', 'public.deal_note_allowed(uuid)', 'execute')
    or has_function_privilege('authenticated', 'public.protect_deal_note()', 'execute') then
    raise exception 'Deal note helpers are executable by a client';
  end if;

  if pg_get_functiondef('public.note_deals()'::regprocedure) like '%client_email%'
    or pg_get_functiondef('public.note_deals()'::regprocedure) like '%client_given_name%'
    or pg_get_functiondef('public.note_deals()'::regprocedure) like '%client_cell%'
    or pg_get_functiondef('public.deal_notes(uuid)'::regprocedure) like '%client_email%'
    or pg_get_functiondef('public.add_deal_note(uuid, text)'::regprocedure) like '%client_email%' then
    raise exception 'Note functions read client contact fields';
  end if;

  select deal.id
  into ada_deal
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  where tour.booking_id = 'B-YES'
    and tour.source_sheet_id = 501;

  select deal.id
  into ben_deal
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  where tour.booking_id = 'B-POP'
    and tour.source_sheet_id = 501;

  select deal.id
  into multi_deal
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  where tour.booking_id = 'B-MULTI';

  select id into ada_employee from public.employees where employee_id = 'FIX-ADA';
  select id into ben_employee from public.employees where employee_id = 'FIX-BEN';
  select count(*) into deal_count from public.deals;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  perform public.add_deal_note(ada_deal, '  Ada first note  ');
  perform public.add_deal_note(multi_deal, 'Ada multi note');
  reset role;

  select note.body, note.created_at
  into first_body, first_created
  from public.deal_notes as note
  where note.deal_id = ada_deal
  order by note.created_at, note.id
  limit 1;

  if first_body <> 'Ada first note' then
    raise exception 'The stored note was not trimmed text';
  end if;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  perform public.add_deal_note(ada_deal, 'Ada correction');
  reset role;

  select note.body, note.created_at
  into first_body, first_created
  from public.deal_notes as note
  where note.deal_id = ada_deal
  order by note.created_at, note.id
  limit 1;

  if first_body <> 'Ada first note' or (select count(*) from public.deal_notes where deal_id = ada_deal) <> 2 then
    raise exception 'A later note changed the original entry';
  end if;

  perform set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
  set local role authenticated;
  begin
    perform public.deal_notes(ada_deal);
    raise exception 'Ben read Ada notes';
  exception
    when insufficient_privilege then
      null;
  end;
  begin
    perform public.add_deal_note(ada_deal, 'Ben should not write');
    raise exception 'Ben wrote on Ada deal';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;

  perform set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);
  set local role authenticated;
  perform public.add_deal_note(ada_deal, 'North team note');
  begin
    perform public.add_deal_note(multi_deal, 'North should not write');
    raise exception 'North wrote on an unteamed deal';
  exception
    when insufficient_privilege then
      null;
  end;
  if exists (
    select 1
    from public.note_deals() as listed
    where listed.deal_id = multi_deal
  ) then
    raise exception 'North received the ambiguous-team deal';
  end if;
  reset role;

  perform set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444444', true);
  set local role authenticated;
  begin
    perform public.deal_notes(ada_deal);
    raise exception 'South read the North tour notes';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;

  perform set_config('request.jwt.claim.sub', '66666666-6666-4666-8666-666666666666', true);
  set local role authenticated;
  perform public.add_deal_note(ben_deal, 'Support note');
  select count(*)
  into support_names
  from public.deal_notes(ada_deal) as note
  where note.author_name is not null;
  if support_names <> 0
    or not exists (
      select 1
      from public.deal_notes(ada_deal) as note
      where note.author_employee_id = 'FIX-ADA'
        and note.note_text = 'Ada first note'
    )
    or (select count(*) from public.note_deals()) <> deal_count
    or exists (select 1 from public.my_deals())
    or exists (select 1 from public.team_deals())
    or (select count(*) from public.all_deals()) <> deal_count
    or exists (
      select 1
      from public.all_deals() as deal
      where deal.assignee_names is not null
    )
    or exists (
      select 1
      from public.all_deals() as deal
      where deal.booking_id in (
        'B-CASE',
        'B-DUPID',
        'B-FOUR',
        'B-LATER',
        'B-MULTI',
        'B-NEW',
        'B-POP',
        'B-SPLIT',
        'B-YES'
      )
        and (
          btrim(deal.client_email) = ''
          or btrim(deal.client_cell) = ''
        )
    )
    or exists (select 1 from public.employee_directory()) then
    raise exception 'Support note access exposed employee names or hid client deals';
  end if;
  begin
    insert into public.employee_roles (employee_id, role)
    select employee.id, 'admin'::public.employee_role
    from public.employees as employee
    where employee.employee_id = 'FIX-SUPPORT';
    raise exception 'Support assigned a role';
  exception
    when insufficient_privilege then
      null;
  end;
  begin
    update public.deals
    set confirmed_status = 'paid_in_full'
    where id = ben_deal;
    raise exception 'Support changed deal status';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  set local role authenticated;
  select note.author_name
  into admin_name
  from public.deal_notes(ada_deal) as note
  where note.note_text = 'Ada first note';
  if admin_name <> 'FIX-ADA Ada Lane' then
    raise exception 'Admin did not receive the author legal name';
  end if;
  reset role;

  perform set_config('request.jwt.claim.sub', '77777777-7777-4777-8777-777777777777', true);
  set local role authenticated;
  begin
    perform public.deal_notes(ada_deal);
    raise exception 'Final approver read notes';
  exception
    when insufficient_privilege then
      null;
  end;
  begin
    perform public.add_deal_note(ada_deal, 'Final should not write');
    raise exception 'Final approver wrote a note';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;

  perform set_config('request.jwt.claim.sub', '', true);
  set local role authenticated;
  begin
    perform public.add_deal_note(ada_deal, 'Signed out');
    raise exception 'Signed-out session wrote a note';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  begin
    perform public.add_deal_note(ada_deal, '   ');
    raise exception 'A blank note was stored';
  exception
    when data_exception then
      null;
  end;
  reset role;

  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    update public.deal_notes
    set body = 'changed'
    where deal_id = ada_deal;
    raise exception 'A note was edited';
  exception
    when insufficient_privilege then
      null;
  end;

  reset role;
  create policy deal_notes_client_probe
    on public.deal_notes
    for all
    to authenticated
    using (true)
    with check (true);
  grant select, insert, update, delete on table public.deal_notes to authenticated;
  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  begin
    insert into public.deal_notes (deal_id, body, author_employee_id, created_at)
    values (ada_deal, 'forged author', ben_employee, timestamptz '2000-01-01');
    raise exception 'A forged author was stored';
  exception
    when insufficient_privilege then
      null;
  end;
  insert into public.deal_notes (deal_id, body, author_employee_id, created_at)
  values (ada_deal, 'forged time', ada_employee, timestamptz '2000-01-01')
  returning created_at into forged_created;
  if forged_created < timestamptz '2026-01-01' then
    raise exception 'A client timestamp was stored';
  end if;
  begin
    update public.deal_notes
    set body = 'changed by client'
    where body = 'forged time';
    raise exception 'A granted client edited a note';
  exception
    when insufficient_privilege then
      null;
  end;
  begin
    delete from public.deal_notes
    where body = 'forged time';
    raise exception 'A signed-in client deleted a note';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;
  drop policy deal_notes_client_probe on public.deal_notes;
  revoke select, insert, update, delete on table public.deal_notes from authenticated;

  perform set_config('request.jwt.claim.sub', '', true);
  delete from public.deal_notes
  where body = 'forged time';
  if exists (select 1 from public.deal_notes where body = 'forged time') then
    raise exception 'The database owner could not remove a note while signed out';
  end if;

  begin
    delete from public.deals
    where id = ada_deal;
    if exists (select 1 from public.deal_notes where deal_id = ada_deal) then
      raise exception 'Removing a deal left its notes behind';
    end if;
    raise exception 'roll back deal removal';
  exception
    when others then
      if sqlerrm <> 'roll back deal removal' then
        raise;
      end if;
  end;

  if not exists (
    select 1
    from public.deal_notes
    where deal_id = ada_deal
      and body = 'Ada first note'
  ) then
    raise exception 'The note probe removed the original note';
  end if;
end;
$$;

do $$
declare
  pop_deal uuid;
  new_deal uuid;
  four_deal uuid;
  later_deal uuid;
  case_deal uuid;
  yes_deal uuid;
  pop_price numeric;
  new_price numeric;
  pop_created timestamptz;
  note_count integer;
  override_count integer;
  stored text;
  ids text[];
  admin_roles text[];
  visible_count integer;
begin
  if not exists (
    select 1
    from pg_proc as routine
    join pg_namespace as namespace on namespace.oid = routine.pronamespace
    where namespace.nspname = 'public'
      and routine.proname = 'set_deal_status'
      and routine.prosecdef
  ) then
    raise exception 'set_deal_status is not security definer';
  end if;

  if pg_get_functiondef('public.set_deal_status(uuid, text)'::regprocedure) ilike '%approver%'
    or pg_get_functiondef('public.set_deal_status(uuid, text)'::regprocedure) ilike '%created_at%' then
    raise exception 'Deal status function accepts an approver or a timestamp';
  end if;

  select deal.id, deal.sale_price, deal.created_at
  into pop_deal, pop_price, pop_created
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  where tour.booking_id = 'B-POP';

  select deal.id, deal.sale_price
  into new_deal, new_price
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  where tour.booking_id = 'B-NEW';

  select deal.id into four_deal
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  where tour.booking_id = 'B-FOUR';

  select deal.id into later_deal
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  where tour.booking_id = 'B-LATER';

  select deal.id into case_deal
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  where tour.booking_id = 'B-CASE';

  select deal.id into yes_deal
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  where tour.booking_id = 'B-YES'
    and tour.source_sheet_id = 501;

  select count(*) into note_count from public.deal_notes;
  select count(*) into override_count from public.tour_overrides;

  if (select confirmed_status::text from public.deals where id = pop_deal) <> 'canceled'
    or (select confirmed_status::text from public.deals where id = new_deal) <> 'canceled'
    or note_count < 1
    or override_count <> 1 then
    raise exception 'Status fixtures were not canceled written deals';
  end if;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  begin
    perform public.set_deal_status(pop_deal, 'paid_in_full');
    raise exception 'A rep changed a deal';
  exception
    when insufficient_privilege then
      null;
  end;
  begin
    update public.deals set confirmed_status = 'paid_in_full' where id = pop_deal;
    raise exception 'A rep updated deals directly';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;

  perform set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);
  set local role authenticated;
  begin
    perform public.set_deal_status(pop_deal, 'canceled');
    raise exception 'A team lead changed a deal';
  exception
    when insufficient_privilege then
      null;
  end;
  begin
    update public.deals set confirmed_status = 'canceled' where id = pop_deal;
    raise exception 'A team lead updated deals directly';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;

  perform set_config('request.jwt.claim.sub', '77777777-7777-4777-8777-777777777777', true);
  set local role authenticated;
  begin
    perform public.set_deal_status(pop_deal, 'canceled');
    raise exception 'A final approver changed a deal';
  exception
    when insufficient_privilege then
      null;
  end;
  begin
    update public.deals set confirmed_status = 'canceled' where id = pop_deal;
    raise exception 'A final approver updated deals directly';
  exception
    when insufficient_privilege then
      null;
  end;
  if exists (select 1 from public.all_deals())
    or exists (select 1 from public.my_deals())
    or exists (select 1 from public.team_deals()) then
    raise exception 'A final approver received deal rows';
  end if;
  reset role;

  perform set_config('request.jwt.claim.sub', '', true);
  set local role authenticated;
  begin
    perform public.set_deal_status(pop_deal, 'canceled');
    raise exception 'A signed-out session changed a deal';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  set local role authenticated;
  begin
    update public.deals set confirmed_status = 'paid_in_full' where id = later_deal;
    raise exception 'An admin updated deals directly';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;

  perform set_config('request.jwt.claim.sub', '66666666-6666-4666-8666-666666666666', true);
  set local role authenticated;
  begin
    update public.deals set confirmed_status = 'paid_in_full' where id = pop_deal;
    raise exception 'Support updated deals directly';
  exception
    when insufficient_privilege then
      null;
  end;
  begin
    perform public.set_deal_status(pop_deal, 'collected');
    raise exception 'An unknown status was stored';
  exception
    when data_exception then
      null;
  end;
  begin
    perform public.set_deal_status(pop_deal, ' paid_in_full ');
    raise exception 'A padded status was stored';
  exception
    when data_exception then
      null;
  end;
  begin
    perform public.set_deal_status('00000000-0000-4000-8000-000000000000', 'canceled');
    raise exception 'A missing deal was changed';
  exception
    when insufficient_privilege then
      null;
  end;
  begin
    perform public.set_deal_status(pop_deal, 'pending');
    raise exception 'Pending was stored';
  exception
    when data_exception then
      null;
  end;
  select changed.confirmed_status
  into stored
  from public.set_deal_status(pop_deal, 'paid_in_full') as changed;
  if stored <> 'paid_in_full' then
    raise exception 'Support did not store Paid in Full';
  end if;
  select changed.confirmed_status
  into stored
  from public.set_deal_status(new_deal, 'canceled') as changed;
  if stored <> 'canceled' then
    raise exception 'Support did not store Canceled';
  end if;
  select changed.confirmed_status
  into stored
  from public.set_deal_status(case_deal, 'canceled') as changed;
  if stored <> 'canceled' then
    raise exception 'Support could not store Canceled';
  end if;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);

  if (select confirmed_status::text from public.deals where id = pop_deal) <> 'paid_in_full'
    or (select confirmed_status::text from public.deals where id = new_deal) <> 'canceled'
    or (select confirmed_status::text from public.deals where id = case_deal) <> 'canceled'
    or (select sale_price from public.deals where id = pop_deal) <> pop_price
    or (select sale_price from public.deals where id = new_deal) <> new_price
    or (select created_at from public.deals where id = pop_deal) <> pop_created
    or (select count(*) from public.deal_notes) <> note_count
    or (select count(*) from public.tour_overrides) <> override_count
    or (select confirmed_status::text from public.deals where id = yes_deal) <> 'canceled'
    or exists (
      select 1
      from pg_class as relation
      join pg_namespace as namespace on namespace.oid = relation.relnamespace
      where namespace.nspname = 'public'
        and relation.relname ilike '%approval%'
    )
    or not exists (
      select 1
      from public.deal_notes
      where deal_id = yes_deal
        and body = 'Ada first note'
    ) then
    raise exception 'A deal change wrote an approval record or another field';
  end if;

  select coalesce(array_agg(deal.booking_id order by deal.booking_id), '{}')
  into ids
  from pg_temp.deals_for('11111111-1111-4111-8111-111111111111', 'my') as deal;
  if ids <> array['B-CASE', 'B-DUPID', 'B-LATER', 'B-MULTI', 'B-SPLIT', 'B-YES']
    or exists (
      select 1
      from pg_temp.deals_for('11111111-1111-4111-8111-111111111111', 'my') as deal
      where deal.booking_id in ('B-POP', 'B-NEW', 'B-FOUR')
        or deal.assignee_names is not null
    )
    or not exists (
      select 1
      from pg_temp.deals_for('11111111-1111-4111-8111-111111111111', 'my') as deal
      where deal.booking_id = 'B-YES'
        and deal.confirmed_status = 'canceled'
        and deal.client_email = 'jamie.guest@example.com'
    ) then
    raise exception 'A rep saw a deal outside the existing assignment';
  end if;

  if not exists (
    select 1
    from pg_temp.deals_for('22222222-2222-4222-8222-222222222222', 'my') as deal
    where deal.booking_id = 'B-POP'
      and deal.confirmed_status = 'paid_in_full'
      and deal.assignee_names is null
  ) or not exists (
    select 1
    from pg_temp.deals_for('22222222-2222-4222-8222-222222222222', 'my') as deal
    where deal.booking_id = 'B-NEW'
      and deal.confirmed_status = 'canceled'
  ) then
    raise exception 'A rep did not see the stored status on an assigned deal';
  end if;

  select coalesce(array_agg(deal.booking_id order by deal.booking_id), '{}')
  into ids
  from pg_temp.deals_for('33333333-3333-4333-8333-333333333333', 'team') as deal;
  if ids <> array['B-CASE', 'B-DUPID', 'B-LATER', 'B-SPLIT', 'B-YES'] then
    raise exception 'A team lead saw a deal outside the retained road team';
  end if;

  if not exists (
    select 1
    from pg_temp.deals_for('44444444-4444-4444-8444-444444444444', 'team') as deal
    where deal.booking_id = 'B-POP'
      and deal.confirmed_status = 'paid_in_full'
  ) or exists (
    select 1
    from pg_temp.deals_for('44444444-4444-4444-8444-444444444444', 'team') as deal
    where deal.client_email = 'jamie.guest@example.com'
  ) then
    raise exception 'The retained road team did not keep its deal boundary';
  end if;

  perform set_config('request.jwt.claim.sub', '66666666-6666-4666-8666-666666666666', true);
  set local role authenticated;
  if exists (
      select 1
      from public.all_deals() as deal
      where deal.assignee_names is not null
    )
    or exists (select 1 from public.my_deals())
    or exists (select 1 from public.team_deals())
    or exists (select 1 from public.employee_directory())
    or not exists (
      select 1
      from public.all_deals() as deal
      where deal.booking_id = 'B-POP'
        and deal.confirmed_status = 'paid_in_full'
        and deal.client_cell <> ''
        and deal.assignee_ids <> ''
    )
    or not exists (
      select 1
      from public.all_deals() as deal
      where deal.booking_id = 'B-NEW'
        and deal.confirmed_status = 'canceled'
        and deal.client_email <> ''
    ) then
    raise exception 'Support status access changed client or employee privacy';
  end if;
  reset role;

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  set local role authenticated;
  select changed.confirmed_status
  into stored
  from public.set_deal_status(later_deal, 'paid_in_full') as changed;
  if stored <> 'paid_in_full'
    or not exists (
      select 1
      from public.all_deals() as deal
      where deal.booking_id = 'B-YES'
        and deal.assignee_names = 'FIX-ADA Ada Lane'
        and deal.location_text = 'Lobby'
    ) then
    raise exception 'Admin could not change a deal or lost assignee names';
  end if;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);

  select coalesce(array_agg(role_row.role::text order by role_row.role::text), '{}')
  into admin_roles
  from public.employee_roles as role_row
  join public.employees as employee on employee.id = role_row.employee_id
  where employee.employee_id = 'FIX-ADMIN';
  if admin_roles <> array['admin'] then
    raise exception 'Changing a deal granted final approval';
  end if;

  insert into public.employee_roles (employee_id, role)
  select employee.id, 'support'::public.employee_role
  from public.employees as employee
  where employee.employee_id = 'FIX-ADA';

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  select changed.confirmed_status
  into stored
  from public.set_deal_status(four_deal, 'canceled') as changed;
  if stored <> 'canceled' then
    raise exception 'Support who also holds rep could not change a deal';
  end if;
  select count(*) into visible_count from public.all_deals();
  if exists (
    select 1
    from public.all_deals() as deal
    where deal.road_team_list is null
  ) or visible_count = 0 then
    raise exception 'Support who also holds rep lost road team ids';
  end if;
  begin
    update public.deals set confirmed_status = 'paid_in_full' where id = four_deal;
    raise exception 'A combined role updated deals directly';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;
  if visible_count <> (select count(*) from public.deals) then
    raise exception 'Support who also holds rep lost all-deals access';
  end if;
  perform set_config('request.jwt.claim.sub', '', true);

  select coalesce(array_agg(deal.booking_id order by deal.booking_id), '{}')
  into ids
  from pg_temp.deals_for('11111111-1111-4111-8111-111111111111', 'my') as deal;
  if ids <> array['B-CASE', 'B-DUPID', 'B-LATER', 'B-MULTI', 'B-SPLIT', 'B-YES'] then
    raise exception 'The support role widened a rep deal list';
  end if;

  insert into public.employee_roles (employee_id, role)
  select employee.id, 'final_approver'::public.employee_role
  from public.employees as employee
  where employee.employee_id = 'FIX-ADMIN';

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  set local role authenticated;
  select changed.confirmed_status
  into stored
  from public.set_deal_status(case_deal, 'paid_in_full') as changed;
  if stored <> 'paid_in_full' then
    raise exception 'Admin who also holds final approver could not change a deal';
  end if;
  select count(*) into visible_count from public.all_deals();
  reset role;
  if visible_count <> (select count(*) from public.deals) then
    raise exception 'Admin who also holds final approver lost all-deals access';
  end if;

  perform set_config('request.jwt.claim.sub', '77777777-7777-4777-8777-777777777777', true);
  set local role authenticated;
  begin
    perform public.set_deal_status(case_deal, 'canceled');
    raise exception 'Final approver changed a deal after another admin held that role';
  exception
    when insufficient_privilege then
      null;
  end;
  if exists (select 1 from public.all_deals()) then
    raise exception 'Final approver gained deal rows from another account';
  end if;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

do $$
declare
  yes_deal uuid;
  pop_deal uuid;
  split_deal uuid;
  four_deal uuid;
  quote record;
  stored text;
  ada_employee uuid;
  ben_employee uuid;
  fl_show uuid;
  tx_show uuid;
  fl_tour uuid;
  gap_tour uuid;
  tx_tour uuid;
  fl_deal uuid;
  gap_deal uuid;
  tx_deal uuid;
  unmapped_show uuid;
  unmapped_tour uuid;
  unmapped_deal uuid;
  week_total bigint;
  excluded_booking text;
begin
  select deal.id
  into yes_deal
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  where tour.booking_id = 'B-YES'
    and tour.source_sheet_id = 501;

  select deal.id
  into pop_deal
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  where tour.booking_id = 'B-POP'
    and tour.source_sheet_id = 501;

  select deal.id
  into split_deal
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  where tour.booking_id = 'B-SPLIT'
    and tour.source_sheet_id = 501;

  select deal.id
  into four_deal
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  where tour.booking_id = 'B-FOUR'
    and tour.source_sheet_id = 501;

  if yes_deal is null or pop_deal is null or split_deal is null or four_deal is null then
    raise exception 'Fixture deals for commission were not found';
  end if;

  if pg_get_function_result('public.my_potential_commission()'::regprocedure) like '%share_cents%'
    and pg_get_function_result('public.my_potential_commission()'::regprocedure) not like '%own_share_cents%' then
    raise exception 'Potential commission lost its own share';
  end if;
  if pg_get_function_result('public.my_potential_commission()'::regprocedure) like '%, share_cents %' then
    raise exception 'Potential commission returns another rep share list';
  end if;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  if exists (select 1 from public.my_potential_commission()) then
    raise exception 'A rep retrieved Potential pay before inputs were stored';
  end if;
  reset role;

  perform set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
  set local role authenticated;
  if exists (
    select 1
    from public.my_potential_commission() as quoted
    where quoted.deal_id = yes_deal
  ) then
    raise exception 'Ben saw Ada''s deal';
  end if;
  reset role;

  perform set_config('request.jwt.claim.sub', '66666666-6666-4666-8666-666666666666', true);
  set local role authenticated;
  begin
    perform public.set_deal_pay_inputs(yes_deal, 0, 1, false, false, false);
    raise exception 'Support saved pay inputs';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  begin
    perform public.set_deal_pay_inputs(yes_deal, 0, 1, false, false, false);
    raise exception 'A rep saved pay inputs';
  exception
    when insufficient_privilege then
      null;
  end;
  begin
    insert into public.deal_deeds (deal_id, position, condition)
    values (yes_deal, 1, 'loan');
    raise exception 'authenticated inserted a deed';
  exception
    when insufficient_privilege then
      null;
  end;
  begin
    perform public.deal_commission_review();
    raise exception 'A rep reviewed every commission';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;

  perform set_config('request.jwt.claim.sub', '77777777-7777-4777-8777-777777777777', true);
  set local role authenticated;
  begin
    perform public.set_deal_pay_inputs(yes_deal, 0, 1, false, false, false);
    raise exception 'Final approver saved pay inputs';
  exception
    when insufficient_privilege then
      null;
  end;
  if exists (select 1 from public.my_potential_commission()) then
    raise exception 'Final approver retrieved Potential pay';
  end if;
  begin
    perform public.deal_commission_review();
    raise exception 'Final approver reviewed commission preparation';
  exception
    when insufficient_privilege then
      null;
  end;
  begin
    perform public.manifest_potential_review();
    raise exception 'Final approver reviewed name preparation';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  set local role authenticated;
  begin
    perform public.set_deal_pay_inputs(yes_deal, -1, 0, false, false, false);
    raise exception 'A negative deed count was stored';
  exception
    when invalid_parameter_value then
      null;
  end;
  begin
    perform public.set_deal_pay_inputs(yes_deal, null, 1, false, false, false);
    raise exception 'A missing deed count was stored';
  exception
    when invalid_parameter_value then
      null;
  end;
  select quoted.paid_off_count, quoted.mortgaged_count, quoted.week_start, quoted.week_end
  into quote
  from public.deal_commission_review() as quoted
  where quoted.deal_id = yes_deal;
  if quote.paid_off_count is not null
    or quote.mortgaged_count is not null
    or quote.week_start is not null
    or quote.week_end is not null then
    raise exception 'A rejected deed count was stored or the fixture show received a week: %', quote;
  end if;
  perform public.set_deal_pay_inputs(yes_deal, 0, 1, false, false, false);
  reset role;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  if exists (select 1 from public.my_potential_commission()) then
    raise exception 'A rep retrieved Potential pay for an unavailable commission';
  end if;
  reset role;

  update public.deals
  set sale_price = 6400.00
  where id = yes_deal;

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  set local role authenticated;
  select quoted.*
  into quote
  from public.deal_commission_review() as quoted
  where quoted.deal_id = yes_deal;
  if exists (select 1 from public.my_potential_commission()) then
    raise exception 'Admin personal pay returned a Potential amount';
  end if;
  reset role;
  if quote.pac_cents is distinct from 140000
    or quote.net_cents is distinct from 500000
    or quote.rate_basis_points is distinct from 1600
    or quote.commission_cents is distinct from 80000
    or quote.share_cents is distinct from array[80000]::bigint[]
    or quote.paid_off_count is distinct from 0
    or quote.mortgaged_count is distinct from 1
    or quote.week_start is not null
    or quote.week_end is not null
    or quote.approval_eligibility is distinct from 'not_eligible'
    or quote.approved is distinct from false then
    raise exception 'B-YES at $6,400 did not calculate 16 percent: %', quote;
  end if;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  if exists (select 1 from public.my_potential_commission()) then
    raise exception 'A rep retrieved the $800.00 Potential amount';
  end if;
  reset role;

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  set local role authenticated;
  perform public.set_deal_pay_inputs(yes_deal, 0, 1, false, true, false);
  select quoted.rate_basis_points, quoted.commission_cents
  into quote
  from public.deal_commission_review() as quoted
  where quoted.deal_id = yes_deal;
  if quote.rate_basis_points is distinct from 2000 or quote.commission_cents is distinct from 100000 then
    raise exception 'A check overnighted before Friday did not use 20 percent: %', quote;
  end if;
  perform public.set_deal_pay_inputs(yes_deal, 0, 1, false, false, false);
  select changed.confirmed_status
  into stored
  from public.set_deal_status(yes_deal, 'paid_in_full') as changed;
  select quoted.approval_eligibility, quoted.deed_list
  into quote
  from public.deal_commission_review() as quoted
  where quoted.deal_id = yes_deal;
  if stored is distinct from 'paid_in_full'
    or quote.deed_list is distinct from 'loan'
    or quote.approval_eligibility is distinct from 'not_eligible' then
    raise exception 'Paid in Full without clearance became eligible or dropped deeds: %', quote;
  end if;
  perform public.set_deal_pay_inputs(yes_deal, 0, 1, false, false, true);
  select quoted.approval_eligibility, quoted.approved, quoted.commission_cents
  into quote
  from public.deal_commission_review() as quoted
  where quoted.deal_id = yes_deal;
  if quote.approval_eligibility is distinct from 'eligible'
    or quote.approved is distinct from false
    or quote.commission_cents is distinct from 80000 then
    raise exception 'Complete paid-in-full commission was not eligible without becoming approved: %', quote;
  end if;
  perform public.set_deal_pay_inputs(yes_deal, 0, 0, false, false, true);
  select quoted.approval_eligibility, quoted.explanation, quoted.commission_cents, quoted.paid_off_count, quoted.mortgaged_count
  into quote
  from public.deal_commission_review() as quoted
  where quoted.deal_id = yes_deal;
  reset role;
  if quote.approval_eligibility is distinct from 'not_eligible'
    or quote.explanation is distinct from 'Deed details are not entered.'
    or quote.commission_cents is not null
    or quote.paid_off_count is distinct from 0
    or quote.mortgaged_count is distinct from 0 then
    raise exception 'Paid in Full and clearance without deeds became eligible: %', quote;
  end if;

  update public.deals
  set sale_price = 6400.00
  where id = pop_deal;

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  set local role authenticated;
  perform public.set_deal_pay_inputs(pop_deal, 0, 1, false, false, false);
  select quoted.rate_basis_points, quoted.commission_cents
  into quote
  from public.deal_commission_review() as quoted
  where quoted.deal_id = pop_deal;
  if quote.rate_basis_points is distinct from 1800 or quote.commission_cents is distinct from 90000 then
    raise exception 'POP did not add 2 percent: %', quote;
  end if;
  perform public.set_deal_pay_inputs(pop_deal, 0, 1, true, true, false);
  select quoted.rate_basis_points, quoted.commission_cents
  into quote
  from public.deal_commission_review() as quoted
  where quoted.deal_id = pop_deal;
  if quote.rate_basis_points is distinct from 2200 or quote.commission_cents is distinct from 110000 then
    raise exception 'POP, card, and the 20 percent check did not cap at 22 percent: %', quote;
  end if;
  reset role;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  if exists (
    select 1
    from public.my_potential_commission() as quoted
    where quoted.deal_id = pop_deal
  ) then
    raise exception 'Ada saw the POP deal';
  end if;
  reset role;

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  set local role authenticated;
  perform public.set_deal_pay_inputs(split_deal, 1, 0, false, false, false);
  select quoted.commission_cents, quoted.share_cents, quoted.assignee_ids
  into quote
  from public.deal_commission_review() as quoted
  where quoted.deal_id = split_deal;
  reset role;
  if quote.commission_cents is distinct from 18200
    or quote.share_cents is distinct from array[9100, 9100]::bigint[]
    or quote.assignee_ids is distinct from 'FIX-ADA, FIX-BEN' then
    raise exception 'The split deal did not divide evenly in listed order: %', quote;
  end if;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  if exists (
    select 1 from public.my_potential_commission() as quoted where quoted.deal_id = split_deal
  ) then
    raise exception 'Ada retrieved a Potential half';
  end if;
  reset role;
  perform set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
  set local role authenticated;
  if exists (
    select 1 from public.my_potential_commission() as quoted where quoted.deal_id = split_deal
  ) then
    raise exception 'Ben retrieved a Potential half';
  end if;
  reset role;

  update public.deals
  set sale_price = 6400.04
  where id = four_deal;

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  set local role authenticated;
  perform public.set_deal_pay_inputs(four_deal, 0, 1, false, false, false);
  select quoted.commission_cents, quoted.share_cents, quoted.assignee_ids
  into quote
  from public.deal_commission_review() as quoted
  where quoted.deal_id = four_deal;
  reset role;
  if quote.commission_cents is distinct from 80001
    or quote.share_cents is distinct from array[20001, 20000, 20000, 20000]::bigint[]
    or quote.assignee_ids is distinct from 'FIX-R1, FIX-R2, FIX-R3, FIX-R4'
    or (
      select coalesce(sum(share), 0)
      from unnest(quote.share_cents) as share
    ) is distinct from quote.commission_cents then
    raise exception 'Four-rep leftover pennies did not reconcile: %', quote;
  end if;

  update public.tour_assignments as assigned
  set position = assigned.position + 10
  from public.deals as deal
  where deal.id = split_deal
    and assigned.tour_id = deal.tour_id;

  update public.tour_assignments as assigned
  set position = case employee.employee_id
    when 'FIX-ADA' then 2
    when 'FIX-BEN' then 5
    else assigned.position
  end
  from public.deals as deal,
       public.employees as employee
  where deal.id = split_deal
    and assigned.tour_id = deal.tour_id
    and assigned.resolution = 'resolved'
    and employee.id = assigned.employee_id;

  update public.deals
  set sale_price = 6400.04
  where id = split_deal;

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  set local role authenticated;
  perform public.set_deal_pay_inputs(split_deal, 0, 1, false, false, false);
  select quoted.commission_cents, quoted.share_cents, quoted.assignee_ids
  into quote
  from public.deal_commission_review() as quoted
  where quoted.deal_id = split_deal;
  reset role;
  if quote.commission_cents is distinct from 90001
    or quote.share_cents is distinct from array[45001, 45000]::bigint[]
    or quote.assignee_ids is distinct from 'FIX-ADA, FIX-BEN'
    or (
      select coalesce(sum(share), 0)
      from unnest(quote.share_cents) as share
    ) is distinct from quote.commission_cents then
    raise exception 'Non-contiguous positions did not keep leftover pennies in rank order: %', quote;
  end if;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  if exists (select 1 from public.my_potential_commission()) then
    raise exception 'A rep retrieved a ranked Potential penny';
  end if;
  reset role;

  select employee.id into ada_employee from public.employees as employee where employee.employee_id = 'FIX-ADA';
  select employee.id into ben_employee from public.employees as employee where employee.employee_id = 'FIX-BEN';

  insert into public.shows (name, source_spreadsheet_id, source_sheet_id)
  values ('FL 11/18-11/19', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk', 388144267)
  returning id into fl_show;

  insert into public.shows (name, source_spreadsheet_id, source_sheet_id)
  values ('TX 11/11-11/12', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk', 545821852)
  returning id into tx_show;

  insert into public.tours (
    show_id, source_spreadsheet_id, source_sheet_id, booking_id, source_row, attended, show_code
  )
  values (fl_show, 'week-boundary-spreadsheet', 1, 'WEEK-FL', 1, true, 'YES')
  returning id into fl_tour;

  insert into public.tours (
    show_id, source_spreadsheet_id, source_sheet_id, booking_id, source_row, attended, show_code
  )
  values (fl_show, 'week-boundary-spreadsheet', 1, 'WEEK-GAP', 2, true, 'YES')
  returning id into gap_tour;

  insert into public.tours (
    show_id, source_spreadsheet_id, source_sheet_id, booking_id, source_row, attended, show_code
  )
  values (tx_show, 'week-boundary-spreadsheet', 2, 'WEEK-TX', 1, true, 'YES')
  returning id into tx_tour;

  insert into public.tour_assignments (tour_id, position, source_name, employee_id, resolution)
  values
    (fl_tour, 2, 'Ada Lane', ada_employee, 'resolved'),
    (gap_tour, 5, 'Ada Lane', ada_employee, 'resolved'),
    (tx_tour, 4, 'Ben Cole', ben_employee, 'resolved');

  insert into public.deals (tour_id, sale_price)
  values (fl_tour, 6400.00)
  returning id into fl_deal;

  insert into public.deals (tour_id, sale_price)
  values (gap_tour, 1200.00)
  returning id into gap_deal;

  insert into public.deals (tour_id, sale_price)
  values (tx_tour, 6400.00)
  returning id into tx_deal;

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  set local role authenticated;
  perform public.set_deal_pay_inputs(fl_deal, 0, 1, false, false, false);
  perform public.set_deal_pay_inputs(tx_deal, 0, 1, false, false, false);
  reset role;

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  set local role authenticated;
  select quoted.commission_cents, quoted.week_start, quoted.approved
  into quote
  from public.deal_commission_review() as quoted
  where quoted.deal_id = fl_deal;
  if quote.commission_cents is distinct from 80000
    or quote.week_start is distinct from date '2026-11-14'
    or quote.approved is distinct from false then
    raise exception 'Admin preparation lost the Florida week: %', quote;
  end if;
  select quoted.commission_cents, quoted.week_start
  into quote
  from public.deal_commission_review() as quoted
  where quoted.deal_id = gap_deal;
  if quote.commission_cents is not null or quote.week_start is distinct from date '2026-11-14' then
    raise exception 'The unavailable Florida deal was treated as pay: %', quote;
  end if;
  select quoted.commission_cents, quoted.week_start, quoted.approved
  into quote
  from public.deal_commission_review() as quoted
  where quoted.deal_id = tx_deal;
  if quote.commission_cents is distinct from 80000
    or quote.week_start is distinct from date '2026-11-07'
    or quote.approved is distinct from false then
    raise exception 'Admin preparation lost the Texas week: %', quote;
  end if;
  select quoted.week_start
  into quote
  from public.deal_commission_review() as quoted
  where quoted.deal_id = yes_deal;
  if quote.week_start is not null then
    raise exception 'A fixture show was assigned a verified week';
  end if;
  reset role;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  if exists (select 1 from public.my_potential_commission()) then
    raise exception 'Ada retrieved a weekly Potential total';
  end if;
  reset role;

  perform set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
  set local role authenticated;
  if exists (select 1 from public.my_potential_commission()) then
    raise exception 'Ben retrieved a weekly Potential total';
  end if;
  reset role;

  insert into public.shows (name, source_spreadsheet_id, source_sheet_id)
  values ('Unmapped Pay Show', 'unmapped-pay-spreadsheet', 1)
  returning id into unmapped_show;

  insert into public.tours (
    show_id, source_spreadsheet_id, source_sheet_id, booking_id, source_row, attended, show_code
  )
  values (unmapped_show, 'unmapped-pay-spreadsheet', 1, 'UNMAPPED-DEAL', 1, false, 'CONF')
  returning id into unmapped_tour;

  set local session_replication_role = replica;
  insert into public.deals (tour_id, sale_price)
  values (unmapped_tour, 1000.00)
  returning id into unmapped_deal;
  set local session_replication_role = origin;

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  set local role authenticated;
  begin
    perform public.set_deal_pay_inputs(unmapped_deal, 0, 1, false, false, false);
    raise exception 'Unmapped salesman accepted pay inputs';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;

  delete from public.deals where id = unmapped_deal;
  delete from public.tours where id = unmapped_tour;
  delete from public.shows where id = unmapped_show;

  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

set constraints all immediate;

rollback;
