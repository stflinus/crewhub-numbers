-- Master manifest.
-- The CrewHub Master Manifest Google Sheet combines every rep's manifest and pushes
-- each booking here. The weekly report sync reads this table instead of reading
-- one spreadsheet from Google, so Reports, Deals and P&L cover every rep.
--
-- Rows are written only with the service role (the sheet's sync). Admin and
-- support read them for the Bookings screen.

create table public.master_manifest (
  row_id text primary key,
  booking_id text not null default '',
  rep text not null default '',
  manifest text not null,
  spreadsheet_id text not null,
  sheet_id bigint not null,
  event_name text not null,
  state text not null default '',
  city text not null default '',
  venue text not null default '',
  event_start date,
  event_end date,
  session text not null default '',
  session_date date,
  source_row integer not null,
  first_name text not null default '',
  last_name text not null default '',
  email text not null default '',
  main_phone text not null default '',
  cell text not null default '',
  location text not null default '',
  appointment_time text not null default '',
  resort_name text not null default '',
  caller_name text not null default '',
  team text not null default '',
  booking_date text not null default '',
  conf_cxl text not null default '',
  show_code text not null default '',
  salesman text not null default '',
  amount text not null default '',
  pop_nq_reason text not null default '',
  notes text not null default '',
  synced_at timestamp with time zone not null default pg_catalog.clock_timestamp(),
  constraint master_manifest_spreadsheet_check check (spreadsheet_id ~ '^[A-Za-z0-9_-]{8,200}$'),
  constraint master_manifest_sheet_check check (sheet_id >= 0),
  constraint master_manifest_row_check check (source_row >= 1),
  constraint master_manifest_dates_check check (event_end is null or event_start is null or event_end >= event_start)
);

comment on table public.master_manifest is
  'Every rep booking from the CrewHub Master Manifest sheet. Written by the sheet sync with the service role.';

create index master_manifest_show_idx on public.master_manifest (spreadsheet_id, sheet_id);
create index master_manifest_event_start_idx on public.master_manifest (event_start);
create index master_manifest_booking_idx on public.master_manifest (booking_id);
create index master_manifest_rep_idx on public.master_manifest (rep);

alter table public.master_manifest enable row level security;

create policy "Admin and support read the master manifest"
  on public.master_manifest
  for select
  to authenticated
  using (public.app_has_role('admin') or public.app_has_role('support'));

revoke all on table public.master_manifest from public, anon, authenticated;
grant select on table public.master_manifest to authenticated;
grant select, insert, update, delete on table public.master_manifest to service_role;

-- Removes rows of the pushed shows that were not in the latest push.
-- Shows outside the push keep their rows, so older events stay as history.
create function public.prune_master_manifest(p_synced_at timestamp with time zone, p_shows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  perform public.assert_manifest_service_role();
  if p_synced_at is null or p_shows is null or pg_catalog.jsonb_typeof(p_shows) is distinct from 'array' then
    raise exception 'master_manifest_prune_invalid' using errcode = '22023';
  end if;
  delete from public.master_manifest as row_item
  using (
    select
      pg_catalog.btrim(coalesce(item.value ->> 'spreadsheetId', '')) as spreadsheet_id,
      (item.value ->> 'sheetId')::bigint as sheet_id
    from pg_catalog.jsonb_array_elements(p_shows) as item(value)
    where coalesce(item.value ->> 'sheetId', '') ~ '^[0-9]+$'
  ) as pushed
  where row_item.spreadsheet_id = pushed.spreadsheet_id
    and row_item.sheet_id = pushed.sheet_id
    and row_item.synced_at < p_synced_at;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

comment on function public.prune_master_manifest(timestamp with time zone, jsonb) is
  'Deletes rows of the pushed shows that the latest push no longer contains. Service role only.';

-- One row per show in the master: a dated event tab with at least one booking id.
create function public.master_manifest_shows()
returns table (
  spreadsheet_id text,
  sheet_id bigint,
  show_name text,
  show_start date,
  show_end date
)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct on (row_item.spreadsheet_id, row_item.sheet_id)
    row_item.spreadsheet_id,
    row_item.sheet_id,
    pg_catalog.btrim(row_item.event_name),
    row_item.event_start,
    row_item.event_end
  from public.master_manifest as row_item
  where row_item.sheet_id > 0
    and row_item.event_start is not null
    and row_item.event_end is not null
    and pg_catalog.btrim(row_item.booking_id) <> ''
  order by row_item.spreadsheet_id, row_item.sheet_id, row_item.synced_at desc, row_item.event_name
$$;

comment on function public.master_manifest_shows() is
  'Dated show tabs in the master manifest that have at least one booking id.';

-- The original single-spreadsheet catalog, kept for shows the master does not hold.
create function public.legacy_manifest_shows()
returns table (
  spreadsheet_id text,
  sheet_id bigint,
  show_name text,
  show_start date,
  show_end date
)
language sql
immutable
set search_path = ''
as $$
  select dates.spreadsheet_id, dates.sheet_id, dates.show_name, dates.show_start, dates.show_end
  from (
    values
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk'::text,
        886497211::bigint,
        'UT 12/4-12/5'::text,
        date '2026-12-04',
        date '2026-12-05'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        388144267,
        'FL 11/18-11/19',
        date '2026-11-18',
        date '2026-11-19'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        545821852,
        'TX 11/11-11/12',
        date '2026-11-11',
        date '2026-11-12'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        1206001426,
        'NY 11/4-11/5',
        date '2026-11-04',
        date '2026-11-05'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        377392573,
        'OK 10/28-10/29',
        date '2026-10-28',
        date '2026-10-29'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        1099901162,
        'GA 10/21-10/22',
        date '2026-10-21',
        date '2026-10-22'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        557826745,
        'SC 10/14-10/15',
        date '2026-10-14',
        date '2026-10-15'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        1100540235,
        'LA 10/7-10/8',
        date '2026-10-07',
        date '2026-10-08'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        300499055,
        'AZ 9/30-10/1',
        date '2026-09-30',
        date '2026-10-01'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        1131270580,
        'IN 9/16-9/17',
        date '2026-09-16',
        date '2026-09-17'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        718948763,
        'VA 9/9-9/10',
        date '2026-09-09',
        date '2026-09-10'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        759034191,
        'NY 9/2-9/3',
        date '2026-09-02',
        date '2026-09-03'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        1341231400,
        'PA 8/26-8/27',
        date '2026-08-26',
        date '2026-08-27'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        1471101471,
        'TX 8/19-8/20',
        date '2026-08-19',
        date '2026-08-20'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        806077330,
        'TX 8/12-8/13',
        date '2026-08-12',
        date '2026-08-13'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        488344831,
        'MI 8/5-8/6',
        date '2026-08-05',
        date '2026-08-06'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        541015673,
        'KS 7/29- 7/30',
        date '2026-07-29',
        date '2026-07-30'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        1475214739,
        'SC 7/22-7/23',
        date '2026-07-22',
        date '2026-07-23'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        113732119,
        'WI 7/15-7/16',
        date '2026-07-15',
        date '2026-07-16'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        1402926986,
        'IL 7/8-7/9',
        date '2026-07-08',
        date '2026-07-09'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        548723916,
        'MO 7/1-7/2',
        date '2026-07-01',
        date '2026-07-02'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        299187914,
        'NM 6/24-6/25',
        date '2026-06-24',
        date '2026-06-25'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        2022502329,
        'NE 6/17-6/18',
        date '2026-06-17',
        date '2026-06-18'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        2002772226,
        'FL 6/10-6/11',
        date '2026-06-10',
        date '2026-06-11'
      )
  ) as dates (spreadsheet_id, sheet_id, show_name, show_start, show_end);
$$;

comment on function public.legacy_manifest_shows() is
  'The original cloned-manifest catalog. Used only for shows that are not in the master manifest.';

-- The verified catalog is now every master show plus any original show the master does not hold.
create or replace function public.verified_manifest_shows()
returns table (
  spreadsheet_id text,
  sheet_id bigint,
  show_name text,
  show_start date,
  show_end date
)
language sql
stable
set search_path = ''
as $$
  select master.spreadsheet_id, master.sheet_id, master.show_name, master.show_start, master.show_end
  from public.master_manifest_shows() as master
  union all
  select legacy.spreadsheet_id, legacy.sheet_id, legacy.show_name, legacy.show_start, legacy.show_end
  from public.legacy_manifest_shows() as legacy
  where not exists (
    select 1
    from public.master_manifest_shows() as master
    where master.spreadsheet_id = legacy.spreadsheet_id
      and master.sheet_id = legacy.sheet_id
  );
$$;

comment on function public.verified_manifest_shows() is
  'Shows from the master manifest, plus original catalog shows the master does not hold.';

create or replace function public.verified_show_dates(spreadsheet_id text, sheet_id bigint, show_name text)
returns table (show_start date, show_end date)
language sql
stable
set search_path = ''
as $$
  select dates.show_start, dates.show_end
  from public.verified_manifest_shows() as dates
  where dates.spreadsheet_id = verified_show_dates.spreadsheet_id
    and dates.sheet_id = verified_show_dates.sheet_id
    and dates.show_name = verified_show_dates.show_name;
$$;

comment on function public.verified_show_dates(text, bigint, text) is
  'Dates for one verified manifest show. Spreadsheet, sheet, and title must all match.';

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
  'Published rows for locked reporting weeks, with their spreadsheet. A later sync keeps these rows and may append a new booking.';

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
  -- Every show in the master manifest must be in the payload, and no show may appear twice.
  -- Older catalog shows that are not in the master keep their stored rows untouched.
  if jsonb_array_length(payload -> 'shows') is distinct from (
    select count(distinct (
      btrim(coalesce(item.value ->> 'spreadsheetId', '')),
      coalesce(item.value ->> 'sheetId', '')
    ))::integer
    from jsonb_array_elements(payload -> 'shows') as item(value)
  ) or exists (
    select 1
    from public.master_manifest_shows() as catalog
    where not exists (
      select 1
      from jsonb_array_elements(payload -> 'shows') as item(value)
      where btrim(coalesce(item.value ->> 'spreadsheetId', '')) = catalog.spreadsheet_id
        and coalesce(item.value ->> 'sheetId', '') = catalog.sheet_id::text
        and btrim(coalesce(item.value ->> 'tabTitle', '')) = catalog.show_name
    )
  ) then
    raise exception 'Manifest import must include every master manifest show'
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

revoke all on function public.prune_master_manifest(timestamp with time zone, jsonb) from public, anon, authenticated;
revoke all on function public.master_manifest_shows() from public, anon, authenticated;
revoke all on function public.legacy_manifest_shows() from public, anon, authenticated;
revoke all on function public.verified_manifest_shows() from public, anon, authenticated;
revoke all on function public.published_locked_manifest_shows() from public, anon, authenticated;
grant execute on function public.prune_master_manifest(timestamp with time zone, jsonb) to service_role;
grant execute on function public.published_locked_manifest_shows() to service_role;
