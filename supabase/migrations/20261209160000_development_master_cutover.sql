-- crewhub-dev Master Manifest cutover support.
-- Development Master sync imports location shows from the Google Master tab.
-- Blank booking IDs are allowed. Non-blank IDs stay unique across all tours.
-- The verified catalog becomes Master shows only when master_manifest has rows.

create unique index if not exists tours_blank_booking_source_row_unique
  on public.tours (source_spreadsheet_id, source_sheet_id, source_row)
  where booking_id = '';

create or replace function public.replace_master_manifest_rows(p_synced_at timestamp with time zone, p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_count integer := 0;
  item jsonb;
begin
  perform public.assert_manifest_service_role();
  if p_synced_at is null or p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'master_manifest_replace_invalid' using errcode = '22023';
  end if;
  delete from public.master_manifest;
  for item in select value from jsonb_array_elements(p_rows) as t(value)
  loop
    if jsonb_typeof(item) <> 'object' then
      raise exception 'master_manifest_row_invalid' using errcode = '22023';
    end if;
    insert into public.master_manifest (
      row_id, booking_id, rep, manifest, spreadsheet_id, sheet_id, event_name,
      state, city, venue, event_start, event_end, session, session_date, source_row,
      first_name, last_name, email, main_phone, cell, location, appointment_time,
      resort_name, caller_name, team, booking_date, conf_cxl, show_code, salesman,
      amount, pop_nq_reason, notes, synced_at
    ) values (
      btrim(coalesce(item ->> 'rowId', '')),
      btrim(coalesce(item ->> 'bookingId', '')),
      btrim(coalesce(item ->> 'rep', '')),
      btrim(coalesce(item ->> 'manifest', 'Master')),
      btrim(coalesce(item ->> 'spreadsheetId', '')),
      (item ->> 'sheetId')::bigint,
      btrim(coalesce(item ->> 'eventName', '')),
      btrim(coalesce(item ->> 'state', '')),
      btrim(coalesce(item ->> 'city', '')),
      btrim(coalesce(item ->> 'venue', '')),
      nullif(btrim(coalesce(item ->> 'eventStart', '')), '')::date,
      nullif(btrim(coalesce(item ->> 'eventEnd', '')), '')::date,
      btrim(coalesce(item ->> 'session', '')),
      nullif(btrim(coalesce(item ->> 'sessionDate', '')), '')::date,
      (item ->> 'sourceRow')::integer,
      btrim(coalesce(item ->> 'firstName', '')),
      btrim(coalesce(item ->> 'lastName', '')),
      btrim(coalesce(item ->> 'email', '')),
      btrim(coalesce(item ->> 'mainPhone', '')),
      btrim(coalesce(item ->> 'cell', '')),
      btrim(coalesce(item ->> 'location', '')),
      btrim(coalesce(item ->> 'appointmentTime', '')),
      btrim(coalesce(item ->> 'resortName', '')),
      btrim(coalesce(item ->> 'callerName', '')),
      btrim(coalesce(item ->> 'team', '')),
      btrim(coalesce(item ->> 'bookingDate', '')),
      btrim(coalesce(item ->> 'confCxl', '')),
      btrim(coalesce(item ->> 'showCode', '')),
      btrim(coalesce(item ->> 'salesman', '')),
      btrim(coalesce(item ->> 'amount', '')),
      btrim(coalesce(item ->> 'popNqReason', '')),
      btrim(coalesce(item ->> 'notes', '')),
      p_synced_at
    );
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$;

comment on function public.replace_master_manifest_rows(timestamp with time zone, jsonb) is
  'Replaces every master_manifest row from a development Master sync. Service role only.';

revoke all on function public.replace_master_manifest_rows(timestamp with time zone, jsonb) from public, anon, authenticated;
grant execute on function public.replace_master_manifest_rows(timestamp with time zone, jsonb) to service_role;

-- Discover Master shows even when some rows have a blank booking ID.
create or replace function public.master_manifest_shows()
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
set search_path to ''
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
    and pg_catalog.btrim(row_item.event_name) <> ''
  order by row_item.spreadsheet_id, row_item.sheet_id, row_item.synced_at desc, row_item.event_name
$$;

-- Exclusive Master catalog once the Master table is filled. Empty Master keeps the legacy catalog
-- so a blank development database can still boot before the first sync.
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
set search_path to ''
as $$
  select master.spreadsheet_id, master.sheet_id, master.show_name, master.show_start, master.show_end
  from public.master_manifest_shows() as master
  where exists (select 1 from public.master_manifest limit 1)
  union all
  select legacy.spreadsheet_id, legacy.sheet_id, legacy.show_name, legacy.show_start, legacy.show_end
  from public.legacy_manifest_shows() as legacy
  where not exists (select 1 from public.master_manifest limit 1);
$$;

comment on function public.verified_manifest_shows() is
  'Master Manifest shows when master_manifest is filled. Otherwise the legacy cloned catalog.';

-- Allow blank booking IDs in verified import, and match blank tours by source row.
drop function if exists public.find_tour_for_manifest_booking(text, bigint, text);

create or replace function public.find_tour_for_manifest_booking(
  p_spreadsheet text,
  p_sheet bigint,
  p_booking text,
  p_source_row integer default null
)
returns uuid
language sql
stable
security definer
set search_path to ''
as $function$
  select coalesce(
    case
      when coalesce(p_booking, '') = '' and p_source_row is not null then (
        select tour.id
        from public.tours as tour
        where tour.source_spreadsheet_id = p_spreadsheet
          and tour.source_sheet_id = p_sheet
          and tour.booking_id = ''
          and tour.source_row = p_source_row
        limit 1
      )
      else null
    end,
    (
      select tour.id
      from public.tours as tour
      where tour.source_spreadsheet_id = p_spreadsheet
        and tour.source_sheet_id = p_sheet
        and tour.booking_id = p_booking
        and p_booking <> ''
      limit 1
    ),
    (
      select tour.id
      from public.tours as tour
      join public.deal_office_corrections as correction
        on correction.tour_id = tour.id
       and correction.active
      where tour.source_spreadsheet_id = p_spreadsheet
        and tour.source_sheet_id = p_sheet
        and correction.manifest_booking_id = p_booking
        and p_booking <> ''
      limit 1
    )
  );
$function$;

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
          and btrim(coalesce(item ->> 'bookingId', '')) <> ''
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
      if v_show_code not in ('YES', 'POP', 'NQ')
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
      v_booking := btrim(coalesce(record_item ->> 'bookingId', ''));
      v_show_code := btrim(record_item ->> 'showCode');
      v_salesman := btrim(coalesce(record_item ->> 'salesman', ''));
      v_sale_text := btrim(record_item ->> 'salePrice');
      v_price := public.sale_price_amount(v_sale_text);
      v_row := btrim(record_item ->> 'sourceRow')::integer;

      v_tour_id := public.find_tour_for_manifest_booking(v_spreadsheet, v_sheet, v_booking, v_row);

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
      and exists (
        select 1
        from jsonb_array_elements(sheet_item -> 'records') as item
        where public.find_tour_for_manifest_booking(
          v_spreadsheet,
          v_sheet,
          btrim(coalesce(item ->> 'bookingId', '')),
          nullif(btrim(coalesce(item ->> 'sourceRow', '')), '')::integer
        ) = tour.id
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

grant execute on function public.import_verified_manifest_deals(jsonb) to service_role;
