\set ON_ERROR_STOP 1
-- Foundation checks. Run after the CrewHub migrations, including
-- 20261202140100_shared_foundation.sql. Uses its own people so it can follow
-- rls-tests.sql or run on a freshly migrated database.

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
create or replace function test.pid(p_email text) returns uuid
language sql security definer set search_path = public as $$
  select id from public.people where email = p_email
$$;
grant execute on function test.pid(text) to authenticated;

insert into public.teams (id, name, color) values
  ('00000000-0000-0000-0000-00000000f0a1', 'Foundation Alpha', '#111')
on conflict (id) do nothing;

insert into public.people (id, full_name, email, role, team_id) values
  ('00000000-0000-0000-0000-00000000f101', 'Found Admin', 'found-admin@x.com', 'admin', null),
  ('00000000-0000-0000-0000-00000000f102', 'Found Lead', 'found-lead@x.com', 'team_lead', '00000000-0000-0000-0000-00000000f0a1'),
  ('00000000-0000-0000-0000-00000000f103', 'Found Rep', 'found-rep@x.com', 'rep', '00000000-0000-0000-0000-00000000f0a1'),
  ('00000000-0000-0000-0000-00000000f104', 'Found Support', 'found-support@x.com', 'support', null),
  ('00000000-0000-0000-0000-00000000f105', 'Found Travel', 'found-travel@x.com', 'travel_manager', null),
  ('00000000-0000-0000-0000-00000000f106', 'Found Final', 'found-final@x.com', 'final_approver', null),
  ('00000000-0000-0000-0000-00000000f107', 'Found Call', 'found-call@x.com', 'call_center', null),
  ('00000000-0000-0000-0000-00000000f108', 'Found Both', 'found-both@x.com', 'rep', '00000000-0000-0000-0000-00000000f0a1')
on conflict (id) do nothing;

insert into public.person_roles (person_id, role) values
  ('00000000-0000-0000-0000-00000000f108', 'final_approver')
on conflict do nothing;

insert into auth.users (email) values
  ('found-admin@x.com'), ('found-lead@x.com'), ('found-rep@x.com'), ('found-support@x.com'),
  ('found-travel@x.com'), ('found-final@x.com'), ('found-call@x.com'), ('found-both@x.com')
on conflict (email) do nothing;

insert into public.person_private (person_id, employee_code, given_name, family_name) values
  ('00000000-0000-0000-0000-00000000f103', 'FOUND-REP', 'Found', 'Rep')
on conflict (person_id) do nothing;

create or replace function test.act_as(p_email text) returns void language plpgsql as $$
declare u uuid;
begin
  select id into u from auth.users where email = p_email;
  perform set_config('request.jwt.claim.sub', coalesce(u::text, ''), false);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'email', p_email)::text, false);
end $$;
grant execute on function test.act_as(text) to authenticated;
truncate test.results;

-- Identity was copied, not replaced.
select test.check('foundation: person id preserved',
  (select id::text from public.people where email = 'found-rep@x.com'),
  '00000000-0000-0000-0000-00000000f103');
select test.check('foundation: existing role copied',
  (select role::text from public.person_roles where person_id = test.pid('found-rep@x.com')), 'rep');
select test.check('foundation: crewhub link uses the same id',
  (select source_id from public.identity_links where person_id = test.pid('found-rep@x.com') and source = 'crewhub_people'),
  '00000000-0000-0000-0000-00000000f103');
select test.check('foundation: home team membership copied',
  (select count(*)::int from public.team_memberships
    where person_id = test.pid('found-rep@x.com') and team_id = '00000000-0000-0000-0000-00000000f0a1'), 1);
select test.check('foundation: admin role does not add final approver',
  (select count(*)::int from public.person_roles
    where person_id = test.pid('found-admin@x.com') and role = 'final_approver'), 0);
select test.check('foundation: combined roles keep both',
  (select count(*)::int from public.person_roles where person_id = test.pid('found-both@x.com')), 2);

-- Permissions as each person.
select test.act_as('found-lead@x.com');
set role authenticated;
select test.check('lead: inherits rep deal access', public.app_can('deals.own'), true);
select test.check('lead: keeps team deal access', public.app_can('deals.team'), true);
select test.check('lead: directory ids only', public.app_can('directory.ids'), true);
select test.check('lead: no legal names', public.app_can('directory.legal_names'), false);
select test.check('lead: no first approval', public.app_can('commission.first_approve'), false);
select test.check('lead: no final approval', public.app_can('commission.final_approve'), false);
select test.check('lead: no people admin', public.app_can('people.manage'), false);
select test.check('lead: own pay and expenses', public.app_can('pay.own') and public.app_can('expense.own'), true);
select test.check('lead: sees schedule name',
  (select full_name from public.people where id = test.pid('found-rep@x.com')), 'Found Rep');
select test.denied('lead: cannot read email column', $$select email from public.people$$);
select test.check('lead: contacts function is empty', (select count(*)::int from public.person_contacts()), 0);
select test.check('lead: directory has the code and hides the legal name',
  (select employee_code || coalesce('/' || given_name, '') from public.numbers_directory() where employee_code = 'FOUND-REP'),
  'FOUND-REP');
reset role;

select test.act_as('found-rep@x.com');
set role authenticated;
select test.check('rep: own profile returns own email', (select email from public.my_profile()), 'found-rep@x.com');
select test.check('rep: profile lists the rep role', (select 'rep' = any(roles) from public.my_profile()), true);
select test.denied('rep: cannot assign final approver',
  $$insert into public.person_roles (person_id, role) values (public.app_me(), 'final_approver')$$);
reset role;

select test.act_as('found-admin@x.com');
set role authenticated;
select test.check('admin: first approval', public.app_can('commission.first_approve') and public.app_can('expense.first_approve'), true);
select test.check('admin: first approval is not provisional',
  (select provisional from public.role_permissions where role = 'admin' and permission = 'commission.first_approve'), false);
select test.check('admin: no automatic final approval', public.app_can('commission.final_approve'), false);
select test.check('admin: can read contacts', (select count(*)::int from public.person_contacts()) > 0, true);
select test.check('admin: directory includes the legal name',
  (select given_name from public.numbers_directory() where employee_code = 'FOUND-REP'), 'Found');
reset role;

select test.act_as('found-support@x.com');
set role authenticated;
select test.check('support: provisional first approval', public.app_can('commission.first_approve') and public.app_can('expense.first_approve'), true);
select test.check('support: not people admin', public.app_can('people.manage'), false);
select test.check('support: not travel manager', public.app_can('travel.manage'), false);
select test.check('support: no final approval', public.app_can('expense.final_approve'), false);
select test.check('support: no legal names', public.app_can('directory.legal_names'), false);
select test.check('support: own pay remains', public.app_can('pay.own'), true);
reset role;

select test.act_as('found-travel@x.com');
set role authenticated;
select test.check('travel: provisional first approval', public.app_can('commission.first_approve'), true);
select test.check('travel: still manages travel', public.app_can('travel.manage'), true);
select test.check('travel: no deal administration', public.app_can('deals.all'), false);
select test.check('travel: no final approval', public.app_can('commission.final_approve'), false);
reset role;

select test.act_as('found-final@x.com');
set role authenticated;
select test.check('final: can finalize', public.app_can('commission.final_approve') and public.app_can('expense.final_approve'), true);
select test.check('final: cannot first-approve', public.app_can('commission.first_approve'), false);
select test.check('final: no deals', public.app_can('deals.all') or public.app_can('deals.own'), false);
select test.check('final: own expenses remain', public.app_can('expense.own'), true);
reset role;

select test.act_as('found-call@x.com');
set role authenticated;
select test.check('call center: not support', public.app_can('deals.all'), false);
select test.check('call center: no travel', public.app_can('travel.view'), false);
select test.check('call center: no first approval', public.app_can('commission.first_approve'), false);
select test.check('call center: own pay remains', public.app_can('pay.own'), true);
reset role;

select test.act_as('found-both@x.com');
set role authenticated;
select test.check('combined: rep access and final approval',
  public.app_can('deals.own') and public.app_can('commission.final_approve'), true);
select test.check('combined: final approval does not add administration', public.app_can('people.manage'), false);
reset role;

-- Removing the provisional rows does not remove admin first approval.
delete from public.role_permissions
where provisional and role = 'support' and permission in ('commission.first_approve', 'expense.first_approve');
select test.act_as('found-support@x.com');
set role authenticated;
select test.check('support: provisional grant can be removed alone', public.app_can('commission.first_approve'), false);
reset role;
select test.act_as('found-admin@x.com');
set role authenticated;
select test.check('admin: first approval remains after that delete', public.app_can('commission.first_approve'), true);
reset role;
insert into public.role_permissions (role, permission, provisional) values
  ('support', 'commission.first_approve', true),
  ('support', 'expense.first_approve', true)
on conflict do nothing;

-- A later member does not join an existing retained snapshot.
select public.retain_team_snapshot(
  '00000000-0000-0000-0000-00000000f0a1',
  'deal',
  '00000000-0000-0000-0000-00000000f901'
);
insert into public.team_memberships (team_id, person_id)
values ('00000000-0000-0000-0000-00000000f0a1', '00000000-0000-0000-0000-00000000f104')
on conflict do nothing;
select test.check('snapshot: original member retained',
  (select count(*)::int from public.retained_member_assignments a
    join public.retained_team_snapshots s on s.id = a.snapshot_id
    where s.subject_id = '00000000-0000-0000-0000-00000000f901'
      and a.person_id = test.pid('found-rep@x.com')), 1);
select test.check('snapshot: later member excluded',
  (select count(*)::int from public.retained_member_assignments a
    join public.retained_team_snapshots s on s.id = a.snapshot_id
    where s.subject_id = '00000000-0000-0000-0000-00000000f901'
      and a.person_id = test.pid('found-support@x.com')), 0);
select test.act_as('found-rep@x.com');
set role authenticated;
select test.check('snapshot: original member can see the retained subject',
  public.app_has_retained_assignment('deal', '00000000-0000-0000-0000-00000000f901'), true);
reset role;
select test.act_as('found-support@x.com');
set role authenticated;
select test.check('snapshot: later member cannot see the retained subject',
  public.app_has_retained_assignment('deal', '00000000-0000-0000-0000-00000000f901'), false);
reset role;

-- The link function stores a supplied id and does not invent one.
select public.link_existing_record(
  '00000000-0000-0000-0000-00000000f103',
  'numbers_employee',
  '00000000-0000-0000-0000-00000000f103',
  'FOUND-REP'
);
select test.check('link: stores the supplied numbers id',
  (select source_id from public.identity_links
    where source = 'numbers_employee' and person_id = test.pid('found-rep@x.com')),
  '00000000-0000-0000-0000-00000000f103');
select test.denied('link: refuses a blank employee code',
  $$select public.link_existing_record('00000000-0000-0000-0000-00000000f102', 'numbers_employee', '00000000-0000-0000-0000-00000000f102', null)$$);
select test.act_as('found-rep@x.com');
set role authenticated;
select test.denied('clients cannot call link_existing_record',
  $$select public.link_existing_record('00000000-0000-0000-0000-00000000f102', 'numbers_employee', 'abc', 'ABC')$$);
reset role;

select n, case when ok then 'PASS' else 'FAIL' end as result, name, detail
from test.results
where name like 'foundation:%'
   or name like 'lead:%'
   or name like 'rep:%'
   or name like 'admin:%'
   or name like 'support:%'
   or name like 'travel:%'
   or name like 'final:%'
   or name like 'call center:%'
   or name like 'combined:%'
   or name like 'snapshot:%'
   or name like 'link:%'
   or name like 'clients cannot%'
order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed
from test.results
where name like 'foundation:%'
   or name like 'lead:%'
   or name like 'rep:%'
   or name like 'admin:%'
   or name like 'support:%'
   or name like 'travel:%'
   or name like 'final:%'
   or name like 'call center:%'
   or name like 'combined:%'
   or name like 'snapshot:%'
   or name like 'link:%'
   or name like 'clients cannot%';
