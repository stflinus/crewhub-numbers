\set ON_ERROR_STOP 1
-- Master manifest: table access, show catalog, deal import, and pruning.
-- Run after supabase/migrations/20261208160000_master_manifest.sql.

create schema if not exists test;
grant usage on schema test to authenticated, anon, service_role;
create table if not exists test.results (n serial, name text, ok boolean, detail text);
grant all on test.results to authenticated, anon, service_role;
grant usage on sequence test.results_n_seq to authenticated, anon, service_role;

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
create or replace function test.act_as(p_email text) returns void language plpgsql security definer as $$
declare u uuid;
begin
  select id into u from auth.users where email = p_email;
  perform set_config('request.jwt.claim.sub', coalesce(u::text, ''), false);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'email', p_email)::text, false);
end $$;
create or replace function test.act_as_service() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', false);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', false);
end $$;
grant execute on all functions in schema test to authenticated, anon, service_role;

delete from test.results where name like 'master:%';

insert into public.people (id, full_name, email, role, team_id) values
  ('00000000-0000-0000-0000-00000000e101', 'MM Admin', 'mm-admin@x.com', 'admin', null),
  ('00000000-0000-0000-0000-00000000e102', 'MM Support', 'mm-support@x.com', 'support', null),
  ('00000000-0000-0000-0000-00000000e103', 'MM Rep', 'mm-rep@x.com', 'rep', null),
  ('00000000-0000-0000-0000-00000000e104', 'MM Travel', 'mm-travel@x.com', 'travel_manager', null)
on conflict (id) do nothing;
insert into auth.users (email) values
  ('mm-admin@x.com'), ('mm-support@x.com'), ('mm-rep@x.com'), ('mm-travel@x.com')
on conflict (email) do nothing;

-- The sheet sync writes with the service role.
set role service_role;
select test.act_as_service();
insert into public.master_manifest (
  row_id, booking_id, rep, manifest, spreadsheet_id, sheet_id, event_name, state, city,
  event_start, event_end, session, session_date, source_row, first_name, last_name,
  show_code, salesman, amount
) values
  ('C61120TW1', 'C61120TW1', 'Tabatha', 'Tabatha', '1Dm8kbTboT969YlyYdiiwV7gTlYIjLlGtyh11grqXKPY', 1234,
   'IN 11/20-11/21', 'IN', 'Evansville, IN', '2026-11-20', '2026-11-21', 'Friday 3PM', '2026-11-20', 7,
   'Robert', 'Dalton', 'YES', 'LINKED TOKEN', '$1,000.00'),
  ('C61120TW2', 'C61120TW2', 'Tabatha', 'Tabatha', '1Dm8kbTboT969YlyYdiiwV7gTlYIjLlGtyh11grqXKPY', 1234,
   'IN 11/20-11/21', 'IN', 'Evansville, IN', '2026-11-20', '2026-11-21', 'Friday 3PM', '2026-11-20', 8,
   'Pepper', 'Dunaway', 'CONF', '', ''),
  ('tabatha:in:40', '', 'Tabatha', 'Tabatha', '1Dm8kbTboT969YlyYdiiwV7gTlYIjLlGtyh11grqXKPY', 1234,
   'IN 11/20-11/21', 'IN', 'Evansville, IN', '2026-11-20', '2026-11-21', 'Saturday 10AM', '2026-11-21', 40,
   'Walk', 'In', '', '', ''),
  ('FL-100', 'FL-100', 'Shane', 'Mike W', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk', 388144267,
   'FL 11/18-11/19', 'FL', 'Ocala, FL', '2026-11-18', '2026-11-19', 'Wednesday 3PM', '2026-11-18', 3,
   'Pat', 'Client', 'YES', 'LINKED TOKEN', '$6,400.00'),
  ('tabatha:mo:7', '', 'Tabatha', 'Tabatha', '1Dm8kbTboT969YlyYdiiwV7gTlYIjLlGtyh11grqXKPY', 5678,
   'MO 12/9-12/10', 'MO', 'Springfield, MO', '2026-12-09', '2026-12-10', 'Wednesday 3PM', '2026-12-09', 7,
   'Slot', 'Only', '', '', '');
reset role;

select test.check('master: rows stored', (select count(*)::int from public.master_manifest), 5);
select test.check('master: catalog has the two dated shows with booking ids',
  (select count(*)::int from public.master_manifest_shows()), 2);
select test.check('master: tab without booking ids is not a show',
  (select count(*)::int from public.master_manifest_shows() where sheet_id = 5678), 0);
select test.check('master: verified catalog is master plus the other original shows',
  (select count(*)::int from public.verified_manifest_shows()),
  (select count(*)::int from public.legacy_manifest_shows()) + 1);
select test.check('master: a show in both lists appears once',
  (select count(*)::int from public.verified_show_dates('1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk', 388144267, 'FL 11/18-11/19')), 1);
select test.check('master: another rep''s show has its dates',
  (select show_start::text || ' ' || show_end::text
   from public.verified_show_dates('1Dm8kbTboT969YlyYdiiwV7gTlYIjLlGtyh11grqXKPY', 1234, 'IN 11/20-11/21')),
  '2026-11-20 2026-11-21');
select test.check('master: an original show the master lacks keeps its dates',
  (select count(*)::int from public.verified_show_dates('1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk', 2002772226, 'FL 6/10-6/11')), 1);
select test.check('master: wrong title is not verified',
  (select count(*)::int from public.verified_show_dates('1Dm8kbTboT969YlyYdiiwV7gTlYIjLlGtyh11grqXKPY', 1234, 'IN 11/20')), 0);

-- Reading the table.
set role authenticated;
select test.act_as('mm-admin@x.com');
select test.check('master: admin reads every row', (select count(*)::int from public.master_manifest), 5);
select test.act_as('mm-support@x.com');
select test.check('master: support reads every row', (select count(*)::int from public.master_manifest), 5);
select test.act_as('mm-rep@x.com');
select test.check('master: rep reads nothing', (select count(*)::int from public.master_manifest), 0);
select test.act_as('mm-travel@x.com');
select test.check('master: travel manager reads nothing', (select count(*)::int from public.master_manifest), 0);
select test.act_as('mm-admin@x.com');
select test.denied('master: admin cannot write rows',
  $$insert into public.master_manifest (row_id, manifest, spreadsheet_id, sheet_id, event_name, source_row)
    values ('x', 'x', '1Dm8kbTboT969YlyYdiiwV7gTlYIjLlGtyh11grqXKPY', 1, 'x', 1)$$);
select test.denied('master: admin cannot delete rows', $$delete from public.master_manifest$$);
select test.denied('master: signed-in caller cannot prune',
  $$select public.prune_master_manifest(now(), '[]'::jsonb)$$);
select test.denied('master: signed-in caller cannot read the catalog',
  $$select * from public.master_manifest_shows()$$);
reset role;

set role anon;
select test.denied('master: anon cannot read rows', $$select * from public.master_manifest$$);
reset role;

-- Importing written deals from the master.
select test.act_as_service();
select test.denied('master: import must include every master show',
  $$select * from public.import_verified_manifest_deals(jsonb_build_object('shows', jsonb_build_array(
    jsonb_build_object('spreadsheetId', '1Dm8kbTboT969YlyYdiiwV7gTlYIjLlGtyh11grqXKPY', 'sheetId', '1234',
      'tabTitle', 'IN 11/20-11/21', 'records', '[]'::jsonb)
  )))$$);
select test.denied('master: import refuses a show sent twice',
  $$select * from public.import_verified_manifest_deals(jsonb_build_object('shows', jsonb_build_array(
    jsonb_build_object('spreadsheetId', '1Dm8kbTboT969YlyYdiiwV7gTlYIjLlGtyh11grqXKPY', 'sheetId', '1234', 'tabTitle', 'IN 11/20-11/21', 'records', '[]'::jsonb),
    jsonb_build_object('spreadsheetId', '1Dm8kbTboT969YlyYdiiwV7gTlYIjLlGtyh11grqXKPY', 'sheetId', '1234', 'tabTitle', 'IN 11/20-11/21', 'records', '[]'::jsonb),
    jsonb_build_object('spreadsheetId', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk', 'sheetId', '388144267', 'tabTitle', 'FL 11/18-11/19', 'records', '[]'::jsonb)
  )))$$);
select test.denied('master: import refuses a show outside the catalog',
  $$select * from public.import_verified_manifest_deals(jsonb_build_object('shows', jsonb_build_array(
    jsonb_build_object('spreadsheetId', '1Dm8kbTboT969YlyYdiiwV7gTlYIjLlGtyh11grqXKPY', 'sheetId', '1234', 'tabTitle', 'IN 11/20-11/21', 'records', '[]'::jsonb),
    jsonb_build_object('spreadsheetId', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk', 'sheetId', '388144267', 'tabTitle', 'FL 11/18-11/19', 'records', '[]'::jsonb),
    jsonb_build_object('spreadsheetId', '1Dm8kbTboT969YlyYdiiwV7gTlYIjLlGtyh11grqXKPY', 'sheetId', '999', 'tabTitle', 'ZZ 1/1-1/2', 'records', '[]'::jsonb)
  )))$$);

create temporary table imported as
select * from public.import_verified_manifest_deals(jsonb_build_object('shows', jsonb_build_array(
  jsonb_build_object(
    'spreadsheetId', '1Dm8kbTboT969YlyYdiiwV7gTlYIjLlGtyh11grqXKPY', 'sheetId', '1234', 'tabTitle', 'IN 11/20-11/21',
    'records', jsonb_build_array(jsonb_build_object(
      'bookingId', 'C61120TW1', 'sourceRow', '7', 'showCode', 'YES', 'salesman', 'LINKED TOKEN', 'salePrice', '1000.00',
      'firstName', 'Robert', 'lastName', 'Dalton', 'email', '', 'cell', '', 'location', 'Evansville, IN', 'time', '2:45 PM',
      'resortName', 'Bluegreen', 'callerName', '', 'callCenterTeam', 'Call Center 6', 'bookingDate', '11/16/2026',
      'confCxl', 'CONF', 'popNqReason', '', 'notes', '', 'columnE', ''))),
  jsonb_build_object(
    'spreadsheetId', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk', 'sheetId', '388144267', 'tabTitle', 'FL 11/18-11/19',
    'records', jsonb_build_array(jsonb_build_object(
      'bookingId', 'FL-100', 'sourceRow', '3', 'showCode', 'YES', 'salesman', 'LINKED TOKEN', 'salePrice', '6400.00',
      'firstName', 'Pat', 'lastName', 'Client', 'email', '', 'cell', '', 'location', 'Ocala, FL', 'time', '',
      'resortName', '', 'callerName', '', 'callCenterTeam', '', 'bookingDate', '', 'confCxl', '', 'popNqReason', '',
      'notes', '', 'columnE', '')))
)));
select test.check('master: import answers one row per show', (select count(*)::int from imported), 2);
select test.check('master: import stores the other rep''s deal',
  (select deal_count from imported where sheet_id = 1234), 1);
select test.check('master: import sale total for the other rep',
  (select sale_cents from imported where sheet_id = 1234), 100000::bigint);
select test.check('master: other rep''s tour is keyed to its spreadsheet',
  (select count(*)::int from public.tours
   where source_spreadsheet_id = '1Dm8kbTboT969YlyYdiiwV7gTlYIjLlGtyh11grqXKPY' and booking_id = 'C61120TW1'), 1);
select test.check('master: show row created for the other rep',
  (select name from public.shows where source_spreadsheet_id = '1Dm8kbTboT969YlyYdiiwV7gTlYIjLlGtyh11grqXKPY' and source_sheet_id = 1234),
  'IN 11/20-11/21');

-- Locked report rows name their spreadsheet.
select test.check('master: locked rows read as json',
  (select jsonb_typeof(public.published_locked_manifest_shows())), 'array');

-- Pruning removes stale rows of pushed shows only.
set role service_role;
select test.act_as_service();
insert into public.master_manifest (row_id, booking_id, manifest, spreadsheet_id, sheet_id, event_name, event_start, event_end, source_row, synced_at)
values
  ('C61120TW-OLD', 'C61120TW-OLD', 'Tabatha', '1Dm8kbTboT969YlyYdiiwV7gTlYIjLlGtyh11grqXKPY', 1234, 'IN 11/20-11/21', '2026-11-20', '2026-11-21', 90, '2026-01-01'),
  ('FL-OLD', 'FL-OLD', 'Mike W', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk', 388144267, 'FL 11/18-11/19', '2026-11-18', '2026-11-19', 90, '2026-01-01');
select test.check('master: prune removes the stale row of the pushed show',
  public.prune_master_manifest('2026-06-01'::timestamptz,
    '[{"spreadsheetId":"1Dm8kbTboT969YlyYdiiwV7gTlYIjLlGtyh11grqXKPY","sheetId":1234}]'::jsonb), 1);
select test.check('master: prune keeps rows of shows outside the push',
  (select count(*)::int from public.master_manifest where row_id = 'FL-OLD'), 1);
select test.check('master: prune keeps current rows of the pushed show',
  (select count(*)::int from public.master_manifest where sheet_id = 1234), 3);
select test.denied('master: prune refuses a missing timestamp',
  $$select public.prune_master_manifest(null, '[]'::jsonb)$$);
reset role;
select set_config('request.jwt.claims', '', false);
select test.denied('master: prune refuses a caller without the service role',
  $$select public.prune_master_manifest(now(), '[]'::jsonb)$$);

select n, case when ok then 'PASS' else 'FAIL' end as result, name, detail
from test.results
where name like 'master:%'
order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed
from test.results
where name like 'master:%';
