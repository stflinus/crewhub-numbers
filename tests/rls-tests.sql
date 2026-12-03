\set ON_ERROR_STOP 1
-- ---------- seed (as database owner, no signed-in user) ----------
create schema test;
grant usage on schema test to authenticated, anon;
create table test.results (n serial, name text, ok boolean, detail text);
grant all on test.results to authenticated, anon; grant usage on sequence test.results_n_seq to authenticated, anon;
create function test.check(p_name text, p_actual anyelement, p_expected anyelement) returns void language plpgsql as $$
begin
  insert into test.results(name, ok, detail) values (p_name, p_actual is not distinct from p_expected,
    format('got %s, expected %s', p_actual, p_expected));
end $$;
create function test.denied(p_name text, p_sql text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    insert into test.results(name, ok, detail) values (p_name, false, 'statement succeeded but should be blocked');
  exception when others then
    insert into test.results(name, ok, detail) values (p_name, true, sqlerrm);
  end;
end $$;
-- counts rows affected (for UPDATE/DELETE silently filtered by RLS)
create function test.affected(p_sql text) returns int language plpgsql as $$
declare n int; begin execute p_sql; get diagnostics n = row_count; return n; end $$;
grant execute on all functions in schema test to authenticated, anon;

create function test.act_as(p_email text) returns void language plpgsql as $$
declare u uuid;
begin
  select id into u from auth.users where email = p_email;
  perform set_config('request.jwt.claim.sub', coalesce(u::text, ''), false);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'email', p_email)::text, false);
end $$;
create or replace function test.pid(p_email text) returns uuid
language sql security definer set search_path = public as $$
  select id from public.people where email = p_email
$$;
grant execute on function test.pid(text) to authenticated;
grant execute on function test.act_as(text) to authenticated;

insert into public.teams (id, name, color) values
  ('00000000-0000-0000-0000-0000000000a1', 'Alpha Team', '#f00'),
  ('00000000-0000-0000-0000-0000000000b1', 'Bravo Team', '#00f');

insert into public.people (full_name, email, role, team_id) values
  ('Admin Ann', 'admin@x.com', 'admin', null),
  ('Travel Tom', 'tm@x.com', 'travel_manager', null),
  ('Lead Lou', 'lead@x.com', 'team_lead', '00000000-0000-0000-0000-0000000000a1'),
  ('Rep Rae', 'r1@x.com', 'rep', '00000000-0000-0000-0000-0000000000a1'),
  ('Rep Rob', 'r2@x.com', 'rep', '00000000-0000-0000-0000-0000000000b1'),
  ('Gone Gus', 'gone@x.com', 'rep', '00000000-0000-0000-0000-0000000000a1'),
  ('Call Cat', 'cc@x.com', 'call_center', null),
  ('New Nia', 'new@x.com', 'rep', '00000000-0000-0000-0000-0000000000b1');
update public.people set staff_status = 'inactive' where email = 'gone@x.com';
update public.teams set lead_id = (select id from public.people where email = 'lead@x.com')
 where name = 'Alpha Team';

-- logins (the trigger links them to people by email)
insert into auth.users (email) values ('admin@x.com'), ('tm@x.com'), ('lead@x.com'), ('r1@x.com'),
  ('r2@x.com'), ('gone@x.com'), ('cc@x.com'), ('stranger@x.com');

insert into public.trips (id, team_id, city, state, start_date, end_date) values
  ('00000000-0000-0000-0000-00000000aaa1', '00000000-0000-0000-0000-0000000000a1', 'Joplin', 'MO', current_date, current_date + 1),
  ('00000000-0000-0000-0000-00000000bbb1', '00000000-0000-0000-0000-0000000000b1', 'Omaha', 'NE', current_date, current_date + 1);

insert into public.pay_documents (kind, person_id, file_name, storage_path) values
  ('paystub', (select id from public.people where email = 'r1@x.com'), 'Rae.pdf', 'paystubs/rae.pdf'),
  ('paystub', (select id from public.people where email = 'r2@x.com'), 'Rob.pdf', 'paystubs/rob.pdf');
insert into public.pay_documents (kind, team_id, file_name, storage_path) values
  ('deals_paid', '00000000-0000-0000-0000-0000000000a1', 'Alpha deals.pdf', 'deals/alpha.pdf'),
  ('deals_paid', '00000000-0000-0000-0000-0000000000b1', 'Bravo deals.pdf', 'deals/bravo.pdf');
insert into storage.objects (bucket_id, name) values
  ('pay-docs', 'paystubs/rae.pdf'), ('pay-docs', 'paystubs/rob.pdf'),
  ('pay-docs', 'deals/alpha.pdf'), ('pay-docs', 'deals/bravo.pdf'), ('pay-docs', 'orphan.pdf');

insert into public.time_off (id, person_id, start_date, end_date, status) values
  ('00000000-0000-0000-0000-0000000001f1', (select id from public.people where email = 'r1@x.com'), current_date + 5, current_date + 6, 'pending'),
  ('00000000-0000-0000-0000-0000000001f2', (select id from public.people where email = 'r2@x.com'), current_date + 5, current_date + 6, 'approved');
insert into public.time_off_reasons values
  ('00000000-0000-0000-0000-0000000001f1', 'Rae private reason'),
  ('00000000-0000-0000-0000-0000000001f2', 'Rob private reason');

insert into public.events (title, starts_at, team_id) values
  ('Company meeting', now() + interval '1 day', null),
  ('Alpha huddle', now() + interval '1 day', '00000000-0000-0000-0000-0000000000a1'),
  ('Bravo huddle', now() + interval '1 day', '00000000-0000-0000-0000-0000000000b1');

-- link check
select test.check('trigger linked 7 logins to people', (select count(*)::int from public.people where user_id is not null), 7);
select test.check('trip default members (Alpha active only)',
  (select count(*)::int from public.trip_members where trip_id = '00000000-0000-0000-0000-00000000aaa1'), 2);

-- ============ NOT SIGNED IN ============
set role anon;
select test.denied('anon cannot read people', 'select * from public.people');
select test.denied('anon cannot read pay docs', 'select * from public.pay_documents');
reset role;

-- ============ STRANGER (login with no person record) ============
select test.act_as('stranger@x.com');
set role authenticated;
select test.check('stranger sees no people', (select count(*)::int from public.people), 0);
select test.check('stranger sees no trips', (select count(*)::int from public.trips), 0);
select test.check('stranger sees no events', (select count(*)::int from public.events), 0);
select test.check('stranger sees no pay files', (select count(*)::int from storage.objects), 0);
select test.check('stranger link_my_account finds nothing', public.link_my_account(), null::uuid);
reset role;

-- ============ REP Rae (Alpha) ============
select test.act_as('r1@x.com');
set role authenticated;
select test.check('rep: link_my_account works', public.link_my_account() is not null, true);
select test.check('rep: sees directory', (select count(*)::int from public.people) > 0, true);
select test.check('rep: sees only own team trip', (select string_agg(city, ',') from public.trips), 'Joplin');
select test.check('rep: sees only own paystub', (select string_agg(file_name, ',') from public.pay_documents), 'Rae.pdf');
select test.check('rep: storage only own paystub file', (select string_agg(name, ',') from storage.objects), 'paystubs/rae.pdf');
select test.check('rep: events = company + own team', (select string_agg(title, ',' order by title) from public.events), 'Alpha huddle,Company meeting');
select test.check('rep: sees own pending + others approved time off', (select count(*)::int from public.time_off), 2);
select test.check('rep: sees only own time-off reason', (select string_agg(reason, ',') from public.time_off_reasons), 'Rae private reason');
select test.denied('rep: cannot approve own time off',
  $$update public.time_off set status = 'approved' where id = '00000000-0000-0000-0000-0000000001f1'$$);
select test.check('rep: cannot edit someone else''s time off',
  test.affected($$update public.time_off set end_date = end_date + 1 where id = '00000000-0000-0000-0000-0000000001f2'$$), 0);
select test.check('rep: can edit own pending dates',
  test.affected($$update public.time_off set end_date = end_date + 1 where id = '00000000-0000-0000-0000-0000000001f1'$$), 1);
select test.denied('rep: cannot file time off for someone else',
  $$insert into public.time_off (person_id, start_date, end_date) select test.pid('r2@x.com'), current_date, current_date$$);
select test.affected($$insert into public.time_off (person_id, start_date, end_date, status) values (public.app_me(), current_date, current_date, 'approved')$$);
select test.check('rep: self-filed "approved" request forced to pending',
  (select status::text from public.time_off where person_id = public.app_me() and start_date = current_date), 'pending');
reset role;
delete from public.time_off where person_id = (select id from public.people where email='r1@x.com') and start_date = current_date;
select test.act_as('r1@x.com');
set role authenticated;
select test.check('rep: cannot change own role', test.affected($$update public.people set role = 'admin' where id = test.pid('r1@x.com')$$), 0);
select test.check('rep: role unchanged', (select role::text from public.people where id = test.pid('r1@x.com')), 'rep');
select test.denied('rep: cannot read email addresses', $$select email from public.people$$);
select test.check('rep: schedule names remain visible', (select full_name from public.people where id = test.pid('r2@x.com')), 'Rep Rob');
select test.denied('rep: cannot add a person', $$insert into public.people (full_name, email) values ('X', 'x@x.com')$$);
select test.denied('rep: cannot create trip', $$insert into public.trips (city, start_date, end_date) values ('X', current_date, current_date)$$);
select test.denied('rep: cannot create event', $$insert into public.events (title, starts_at) values ('X', now())$$);
select test.denied('rep: cannot upload pay doc', $$insert into public.pay_documents (kind, person_id, file_name, storage_path) values ('paystub', public.app_me(), 'f', 'f')$$);
select test.denied('rep: cannot upload pay file', $$insert into storage.objects (bucket_id, name) values ('pay-docs', 'paystubs/fake.pdf')$$);
select test.check('rep: cannot read activity log', (select count(*)::int from public.activity_log), 0);
select test.check('rep: cannot read error log', (select count(*)::int from public.error_log), 0);
select test.check('rep: can log an error', public.log_error('test', 'boom') like 'CH-%', true);
select test.denied('rep: cannot call notify()', $$select public.notify(public.app_me(), 'x', 'y', null)$$);
select test.denied('rep: client activity limited to known events', $$select public.log_client_activity('Deleted everything')$$);
select test.check('rep: sees own notification for new trip', (select count(*)::int from public.notifications where title like 'New trip%'), 1);
reset role;

-- ============ REP Rob (Bravo) ============
select test.act_as('r2@x.com');
set role authenticated;
select test.check('rep2: only Bravo trip', (select string_agg(city, ',') from public.trips), 'Omaha');
select test.check('rep2: only own paystub', (select string_agg(file_name, ',') from public.pay_documents), 'Rob.pdf');
select test.check('rep2: cannot see Rae''s pending request', (select count(*)::int from public.time_off where status = 'pending'), 0);
select test.check('rep2: can cancel own approved time off',
  test.affected($$update public.time_off set status = 'cancelled' where id = '00000000-0000-0000-0000-0000000001f2'$$), 1);
reset role;
select test.act_as('nobody'); update public.time_off set status = 'approved' where id = '00000000-0000-0000-0000-0000000001f2';

-- ============ TEAM LEAD Lou (Alpha) ============
select test.act_as('lead@x.com');
set role authenticated;
select test.check('lead: only Alpha trip', (select string_agg(city, ',') from public.trips), 'Joplin');
select test.check('lead: sees Alpha deals, no paystubs', (select string_agg(file_name, ',') from public.pay_documents), 'Alpha deals.pdf');
select test.check('lead: storage only Alpha deals', (select string_agg(name, ',') from storage.objects), 'deals/alpha.pdf');
select test.check('lead: sees team''s pending request', (select count(*)::int from public.time_off where status = 'pending'), 1);
select test.check('lead: cannot see reasons', (select count(*)::int from public.time_off_reasons), 0);
select test.check('lead: cannot approve', test.affected($$update public.time_off set status = 'approved' where id = '00000000-0000-0000-0000-0000000001f1'$$), 0);
reset role;

-- ============ CALL CENTER ============
select test.act_as('cc@x.com');
set role authenticated;
select test.check('call center: no trips', (select count(*)::int from public.trips), 0);
select test.check('call center: no pay docs', (select count(*)::int from public.pay_documents), 0);
reset role;

-- ============ INACTIVE ============
select test.act_as('gone@x.com');
set role authenticated;
select test.check('inactive: sees nothing', (select count(*)::int from public.people), 0);
select test.check('inactive: no paystubs', (select count(*)::int from public.pay_documents), 0);
reset role;

-- ============ TRAVEL MANAGER ============
select test.act_as('tm@x.com');
set role authenticated;
select test.check('tm: sees all trips', (select count(*)::int from public.trips), 2);
select test.check('tm: no pay docs', (select count(*)::int from public.pay_documents), 0);
select test.check('tm: can create trip',
  test.affected($$insert into public.trips (team_id, city, start_date, end_date) values ('00000000-0000-0000-0000-0000000000b1', 'Tulsa', current_date + 3, current_date + 3)$$), 1);
select test.check('tm: can add event', test.affected($$insert into public.events (title, starts_at) values ('Expense reports due', now() + interval '2 day')$$), 1);
select test.denied('tm: cannot add people', $$insert into public.people (full_name, email) values ('X', 'x@x.com')$$);
select test.check('tm: cannot approve time off', test.affected($$update public.time_off set status = 'approved' where id = '00000000-0000-0000-0000-0000000001f1'$$), 0);
reset role;

select test.check('still pending after lead/tm tries', (select status::text from public.time_off where id = '00000000-0000-0000-0000-0000000001f1'), 'pending');
-- ============ ADMIN ============
select test.act_as('admin@x.com');
set role authenticated;
select test.check('admin: all pay docs', (select count(*)::int from public.pay_documents), 4);
select test.check('admin: storage sees all registered pay files', (select count(*)::int from storage.objects), 4);
select test.check('admin: can approve',
  test.affected($$update public.time_off set status = 'approved' where id = '00000000-0000-0000-0000-0000000001f1'$$), 1);
select test.check('admin: decision stamped', (select decided_by is not null from public.time_off where id = '00000000-0000-0000-0000-0000000001f1'), true);
select test.check('admin: can change role', test.affected($$update public.people set role = 'team_lead' where id = test.pid('r2@x.com')$$), 1);
select test.check('admin: can disable account', test.affected($$update public.people set account_status = 'disabled' where id = test.pid('cc@x.com')$$), 1);
select test.check('admin: sees activity log', (select count(*)::int from public.activity_log) > 5, true);
select test.check('admin: activity has role change', (select count(*)::int from public.activity_log where event = 'Role changed'), 1);
select test.check('admin: activity names actor', (select actor_name from public.activity_log where event = 'Role changed'), 'Admin Ann');
select test.check('admin: sees error log', (select count(*)::int from public.error_log), 1);
reset role;

-- Rae gets the approval notification
select test.act_as('r1@x.com');
set role authenticated;
select test.check('rep: notified of approval', (select count(*)::int from public.notifications where title = 'Time off approved'), 1);
select test.check('rep: approved dates change -> back to pending',
  test.affected($$update public.time_off set end_date = end_date + 1 where id = '00000000-0000-0000-0000-0000000001f1'$$), 1);
select test.check('rep: status reset to pending', (select status::text from public.time_off where id = '00000000-0000-0000-0000-0000000001f1'), 'pending');
reset role;

-- disabled account loses access immediately
select test.act_as('cc@x.com');
set role authenticated;
select test.check('disabled: sees nothing', (select count(*)::int from public.people), 0);
reset role;

-- ============ RESULTS ============
select n, case when ok then 'PASS' else 'FAIL' end as result, name, detail from test.results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from test.results;
