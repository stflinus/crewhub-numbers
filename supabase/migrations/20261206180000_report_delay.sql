-- Four-week aggregate performance delay.
-- A reporting week is Saturday through Friday, America/Chicago.
-- reports.delayed sees a completed week only when its Friday is at least 28 days old.
-- reports.current is not filtered. Own deals, team deals, and approved pay are not filtered.

insert into public.role_permissions (role, permission, provisional)
values ('support', 'reports.current', false)
on conflict (role, permission) do nothing;

create or replace function public.report_release_friday(as_of date)
returns date
language sql
immutable
set search_path to ''
as $function$
  select case
    when as_of is null then null::date
    else (as_of - 28)
      - (((pg_catalog.date_part('dow', (as_of - 28)::timestamp))::integer + 2) % 7)
  end;
$function$;

comment on function public.report_release_friday(date) is
  'Latest Friday of a completed reporting week at least 28 days before as_of. Weeks ending after this Friday stay hidden from reports.delayed.';

create or replace function public.report_show_released(show_start date, show_end date, as_of date)
returns boolean
language sql
stable
set search_path to ''
as $function$
  select exists (
    select 1
    from public.commission_show_week(show_start, show_end) as week
    where week.week_end is not null
      and week.week_end <= public.report_release_friday(as_of)
  );
$function$;

comment on function public.report_show_released(date, date, date) is
  'True when the show occupies one Saturday–Friday week and that Friday is released. A week that crosses Friday is not released.';

revoke all on function public.report_release_friday(date) from public, anon;
revoke all on function public.report_show_released(date, date, date) from public, anon;
grant execute on function public.report_release_friday(date) to authenticated;
grant execute on function public.report_show_released(date, date, date) to authenticated;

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
declare
  v_as_of date;
  v_open boolean;
begin
  v_as_of := public.chicago_civil_date(pg_catalog.clock_timestamp());
  v_open := public.app_can('reports.current')
    or public.app_can('deals.all')
    or public.app_can('deals.change');
  if (select auth.uid()) is null
    or not (
      v_open
      or public.app_can('reports.delayed')
      or public.app_can('deals.own')
      or public.app_can('deals.team')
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
  where v_open
    or (
      public.app_can('reports.delayed')
      and exists (
        select 1
        from public.report_snapshot_shows as show
        join public.report_snapshots as published
          on published.id = show.snapshot_id
         and published.state = 'published'
        where show.spreadsheet_id = tour.source_spreadsheet_id
          and show.sheet_id = tour.source_sheet_id
          and public.report_show_released(show.show_start, show.show_end, v_as_of)
      )
    )
    or deal.id in (select mine.deal_id from public.my_deals() as mine)
    or (
      public.app_can('deals.team')
      and deal.id in (select team_row.deal_id from public.team_deals() as team_row)
    )
  order by tour.source_spreadsheet_id, tour.source_sheet_id, tour.booking_id;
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

comment on function public.current_report_snapshot() is
  'Published performance snapshot. reports.current returns every show. reports.delayed returns released weeks only and omits sync failures and unpublished tabs.';
