-- The approved clone's show tabs whose year cell is 2026 and whose header has a booking-id column.
-- Template and missing-booking-id tabs stay out of this catalog.

create or replace function public.verified_manifest_shows()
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

comment on function public.verified_manifest_shows() is
  'Shows on the approved cloned manifest whose year cell and title dates are explicit. Other spreadsheets are refused.';

revoke all on function public.verified_manifest_shows() from public, anon, authenticated;

create or replace function public.verified_show_dates(spreadsheet_id text, sheet_id bigint, show_name text)
returns table (show_start date, show_end date)
language sql
immutable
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
  v_deal_id uuid;
  v_token_count integer;
  v_expected_count integer;
  v_expected_cents bigint;
  v_stored_count integer;
  v_stored_cents bigint;
  v_verified integer;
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
    else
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
      end if;

      delete from public.tour_assignments where tour_id = v_tour_id;
      insert into public.tour_assignments (tour_id, position, source_name, employee_id, resolution)
      select v_tour_id, resolved.token_position, resolved.source_name, resolved.employee_id, resolved.resolution
      from public.preview_tour_assignments(v_salesman) as resolved;
      perform public.sync_tour_road_teams(v_tour_id);

      select deal.id
      into v_deal_id
      from public.deals as deal
      where deal.tour_id = v_tour_id;
      if v_deal_id is null then
        insert into public.deals (tour_id, sale_price)
        values (v_tour_id, v_price);
      else
        update public.deals
        set sale_price = v_price
        where id = v_deal_id;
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
    if v_stored_count is distinct from v_expected_count or v_stored_cents is distinct from v_expected_cents then
      raise exception 'Manifest deal totals did not reconcile'
        using errcode = '23514';
    end if;

    return query select v_sheet, v_stored_count, v_stored_cents;
  end loop;
end;
$function$;
