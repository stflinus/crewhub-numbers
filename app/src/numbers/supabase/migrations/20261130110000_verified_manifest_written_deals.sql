-- Written deals from the two verified manifest tabs, including unmapped salesman names.
-- The manifest read calls this. A browser cannot. Repeat imports keep office status, deal notes, and pay inputs.
-- Run this after 20261130090000_manifest_name_potential.sql.
-- Run this whole script once. It commits on success.

begin;

create function public.verified_manifest_tour(target_tour uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.tours as tour
    join public.shows as show on show.id = tour.show_id
    where tour.id = target_tour
      and (
        select count(*)
        from public.verified_show_dates(
          tour.source_spreadsheet_id,
          tour.source_sheet_id,
          show.name
        ) as dates
      ) = 1
  );
$$;

comment on function public.verified_manifest_tour(uuid) is
  'True when the tour belongs to one verified manifest show. Clients cannot call it.';

revoke all on function public.verified_manifest_tour(uuid) from public, anon, authenticated;

create or replace function public.reject_deal_without_assignees()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  rep_count integer;
  unresolved_count integer;
begin
  select
    count(distinct assignment.employee_id) filter (where assignment.resolution = 'resolved'),
    count(*) filter (where assignment.resolution <> 'resolved')
  into rep_count, unresolved_count
  from public.tour_assignments as assignment
  where assignment.tour_id = new.tour_id;

  if public.verified_manifest_tour(new.tour_id) then
    if rep_count > 4 then
      raise exception 'a written deal requires 1 to 4 resolved employees'
        using errcode = '23514';
    end if;
    return new;
  end if;

  if unresolved_count <> 0 or rep_count < 1 or rep_count > 4 then
    raise exception 'a written deal requires 1 to 4 resolved employees'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

create or replace function public.reject_broken_deal_assignments()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  affected_tour uuid;
  rep_count integer;
  unresolved_count integer;
begin
  affected_tour := coalesce(new.tour_id, old.tour_id);
  if not exists (
    select 1
    from public.deals as deal
    where deal.tour_id = affected_tour
  ) then
    return null;
  end if;

  select
    count(distinct assignment.employee_id) filter (where assignment.resolution = 'resolved'),
    count(*) filter (where assignment.resolution <> 'resolved')
  into rep_count, unresolved_count
  from public.tour_assignments as assignment
  where assignment.tour_id = affected_tour;

  if public.verified_manifest_tour(affected_tour) then
    if rep_count > 4 then
      raise exception 'a written deal requires 1 to 4 resolved employees'
        using errcode = '23514';
    end if;
    return null;
  end if;

  if unresolved_count <> 0 or rep_count < 1 or rep_count > 4 then
    raise exception 'a written deal requires 1 to 4 resolved employees'
      using errcode = '23514';
  end if;

  return null;
end;
$$;

create or replace function public.reject_unassigned_attended_tour()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  affected_tour uuid;
  is_attended boolean;
  rep_count integer;
  unresolved_count integer;
begin
  if tg_table_name = 'tours' then
    affected_tour := coalesce(new.id, old.id);
  else
    affected_tour := coalesce(new.tour_id, old.tour_id);
  end if;

  select tour.attended
  into is_attended
  from public.tours as tour
  where tour.id = affected_tour;

  if not coalesce(is_attended, false) then
    return null;
  end if;

  if public.verified_manifest_tour(affected_tour) then
    return null;
  end if;

  select
    count(distinct assignment.employee_id) filter (where assignment.resolution = 'resolved'),
    count(*) filter (where assignment.resolution <> 'resolved')
  into rep_count, unresolved_count
  from public.tour_assignments as assignment
  where assignment.tour_id = affected_tour;

  if unresolved_count <> 0 or rep_count < 1 then
    raise exception 'an attended tour requires resolved rep assignments'
      using errcode = '23514';
  end if;

  return null;
end;
$$;

create function public.import_verified_manifest_deals(payload jsonb)
returns table (
  sheet_id bigint,
  deal_count integer,
  sale_cents bigint
)
language plpgsql
security definer
set search_path = ''
as $$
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
  if jsonb_array_length(payload -> 'shows') <> 2 then
    raise exception 'Manifest import must include both verified shows'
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
$$;

comment on function public.import_verified_manifest_deals(jsonb) is
  'Stores written deals from both verified manifest shows. Unmapped names stay names. Office status, deal notes, and pay inputs are kept.';

revoke all on function public.import_verified_manifest_deals(jsonb) from public, anon, authenticated;
grant execute on function public.import_verified_manifest_deals(jsonb) to service_role;

create or replace function public.all_deals()
returns table (
  deal_id uuid,
  booking_id text,
  show_name text,
  show_code text,
  client_given_name text,
  client_family_name text,
  client_email text,
  client_cell text,
  sale_price text,
  confirmed_status text,
  appointment_conf_cxl text,
  call_center_team text,
  road_teams text,
  assignee_ids text,
  assignee_names text,
  location_text text,
  appointment_time text,
  resort_name text,
  caller_name text,
  booking_date text,
  source_notes text,
  road_team_list jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  with caller as (
    select exists (
      select 1
      from public.employee_roles as admin_role
      where admin_role.employee_id = employee.id
        and admin_role.role = 'admin'::public.employee_role
    ) as is_admin
    from public.employee_private as person
    join public.employees as employee on employee.id = person.employee_id
    where (select auth.uid()) is not null
      and person.auth_user_id = (select auth.uid())
      and exists (
        select 1
        from public.employee_roles as role_row
        where role_row.employee_id = employee.id
          and role_row.role in (
            'admin'::public.employee_role,
            'support'::public.employee_role
          )
      )
  )
  select
    deal.id as deal_id,
    tour.booking_id,
    show.name as show_name,
    tour.show_code,
    tour.client_given_name,
    tour.client_family_name,
    tour.client_email,
    tour.client_cell,
    btrim(pg_catalog.to_char(deal.sale_price, '999999990.00')) as sale_price,
    deal.confirmed_status::text as confirmed_status,
    tour.conf_cxl as appointment_conf_cxl,
    tour.call_center_team,
    coalesce((
      select string_agg(team.name, ', ' order by team.name)
      from public.tour_road_teams as stored
      join public.teams as team on team.id = stored.team_id
      where stored.tour_id = tour.id
    ), '') as road_teams,
    coalesce((
      select string_agg(employee.employee_id, ', ' order by assigned.position)
      from public.tour_assignments as assigned
      join public.employees as employee on employee.id = assigned.employee_id
      where assigned.tour_id = tour.id
        and assigned.resolution = 'resolved'
    ), '') as assignee_ids,
    case
      when caller.is_admin then coalesce((
        select string_agg(
          case
            when assigned.resolution = 'resolved' then
              employee.employee_id || ' ' || person.given_name || ' ' || person.family_name
            else assigned.source_name
          end,
          ', ' order by assigned.position
        )
        from public.tour_assignments as assigned
        left join public.employees as employee on employee.id = assigned.employee_id
        left join public.employee_private as person on person.employee_id = employee.id
        where assigned.tour_id = tour.id
      ), '')
      else null
    end as assignee_names,
    tour.location_text,
    tour.appointment_time,
    tour.resort_name,
    tour.caller_name,
    tour.booking_date,
    tour.source_notes,
    coalesce((
      select jsonb_agg(
        jsonb_build_object('team_id', team.id, 'team_name', team.name)
        order by team.name
      )
      from public.tour_road_teams as stored
      join public.teams as team on team.id = stored.team_id
      where stored.tour_id = tour.id
    ), '[]'::jsonb) as road_team_list
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  join public.shows as show on show.id = tour.show_id
  join caller on true
  order by show.name, tour.booking_id
$$;

commit;
