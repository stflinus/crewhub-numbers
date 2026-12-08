-- Weekly manifest sync. Monday 03:00 America/Chicago.
-- pg_cron stores the schedule in UTC. 03:00 Central is 09:00 UTC during standard time
-- and 08:00 UTC during daylight time. Both hours are scheduled, and manifest_sync_is_due
-- runs the sync only when the Chicago clock is Monday 03:00. The 2026 transitions are
-- Sunday March 8 and Sunday November 1, so Monday 03:00 is never the skipped or repeated hour.

create table public.manifest_sync_jobs (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  status text not null,
  started_at timestamp with time zone not null default pg_catalog.clock_timestamp(),
  finished_at timestamp with time zone,
  failure_message text,
  constraint manifest_sync_jobs_source_known check (source in ('manual', 'schedule')),
  constraint manifest_sync_jobs_status_known check (status in ('running', 'succeeded', 'failed'))
);

create unique index manifest_sync_one_running
  on public.manifest_sync_jobs ((true))
  where status = 'running';

create table public.manifest_week_locks (
  week_end date primary key,
  locked_at timestamp with time zone not null default pg_catalog.clock_timestamp(),
  job_id uuid not null references public.manifest_sync_jobs (id)
);

alter table public.manifest_sync_jobs enable row level security;
alter table public.manifest_week_locks enable row level security;
revoke all on public.manifest_sync_jobs from public, anon, authenticated;
revoke all on public.manifest_week_locks from public, anon, authenticated;

create function public.manifest_sync_is_due(as_of timestamp with time zone)
returns boolean
language sql
stable
set search_path = ''
as $$
  select extract(isodow from local_time.chicago) = 1
    and extract(hour from local_time.chicago) = 3
    and extract(minute from local_time.chicago) = 0
  from (select as_of at time zone 'America/Chicago' as chicago) as local_time
$$;

comment on function public.manifest_sync_is_due(timestamp with time zone) is
  'True only at Monday 03:00 America/Chicago. Standard time and daylight time both match because the clock is converted before the hour is read.';

create function public.manifest_sheet_week_locked(p_spreadsheet text, p_sheet bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.verified_manifest_shows() as catalog
    cross join lateral public.commission_show_week(catalog.show_start, catalog.show_end) as week
    join public.manifest_week_locks as week_lock on week_lock.week_end = week.week_end
    where catalog.spreadsheet_id = p_spreadsheet
      and catalog.sheet_id = p_sheet
      and week.week_end is not null
  )
$$;

comment on function public.manifest_sheet_week_locked(text, bigint) is
  'True when the verified show belongs to a reporting week that a successful sync has locked.';

create function public.refresh_tour_assignments(target_tour uuid, source_salesman text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.tour_assignments as assigned
  where assigned.tour_id = target_tour
    and not exists (
      select 1
      from public.preview_tour_assignments(source_salesman) as resolved
      where resolved.token_position = assigned.position
        and resolved.source_name = assigned.source_name
        and assigned.employee_id is not null
    );

  insert into public.tour_assignments (tour_id, position, source_name, employee_id, resolution)
  select target_tour, resolved.token_position, resolved.source_name, resolved.employee_id, resolved.resolution
  from public.preview_tour_assignments(source_salesman) as resolved
  on conflict (tour_id, position) do update
  set
    source_name = excluded.source_name,
    employee_id = case
      when public.tour_assignments.source_name = excluded.source_name
        and public.tour_assignments.employee_id is not null
      then public.tour_assignments.employee_id
      else excluded.employee_id
    end,
    resolution = case
      when public.tour_assignments.source_name = excluded.source_name
        and public.tour_assignments.employee_id is not null
      then public.tour_assignments.resolution
      else excluded.resolution
    end;
end;
$$;

comment on function public.refresh_tour_assignments(uuid, text) is
  'Rebuilds salesman assignments from the manifest. An employee already stored for the same source name is kept.';

create function public.assert_manifest_service_role()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  claims_text text;
  claims jsonb;
begin
  claims_text := pg_catalog.current_setting('request.jwt.claims', true);
  if claims_text is null or pg_catalog.btrim(claims_text) = '' then
    raise exception 'manifest_sync_service_required' using errcode = '42501';
  end if;
  begin
    claims := claims_text::jsonb;
  exception
    when invalid_text_representation then
      raise exception 'manifest_sync_service_required' using errcode = '42501';
  end;
  if pg_catalog.jsonb_typeof(claims) is distinct from 'object'
    or claims->>'role' is distinct from 'service_role' then
    raise exception 'manifest_sync_service_required' using errcode = '42501';
  end if;
end;
$$;

create function public.begin_manifest_sync(p_source text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform public.assert_manifest_service_role();
  if p_source is null or p_source not in ('manual', 'schedule') then
    raise exception 'manifest_sync_source_invalid' using errcode = '22023';
  end if;

  update public.manifest_sync_jobs
  set
    status = 'failed',
    finished_at = pg_catalog.clock_timestamp(),
    failure_message = 'The sync did not finish and the lock was released.'
  where status = 'running'
    and started_at < pg_catalog.clock_timestamp() - interval '45 minutes';

  begin
    insert into public.manifest_sync_jobs (source, status)
    values (p_source, 'running')
    returning id into v_id;
  exception
    when unique_violation then
      raise exception 'manifest_sync_in_progress' using errcode = '55P03';
  end;
  return v_id;
end;
$$;

comment on function public.begin_manifest_sync(text) is
  'Starts one manifest sync. A second start fails until the first finishes.';

create function public.finish_manifest_sync(p_job uuid, p_status text, p_message text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform public.assert_manifest_service_role();
  if p_status is null or p_status not in ('succeeded', 'failed') then
    raise exception 'manifest_sync_status_invalid' using errcode = '22023';
  end if;

  update public.manifest_sync_jobs
  set
    status = p_status,
    finished_at = pg_catalog.clock_timestamp(),
    failure_message = case
      when p_status = 'failed' then pg_catalog.left(pg_catalog.btrim(coalesce(p_message, 'manifest_sync_failed')), 500)
      else null
    end
  where id = p_job
    and status = 'running'
  returning id into v_id;

  if v_id is null or p_status <> 'succeeded' then
    return;
  end if;

  insert into public.manifest_week_locks (week_end, job_id)
  select distinct week.week_end, p_job
  from public.verified_manifest_shows() as catalog
  cross join lateral public.commission_show_week(catalog.show_start, catalog.show_end) as week
  where week.week_end is not null
    and week.week_end < (pg_catalog.clock_timestamp() at time zone 'America/Chicago')::date
  on conflict (week_end) do nothing;
end;
$$;

comment on function public.finish_manifest_sync(uuid, text, text) is
  'Finishes a sync. Success locks each completed Saturday-Friday week and does not lock the week still in progress.';

create function public.published_locked_manifest_shows()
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
  'Published rows for locked reporting weeks. A later sync keeps these rows and may append a new booking.';

revoke all on function public.manifest_sync_is_due(timestamp with time zone) from public, anon, authenticated;
revoke all on function public.manifest_sheet_week_locked(text, bigint) from public, anon, authenticated;
revoke all on function public.refresh_tour_assignments(uuid, text) from public, anon, authenticated;
revoke all on function public.assert_manifest_service_role() from public, anon, authenticated;
revoke all on function public.begin_manifest_sync(text) from public, anon, authenticated;
revoke all on function public.finish_manifest_sync(uuid, text, text) from public, anon, authenticated;
revoke all on function public.published_locked_manifest_shows() from public, anon, authenticated;
grant execute on function public.begin_manifest_sync(text) to service_role;
grant execute on function public.finish_manifest_sync(uuid, text, text) to service_role;
grant execute on function public.published_locked_manifest_shows() to service_role;

CREATE OR REPLACE FUNCTION public.import_verified_manifest_deals(payload jsonb)
 RETURNS TABLE(sheet_id bigint, deal_count integer, sale_cents bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  claims_text text;
  claims jsonb;
  sheet_item jsonb;
  record_item jsonb;
  v_spreadsheet text;
  v_sheet bigint;
  v_title text;
  v_show_id uuid;
  v_booking text;
  v_show_code text;
  v_salesman text;
  v_sale_text text;
  v_price numeric;
  v_row integer;
  v_tour_id uuid;
  v_token_count integer;
  v_expected_count integer;
  v_expected_cents bigint;
  v_stored_count integer;
  v_stored_cents bigint;
  v_verified integer;
  v_week_locked boolean;
begin
  claims_text := pg_catalog.current_setting('request.jwt.claims', true);
  if claims_text is null or pg_catalog.btrim(claims_text) = '' then
    raise exception 'Manifest deals are stored from the manifest read'
      using errcode = '42501';
  end if;
  begin
    claims := claims_text::jsonb;
  exception
    when invalid_text_representation then
      raise exception 'Manifest deals are stored from the manifest read'
        using errcode = '42501';
  end;
  if pg_catalog.jsonb_typeof(claims) is distinct from 'object'
    or claims->>'role' is distinct from 'service_role' then
    raise exception 'Manifest deals are stored from the manifest read'
      using errcode = '42501';
  end if;

  if payload is null or jsonb_typeof(payload) <> 'object' or jsonb_typeof(payload -> 'shows') <> 'array' then
    raise exception 'Manifest import payload must name the verified shows'
      using errcode = '22023';
  end if;
  if jsonb_array_length(payload -> 'shows') is distinct from (
    select count(*)::integer from public.verified_manifest_shows()
  ) or exists (
    select 1
    from public.verified_manifest_shows() as catalog
    where not exists (
      select 1
      from jsonb_array_elements(payload -> 'shows') as item(value)
      where btrim(coalesce(item.value ->> 'spreadsheetId', '')) = catalog.spreadsheet_id
        and coalesce(item.value ->> 'sheetId', '') = catalog.sheet_id::text
        and btrim(coalesce(item.value ->> 'tabTitle', '')) = catalog.show_name
    )
  ) then
    raise exception 'Manifest import must include every verified show'
      using errcode = '22023';
  end if;

  for sheet_item in
    select item.value
    from jsonb_array_elements(payload -> 'shows') as item(value)
  loop
    if jsonb_typeof(sheet_item) <> 'object' or jsonb_typeof(sheet_item -> 'records') <> 'array' then
      raise exception 'Manifest import show is invalid'
        using errcode = '22023';
    end if;
    v_spreadsheet := btrim(coalesce(sheet_item ->> 'spreadsheetId', ''));
    if coalesce(sheet_item ->> 'sheetId', '') !~ '^[0-9]+$' then
      raise exception 'Manifest import sheet id is invalid'
        using errcode = '22023';
    end if;
    v_sheet := (sheet_item ->> 'sheetId')::bigint;
    v_title := btrim(coalesce(sheet_item ->> 'tabTitle', ''));
    select count(*)::integer
    into v_verified
    from public.verified_show_dates(v_spreadsheet, v_sheet, v_title) as dates;
    if v_verified is distinct from 1 then
      raise exception 'Manifest import is limited to the verified shows'
        using errcode = '42501';
    end if;
    v_week_locked := public.manifest_sheet_week_locked(v_spreadsheet, v_sheet);

    if exists (
      select 1
      from (
        select btrim(item ->> 'bookingId') as booking_id
        from jsonb_array_elements(sheet_item -> 'records') as item
        where jsonb_typeof(item) = 'object'
        group by 1
        having count(*) > 1
      ) as duplicate_booking
    ) then
      raise exception 'A manifest booking is duplicated'
        using errcode = '22023';
    end if;

    v_expected_count := 0;
    v_expected_cents := 0;
    for record_item in
      select item.value
      from jsonb_array_elements(sheet_item -> 'records') as item(value)
    loop
      if jsonb_typeof(record_item) <> 'object' then
        raise exception 'A manifest record is invalid'
          using errcode = '22023';
      end if;
      v_booking := btrim(coalesce(record_item ->> 'bookingId', ''));
      v_show_code := btrim(coalesce(record_item ->> 'showCode', ''));
      v_sale_text := btrim(coalesce(record_item ->> 'salePrice', ''));
      v_price := public.sale_price_amount(v_sale_text);
      if v_booking = ''
        or v_show_code not in ('YES', 'POP', 'NQ')
        or v_price is null
        or btrim(coalesce(record_item ->> 'sourceRow', '')) !~ '^[1-9][0-9]{0,6}$' then
        raise exception 'A manifest record is not a written deal'
          using errcode = '22023';
      end if;
      select count(*)::integer
      into v_token_count
      from public.salesman_tokens(btrim(coalesce(record_item ->> 'salesman', ''))) as token;
      if v_token_count > 4 then
        raise exception 'A written manifest deal has more than four salesman names'
          using errcode = '22023';
      end if;
      v_expected_count := v_expected_count + 1;
      v_expected_cents := v_expected_cents + (v_price * 100)::bigint;
    end loop;

    select show.id
    into v_show_id
    from public.shows as show
    where show.source_spreadsheet_id = v_spreadsheet
      and show.source_sheet_id = v_sheet;
    if v_show_id is null then
      insert into public.shows (name, source_spreadsheet_id, source_sheet_id)
      values (v_title, v_spreadsheet, v_sheet)
      returning id into v_show_id;
    elsif not v_week_locked then
      update public.shows
      set name = v_title
      where id = v_show_id;
    end if;

    for record_item in
      select item.value
      from jsonb_array_elements(sheet_item -> 'records') as item(value)
    loop
      v_booking := btrim(record_item ->> 'bookingId');
      v_show_code := btrim(record_item ->> 'showCode');
      v_salesman := btrim(coalesce(record_item ->> 'salesman', ''));
      v_sale_text := btrim(record_item ->> 'salePrice');
      v_price := public.sale_price_amount(v_sale_text);
      v_row := btrim(record_item ->> 'sourceRow')::integer;

      select tour.id
      into v_tour_id
      from public.tours as tour
      where tour.source_spreadsheet_id = v_spreadsheet
        and tour.source_sheet_id = v_sheet
        and tour.booking_id = v_booking;

      if v_tour_id is null then
        insert into public.tours (
          show_id, source_spreadsheet_id, source_sheet_id, booking_id, source_row,
          client_given_name, client_family_name, client_email, client_cell,
          location_text, appointment_time, resort_name, caller_name, call_center_team,
          booking_date, conf_cxl, show_code, attended, salesman_text, sale_price_text,
          pop_nq_reason, source_notes, column_e
        )
        values (
          v_show_id, v_spreadsheet, v_sheet, v_booking, v_row,
          btrim(coalesce(record_item ->> 'firstName', '')),
          btrim(coalesce(record_item ->> 'lastName', '')),
          btrim(coalesce(record_item ->> 'email', '')),
          btrim(coalesce(record_item ->> 'cell', '')),
          btrim(coalesce(record_item ->> 'location', '')),
          btrim(coalesce(record_item ->> 'time', '')),
          btrim(coalesce(record_item ->> 'resortName', '')),
          btrim(coalesce(record_item ->> 'callerName', '')),
          btrim(coalesce(record_item ->> 'callCenterTeam', '')),
          btrim(coalesce(record_item ->> 'bookingDate', '')),
          btrim(coalesce(record_item ->> 'confCxl', '')),
          v_show_code, true, v_salesman, v_sale_text,
          btrim(coalesce(record_item ->> 'popNqReason', '')),
          btrim(coalesce(record_item ->> 'notes', '')),
          btrim(coalesce(record_item ->> 'columnE', ''))
        )
        returning id into v_tour_id;
      else
        if not v_week_locked then
          update public.tours as tour
          set
            show_id = v_show_id,
            source_row = v_row,
            client_given_name = btrim(coalesce(record_item ->> 'firstName', '')),
            client_family_name = btrim(coalesce(record_item ->> 'lastName', '')),
            client_email = btrim(coalesce(record_item ->> 'email', '')),
            client_cell = btrim(coalesce(record_item ->> 'cell', '')),
            location_text = btrim(coalesce(record_item ->> 'location', '')),
            appointment_time = btrim(coalesce(record_item ->> 'time', '')),
            resort_name = btrim(coalesce(record_item ->> 'resortName', '')),
            caller_name = btrim(coalesce(record_item ->> 'callerName', '')),
            call_center_team = btrim(coalesce(record_item ->> 'callCenterTeam', '')),
            booking_date = btrim(coalesce(record_item ->> 'bookingDate', '')),
            conf_cxl = btrim(coalesce(record_item ->> 'confCxl', '')),
            show_code = v_show_code,
            attended = true,
            salesman_text = v_salesman,
            sale_price_text = v_sale_text,
            pop_nq_reason = btrim(coalesce(record_item ->> 'popNqReason', '')),
            source_notes = btrim(coalesce(record_item ->> 'notes', '')),
            column_e = btrim(coalesce(record_item ->> 'columnE', ''))
          where tour.id = v_tour_id;
          perform public.refresh_tour_assignments(v_tour_id, v_salesman);
          perform public.sync_tour_road_teams(v_tour_id);
          update public.deals
          set sale_price = v_price
          where tour_id = v_tour_id;
        end if;
      end if;

      if v_tour_id is not null and not exists (
        select 1 from public.deals as deal where deal.tour_id = v_tour_id
      ) then
        insert into public.deals (tour_id, sale_price)
        values (v_tour_id, v_price);
        perform public.refresh_tour_assignments(v_tour_id, v_salesman);
        perform public.sync_tour_road_teams(v_tour_id);
      end if;
    end loop;

    select count(*)::integer, coalesce(sum((deal.sale_price * 100)::bigint), 0)
    into v_stored_count, v_stored_cents
    from public.deals as deal
    join public.tours as tour on tour.id = deal.tour_id
    where tour.source_spreadsheet_id = v_spreadsheet
      and tour.source_sheet_id = v_sheet
      and tour.booking_id in (
        select btrim(item ->> 'bookingId')
        from jsonb_array_elements(sheet_item -> 'records') as item
      );
    if v_week_locked then
      if v_stored_count is distinct from v_expected_count then
        raise exception 'Manifest deal totals did not reconcile'
          using errcode = '23514';
      end if;
    elsif v_stored_count is distinct from v_expected_count or v_stored_cents is distinct from v_expected_cents then
      raise exception 'Manifest deal totals did not reconcile'
        using errcode = '23514';
    end if;

    return query select v_sheet, v_stored_count, v_stored_cents;
  end loop;
end;
$function$;

create extension if not exists pg_cron with schema cron;
create extension if not exists pg_net;

do $schedule$
declare
  existing_job bigint;
begin
  if to_regclass('vault.secrets') is not null
    and not exists (select 1 from vault.secrets where name = 'cron_secret') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'cron_secret',
      'CrewHub database scheduler'
    );
  end if;

  select job.jobid
    into existing_job
  from cron.job as job
  where job.jobname = 'crewhub-manifest-monday';
  if existing_job is not null then
    perform cron.unschedule(existing_job);
  end if;

  perform cron.schedule(
    'crewhub-manifest-monday',
    '0 8,9 * * 1',
    $cron$
    select net.http_post(
      url := 'https://ipbuicieeqowtulemzmv.supabase.co/functions/v1/manifest-sync',
      headers := pg_catalog.jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'cron_secret'
          limit 1
        )
      ),
      body := '{"source":"schedule"}'::jsonb,
      timeout_milliseconds := 180000
    )
    where public.manifest_sync_is_due(pg_catalog.clock_timestamp());
    $cron$
  );
end
$schedule$;
