-- Development phone-test deals. Not a migration.
-- Run this in the development SQL editor. It commits on success.
-- It does not change TEST-REP, existing roles, existing team memberships,
-- existing assignments, or the manifest copy.
-- The only TEST-REP write is a new salesman mapping, and only when that
-- token is not already in use. A separate synthetic employee owns the other deal.

begin;

do $fixture$
declare
  spreadsheet_id text := 'phone-test-spreadsheet';
  sheet_id bigint := 900001;
  show_name text := 'Phone Test Show';
  rep_employee_id text := 'TEST-REP';
  hidden_employee_id text := 'PHONE-HIDDEN';
  rep_source_name text := 'Phone Test Rep';
  hidden_source_name text := 'Phone Hidden Sample';
  rep_id uuid;
  hidden_id uuid;
  show_exists boolean;
  outcomes text[];
begin
  if spreadsheet_id = '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk'
    or sheet_id = 388144267 then
    raise exception 'Phone fixture must stay off the development manifest copy';
  end if;

  select employee.id
  into rep_id
  from public.employees as employee
  where employee.employee_id = rep_employee_id;

  if rep_id is null then
    raise exception 'TEST-REP does not exist. This fixture does not create that employee';
  end if;

  if not exists (
    select 1
    from public.employee_roles as role_row
    where role_row.employee_id = rep_id
      and role_row.role = 'rep'
  ) then
    raise exception 'TEST-REP must already have the rep role. This fixture does not assign roles';
  end if;

  if exists (
    select 1
    from public.shows as show
    where show.source_spreadsheet_id = spreadsheet_id
      and show.source_sheet_id = sheet_id
      and (
        show.name <> show_name
        or exists (
          select 1
          from public.tours as tour
          where tour.show_id = show.id
            and tour.booking_id not in ('PHONE-VISIBLE', 'PHONE-HIDDEN')
        )
      )
  ) then
    raise exception 'phone-test source identity is already used outside this fixture';
  end if;

  show_exists := exists (
    select 1
    from public.shows as show
    where show.source_spreadsheet_id = spreadsheet_id
      and show.source_sheet_id = sheet_id
      and show.name = show_name
  );

  select employee.id
  into hidden_id
  from public.employees as employee
  where employee.employee_id = hidden_employee_id;

  if hidden_id is null then
    if show_exists then
      raise exception 'Phone test show exists without PHONE-HIDDEN';
    end if;

    insert into public.employees (employee_id)
    values (hidden_employee_id)
    returning id into hidden_id;

    insert into public.employee_private (
      employee_id,
      auth_user_id,
      given_name,
      family_name
    )
    values (hidden_id, null, 'Hidden', 'Sample');
  elsif not show_exists then
    raise exception 'PHONE-HIDDEN already exists. This fixture does not change that employee';
  elsif not exists (
    select 1
    from public.employee_private as person
    where person.employee_id = hidden_id
      and person.auth_user_id is null
      and person.given_name = 'Hidden'
      and person.family_name = 'Sample'
  )
  or exists (
    select 1
    from public.employee_roles as role_row
    where role_row.employee_id = hidden_id
  )
  or exists (
    select 1
    from public.team_memberships as membership
    where membership.employee_id = hidden_id
  ) then
    raise exception 'PHONE-HIDDEN no longer matches the synthetic fixture';
  end if;

  if exists (
    select 1
    from public.employee_source_names as mapping
    where mapping.source_name = rep_source_name
      and mapping.employee_id <> rep_id
  ) then
    raise exception 'Phone Test Rep is already mapped to another employee';
  end if;

  if exists (
    select 1
    from public.employee_source_names as mapping
    where mapping.source_name = rep_source_name
      and mapping.employee_id = rep_id
  ) and not show_exists then
    raise exception 'Phone Test Rep is already mapped. This fixture does not reuse that mapping';
  end if;

  if not exists (
    select 1
    from public.employee_source_names as mapping
    where mapping.source_name = rep_source_name
      and mapping.employee_id = rep_id
  ) then
    insert into public.employee_source_names (source_name, employee_id)
    values (rep_source_name, rep_id);
  end if;

  if exists (
    select 1
    from public.employee_source_names as mapping
    where mapping.source_name = hidden_source_name
      and mapping.employee_id <> hidden_id
  ) then
    raise exception 'Phone Hidden Sample is already mapped to another employee';
  end if;

  if exists (
    select 1
    from public.employee_source_names as mapping
    where mapping.source_name = hidden_source_name
      and mapping.employee_id = hidden_id
  ) and not show_exists then
    raise exception 'Phone Hidden Sample is already mapped. This fixture does not reuse that mapping';
  end if;

  if not exists (
    select 1
    from public.employee_source_names as mapping
    where mapping.source_name = hidden_source_name
      and mapping.employee_id = hidden_id
  ) then
    insert into public.employee_source_names (source_name, employee_id)
    values (hidden_source_name, hidden_id);
  end if;

  select coalesce(array_agg(import.booking_id || '=' || import.outcome order by import.booking_id), '{}')
  into outcomes
  from public.apply_tour_import(jsonb_build_object(
    'spreadsheetId', spreadsheet_id,
    'sheetId', sheet_id,
    'tabTitle', show_name,
    'records', jsonb_build_array(
      jsonb_build_object(
        'sourceRow', 2,
        'bookingId', 'PHONE-VISIBLE',
        'showCode', 'YES',
        'salesman', rep_source_name,
        'salePrice', '$1,200.00',
        'firstName', 'Sample',
        'lastName', 'Visible',
        'email', 'sample.visible@example.com',
        'cell', '555-0101',
        'confCxl', 'CONF',
        'callCenterTeam', 'Phone Test Desk'
      ),
      jsonb_build_object(
        'sourceRow', 3,
        'bookingId', 'PHONE-HIDDEN',
        'showCode', 'YES',
        'salesman', hidden_source_name,
        'salePrice', '800.00',
        'firstName', 'Sample',
        'lastName', 'Hidden',
        'email', 'sample.hidden@example.com',
        'cell', '555-0102',
        'confCxl', 'CONF',
        'callCenterTeam', 'Phone Test Desk'
      )
    )
  )) as import;

  if outcomes <> array['PHONE-HIDDEN=applied', 'PHONE-VISIBLE=applied']::text[] then
    raise exception 'Phone fixture import did not apply both deals: %', outcomes;
  end if;

  if (
    select count(*)
    from public.deals as deal
    join public.tours as tour on tour.id = deal.tour_id
    where tour.source_spreadsheet_id = spreadsheet_id
      and tour.source_sheet_id = sheet_id
  ) <> 2
  or exists (
    select 1
    from public.tour_source_flags as flagged
    where flagged.source_spreadsheet_id = spreadsheet_id
      and flagged.source_sheet_id = sheet_id
  ) then
    raise exception 'Phone fixture did not store exactly two deals';
  end if;

  if not exists (
    select 1
    from public.tours as tour
    join public.deals as deal on deal.tour_id = tour.id
    join public.tour_assignments as assigned on assigned.tour_id = tour.id
    join public.employees as employee on employee.id = assigned.employee_id
    where tour.source_spreadsheet_id = spreadsheet_id
      and tour.source_sheet_id = sheet_id
      and tour.booking_id = 'PHONE-VISIBLE'
      and tour.client_given_name = 'Sample'
      and tour.client_family_name = 'Visible'
      and tour.client_email = 'sample.visible@example.com'
      and deal.confirmed_status = 'canceled'
      and deal.sale_price = 1200.00
      and assigned.resolution = 'resolved'
      and employee.employee_id = rep_employee_id
      and (
        select count(*)
        from public.tour_assignments as one_assignment
        where one_assignment.tour_id = tour.id
      ) = 1
  ) then
    raise exception 'PHONE-VISIBLE was not assigned only to TEST-REP';
  end if;

  if not exists (
    select 1
    from public.tours as tour
    join public.deals as deal on deal.tour_id = tour.id
    join public.tour_assignments as assigned on assigned.tour_id = tour.id
    join public.employees as employee on employee.id = assigned.employee_id
    where tour.source_spreadsheet_id = spreadsheet_id
      and tour.source_sheet_id = sheet_id
      and tour.booking_id = 'PHONE-HIDDEN'
      and tour.client_given_name = 'Sample'
      and tour.client_family_name = 'Hidden'
      and tour.client_email = 'sample.hidden@example.com'
      and deal.confirmed_status = 'canceled'
      and deal.sale_price = 800.00
      and assigned.resolution = 'resolved'
      and employee.employee_id = hidden_employee_id
      and (
        select count(*)
        from public.tour_assignments as one_assignment
        where one_assignment.tour_id = tour.id
      ) = 1
  )
  or exists (
    select 1
    from public.tours as tour
    join public.tour_assignments as assigned on assigned.tour_id = tour.id
    join public.employees as employee on employee.id = assigned.employee_id
    where tour.source_spreadsheet_id = spreadsheet_id
      and tour.source_sheet_id = sheet_id
      and tour.booking_id = 'PHONE-HIDDEN'
      and employee.employee_id = rep_employee_id
  ) then
    raise exception 'PHONE-HIDDEN is visible to TEST-REP through an assignment';
  end if;
end;
$fixture$;

select
  show.name as show_name,
  tour.booking_id,
  employee.employee_id,
  tour.client_given_name,
  tour.client_family_name,
  tour.client_email,
  deal.confirmed_status,
  deal.sale_price
from public.shows as show
join public.tours as tour on tour.show_id = show.id
join public.deals as deal on deal.tour_id = tour.id
join public.tour_assignments as assigned on assigned.tour_id = tour.id
join public.employees as employee on employee.id = assigned.employee_id
where show.source_spreadsheet_id = 'phone-test-spreadsheet'
  and show.source_sheet_id = 900001
order by tour.booking_id;

commit;
