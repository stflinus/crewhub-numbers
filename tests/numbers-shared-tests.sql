\set ON_ERROR_STOP 1
-- Numbers behavior on the shared operations database.
-- Run after supabase/migrations/20261202160000_numbers_on_shared_schema.sql.

create schema if not exists test;
grant usage on schema test to authenticated, anon;
create table if not exists test.results (n serial, name text, ok boolean, detail text);
grant all on test.results to authenticated, anon;
grant usage on sequence test.results_n_seq to authenticated, anon;

create or replace function test.check(p_name text, p_actual anyelement, p_expected anyelement) returns void language plpgsql as $$
begin
  insert into test.results(name, ok, detail) values (p_name, p_actual is not distinct from p_expected,
    format('got %s, expected %s', p_actual, p_expected));
end $$;
create or replace function test.denied(p_name text, p_sql text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    insert into test.results(name, ok, detail) values (p_name, false, 'statement succeeded but should be blocked');
  exception when others then
    insert into test.results(name, ok, detail) values (p_name, true, sqlerrm);
  end;
end $$;
create or replace function test.act_as(p_email text) returns void language plpgsql as $$
declare u uuid;
begin
  select id into u from auth.users where email = p_email;
  perform set_config('request.jwt.claim.sub', coalesce(u::text, ''), false);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'email', p_email)::text, false);
end $$;
grant execute on function test.check(text, anyelement, anyelement) to authenticated, anon;
grant execute on function test.denied(text, text) to authenticated, anon;
grant execute on function test.act_as(text) to authenticated, anon;

delete from test.results where name like 'numbers:%';

insert into public.teams (id, name, color) values
  ('00000000-0000-0000-0000-00000000d0a1', 'Numbers Road', '#222')
on conflict (id) do nothing;

insert into public.people (id, full_name, email, role, team_id) values
  ('00000000-0000-0000-0000-00000000d101', 'N2 Lead', 'n2-lead@x.com', 'team_lead', '00000000-0000-0000-0000-00000000d0a1'),
  ('00000000-0000-0000-0000-00000000d102', 'N2 Rep', 'n2-rep@x.com', 'rep', '00000000-0000-0000-0000-00000000d0a1'),
  ('00000000-0000-0000-0000-00000000d103', 'N2 Later', 'n2-later@x.com', 'rep', null),
  ('00000000-0000-0000-0000-00000000d104', 'N2 Support', 'n2-support@x.com', 'support', null),
  ('00000000-0000-0000-0000-00000000d105', 'N2 Admin', 'n2-admin@x.com', 'admin', null),
  ('00000000-0000-0000-0000-00000000d106', 'N2 Call', 'n2-call@x.com', 'call_center', null),
  ('00000000-0000-0000-0000-00000000d107', 'LINKED TOKEN', 'n2-decoy@x.com', 'call_center', null),
  ('00000000-0000-0000-0000-00000000d108', 'N2 Travel', 'n2-travel@x.com', 'travel_manager', null),
  ('00000000-0000-0000-0000-00000000d109', 'N2 Final', 'n2-final@x.com', 'final_approver', null)
on conflict (id) do nothing;

insert into auth.users (email) values
  ('n2-lead@x.com'), ('n2-rep@x.com'), ('n2-later@x.com'), ('n2-support@x.com'),
  ('n2-admin@x.com'), ('n2-call@x.com'), ('n2-decoy@x.com'), ('n2-travel@x.com'), ('n2-final@x.com')
on conflict (email) do nothing;

select public.link_existing_record(
  '00000000-0000-0000-0000-00000000d102',
  'numbers_employee',
  '00000000-0000-0000-0000-00000000d102',
  'N2-REP'
);
select public.link_existing_record(
  '00000000-0000-0000-0000-00000000d101',
  'numbers_employee',
  '00000000-0000-0000-0000-00000000d101',
  'N2-LEAD'
);
update public.person_private
set given_name = 'Nora', family_name = 'Rep'
where person_id = '00000000-0000-0000-0000-00000000d102';

insert into public.employee_source_names (source_name, employee_id)
values ('LINKED TOKEN', '00000000-0000-0000-0000-00000000d102');

select test.denied('numbers: link does not create a person',
  $$select public.link_existing_record('00000000-0000-0000-0000-00000000ffff', 'numbers_employee', '00000000-0000-0000-0000-00000000ffff', 'NO-SUCH')$$);
select test.check('numbers: same display name is not a match',
  (select employee_id::text from public.preview_tour_assignments('LINKED TOKEN')),
  '00000000-0000-0000-0000-00000000d102');
select test.check('numbers: unmapped name stays missing',
  (select resolution from public.preview_tour_assignments('N2 Decoy')),
  'missing');

select outcome from public.apply_tour_import(jsonb_build_object(
  'spreadsheetId', 'phase2-sheet',
  'sheetId', '1001',
  'tabTitle', 'Phase 2 Show',
  'records', jsonb_build_array(jsonb_build_object(
    'bookingId', 'B-PHASE2',
    'sourceRow', '2',
    'showCode', 'YES',
    'salesman', 'LINKED TOKEN',
    'salePrice', '1500.00',
    'firstName', 'Client',
    'lastName', 'One',
    'email', 'client-one@example.com',
    'cell', '555',
    'location', 'Hall',
    'time', '10:00',
    'resortName', 'Resort',
    'callerName', 'Caller',
    'callCenterTeam', 'Desk',
    'bookingDate', '2026-01-01',
    'confCxl', '',
    'popNqReason', '',
    'notes', 'source note',
    'columnE', ''
  ))
));

select test.check('numbers: one deal stored', (select count(*)::int from public.deals), 1);
select test.check('numbers: assignee is the linked person',
  (select employee_id::text from public.tour_assignments where resolution = 'resolved'),
  '00000000-0000-0000-0000-00000000d102');
select test.check('numbers: decoy was not assigned',
  (select count(*)::int from public.tour_assignments where employee_id = '00000000-0000-0000-0000-00000000d107'),
  0);
select id as n2_deal from public.deals \gset

select test.check('numbers: road team retained the original lead',
  (select count(*)::int
   from public.retained_member_assignments as retained
   join public.retained_team_snapshots as snapshot on snapshot.id = retained.snapshot_id
   where snapshot.subject_type = 'tour'
     and retained.person_id = '00000000-0000-0000-0000-00000000d101'),
  1);

update public.people
set role = 'team_lead', team_id = '00000000-0000-0000-0000-00000000d0a1'
where id = '00000000-0000-0000-0000-00000000d103';

select test.check('numbers: later member is not in the retained snapshot',
  (select count(*)::int
   from public.retained_member_assignments as retained
   join public.retained_team_snapshots as snapshot on snapshot.id = retained.snapshot_id
   where snapshot.subject_type = 'tour'
     and retained.person_id = '00000000-0000-0000-0000-00000000d103'),
  0);

select test.act_as('n2-rep@x.com');
set role authenticated;
select test.check('numbers: rep sees own deal', (select count(*)::int from public.my_deals()), 1);
select test.check('numbers: rep directory is codes only',
  (select employee_id || coalesce('/' || given_name, '') from public.employee_directory() where employee_id = 'N2-REP'),
  'N2-REP');
select test.denied('numbers: rep cannot read the deals table', $$select * from public.deals$$);
select test.denied('numbers: rep cannot import a manifest', $$select * from public.apply_tour_import('{}'::jsonb)$$);
select test.denied('numbers: rep cannot set office status',
  format('select * from public.set_deal_status(%L::uuid, %L)', :'n2_deal', 'canceled'));
reset role;

select test.act_as('n2-lead@x.com');
set role authenticated;
select test.check('numbers: lead inherits own-deal access', public.app_can('deals.own'), true);
select test.check('numbers: lead sees the retained team deal',
  (select booking_id from public.team_deals()), 'B-PHASE2');
select test.check('numbers: lead deal list hides legal names',
  (select assignee_names from public.team_deals()), null);
select test.check('numbers: lead directory hides legal names',
  (select given_name from public.employee_directory() where employee_id = 'N2-REP'), null);
reset role;

select test.act_as('n2-later@x.com');
set role authenticated;
select test.check('numbers: later lead does not inherit the old team deal',
  (select count(*)::int from public.team_deals()), 0);
reset role;

select test.act_as('n2-support@x.com');
set role authenticated;
select test.check('numbers: support sees every deal', (select count(*)::int from public.all_deals()), 1);
select test.check('numbers: support has no own-deal list', (select count(*)::int from public.my_deals()), 0);
select test.check('numbers: support has no team list', (select count(*)::int from public.team_deals()), 0);
select test.check('numbers: support has no directory', (select count(*)::int from public.employee_directory()), 0);
select test.check('numbers: support first approval does not grant people admin',
  public.app_can('commission.first_approve') and not public.app_can('people.manage'), true);
select public.set_deal_status(:'n2_deal'::uuid, 'paid_in_full');
reset role;

select test.act_as('n2-admin@x.com');
set role authenticated;
select test.check('numbers: admin directory shows the legal name',
  (select given_name from public.employee_directory() where employee_id = 'N2-REP'), 'Nora');
select public.set_deal_pay_inputs(:'n2_deal'::uuid, 1, 0, false, false, true);
select public.add_deal_note(:'n2_deal'::uuid, 'office kept this note');
reset role;

select test.act_as('n2-call@x.com');
set role authenticated;
select test.check('numbers: call center has no deal list', (select count(*)::int from public.all_deals()), 0);
select test.check('numbers: call center has no directory', (select count(*)::int from public.employee_directory()), 0);
reset role;

select test.act_as('n2-travel@x.com');
set role authenticated;
select test.check('numbers: travel manager has no deal list', (select count(*)::int from public.all_deals()), 0);
select test.check('numbers: travel first approval is provisional',
  (select provisional from public.role_permissions
   where role = 'travel_manager' and permission = 'commission.first_approve'), true);
reset role;

select test.act_as('n2-final@x.com');
set role authenticated;
select test.check('numbers: final approver has no deal list', (select count(*)::int from public.all_deals()), 0);
select test.check('numbers: final approval is its own permission', public.app_can('commission.final_approve'), true);
reset role;

select outcome from public.apply_tour_import(jsonb_build_object(
  'spreadsheetId', 'phase2-sheet',
  'sheetId', '1001',
  'tabTitle', 'Phase 2 Show renamed',
  'records', jsonb_build_array(jsonb_build_object(
    'bookingId', 'B-PHASE2',
    'sourceRow', '2',
    'showCode', 'YES',
    'salesman', 'LINKED TOKEN',
    'salePrice', '1800.00',
    'firstName', 'Updated',
    'lastName', 'One',
    'email', 'client-one@example.com',
    'cell', '555',
    'location', 'Hall',
    'time', '10:00',
    'resortName', 'Resort',
    'callerName', 'Caller',
    'callCenterTeam', 'Desk',
    'bookingDate', '2026-01-01',
    'confCxl', '',
    'popNqReason', '',
    'notes', 'source note changed',
    'columnE', ''
  ))
));

select test.check('numbers: repeat import does not add a deal', (select count(*)::int from public.deals), 1);
select test.check('numbers: repeat import keeps office status',
  (select confirmed_status::text from public.deals), 'paid_in_full');
select test.check('numbers: repeat import keeps the note',
  (select count(*)::int from public.deal_notes where body = 'office kept this note'), 1);
select test.check('numbers: repeat import keeps pay inputs',
  (select rescission_cleared from public.deal_pay_inputs), true);
select test.check('numbers: repeat import still applied the source row',
  (select client_given_name from public.tours where booking_id = 'B-PHASE2'), 'Updated');
select test.check('numbers: later member stays out after reimport',
  (select count(*)::int
   from public.retained_member_assignments as retained
   join public.retained_team_snapshots as snapshot on snapshot.id = retained.snapshot_id
   where snapshot.subject_type = 'tour'
     and retained.person_id = '00000000-0000-0000-0000-00000000d103'),
  0);

set role anon;
select test.denied('numbers: anon cannot call my_deals', $$select * from public.my_deals()$$);
select test.denied('numbers: anon cannot read tours', $$select * from public.tours$$);
reset role;

set role authenticated;
select test.denied('numbers: unsigned caller cannot read deals', $$select * from public.deals$$);
select test.denied('numbers: unsigned caller cannot import', $$select * from public.apply_tour_import('{}'::jsonb)$$);
reset role;

select n, case when ok then 'PASS' else 'FAIL' end as result, name, detail
from test.results
where name like 'numbers:%'
order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed
from test.results
where name like 'numbers:%';
