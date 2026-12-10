-- Attended tours without written contracts, and duplicate booking IDs on create + edit.
--
-- Business rule: YES/POP/NQ attendance requires resolved reps, but does not require a
-- written deal (sale/contract). Convert-to-deal remains a separate step.
-- Non-blank booking IDs stay unique Master-wide on both insert and update.

create unique index if not exists tours_booking_id_unique
  on public.tours (booking_id)
  where booking_id <> '';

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
  v_deal_id uuid;
  v_pop text;
  v_rep_codes text[] := '{}';
  v_rep_ids uuid[] := '{}';
  v_labels text[] := '{}';
  v_salesman text := '';
  v_rep_code text;
  v_rep_uuid uuid;
  v_label text;
  v_position integer := 0;
  v_rep_item jsonb;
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

  -- Duplicate booking IDs are rejected Master-wide on create and edit (non-blank).
  if v_booking <> '' and exists (
    select 1
    from public.tours as tour
    where tour.booking_id = v_booking
      and (v_tour_id is null or tour.id is distinct from v_tour_id)
  ) then
    raise exception 'A booking with this ID already exists' using errcode = '23505';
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
  v_pop := pg_catalog.btrim(coalesce(payload ->> 'popNqReason', ''));
  v_attended := v_show_code in ('YES', 'POP', 'NQ');
  if not v_attended then
    v_show_code := '';
  end if;

  -- Attended tours without contracts still require 1–4 resolved reps.
  if v_attended then
    if payload ? 'representativeIds'
      and pg_catalog.jsonb_typeof(payload -> 'representativeIds') = 'array' then
      for v_rep_item in
        select value from pg_catalog.jsonb_array_elements(payload -> 'representativeIds')
      loop
        if pg_catalog.jsonb_typeof(v_rep_item) is distinct from 'string' then
          raise exception 'Each representative must be an employee code' using errcode = '22023';
        end if;
        v_rep_code := pg_catalog.btrim(v_rep_item #>> '{}');
        if v_rep_code = '' then
          continue;
        end if;
        if v_rep_code = any (v_rep_codes) then
          raise exception 'A representative cannot be assigned twice' using errcode = '22023';
        end if;
        v_rep_codes := v_rep_codes || v_rep_code;
      end loop;
    end if;
    if cardinality(v_rep_codes) < 1 or cardinality(v_rep_codes) > 4 then
      raise exception 'Attended tours require one to four sales representatives'
        using errcode = '22023';
    end if;
    foreach v_rep_code in array v_rep_codes loop
      select employee.id into v_rep_uuid
      from public.employees as employee
      where employee.employee_id = v_rep_code;
      if v_rep_uuid is null then
        raise exception 'Unknown sales representative %', v_rep_code using errcode = '22023';
      end if;
      v_rep_ids := v_rep_ids || v_rep_uuid;
      select coalesce(nullif(btrim(person.given_name || ' ' || person.family_name), ''), v_rep_code)
      into v_label
      from public.employee_private as person
      where person.employee_id = v_rep_uuid;
      v_labels := v_labels || coalesce(v_label, v_rep_code);
    end loop;
    v_salesman := array_to_string(v_labels, ' / ');
  else
    v_salesman := pg_catalog.btrim(coalesce(payload ->> 'salesman', ''));
  end if;

  if v_tour_id is not null then
    if exists (select 1 from public.deals as deal where deal.tour_id = v_tour_id) then
      raise exception 'Edit written deals through the Deals correction workflow'
        using errcode = '22023';
    end if;

    -- Clear attendance first so assignment constraints stay satisfied while reps change.
    begin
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
        show_code = '',
        attended = false,
        salesman_text = v_salesman,
        sale_price_text = pg_catalog.btrim(coalesce(payload ->> 'amount', '')),
        pop_nq_reason = v_pop,
        source_notes = pg_catalog.btrim(coalesce(payload ->> 'notes', '')),
        manual_record = true,
        updated_at = pg_catalog.clock_timestamp()
      where tour.id = v_tour_id
      returning tour.id into v_tour_id;
    exception when unique_violation then
      raise exception 'A booking with this ID already exists' using errcode = '23505';
    end;
    if v_tour_id is null then
      raise exception 'That booking was not found' using errcode = '22023';
    end if;
  else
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
        v_salesman,
        pg_catalog.btrim(coalesce(payload ->> 'amount', '')),
        v_pop,
        pg_catalog.btrim(coalesce(payload ->> 'notes', '')),
        '', true, v_actor
      )
      returning id into v_tour_id;
    exception when unique_violation then
      raise exception 'A booking with this ID already exists' using errcode = '23505';
    end;
  end if;

  delete from public.tour_assignments where tour_id = v_tour_id;
  if v_attended then
    for v_position in 1 .. cardinality(v_rep_ids) loop
      insert into public.tour_assignments (tour_id, position, source_name, employee_id, resolution)
      values (
        v_tour_id,
        v_position,
        v_labels[v_position],
        v_rep_ids[v_position],
        'resolved'
      );
    end loop;
    update public.tours as tour
    set
      show_code = v_show_code,
      attended = true,
      salesman_text = v_salesman,
      updated_at = pg_catalog.clock_timestamp()
    where tour.id = v_tour_id;
    perform public.sync_tour_road_teams(v_tour_id);
  end if;

  select deal.id into v_deal_id from public.deals as deal where deal.tour_id = v_tour_id;

  return pg_catalog.jsonb_build_object(
    'tourId', v_tour_id,
    'dealId', v_deal_id,
    'showId', v_show_id,
    'manualRecord', true,
    'attended', v_attended,
    'showCode', v_show_code
  );
end;
$$;

comment on function public.save_manual_booking(jsonb) is
  'Create or update a manual tour booking. YES/POP/NQ attendance requires resolved reps but does not create a written deal. Non-blank booking IDs are unique Master-wide on create and edit.';

grant execute on function public.save_manual_booking(jsonb) to authenticated;

notify pgrst, 'reload schema';
