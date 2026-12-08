-- Seminar reporting: show-level presenter and director, Paid in Full confirmation,
-- and the provisional Friday commission cutoff.
-- Existing paid_in_full rows are not backfilled with a confirmation time.

alter table public.deals
  add column paid_in_full_at timestamp with time zone,
  add column paid_in_full_by uuid references public.people (id);

alter table public.deals
  add constraint deals_paid_confirmation_pair check (
    (paid_in_full_at is null) = (paid_in_full_by is null)
  ),
  add constraint deals_paid_confirmation_status check (
    confirmed_status = 'paid_in_full'::public.deal_status
    or (paid_in_full_at is null and paid_in_full_by is null)
  );

comment on column public.deals.paid_in_full_at is
  'When this contract was marked Paid in Full. Null on older rows means the confirmation time was not recorded. It is not invented.';

comment on column public.deals.paid_in_full_by is
  'people.id of the support or admin account that confirmed Paid in Full. Cleared when the deal leaves Paid in Full.';

create or replace function public.set_deal_status(target_deal uuid, next_status text)
returns table(deal_id uuid, confirmed_status text)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  stored_status public.deal_status;
  confirmer uuid;
begin
  if next_status is null
    or next_status not in ('pending', 'paid_in_full', 'canceled') then
    raise exception 'deal status must be pending, paid in full, or canceled'
      using errcode = '22023';
  end if;

  if (select auth.uid()) is null
    or not exists (
      select 1
      from public.employee_private as person
      join public.employee_roles as role_row
        on role_row.employee_id = person.employee_id
      where person.auth_user_id = (select auth.uid())
        and role_row.role in (
          'admin'::public.app_role,
          'support'::public.app_role
        )
    ) then
    raise exception 'deal status is not available for this account'
      using errcode = '42501';
  end if;

  select person.employee_id
    into confirmer
  from public.employee_private as person
  where person.auth_user_id = (select auth.uid());

  update public.deals as deal
  set
    confirmed_status = next_status::public.deal_status,
    paid_in_full_at = case
      when next_status = 'paid_in_full' and deal.confirmed_status = 'paid_in_full'::public.deal_status then deal.paid_in_full_at
      when next_status = 'paid_in_full' then pg_catalog.clock_timestamp()
      else null
    end,
    paid_in_full_by = case
      when next_status = 'paid_in_full' and deal.confirmed_status = 'paid_in_full'::public.deal_status then deal.paid_in_full_by
      when next_status = 'paid_in_full' then confirmer
      else null
    end
  where deal.id = target_deal
  returning deal.confirmed_status into stored_status;

  if stored_status is null then
    raise exception 'deal status is not available for this account'
      using errcode = '42501';
  end if;

  return query
  select target_deal, stored_status::text;
end;
$function$;

-- TODO: CONFIRM WITH MIKE — The Friday commission cutoff and late-payment treatment are provisional business rules. Verify before production deployment.
create or replace function public.commission_cutoff(week_end date)
returns timestamp with time zone
language sql
immutable
set search_path to ''
as $function$
  select (week_end::timestamp + time '17:00') at time zone 'America/Chicago';
$function$;

comment on function public.commission_cutoff(date) is
  'Provisional: 5:00 PM America/Chicago on the Friday that ends the show commission week. Confirm with Mike before production.';

create or replace function public.commission_payment_timing(week_end date, paid_at timestamp with time zone)
returns text
language sql
immutable
set search_path to ''
as $function$
  select case
    when week_end is null then 'week_not_assigned'
    when paid_at is null then 'unconfirmed'
    when paid_at <= public.commission_cutoff(week_end) then 'in_period'
    else 'late'
  end;
$function$;

comment on function public.commission_payment_timing(date, timestamp with time zone) is
  'Provisional: in_period only at or before the Friday cutoff. late is not moved into a future commission period.';

create or replace function public.deal_payment_confirmations()
returns table(
  deal_id uuid,
  spreadsheet_id text,
  sheet_id bigint,
  booking_id text,
  confirmed_status text,
  sale_price numeric,
  paid_in_full_at timestamp with time zone,
  confirmed_by_code text
)
language plpgsql
stable
security definer
set search_path to ''
as $function$
begin
  if (select auth.uid()) is null
    or not (
      public.app_can('deals.all')
      or public.app_can('deals.change')
      or public.app_can('reports.current')
      or public.app_can('reports.delayed')
    )
  then
    raise exception 'payment confirmations are not available for this account'
      using errcode = '42501';
  end if;

  return query
  select
    deal.id,
    tour.source_spreadsheet_id,
    tour.source_sheet_id,
    tour.booking_id,
    deal.confirmed_status::text,
    deal.sale_price,
    deal.paid_in_full_at,
    private.employee_code
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  left join public.person_private as private on private.person_id = deal.paid_in_full_by
  order by tour.source_spreadsheet_id, tour.source_sheet_id, tour.booking_id;
end;
$function$;

revoke all on function public.commission_cutoff(date) from public, anon;
revoke all on function public.commission_payment_timing(date, timestamp with time zone) from public, anon;
revoke all on function public.deal_payment_confirmations() from public, anon;
grant execute on function public.commission_cutoff(date) to authenticated;
grant execute on function public.commission_payment_timing(date, timestamp with time zone) to authenticated;
grant execute on function public.deal_payment_confirmations() to authenticated;

alter table public.report_snapshot_shows
  add column presenter_name text,
  add column director_name text,
  add column header_note text,
  add column header_inspected boolean not null default false;

alter table public.report_snapshot_shows
  add constraint report_snapshot_shows_presenter_name check (
    presenter_name is null or char_length(btrim(presenter_name)) between 1 and 80
  ),
  add constraint report_snapshot_shows_director_name check (
    director_name is null or char_length(btrim(director_name)) between 1 and 80
  ),
  add constraint report_snapshot_shows_header_note check (
    header_note is null or char_length(header_note) between 1 and 500
  );

comment on column public.report_snapshot_shows.presenter_name is
  'Show-level presenter from a labeled header cell. Null means the label was missing or not one person.';

comment on column public.report_snapshot_shows.director_name is
  'Show-level director from a labeled header cell. Null means the label was missing or not one person.';

comment on column public.report_snapshot_shows.header_note is
  'Missing or inconsistent header names. Empty when the labeled names were consistent.';

comment on column public.report_snapshot_shows.header_inspected is
  'True only for a snapshot published after the header above the blue line was read. Older snapshots stay false.';

comment on function public.show_profit_loss() is
  'We Got Paid sums each Paid in Full deal sale price once for the tour''s original show. Confirmation time does not move the amount. Written sales are not added. Late payments stay on that seminar.';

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
