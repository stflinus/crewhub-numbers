-- Manual booking / tour management on the shared tours + deals model.
-- Support and admin may create and edit tours (including after Monday lock).
-- Converting to a written deal reuses deals (default Canceled) and assignment rules.
-- manual_record tours are preserved across manifest sync (same as locked-week existing rows).
-- Does not create a parallel booking system.

alter table public.tours
  add column if not exists manual_record boolean not null default false;

alter table public.tours
  add column if not exists manual_created_by uuid references public.people (id);

comment on column public.tours.manual_record is
  'True when support/admin created or claimed this tour in-app. Manifest sync must not overwrite its stored fields.';

create index if not exists tours_manual_record_idx
  on public.tours (manual_record)
  where manual_record;

-- Preserve manual tours during verified import (in addition to locked-week preservation).
create or replace function public.import_verified_manifest_deals(payload jsonb)
 returns table(sheet_id bigint, deal_count integer, sale_cents bigint)
 language plpgsql
 security definer
 set search_path to ''
as $function$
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
  v_manual boolean;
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
          pop_nq_reason, source_notes, column_e, manual_record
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
          btrim(coalesce(record_item ->> 'columnE', '')),
          false
        )
        returning id into v_tour_id;
      else
        select tour.manual_record into v_manual from public.tours as tour where tour.id = v_tour_id;
        -- Locked weeks and manual records keep stored tour/deal fields.
        if not v_week_locked and not coalesce(v_manual, false) then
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

    -- Unlocked weeks still preserve manual_record sale prices, so expected cents
    -- must use stored deal amounts for those tours instead of the manifest payload.
    if not v_week_locked then
      select coalesce(sum(
        case
          when tour.manual_record then (deal.sale_price * 100)::bigint
          else (
            public.sale_price_amount(btrim(coalesce(item ->> 'salePrice', ''))) * 100
          )::bigint
        end
      ), 0)
      into v_expected_cents
      from jsonb_array_elements(sheet_item -> 'records') as item
      left join lateral (
        select matched.id, matched.manual_record
        from public.tours as matched
        where matched.id = public.find_tour_for_manifest_booking(
          v_spreadsheet,
          v_sheet,
          btrim(coalesce(item ->> 'bookingId', '')),
          nullif(btrim(coalesce(item ->> 'sourceRow', '')), '')::integer
        )
      ) as tour on true
      left join public.deals as deal on deal.tour_id = tour.id;
    end if;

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

-- Managed tours as booking rows (shared model with deals).
create or replace function public.list_managed_bookings(since_date date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if (select auth.uid()) is null
    or not exists (
      select 1
      from public.employee_private as person
      join public.employee_roles as role_row on role_row.employee_id = person.employee_id
      where person.auth_user_id = (select auth.uid())
        and role_row.role in ('admin'::public.app_role, 'support'::public.app_role)
    ) then
    raise exception 'Bookings are closed' using errcode = '42501';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'tourId', tour.id,
        'rowId', tour.id::text,
        'bookingId', tour.booking_id,
        'rep', '',
        'manifest', show.name,
        'spreadsheetId', show.source_spreadsheet_id,
        'sheetId', show.source_sheet_id,
        'eventName', show.name,
        'state', '',
        'city', '',
        'venue', '',
        'eventStart', to_char((show.starts_at at time zone 'America/Chicago'), 'YYYY-MM-DD'),
        'eventEnd', to_char((show.ends_at at time zone 'America/Chicago'), 'YYYY-MM-DD'),
        'session', '',
        'sessionDate', null,
        'sourceRow', tour.source_row,
        'firstName', tour.client_given_name,
        'lastName', tour.client_family_name,
        'email', tour.client_email,
        'mainPhone', '',
        'cell', tour.client_cell,
        'location', tour.location_text,
        'appointmentTime', tour.appointment_time,
        'resortName', tour.resort_name,
        'callerName', tour.caller_name,
        'team', tour.call_center_team,
        'bookingDate', tour.booking_date,
        'confCxl', tour.conf_cxl,
        'showCode', tour.show_code,
        'salesman', tour.salesman_text,
        'amount', coalesce(deal.sale_price::text, tour.sale_price_text),
        'popNqReason', tour.pop_nq_reason,
        'notes', tour.source_notes,
        'syncedAt', '',
        'manualRecord', tour.manual_record,
        'dealId', deal.id,
        'dealStatus', deal.confirmed_status::text,
        'showId', show.id
      )
      order by show.starts_at desc nulls last, tour.booking_id, tour.id
    )
    from public.tours as tour
    join public.shows as show on show.id = tour.show_id
    left join public.deals as deal on deal.tour_id = tour.id
    where since_date is null
      or coalesce((show.ends_at at time zone 'America/Chicago')::date, since_date) >= since_date
  ), '[]'::jsonb);
end;
$$;

-- Create or update a tour booking. Allowed after Monday lock. Marks manual_record.
create or replace function public.save_manual_booking(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_actor uuid := public.caller_can_edit_deals();
  v_tour_id uuid;
  v_show_id uuid;
  v_spreadsheet text;
  v_sheet bigint;
  v_booking text;
  v_source_row integer;
  v_show_code text;
  v_conf text;
  v_attended boolean;
  v_existing uuid;
  v_deal_id uuid;
begin
  if payload is null or pg_catalog.jsonb_typeof(payload) <> 'object' then
    raise exception 'Booking payload is invalid' using errcode = '22023';
  end if;

  v_tour_id := nullif(payload ->> 'tourId', '')::uuid;
  v_show_id := nullif(payload ->> 'showId', '')::uuid;
  v_spreadsheet := pg_catalog.btrim(coalesce(payload ->> 'spreadsheetId', ''));
  if coalesce(payload ->> 'sheetId', '') !~ '^[0-9]+$' then
    raise exception 'Choose a seminar sheet' using errcode = '22023';
  end if;
  v_sheet := (payload ->> 'sheetId')::bigint;
  v_booking := pg_catalog.btrim(coalesce(payload ->> 'bookingId', ''));
  if char_length(v_booking) > 200 then
    raise exception 'Booking ID is too long' using errcode = '22023';
  end if;

  if v_show_id is null then
    select show.id into v_show_id
    from public.shows as show
    where show.source_spreadsheet_id = v_spreadsheet
      and show.source_sheet_id = v_sheet;
  end if;
  if v_show_id is null then
    insert into public.shows (
      name, source_spreadsheet_id, source_sheet_id
    ) values (
      pg_catalog.btrim(coalesce(payload ->> 'eventName', 'Manual seminar')),
      v_spreadsheet,
      v_sheet
    )
    returning id into v_show_id;
  end if;

  v_show_code := pg_catalog.upper(pg_catalog.btrim(coalesce(payload ->> 'showCode', '')));
  if v_show_code <> '' and v_show_code not in ('YES', 'POP', 'NQ') then
    raise exception 'Tour classification must be blank, YES, POP, or NQ' using errcode = '22023';
  end if;
  v_conf := pg_catalog.btrim(coalesce(payload ->> 'confCxl', ''));
  v_attended := v_show_code in ('YES', 'POP', 'NQ');
  -- Appointments (not yet written deals) stay non-attended so assignment triggers do not fire.
  if v_attended and nullif(payload ->> 'convertToDeal', '') is distinct from 'true'
     and v_tour_id is null then
    raise exception 'Attended tours require converting to a written deal with sales reps'
      using errcode = '22023';
  end if;
  if not v_attended then
    v_show_code := '';
  end if;

  if v_tour_id is not null then
    if exists (select 1 from public.deals as deal where deal.tour_id = v_tour_id) then
      raise exception 'Edit written deals through the Deals correction workflow'
        using errcode = '22023';
    end if;
    update public.tours as tour
    set
      booking_id = v_booking,
      client_given_name = pg_catalog.btrim(coalesce(payload ->> 'firstName', '')),
      client_family_name = pg_catalog.btrim(coalesce(payload ->> 'lastName', '')),
      client_email = pg_catalog.btrim(coalesce(payload ->> 'email', '')),
      client_cell = pg_catalog.btrim(coalesce(payload ->> 'cell', '')),
      location_text = pg_catalog.btrim(coalesce(payload ->> 'location', '')),
      appointment_time = pg_catalog.btrim(coalesce(payload ->> 'appointmentTime', '')),
      resort_name = pg_catalog.btrim(coalesce(payload ->> 'resortName', '')),
      caller_name = pg_catalog.btrim(coalesce(payload ->> 'callerName', '')),
      call_center_team = pg_catalog.btrim(coalesce(payload ->> 'team', '')),
      booking_date = pg_catalog.btrim(coalesce(payload ->> 'bookingDate', '')),
      conf_cxl = v_conf,
      show_code = v_show_code,
      attended = false,
      salesman_text = pg_catalog.btrim(coalesce(payload ->> 'salesman', '')),
      sale_price_text = pg_catalog.btrim(coalesce(payload ->> 'amount', '')),
      pop_nq_reason = pg_catalog.btrim(coalesce(payload ->> 'popNqReason', '')),
      source_notes = pg_catalog.btrim(coalesce(payload ->> 'notes', '')),
      manual_record = true,
      updated_at = pg_catalog.clock_timestamp()
    where tour.id = v_tour_id
    returning tour.id into v_tour_id;
    if v_tour_id is null then
      raise exception 'That booking was not found' using errcode = '22023';
    end if;
  else
    -- Duplicate booking IDs are rejected Master-wide (non-blank).
    if v_booking <> '' then
      select tour.id into v_existing
      from public.tours as tour
      where tour.booking_id = v_booking
      limit 1;
      if v_existing is not null then
        raise exception 'A booking with this ID already exists' using errcode = '23505';
      end if;
    end if;

    select coalesce(max(tour.source_row), 0) + 1
    into v_source_row
    from public.tours as tour
    where tour.source_spreadsheet_id = v_spreadsheet
      and tour.source_sheet_id = v_sheet;

    begin
      insert into public.tours (
        show_id, source_spreadsheet_id, source_sheet_id, booking_id, source_row,
        client_given_name, client_family_name, client_email, client_cell,
        location_text, appointment_time, resort_name, caller_name, call_center_team,
        booking_date, conf_cxl, show_code, attended, salesman_text, sale_price_text,
        pop_nq_reason, source_notes, column_e, manual_record, manual_created_by
      ) values (
        v_show_id, v_spreadsheet, v_sheet, v_booking, v_source_row,
        pg_catalog.btrim(coalesce(payload ->> 'firstName', '')),
        pg_catalog.btrim(coalesce(payload ->> 'lastName', '')),
        pg_catalog.btrim(coalesce(payload ->> 'email', '')),
        pg_catalog.btrim(coalesce(payload ->> 'cell', '')),
        pg_catalog.btrim(coalesce(payload ->> 'location', '')),
        pg_catalog.btrim(coalesce(payload ->> 'appointmentTime', '')),
        pg_catalog.btrim(coalesce(payload ->> 'resortName', '')),
        pg_catalog.btrim(coalesce(payload ->> 'callerName', '')),
        pg_catalog.btrim(coalesce(payload ->> 'team', '')),
        pg_catalog.btrim(coalesce(payload ->> 'bookingDate', '')),
        v_conf, '', false,
        pg_catalog.btrim(coalesce(payload ->> 'salesman', '')),
        pg_catalog.btrim(coalesce(payload ->> 'amount', '')),
        pg_catalog.btrim(coalesce(payload ->> 'popNqReason', '')),
        pg_catalog.btrim(coalesce(payload ->> 'notes', '')),
        '', true, v_actor
      )
      returning id into v_tour_id;
    exception when unique_violation then
      raise exception 'A booking with this ID already exists' using errcode = '23505';
    end;
  end if;

  select deal.id into v_deal_id from public.deals as deal where deal.tour_id = v_tour_id;

  return pg_catalog.jsonb_build_object(
    'tourId', v_tour_id,
    'dealId', v_deal_id,
    'showId', v_show_id,
    'manualRecord', true
  );
end;
$$;

-- Convert a tour booking into a written deal (Canceled until Paid in Full).
create or replace function public.convert_tour_to_written_deal(
  target_tour uuid,
  next_show_code text,
  next_sale_price text,
  next_representative_ids text[],
  next_pop_nq_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_actor uuid := public.caller_can_edit_deals();
  v_tour public.tours%rowtype;
  v_sale numeric(12, 2);
  v_pop text;
  v_reps text[];
  v_rep_code text;
  v_rep_ids uuid[] := '{}';
  v_rep_uuid uuid;
  v_labels text[] := '{}';
  v_salesman text;
  v_deal_id uuid;
  v_position integer := 0;
begin
  if target_tour is null then
    raise exception 'Choose a booking to convert' using errcode = '22023';
  end if;
  if next_show_code is distinct from 'YES'
    and next_show_code is distinct from 'POP'
    and next_show_code is distinct from 'NQ' then
    raise exception 'Tour classification must be YES, POP, or NQ' using errcode = '22023';
  end if;
  v_pop := coalesce(btrim(next_pop_nq_reason), '');
  begin
    v_sale := btrim(coalesce(next_sale_price, ''))::numeric(12, 2);
  exception when others then
    raise exception 'Enter a valid sale price' using errcode = '22023';
  end;
  if v_sale is null or v_sale <= 0 or scale(v_sale) > 2 then
    raise exception 'Enter a sale price greater than zero' using errcode = '22023';
  end if;
  if next_representative_ids is null
    or cardinality(next_representative_ids) < 1
    or cardinality(next_representative_ids) > 4 then
    raise exception 'Assign one to four sales representatives' using errcode = '22023';
  end if;

  select tour.* into v_tour from public.tours as tour where tour.id = target_tour;
  if v_tour.id is null then
    raise exception 'That booking was not found' using errcode = '22023';
  end if;
  if exists (select 1 from public.deals as deal where deal.tour_id = target_tour) then
    raise exception 'This booking already has a written deal' using errcode = '23505';
  end if;

  v_reps := '{}';
  foreach v_rep_code in array next_representative_ids loop
    v_rep_code := btrim(coalesce(v_rep_code, ''));
    if v_rep_code = '' then
      raise exception 'Each representative must be an employee code' using errcode = '22023';
    end if;
    if v_rep_code = any (v_reps) then
      raise exception 'A representative cannot be assigned twice' using errcode = '22023';
    end if;
    select employee.id into v_rep_uuid
    from public.employees as employee
    where employee.employee_id = v_rep_code;
    if v_rep_uuid is null then
      raise exception 'Unknown sales representative %', v_rep_code using errcode = '22023';
    end if;
    v_reps := v_reps || v_rep_code;
    v_rep_ids := v_rep_ids || v_rep_uuid;
    select coalesce(nullif(btrim(person.given_name || ' ' || person.family_name), ''), v_rep_code)
    into v_salesman
    from public.employee_private as person
    where person.employee_id = v_rep_uuid;
    v_labels := v_labels || coalesce(v_salesman, v_rep_code);
  end loop;
  v_salesman := array_to_string(v_labels, ' / ');

  -- Assignments first (resolved), then mark attended — satisfies deal/tour constraints.
  delete from public.tour_assignments where tour_id = target_tour;
  for v_position in 1 .. cardinality(v_rep_ids) loop
    insert into public.tour_assignments (tour_id, position, source_name, employee_id, resolution)
    values (
      target_tour,
      v_position,
      v_labels[v_position],
      v_rep_ids[v_position],
      'resolved'
    );
  end loop;

  update public.tours as tour
  set
    show_code = next_show_code,
    attended = true,
    salesman_text = v_salesman,
    sale_price_text = v_sale::text,
    pop_nq_reason = v_pop,
    manual_record = true,
    updated_at = pg_catalog.clock_timestamp()
  where tour.id = target_tour;

  perform public.sync_tour_road_teams(target_tour);

  insert into public.deals (tour_id, sale_price, confirmed_status)
  values (target_tour, v_sale, 'canceled'::public.deal_status)
  returning id into v_deal_id;

  return pg_catalog.jsonb_build_object(
    'tourId', target_tour,
    'dealId', v_deal_id,
    'confirmedStatus', 'canceled',
    'salePrice', v_sale::text
  );
end;
$$;

-- Promote a master_manifest appointment into a managed tour (manual, preserved on sync).
create or replace function public.claim_manifest_booking(manifest_row_id text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_actor uuid := public.caller_can_edit_deals();
  v_row public.master_manifest%rowtype;
  v_show_id uuid;
  v_tour_id uuid;
  v_existing uuid;
  v_source_row integer;
begin
  if manifest_row_id is null or btrim(manifest_row_id) = '' then
    raise exception 'Choose a booking to manage' using errcode = '22023';
  end if;
  select * into v_row from public.master_manifest where row_id = manifest_row_id;
  if v_row.row_id is null then
    raise exception 'That booking was not found' using errcode = '22023';
  end if;

  v_existing := public.find_tour_for_manifest_booking(
    v_row.spreadsheet_id,
    v_row.sheet_id,
    btrim(coalesce(v_row.booking_id, '')),
    v_row.source_row
  );
  if v_existing is not null then
    update public.tours set manual_record = true where id = v_existing and not manual_record;
    return pg_catalog.jsonb_build_object('tourId', v_existing, 'created', false);
  end if;

  select show.id into v_show_id
  from public.shows as show
  where show.source_spreadsheet_id = v_row.spreadsheet_id
    and show.source_sheet_id = v_row.sheet_id;
  if v_show_id is null then
    insert into public.shows (name, source_spreadsheet_id, source_sheet_id)
    values (
      coalesce(nullif(btrim(v_row.event_name), ''), nullif(btrim(v_row.manifest), ''), 'Seminar'),
      v_row.spreadsheet_id,
      v_row.sheet_id
    )
    returning id into v_show_id;
  end if;

  if btrim(coalesce(v_row.booking_id, '')) <> '' then
    if exists (
      select 1 from public.tours as tour where tour.booking_id = btrim(v_row.booking_id)
    ) then
      raise exception 'A booking with this ID already exists' using errcode = '23505';
    end if;
  end if;

  v_source_row := greatest(coalesce(v_row.source_row, 1), 1);

  insert into public.tours (
    show_id, source_spreadsheet_id, source_sheet_id, booking_id, source_row,
    client_given_name, client_family_name, client_email, client_cell,
    location_text, appointment_time, resort_name, caller_name, call_center_team,
    booking_date, conf_cxl, show_code, attended, salesman_text, sale_price_text,
    pop_nq_reason, source_notes, column_e, manual_record, manual_created_by
  ) values (
    v_show_id, v_row.spreadsheet_id, v_row.sheet_id,
    btrim(coalesce(v_row.booking_id, '')), v_source_row,
    btrim(coalesce(v_row.first_name, '')), btrim(coalesce(v_row.last_name, '')),
    btrim(coalesce(v_row.email, '')), btrim(coalesce(v_row.cell, '')),
    btrim(coalesce(v_row.location, '')), btrim(coalesce(v_row.appointment_time, '')),
    btrim(coalesce(v_row.resort_name, '')), btrim(coalesce(v_row.caller_name, '')),
    btrim(coalesce(v_row.team, '')), btrim(coalesce(v_row.booking_date, '')),
    btrim(coalesce(v_row.conf_cxl, '')),
    '', false,
    btrim(coalesce(v_row.salesman, '')), btrim(coalesce(v_row.amount, '')),
    btrim(coalesce(v_row.pop_nq_reason, '')), btrim(coalesce(v_row.notes, '')),
    '', true, v_actor
  )
  returning id into v_tour_id;

  return pg_catalog.jsonb_build_object('tourId', v_tour_id, 'created', true);
end;
$$;

revoke all on function public.list_managed_bookings(date) from public, anon;
revoke all on function public.save_manual_booking(jsonb) from public, anon;
revoke all on function public.convert_tour_to_written_deal(uuid, text, text, text[], text) from public, anon;
revoke all on function public.claim_manifest_booking(text) from public, anon;

grant execute on function public.list_managed_bookings(date) to authenticated;
grant execute on function public.save_manual_booking(jsonb) to authenticated;
grant execute on function public.convert_tour_to_written_deal(uuid, text, text, text[], text) to authenticated;
grant execute on function public.claim_manifest_booking(text) to authenticated;

notify pgrst, 'reload schema';
