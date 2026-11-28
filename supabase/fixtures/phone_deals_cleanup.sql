-- Removes only the development phone-test deals created by phone_deals_setup.sql.
-- Not a migration. Run this in the development SQL editor. It commits on success.
-- TEST-REP, existing roles, existing team memberships, other assignments,
-- and the manifest copy are left in place.
-- PHONE-HIDDEN is removed only while it still has no login, role, or team.

begin;

do $fixture$
declare
  spreadsheet_id text := 'phone-test-spreadsheet';
  sheet_id bigint := 900001;
  show_name text := 'Phone Test Show';
  rep_source_name text := 'Phone Test Rep';
  hidden_source_name text := 'Phone Hidden Sample';
  rep_id uuid;
  hidden_id uuid;
begin
  if spreadsheet_id = '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk'
    or sheet_id = 388144267 then
    raise exception 'Phone fixture cleanup must stay off the development manifest copy';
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
    raise exception 'phone-test source identity is already used outside this fixture. Cleanup stopped';
  end if;

  delete from public.tour_source_flags as flagged
  where flagged.source_spreadsheet_id = spreadsheet_id
    and flagged.source_sheet_id = sheet_id;

  delete from public.shows as show
  where show.source_spreadsheet_id = spreadsheet_id
    and show.source_sheet_id = sheet_id
    and show.name = show_name;

  select employee.id
  into rep_id
  from public.employees as employee
  where employee.employee_id = 'TEST-REP';

  if rep_id is not null
    and not exists (
      select 1
      from public.tour_assignments as assigned
      where assigned.source_name = rep_source_name
    ) then
    delete from public.employee_source_names as mapping
    where mapping.source_name = rep_source_name
      and mapping.employee_id = rep_id;
  end if;

  select employee.id
  into hidden_id
  from public.employees as employee
  where employee.employee_id = 'PHONE-HIDDEN';

  if hidden_id is not null
    and not exists (
      select 1
      from public.tour_assignments as assigned
      where assigned.source_name = hidden_source_name
    ) then
    delete from public.employee_source_names as mapping
    where mapping.source_name = hidden_source_name
      and mapping.employee_id = hidden_id;
  end if;

  if hidden_id is not null
    and exists (
      select 1
      from public.employee_private as person
      where person.employee_id = hidden_id
        and person.auth_user_id is null
        and person.given_name = 'Hidden'
        and person.family_name = 'Sample'
    )
    and not exists (
      select 1 from public.employee_roles as role_row
      where role_row.employee_id = hidden_id
    )
    and not exists (
      select 1 from public.team_memberships as membership
      where membership.employee_id = hidden_id
    )
    and not exists (
      select 1 from public.employee_source_names as mapping
      where mapping.employee_id = hidden_id
    )
    and not exists (
      select 1 from public.tour_assignments as assigned
      where assigned.employee_id = hidden_id
    ) then
    delete from public.employees as employee
    where employee.id = hidden_id;
  end if;

  if exists (
    select 1
    from public.shows as show
    where show.source_spreadsheet_id = spreadsheet_id
      and show.source_sheet_id = sheet_id
  )
  or exists (
    select 1
    from public.tours as tour
    where tour.source_spreadsheet_id = spreadsheet_id
      and tour.source_sheet_id = sheet_id
  )
  or exists (
    select 1
    from public.tour_source_flags as flagged
    where flagged.source_spreadsheet_id = spreadsheet_id
      and flagged.source_sheet_id = sheet_id
  )
  or exists (
    select 1
    from public.employee_source_names as mapping
    where mapping.source_name in (rep_source_name, hidden_source_name)
      and not exists (
        select 1
        from public.tour_assignments as assigned
        where assigned.source_name = mapping.source_name
          and assigned.employee_id = mapping.employee_id
      )
  )
  or exists (
    select 1
    from public.employees as employee
    join public.employee_private as person on person.employee_id = employee.id
    where employee.employee_id = 'PHONE-HIDDEN'
      and person.auth_user_id is null
      and person.given_name = 'Hidden'
      and person.family_name = 'Sample'
      and not exists (
        select 1 from public.employee_roles as role_row
        where role_row.employee_id = employee.id
      )
      and not exists (
        select 1 from public.team_memberships as membership
        where membership.employee_id = employee.id
      )
      and not exists (
        select 1 from public.employee_source_names as mapping
        where mapping.employee_id = employee.id
      )
      and not exists (
        select 1 from public.tour_assignments as assigned
        where assigned.employee_id = employee.id
      )
  ) then
    raise exception 'Phone fixture cleanup left fixture rows behind';
  end if;
end;
$fixture$;

commit;
