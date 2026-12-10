-- Office corrections may enter or correct a booking / client ID.
-- Blank IDs are allowed until corrected. Non-blank IDs are unique across every
-- stored tour (Master Manifest-wide). Manifest sync finds a corrected tour by
-- the original manifest booking ID and cannot overwrite the corrected booking ID.
-- Changes stay in deal_correction_events with the existing approval path.

alter table public.tours
  drop constraint if exists tours_booking_id_not_blank;

alter table public.tours
  drop constraint if exists tours_source_identity_key;

drop index if exists public.tours_source_identity_key;

create unique index if not exists tours_booking_id_unique
  on public.tours (booking_id)
  where booking_id <> '';

comment on column public.tours.booking_id is
  'Source booking / client ID. Blank is allowed until support or admin corrects it. Non-blank values are unique across all stored tours.';

alter table public.deal_office_corrections
  add column if not exists manifest_booking_id text not null default '';

alter table public.deal_office_corrections
  add column if not exists booking_id text not null default '';

update public.deal_office_corrections as correction
set
  manifest_booking_id = tour.booking_id,
  booking_id = tour.booking_id
from public.tours as tour
where correction.tour_id = tour.id
  and (
    correction.manifest_booking_id = ''
    or correction.booking_id = ''
  );

alter table public.deal_office_corrections
  drop constraint if exists deal_office_corrections_booking_id_trimmed;

alter table public.deal_office_corrections
  add constraint deal_office_corrections_booking_id_trimmed
  check (booking_id = btrim(booking_id));

alter table public.deal_office_corrections
  drop constraint if exists deal_office_corrections_manifest_booking_id_trimmed;

alter table public.deal_office_corrections
  add constraint deal_office_corrections_manifest_booking_id_trimmed
  check (manifest_booking_id = btrim(manifest_booking_id));

alter table public.deal_office_corrections
  drop constraint if exists deal_office_corrections_booking_id_length;

alter table public.deal_office_corrections
  add constraint deal_office_corrections_booking_id_length
  check (char_length(booking_id) <= 200);

alter table public.deal_office_corrections
  drop constraint if exists deal_office_corrections_manifest_booking_id_length;

alter table public.deal_office_corrections
  add constraint deal_office_corrections_manifest_booking_id_length
  check (char_length(manifest_booking_id) <= 200);

create or replace function public.protect_office_corrected_tour()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if public.applying_office_correction() then
    return new;
  end if;
  if not public.tour_has_active_office_correction(old.id) then
    return new;
  end if;
  new.show_code := old.show_code;
  new.pop_nq_reason := old.pop_nq_reason;
  new.salesman_text := old.salesman_text;
  new.sale_price_text := old.sale_price_text;
  new.booking_id := old.booking_id;
  return new;
end;
$function$;

drop function if exists public.deal_correction_values_json(text, text, numeric, text[]);
drop function if exists public.deal_correction_values_json(text, text, text, numeric, text[]);

create or replace function public.deal_correction_values_json(
  p_booking_id text,
  p_show_code text,
  p_pop_nq_reason text,
  p_sale_price numeric,
  p_representative_ids text[]
)
returns jsonb
language sql
immutable
set search_path to ''
as $function$
  select jsonb_build_object(
    'bookingId', coalesce(p_booking_id, ''),
    'showCode', p_show_code,
    'popNqReason', p_pop_nq_reason,
    'salePrice', btrim(to_char(p_sale_price, '999999990.00')),
    'representativeIds', to_jsonb(coalesce(p_representative_ids, '{}'::text[]))
  );
$function$;

drop function if exists public.save_deal_office_correction(uuid, text, text, text, text[], text);

create or replace function public.save_deal_office_correction(
  target_deal uuid,
  next_booking_id text,
  next_show_code text,
  next_pop_nq_reason text,
  next_sale_price text,
  next_representative_ids text[],
  next_change_reason text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor uuid;
  v_deal public.deals%rowtype;
  v_tour public.tours%rowtype;
  v_sale numeric(12, 2);
  v_reason text;
  v_pop text;
  v_booking text;
  v_reps text[];
  v_rep_code text;
  v_rep_ids uuid[] := '{}';
  v_rep_uuid uuid;
  v_labels text[] := '{}';
  v_salesman text;
  v_correction public.deal_office_corrections%rowtype;
  v_previous jsonb;
  v_new jsonb;
  v_index integer;
  v_existing_codes text[];
  v_duplicate boolean;
begin
  v_actor := public.caller_can_edit_deals();
  if target_deal is null then
    raise exception 'Choose a deal to correct' using errcode = '22023';
  end if;
  v_booking := btrim(coalesce(next_booking_id, ''));
  if char_length(v_booking) > 200 then
    raise exception 'The booking ID is too long' using errcode = '22023';
  end if;
  if next_show_code is distinct from 'YES'
    and next_show_code is distinct from 'POP'
    and next_show_code is distinct from 'NQ' then
    raise exception 'Tour classification must be YES, POP, or NQ' using errcode = '22023';
  end if;
  v_pop := coalesce(btrim(next_pop_nq_reason), '');
  if char_length(v_pop) > 500 then
    raise exception 'The associated reason is too long' using errcode = '22023';
  end if;
  begin
    v_sale := btrim(coalesce(next_sale_price, ''))::numeric(12, 2);
  exception
    when others then
      raise exception 'Enter a valid sale price' using errcode = '22023';
  end;
  if v_sale is null or v_sale <= 0 or scale(v_sale) > 2 then
    raise exception 'Enter a sale price greater than zero' using errcode = '22023';
  end if;
  v_reason := btrim(coalesce(next_change_reason, ''));
  if v_reason = '' or char_length(v_reason) > 500 then
    raise exception 'Enter the reason for this change' using errcode = '22023';
  end if;
  if next_representative_ids is null
    or cardinality(next_representative_ids) < 1
    or cardinality(next_representative_ids) > 4 then
    raise exception 'Assign one to four sales representatives' using errcode = '22023';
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
    select employee.id
    into v_rep_uuid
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

  select deal.* into v_deal from public.deals as deal where deal.id = target_deal;
  if v_deal.id is null then
    raise exception 'That deal was not found' using errcode = '22023';
  end if;
  select tour.* into v_tour from public.tours as tour where tour.id = v_deal.tour_id;
  if v_tour.id is null then
    raise exception 'That deal was not found' using errcode = '22023';
  end if;

  if v_booking <> '' then
    select exists (
      select 1
      from public.tours as other
      where other.booking_id = v_booking
        and other.id is distinct from v_tour.id
    )
    into v_duplicate;
    if v_duplicate then
      raise exception 'That booking ID is already used on another deal' using errcode = '23505';
    end if;
  end if;

  select correction.*
  into v_correction
  from public.deal_office_corrections as correction
  where correction.deal_id = target_deal
    and correction.active;

  select coalesce(array_agg(employee.employee_id order by assigned.position), '{}'::text[])
  into v_existing_codes
  from public.tour_assignments as assigned
  join public.employees as employee on employee.id = assigned.employee_id
  where assigned.tour_id = v_tour.id
    and assigned.resolution = 'resolved';

  v_previous := public.deal_correction_values_json(
    v_tour.booking_id,
    v_tour.show_code,
    v_tour.pop_nq_reason,
    v_deal.sale_price,
    v_existing_codes
  );
  v_new := public.deal_correction_values_json(v_booking, next_show_code, v_pop, v_sale, v_reps);

  perform set_config('crewhub.applying_office_correction', '1', true);

  if v_correction.id is null then
    insert into public.deal_office_corrections (
      deal_id, tour_id,
      manifest_booking_id, booking_id,
      manifest_show_code, manifest_pop_nq_reason, manifest_sale_price, manifest_salesman_text,
      show_code, pop_nq_reason, sale_price, change_reason,
      approval_status, corrected_by, corrected_at, active
    ) values (
      target_deal, v_tour.id,
      v_tour.booking_id, v_booking,
      v_tour.show_code, v_tour.pop_nq_reason, v_deal.sale_price, v_tour.salesman_text,
      next_show_code, v_pop, v_sale, v_reason,
      'pending_reapproval', v_actor, timezone('utc', now()), true
    )
    returning * into v_correction;
  else
    update public.deal_office_corrections as correction
    set
      booking_id = v_booking,
      show_code = next_show_code,
      pop_nq_reason = v_pop,
      sale_price = v_sale,
      change_reason = v_reason,
      approval_status = 'pending_reapproval',
      corrected_by = v_actor,
      corrected_at = timezone('utc', now()),
      first_approved_by = null,
      first_approved_at = null,
      final_approved_by = null,
      final_approved_at = null
    where correction.id = v_correction.id
    returning * into v_correction;
    delete from public.deal_office_correction_reps as reps
    where reps.correction_id = v_correction.id;
  end if;

  for v_index in 1..cardinality(v_rep_ids) loop
    insert into public.deal_office_correction_reps (correction_id, position, employee_id)
    values (v_correction.id, v_index::smallint, v_rep_ids[v_index]);
  end loop;

  update public.tours as tour
  set
    booking_id = v_booking,
    show_code = next_show_code,
    pop_nq_reason = v_pop,
    sale_price_text = btrim(to_char(v_sale, '999999990.00')),
    salesman_text = v_salesman
  where tour.id = v_tour.id;

  update public.deals as deal
  set sale_price = v_sale
  where deal.id = target_deal;

  delete from public.tour_assignments as assigned
  where assigned.tour_id = v_tour.id;

  for v_index in 1..cardinality(v_rep_ids) loop
    insert into public.tour_assignments (tour_id, position, source_name, employee_id, resolution)
    values (v_tour.id, v_index, v_labels[v_index], v_rep_ids[v_index], 'resolved');
  end loop;

  insert into public.deal_correction_events (
    correction_id, deal_id, action, previous_values, new_values, actor_employee_id, change_reason
  ) values (
    v_correction.id, target_deal, 'saved', v_previous, v_new, v_actor, v_reason
  );

  return jsonb_build_object(
    'dealId', target_deal,
    'approvalStatus', 'pending_reapproval',
    'bookingId', v_booking,
    'manifestBookingId', v_correction.manifest_booking_id,
    'showCode', next_show_code,
    'popNqReason', v_pop,
    'salePrice', btrim(to_char(v_sale, '999999990.00')),
    'manifestShowCode', v_correction.manifest_show_code,
    'manifestPopNqReason', v_correction.manifest_pop_nq_reason,
    'manifestSalePrice', btrim(to_char(v_correction.manifest_sale_price, '999999990.00')),
    'representativeIds', to_jsonb(v_reps),
    'changeReason', v_reason
  );
end;
$function$;

drop function if exists public.active_deal_office_corrections();

create or replace function public.active_deal_office_corrections()
returns table(
  deal_id uuid,
  spreadsheet_id text,
  sheet_id bigint,
  booking_id text,
  match_booking_id text,
  show_code text,
  pop_nq_reason text,
  sale_price text,
  salesman_text text,
  approval_status text
)
language sql
stable
security definer
set search_path to ''
as $function$
  select
    correction.deal_id,
    tour.source_spreadsheet_id,
    tour.source_sheet_id,
    correction.booking_id,
    correction.manifest_booking_id,
    correction.show_code,
    correction.pop_nq_reason,
    btrim(to_char(correction.sale_price, '999999990.00')),
    tour.salesman_text,
    correction.approval_status
  from public.deal_office_corrections as correction
  join public.tours as tour on tour.id = correction.tour_id
  where correction.active
    and exists (
      select 1
      from public.employee_private as person
      join public.employee_roles as role_row on role_row.employee_id = person.employee_id
      where person.auth_user_id = (select auth.uid())
        and (
          role_row.role in (
            'admin'::public.app_role,
            'support'::public.app_role,
            'rep'::public.app_role,
            'team_lead'::public.app_role
          )
        )
    );
$function$;

revoke all on function public.deal_correction_values_json(text, text, text, numeric, text[]) from public, anon, authenticated;
revoke all on function public.save_deal_office_correction(uuid, text, text, text, text, text[], text) from public, anon, authenticated;
revoke all on function public.active_deal_office_corrections() from public, anon, authenticated;

grant execute on function public.save_deal_office_correction(uuid, text, text, text, text, text[], text) to authenticated;
grant execute on function public.active_deal_office_corrections() to authenticated;

-- Find a stored tour by live booking ID, or by the original manifest booking ID
-- when an active office correction changed or cleared the live ID.
create or replace function public.find_tour_for_manifest_booking(
  p_spreadsheet text,
  p_sheet bigint,
  p_booking text
)
returns uuid
language sql
stable
security definer
set search_path to ''
as $function$
  select coalesce(
    (
      select tour.id
      from public.tours as tour
      where tour.source_spreadsheet_id = p_spreadsheet
        and tour.source_sheet_id = p_sheet
        and tour.booking_id = p_booking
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
      limit 1
    )
  );
$function$;

comment on function public.find_tour_for_manifest_booking(text, bigint, text) is
  'Resolves a tour for manifest sync by live booking ID or by the original booking ID stored on an active office correction.';

revoke all on function public.find_tour_for_manifest_booking(text, bigint, text) from public, anon, authenticated;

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

      v_tour_id := public.find_tour_for_manifest_booking(v_spreadsheet, v_sheet, v_booking);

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
          btrim(item ->> 'bookingId')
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
