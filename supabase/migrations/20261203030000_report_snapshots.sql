-- Saved report reads. Opening a report uses the published snapshot.
-- A new snapshot becomes published only after its rows are stored.
-- A failed publish rolls back and leaves the previous published snapshot.

create table public.report_snapshots (
  id uuid primary key default gen_random_uuid(),
  spreadsheet_id text not null,
  state text not null,
  synced_at timestamptz not null default pg_catalog.now(),
  incomplete boolean not null default false,
  failure_message text,
  show_count integer not null default 0,
  row_count integer not null default 0,
  constraint report_snapshots_state_check check (state in ('publishing', 'published', 'archived', 'failed')),
  constraint report_snapshots_spreadsheet_check check (spreadsheet_id ~ '^[A-Za-z0-9_-]{8,200}$'),
  constraint report_snapshots_failure_check check (
    (state = 'failed' and failure_message is not null and char_length(failure_message) between 1 and 500)
    or (state <> 'failed' and failure_message is null)
  ),
  constraint report_snapshots_counts_check check (show_count >= 0 and row_count >= 0)
);

create unique index report_snapshots_one_published
  on public.report_snapshots (spreadsheet_id)
  where state = 'published';

create table public.report_snapshot_shows (
  snapshot_id uuid not null references public.report_snapshots (id) on delete cascade,
  spreadsheet_id text not null,
  sheet_id bigint not null,
  tab_title text not null,
  show_start date not null,
  show_end date not null,
  read_range text not null,
  team_lead_cell text,
  coverage jsonb,
  outside_column_rows integer[] not null,
  counts jsonb not null,
  position integer not null default 0,
  primary key (snapshot_id, sheet_id),
  constraint report_snapshot_shows_sheet_check check (sheet_id > 0),
  constraint report_snapshot_shows_title_check check (char_length(btrim(tab_title)) between 1 and 200),
  constraint report_snapshot_shows_range_check check (read_range ~ '^[A-Z]+1:[A-Z]+[1-9][0-9]*$'),
  constraint report_snapshot_shows_lead_check check (team_lead_cell is null or char_length(team_lead_cell) <= 500)
);

create table public.report_snapshot_rows (
  snapshot_id uuid not null references public.report_snapshots (id) on delete cascade,
  spreadsheet_id text not null,
  sheet_id bigint not null,
  source_row integer not null,
  section_label text,
  booking_id text not null,
  team text not null,
  conf_cxl text not null,
  show_code text not null,
  salesman text not null,
  sale_price text not null,
  primary key (snapshot_id, sheet_id, source_row),
  constraint report_snapshot_rows_show_fk
    foreign key (snapshot_id, sheet_id)
    references public.report_snapshot_shows (snapshot_id, sheet_id)
    on delete cascade,
  constraint report_snapshot_rows_row_check check (source_row >= 1),
  constraint report_snapshot_rows_booking_check check (char_length(btrim(booking_id)) between 1 and 200),
  constraint report_snapshot_rows_text_check check (
    char_length(team) <= 500
    and char_length(conf_cxl) <= 100
    and char_length(show_code) <= 100
    and char_length(salesman) <= 500
    and char_length(sale_price) <= 100
    and (section_label is null or char_length(section_label) <= 200)
  )
);

create table public.report_snapshot_gaps (
  snapshot_id uuid not null references public.report_snapshots (id) on delete cascade,
  spreadsheet_id text not null,
  sheet_id bigint not null,
  tab_title text not null,
  reason text not null,
  position integer not null default 0,
  primary key (snapshot_id, sheet_id),
  constraint report_snapshot_gaps_sheet_check check (sheet_id > 0),
  constraint report_snapshot_gaps_text_check check (
    char_length(btrim(tab_title)) between 1 and 200
    and char_length(btrim(reason)) between 1 and 500
  )
);

alter table public.report_snapshots enable row level security;
alter table public.report_snapshot_shows enable row level security;
alter table public.report_snapshot_rows enable row level security;
alter table public.report_snapshot_gaps enable row level security;

revoke all on table
  public.report_snapshots,
  public.report_snapshot_shows,
  public.report_snapshot_rows,
  public.report_snapshot_gaps
from public, anon, authenticated;

comment on table public.report_snapshots is
  'One published report read per spreadsheet. Failed syncs do not replace it.';

create or replace function public.publish_report_snapshot(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  claims_text text;
  claims jsonb;
  v_spreadsheet text;
  v_id uuid;
  v_show jsonb;
  v_show_position integer := 0;
  v_gap_position integer := 0;
  v_sheet bigint;
  v_title text;
  v_start date;
  v_end date;
  v_range text;
  v_lead text;
  v_coverage jsonb;
  v_outside integer[];
  v_counts jsonb;
  v_records jsonb;
  v_gap jsonb;
  v_incomplete boolean;
  v_shows integer;
  v_rows integer;
  v_synced timestamptz;
begin
  claims_text := pg_catalog.current_setting('request.jwt.claims', true);
  if claims_text is null or pg_catalog.btrim(claims_text) = '' then
    raise exception 'report_snapshot_service_required' using errcode = '42501';
  end if;
  begin
    claims := claims_text::jsonb;
  exception
    when invalid_text_representation then
      raise exception 'report_snapshot_service_required' using errcode = '42501';
  end;
  if pg_catalog.jsonb_typeof(claims) is distinct from 'object'
    or claims->>'role' is distinct from 'service_role' then
    raise exception 'report_snapshot_service_required' using errcode = '42501';
  end if;

  if payload is null or pg_catalog.jsonb_typeof(payload) is distinct from 'object'
    or pg_catalog.jsonb_typeof(payload -> 'shows') is distinct from 'array'
    or pg_catalog.jsonb_typeof(payload -> 'missingShows') is distinct from 'array' then
    raise exception 'report_snapshot_payload_invalid' using errcode = '22023';
  end if;
  v_spreadsheet := pg_catalog.btrim(coalesce(payload ->> 'spreadsheetId', ''));
  if v_spreadsheet !~ '^[A-Za-z0-9_-]{8,200}$' or coalesce(pg_catalog.jsonb_array_length(payload -> 'shows'), 0) < 1 then
    raise exception 'report_snapshot_payload_invalid' using errcode = '22023';
  end if;

  insert into public.report_snapshots (spreadsheet_id, state, incomplete)
  values (v_spreadsheet, 'publishing', false)
  returning id into v_id;

  for v_show in
    select value from pg_catalog.jsonb_array_elements(payload -> 'shows')
  loop
    if pg_catalog.jsonb_typeof(v_show) is distinct from 'object'
      or pg_catalog.btrim(coalesce(v_show ->> 'spreadsheetId', '')) is distinct from v_spreadsheet
      or coalesce(v_show ->> 'sheetId', '') !~ '^[1-9][0-9]*$'
      or coalesce(v_show ->> 'showStart', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or coalesce(v_show ->> 'showEnd', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or coalesce(v_show ->> 'range', '') !~ '^[A-Z]+1:[A-Z]+[1-9][0-9]*$'
      or pg_catalog.jsonb_typeof(v_show -> 'outsideColumnRows') is distinct from 'array'
      or pg_catalog.jsonb_typeof(v_show -> 'counts') is distinct from 'object'
      or pg_catalog.jsonb_typeof(v_show -> 'records') is distinct from 'array'
      or char_length(pg_catalog.btrim(coalesce(v_show ->> 'tab', ''))) not between 1 and 200 then
      raise exception 'report_snapshot_show_invalid' using errcode = '22023';
    end if;
    if v_show ? 'teamLeadCell'
      and pg_catalog.jsonb_typeof(v_show -> 'teamLeadCell') is distinct from 'string'
      and pg_catalog.jsonb_typeof(v_show -> 'teamLeadCell') is distinct from 'null' then
      raise exception 'report_snapshot_show_invalid' using errcode = '22023';
    end if;
    if v_show ? 'coverage'
      and pg_catalog.jsonb_typeof(v_show -> 'coverage') is distinct from 'object'
      and pg_catalog.jsonb_typeof(v_show -> 'coverage') is distinct from 'null' then
      raise exception 'report_snapshot_show_invalid' using errcode = '22023';
    end if;
    v_counts := v_show -> 'counts';
    if coalesce(v_counts ->> 'headerRows', '') !~ '^(0|[1-9][0-9]*)$'
      or coalesce(v_counts ->> 'blankRows', '') !~ '^(0|[1-9][0-9]*)$'
      or coalesce(v_counts ->> 'sessionRows', '') !~ '^(0|[1-9][0-9]*)$'
      or coalesce(v_counts ->> 'headingRows', '') !~ '^(0|[1-9][0-9]*)$'
      or coalesce(v_counts ->> 'records', '') !~ '^(0|[1-9][0-9]*)$' then
      raise exception 'report_snapshot_show_invalid' using errcode = '22023';
    end if;
    if exists (
      select 1
      from pg_catalog.jsonb_array_elements(v_show -> 'outsideColumnRows') as item(value)
      where pg_catalog.jsonb_typeof(item.value) is distinct from 'number'
        or coalesce(item.value #>> '{}', '') !~ '^[1-9][0-9]*$'
    ) then
      raise exception 'report_snapshot_show_invalid' using errcode = '22023';
    end if;
    if exists (
      select 1
      from pg_catalog.jsonb_array_elements(v_show -> 'records') as item(value)
      where pg_catalog.jsonb_typeof(item.value) is distinct from 'object'
        or item.value ?| array['paymentStatus', 'officeStatus', 'officeCancellation', 'dealStatus', 'deed', 'employeeId']
        or coalesce(item.value ->> 'sourceRow', '') !~ '^[1-9][0-9]*$'
        or char_length(pg_catalog.btrim(coalesce(item.value ->> 'bookingId', ''))) not between 1 and 200
        or pg_catalog.jsonb_typeof(item.value -> 'team') is distinct from 'string'
        or pg_catalog.jsonb_typeof(item.value -> 'confCxl') is distinct from 'string'
        or pg_catalog.jsonb_typeof(item.value -> 'showCode') is distinct from 'string'
        or pg_catalog.jsonb_typeof(item.value -> 'salesman') is distinct from 'string'
        or pg_catalog.jsonb_typeof(item.value -> 'salePrice') is distinct from 'string'
        or (
          item.value ? 'sectionLabel'
          and pg_catalog.jsonb_typeof(item.value -> 'sectionLabel') is distinct from 'string'
          and pg_catalog.jsonb_typeof(item.value -> 'sectionLabel') is distinct from 'null'
        )
    ) then
      raise exception 'report_snapshot_record_invalid' using errcode = '22023';
    end if;
    if (
      select count(*) from pg_catalog.jsonb_array_elements(v_show -> 'records')
    ) is distinct from (
      select count(distinct item.value ->> 'sourceRow')
      from pg_catalog.jsonb_array_elements(v_show -> 'records') as item(value)
    ) then
      raise exception 'report_snapshot_duplicate_row' using errcode = '22023';
    end if;

    v_sheet := (v_show ->> 'sheetId')::bigint;
    v_title := v_show ->> 'tab';
    v_start := (v_show ->> 'showStart')::date;
    v_end := (v_show ->> 'showEnd')::date;
    v_range := v_show ->> 'range';
    v_lead := v_show ->> 'teamLeadCell';
    v_coverage := v_show -> 'coverage';
    select coalesce(
      pg_catalog.array_agg((item.value #>> '{}')::integer order by item.ordinality),
      '{}'::integer[]
    )
      into v_outside
    from pg_catalog.jsonb_array_elements(v_show -> 'outsideColumnRows') with ordinality as item(value, ordinality);
    v_records := v_show -> 'records';
    if v_end < v_start or (v_lead is not null and pg_catalog.char_length(v_lead) > 500) then
      raise exception 'report_snapshot_show_invalid' using errcode = '22023';
    end if;

    insert into public.report_snapshot_shows (
      snapshot_id, spreadsheet_id, sheet_id, tab_title, show_start, show_end,
      read_range, team_lead_cell, coverage, outside_column_rows, counts, position
    ) values (
      v_id, v_spreadsheet, v_sheet, v_title, v_start, v_end,
      v_range, v_lead, v_coverage, v_outside, v_counts, v_show_position
    );
    v_show_position := v_show_position + 1;

    insert into public.report_snapshot_rows (
      snapshot_id, spreadsheet_id, sheet_id, source_row, section_label,
      booking_id, team, conf_cxl, show_code, salesman, sale_price
    )
    select
      v_id,
      v_spreadsheet,
      v_sheet,
      item."sourceRow",
      item."sectionLabel",
      item."bookingId",
      item.team,
      item."confCxl",
      item."showCode",
      item.salesman,
      item."salePrice"
    from pg_catalog.jsonb_to_recordset(v_records) as item(
      "sourceRow" integer,
      "sectionLabel" text,
      "bookingId" text,
      team text,
      "confCxl" text,
      "showCode" text,
      salesman text,
      "salePrice" text
    );
  end loop;

  for v_gap in
    select value from pg_catalog.jsonb_array_elements(payload -> 'missingShows')
  loop
    if pg_catalog.jsonb_typeof(v_gap) is distinct from 'object'
      or pg_catalog.btrim(coalesce(v_gap ->> 'spreadsheetId', '')) is distinct from v_spreadsheet
      or coalesce(v_gap ->> 'sheetId', '') !~ '^[1-9][0-9]*$'
      or char_length(pg_catalog.btrim(coalesce(v_gap ->> 'tab', ''))) not between 1 and 200
      or char_length(pg_catalog.btrim(coalesce(v_gap ->> 'reason', ''))) not between 1 and 500 then
      raise exception 'report_snapshot_gap_invalid' using errcode = '22023';
    end if;
    insert into public.report_snapshot_gaps (snapshot_id, spreadsheet_id, sheet_id, tab_title, reason, position)
    values (v_id, v_spreadsheet, (v_gap ->> 'sheetId')::bigint, v_gap ->> 'tab', v_gap ->> 'reason', v_gap_position);
    v_gap_position := v_gap_position + 1;
  end loop;

  if exists (
    select 1
    from public.report_snapshot_gaps as gap
    join public.report_snapshot_shows as show
      on show.snapshot_id = gap.snapshot_id
     and show.sheet_id = gap.sheet_id
    where gap.snapshot_id = v_id
  ) then
    raise exception 'report_snapshot_gap_invalid' using errcode = '22023';
  end if;

  select
    exists (
      select 1
      from public.report_snapshot_shows as show
      where show.snapshot_id = v_id
        and (
          show.coverage is null
          or coalesce(show.coverage ->> 'complete', '') is distinct from 'true'
        )
    )
    or exists (
      select 1 from public.report_snapshot_gaps as gap where gap.snapshot_id = v_id
    )
  into v_incomplete;

  select count(*)::integer into v_shows
  from public.report_snapshot_shows as show
  where show.snapshot_id = v_id;
  select count(*)::integer into v_rows
  from public.report_snapshot_rows as source_row
  where source_row.snapshot_id = v_id;
  v_synced := pg_catalog.clock_timestamp();

  update public.report_snapshots
  set state = 'archived'
  where spreadsheet_id = v_spreadsheet
    and state = 'published';

  update public.report_snapshots
  set
    state = 'published',
    synced_at = v_synced,
    incomplete = v_incomplete,
    show_count = v_shows,
    row_count = v_rows
  where id = v_id;

  delete from public.report_snapshots
  where spreadsheet_id = v_spreadsheet
    and state = 'archived';

  delete from public.report_snapshots
  where spreadsheet_id = v_spreadsheet
    and state = 'failed';

  return pg_catalog.jsonb_build_object(
    'id', v_id,
    'syncedAt', v_synced,
    'showCount', v_shows,
    'rowCount', v_rows,
    'incomplete', v_incomplete
  );
end;
$function$;

create or replace function public.record_report_sync_failure(
  p_spreadsheet_id text,
  p_message text
)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  claims_text text;
  claims jsonb;
  v_spreadsheet text;
  v_message text;
begin
  claims_text := pg_catalog.current_setting('request.jwt.claims', true);
  if claims_text is null or pg_catalog.btrim(claims_text) = '' then
    raise exception 'report_snapshot_service_required' using errcode = '42501';
  end if;
  begin
    claims := claims_text::jsonb;
  exception
    when invalid_text_representation then
      raise exception 'report_snapshot_service_required' using errcode = '42501';
  end;
  if pg_catalog.jsonb_typeof(claims) is distinct from 'object'
    or claims->>'role' is distinct from 'service_role' then
    raise exception 'report_snapshot_service_required' using errcode = '42501';
  end if;

  v_spreadsheet := pg_catalog.btrim(coalesce(p_spreadsheet_id, ''));
  v_message := pg_catalog.left(pg_catalog.btrim(coalesce(p_message, '')), 500);
  if v_spreadsheet !~ '^[A-Za-z0-9_-]{8,200}$' or v_message = '' then
    raise exception 'report_snapshot_failure_invalid' using errcode = '22023';
  end if;

  insert into public.report_snapshots (spreadsheet_id, state, incomplete, failure_message)
  values (v_spreadsheet, 'failed', true, v_message);
end;
$function$;

create or replace function public.current_report_snapshot()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_shows jsonb;
  v_gaps jsonb;
  v_snapshots jsonb;
  v_failure jsonb;
begin
  if (select auth.uid()) is null
    or not exists (
      select 1
      from public.employee_private as person
      join public.employee_roles as role_row
        on role_row.employee_id = person.employee_id
       and role_row.role = 'admin'::public.app_role
      where person.auth_user_id = (select auth.uid())
    )
  then
    raise exception 'admin_required' using errcode = '42501';
  end if;

  select coalesce(pg_catalog.jsonb_agg(item.snapshot_json order by item.spreadsheet_id), '[]'::jsonb)
    into v_snapshots
  from (
    select
      published.spreadsheet_id,
      pg_catalog.jsonb_build_object(
        'spreadsheetId', published.spreadsheet_id,
        'syncedAt', published.synced_at,
        'incomplete', published.incomplete,
        'showCount', published.show_count,
        'rowCount', published.row_count
      ) as snapshot_json
    from public.report_snapshots as published
    where published.state = 'published'
  ) as item;

  select pg_catalog.jsonb_build_object(
    'at', failed.synced_at,
    'spreadsheetId', failed.spreadsheet_id,
    'message', failed.failure_message
  )
    into v_failure
  from public.report_snapshots as failed
  where failed.state = 'failed'
    and not exists (
      select 1
      from public.report_snapshots as published
      where published.spreadsheet_id = failed.spreadsheet_id
        and published.state = 'published'
        and published.synced_at >= failed.synced_at
    )
  order by failed.synced_at desc
  limit 1;

  select coalesce(pg_catalog.jsonb_agg(item.show_json order by item.spreadsheet_id, item.position, item.sheet_id), '[]'::jsonb)
    into v_shows
  from (
    select
      show.spreadsheet_id,
      show.position,
      show.sheet_id,
      pg_catalog.jsonb_build_object(
        'spreadsheetId', show.spreadsheet_id,
        'sheetId', show.sheet_id,
        'tab', show.tab_title,
        'showStart', show.show_start,
        'showEnd', show.show_end,
        'range', show.read_range,
        'teamLeadCell', show.team_lead_cell,
        'coverage', show.coverage,
        'outsideColumnRows', pg_catalog.to_jsonb(show.outside_column_rows),
        'counts', show.counts,
        'records', coalesce((
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'sourceRow', source_row.source_row,
              'sectionLabel', source_row.section_label,
              'bookingId', source_row.booking_id,
              'team', source_row.team,
              'confCxl', source_row.conf_cxl,
              'showCode', source_row.show_code,
              'salesman', source_row.salesman,
              'salePrice', source_row.sale_price
            )
            order by source_row.source_row
          )
          from public.report_snapshot_rows as source_row
          where source_row.snapshot_id = show.snapshot_id
            and source_row.sheet_id = show.sheet_id
        ), '[]'::jsonb)
      ) as show_json
    from public.report_snapshot_shows as show
    join public.report_snapshots as published
      on published.id = show.snapshot_id
     and published.state = 'published'
  ) as item;

  select coalesce(pg_catalog.jsonb_agg(item.gap_json order by item.spreadsheet_id, item.position, item.sheet_id), '[]'::jsonb)
    into v_gaps
  from (
    select
      gap.spreadsheet_id,
      gap.position,
      gap.sheet_id,
      pg_catalog.jsonb_build_object(
        'spreadsheetId', gap.spreadsheet_id,
        'tab', gap.tab_title,
        'sheetId', gap.sheet_id,
        'reason', gap.reason
      ) as gap_json
    from public.report_snapshot_gaps as gap
    join public.report_snapshots as published
      on published.id = gap.snapshot_id
     and published.state = 'published'
  ) as item;

  return pg_catalog.jsonb_build_object(
    'syncedAt', (
      select min(published.synced_at)
      from public.report_snapshots as published
      where published.state = 'published'
    ),
    'incomplete', coalesce((
      select pg_catalog.bool_or(published.incomplete)
      from public.report_snapshots as published
      where published.state = 'published'
    ), false),
    'lastFailure', v_failure,
    'snapshots', v_snapshots,
    'shows', v_shows,
    'missingShows', v_gaps
  );
end;
$function$;

revoke all on function public.publish_report_snapshot(jsonb) from public, anon, authenticated;
revoke all on function public.record_report_sync_failure(text, text) from public, anon, authenticated;
revoke all on function public.current_report_snapshot() from public, anon, authenticated;

grant execute on function public.publish_report_snapshot(jsonb) to service_role;
grant execute on function public.record_report_sync_failure(text, text) to service_role;
grant execute on function public.current_report_snapshot() to authenticated;

comment on function public.publish_report_snapshot(jsonb) is
  'Replaces the published report snapshot for one spreadsheet after its rows are stored.';
comment on function public.record_report_sync_failure(text, text) is
  'Records a failed sync without changing the published snapshot.';
comment on function public.current_report_snapshot() is
  'Admin read of every published report snapshot. It does not read a spreadsheet.';
