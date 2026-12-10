-- Per-tour director/podium presenter from Master column C.
-- Mixed directors on one location stay valid and are not treated as missing.

alter table public.report_snapshot_rows
  add column if not exists director text not null default '';

alter table public.report_snapshot_rows
  drop constraint if exists report_snapshot_rows_director_check;

alter table public.report_snapshot_rows
  add constraint report_snapshot_rows_director_check
  check (char_length(director) <= 80);

comment on column public.report_snapshot_rows.director is
  'Master Manifest column C for this tour. Presenter/podium is the same person for now. Blank means unassigned.';

-- Backfill from stored Master rows when the snapshot sheet matches a Master location.
update public.report_snapshot_rows as snap
set director = coalesce(nullif(btrim(master.rep), ''), '')
from public.master_manifest as master
where snap.spreadsheet_id = master.spreadsheet_id
  and snap.sheet_id = master.sheet_id
  and snap.source_row = master.source_row
  and snap.director = '';

CREATE OR REPLACE FUNCTION public.publish_report_snapshot(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_presenter text;
  v_director text;
  v_header_note text;
  v_header_inspected boolean;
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
    if v_show ? 'presenterName'
      and pg_catalog.jsonb_typeof(v_show -> 'presenterName') is distinct from 'string'
      and pg_catalog.jsonb_typeof(v_show -> 'presenterName') is distinct from 'null' then
      raise exception 'report_snapshot_show_invalid' using errcode = '22023';
    end if;
    if v_show ? 'directorName'
      and pg_catalog.jsonb_typeof(v_show -> 'directorName') is distinct from 'string'
      and pg_catalog.jsonb_typeof(v_show -> 'directorName') is distinct from 'null' then
      raise exception 'report_snapshot_show_invalid' using errcode = '22023';
    end if;
    if v_show ? 'headerNote'
      and pg_catalog.jsonb_typeof(v_show -> 'headerNote') is distinct from 'string'
      and pg_catalog.jsonb_typeof(v_show -> 'headerNote') is distinct from 'null' then
      raise exception 'report_snapshot_show_invalid' using errcode = '22023';
    end if;
    if v_show ? 'headerInspected'
      and pg_catalog.jsonb_typeof(v_show -> 'headerInspected') is distinct from 'boolean' then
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
        or char_length(pg_catalog.btrim(coalesce(item.value ->> 'bookingId', ''))) > 200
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
        or (
          item.value ? 'popNqReason'
          and pg_catalog.jsonb_typeof(item.value -> 'popNqReason') is distinct from 'string'
          and pg_catalog.jsonb_typeof(item.value -> 'popNqReason') is distinct from 'null'
        )
        or (
          pg_catalog.jsonb_typeof(item.value -> 'popNqReason') = 'string'
          and pg_catalog.char_length(pg_catalog.btrim(item.value ->> 'popNqReason')) > 500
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
    v_presenter := nullif(pg_catalog.btrim(coalesce(v_show ->> 'presenterName', '')), '');
    v_director := nullif(pg_catalog.btrim(coalesce(v_show ->> 'directorName', '')), '');
    v_header_note := nullif(v_show ->> 'headerNote', '');
    v_header_inspected := coalesce((v_show ->> 'headerInspected')::boolean, false);
    v_coverage := v_show -> 'coverage';
    select coalesce(
      pg_catalog.array_agg((item.value #>> '{}')::integer order by item.ordinality),
      '{}'::integer[]
    )
      into v_outside
    from pg_catalog.jsonb_array_elements(v_show -> 'outsideColumnRows') with ordinality as item(value, ordinality);
    v_records := v_show -> 'records';
    if v_end < v_start
      or (v_lead is not null and pg_catalog.char_length(v_lead) > 500)
      or (v_presenter is not null and pg_catalog.char_length(v_presenter) > 80)
      or (v_director is not null and pg_catalog.char_length(v_director) > 80)
      or (v_header_note is not null and pg_catalog.char_length(v_header_note) > 500) then
      raise exception 'report_snapshot_show_invalid' using errcode = '22023';
    end if;

    insert into public.report_snapshot_shows (
      snapshot_id, spreadsheet_id, sheet_id, tab_title, show_start, show_end,
      read_range, team_lead_cell, presenter_name, director_name, header_note, header_inspected,
      coverage, outside_column_rows, counts, position
    ) values (
      v_id, v_spreadsheet, v_sheet, v_title, v_start, v_end,
      v_range, v_lead, v_presenter, v_director, v_header_note, v_header_inspected,
      v_coverage, v_outside, v_counts, v_show_position
    );
    v_show_position := v_show_position + 1;

    insert into public.report_snapshot_rows (
      snapshot_id, spreadsheet_id, sheet_id, source_row, section_label,
      booking_id, team, conf_cxl, show_code, salesman, sale_price, pop_nq_reason, director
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
      item."salePrice",
      case
        when item."popNqReason" is null then null
        else pg_catalog.btrim(item."popNqReason")
      end,
      coalesce(item.director, '')
    from pg_catalog.jsonb_to_recordset(v_records) as item(
      "sourceRow" integer,
      "sectionLabel" text,
      "bookingId" text,
      team text,
      "confCxl" text,
      "showCode" text,
      salesman text,
      "salePrice" text,
      "popNqReason" text,
      director text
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
$function$
;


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
  v_current boolean;
  v_as_of date;
  v_incomplete boolean;
begin
  v_as_of := public.chicago_civil_date(pg_catalog.clock_timestamp());
  v_current := public.app_can('reports.current');
  if (select auth.uid()) is null
    or not (v_current or public.app_can('reports.delayed'))
  then
    raise exception 'report_access_required' using errcode = '42501';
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
        'presenterName', show.presenter_name,
        'directorName', show.director_name,
        'headerNote', show.header_note,
        'headerInspected', show.header_inspected,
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
              'salePrice', source_row.sale_price,
              'popNqReason', source_row.pop_nq_reason,
              'director', source_row.director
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
    where v_current
      or public.report_show_released(show.show_start, show.show_end, v_as_of)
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

  v_incomplete := coalesce((
    select pg_catalog.bool_or(published.incomplete)
    from public.report_snapshots as published
    where published.state = 'published'
  ), false);

  if not v_current then
    v_failure := null;
    v_gaps := '[]'::jsonb;
    v_incomplete := false;
    select coalesce(pg_catalog.jsonb_agg(item.snapshot_json order by item.spreadsheet_id), '[]'::jsonb)
      into v_snapshots
    from (
      select
        published.spreadsheet_id,
        pg_catalog.jsonb_build_object(
          'spreadsheetId', published.spreadsheet_id,
          'syncedAt', published.synced_at,
          'incomplete', false,
          'showCount', count(show.sheet_id),
          'rowCount', coalesce(sum(row_counts.row_count), 0)
        ) as snapshot_json
      from public.report_snapshots as published
      left join public.report_snapshot_shows as show
        on show.snapshot_id = published.id
       and public.report_show_released(show.show_start, show.show_end, v_as_of)
      left join lateral (
        select count(*)::integer as row_count
        from public.report_snapshot_rows as source_row
        where source_row.snapshot_id = show.snapshot_id
          and source_row.sheet_id = show.sheet_id
      ) as row_counts on show.sheet_id is not null
      where published.state = 'published'
      group by published.spreadsheet_id, published.synced_at
    ) as item;
  end if;

  return pg_catalog.jsonb_build_object(
    'syncedAt', (
      select min(published.synced_at)
      from public.report_snapshots as published
      where published.state = 'published'
    ),
    'incomplete', v_incomplete,
    'access', case when v_current then 'current' else 'delayed' end,
    'releaseThrough', case
      when v_current then null
      else pg_catalog.to_char(public.report_release_friday(v_as_of), 'YYYY-MM-DD')
    end,
    'lastFailure', v_failure,
    'snapshots', v_snapshots,
    'shows', v_shows,
    'missingShows', v_gaps
  );
end;
$function$;

create or replace function public.published_locked_manifest_shows()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rows jsonb;
begin
  perform public.assert_manifest_service_role();
  select coalesce(pg_catalog.jsonb_agg(item.show_json), '[]'::jsonb)
    into v_rows
  from (
    select pg_catalog.jsonb_build_object(
      'spreadsheetId', show.spreadsheet_id,
      'sheetId', show.sheet_id,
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
            'salePrice', source_row.sale_price,
            'popNqReason', source_row.pop_nq_reason,
            'director', source_row.director
          )
          order by source_row.source_row
        )
        from public.report_snapshot_rows as source_row
        where source_row.snapshot_id = show.snapshot_id
          and source_row.sheet_id = show.sheet_id
      ), '[]'::jsonb)
    ) as show_json
    from public.report_snapshot_shows as show
    join public.report_snapshots as snapshot
      on snapshot.id = show.snapshot_id
     and snapshot.state = 'published'
    where exists (
      select 1
      from public.verified_manifest_shows() as catalog
      cross join lateral public.commission_show_week(catalog.show_start, catalog.show_end) as week
      join public.manifest_week_locks as week_lock on week_lock.week_end = week.week_end
      where catalog.spreadsheet_id = show.spreadsheet_id
        and catalog.sheet_id = show.sheet_id
        and week.week_end is not null
    )
  ) as item;
  return v_rows;
end;
$$;

comment on function public.published_locked_manifest_shows() is
  'Published rows for locked reporting weeks, with spreadsheet, popNqReason, and per-tour director from Master column C. A later sync keeps locked sale fields, backfills a missing POP/NQ reason from the fresh read when present, and may append a new booking.';
