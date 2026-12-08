-- Review only. Removes the hosted phone-test deals, their notes and pay inputs,
-- the two salesman mappings, Phone Test Road, and that team's memberships, then rolls back.
-- It is not a migration. Do not change the final rollback until this is accepted for the hosted database.
-- Login accounts stay, including TEST-REP and TEST-LEAD.
-- PHONE-HIDDEN is removed only while it has no login, role, membership, mapping, assignment, or note.
-- Florida, Texas, their office statuses, and every deal_pay_inputs row stay.
-- The manifest spreadsheet, both verified sheet ids, and fixture-spreadsheet rows are refused.

begin;

do $cleanup$
declare
  v_spreadsheet_id text := 'phone-test-spreadsheet';
  v_sheet_id bigint := 900001;
  v_show_name text := 'Phone Test Show';
  v_team_name text := 'Phone Test Road';
  v_rep_source_name text := 'Phone Test Rep';
  v_hidden_source_name text := 'Phone Hidden Sample';
  v_rep_id uuid;
  v_hidden_id uuid;
  v_team_id uuid;
  v_removed_shows integer;
  v_florida_deals integer;
  v_texas_deals integer;
  v_florida_canceled integer;
  v_texas_canceled integer;
  v_pay_inputs integer;
  v_manifest_pay_rows integer;
begin
  if v_spreadsheet_id in (
      '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
      'fixture-spreadsheet'
    )
    or v_sheet_id in (388144267, 545821852) then
    raise exception 'cleanup must stay off the manifest copy and automated fixtures';
  end if;

  if exists (
    select 1
    from public.tours as tour
    where tour.source_spreadsheet_id = v_spreadsheet_id
      and tour.source_sheet_id = v_sheet_id
      and tour.booking_id not in ('PHONE-VISIBLE', 'PHONE-HIDDEN')
  )
  or exists (
    select 1
    from public.shows as show
    where show.source_spreadsheet_id = v_spreadsheet_id
      and show.source_sheet_id = v_sheet_id
      and show.name <> v_show_name
  )
  or exists (
    select 1
    from public.shows as show
    where show.source_sheet_id = v_sheet_id
      and show.source_spreadsheet_id is distinct from v_spreadsheet_id
  ) then
    raise exception 'phone-test source identity is already used outside this fixture';
  end if;

  if exists (
    select 1
    from public.tour_road_teams as retained
    join public.teams as team on team.id = retained.team_id
    join public.tours as tour on tour.id = retained.tour_id
    where team.name = v_team_name
      and (
        tour.source_spreadsheet_id is distinct from v_spreadsheet_id
        or tour.source_sheet_id is distinct from v_sheet_id
        or tour.booking_id is distinct from 'PHONE-VISIBLE'
      )
  ) then
    raise exception 'Phone Test Road is retained on a tour outside this fixture';
  end if;

  if exists (
    select 1
    from public.team_memberships as membership
    join public.teams as team on team.id = membership.team_id
    join public.employees as employee on employee.id = membership.employee_id
    where team.name = v_team_name
      and employee.employee_id not in ('TEST-LEAD', 'TEST-REP')
  ) then
    raise exception 'Phone Test Road has a membership outside TEST-LEAD and TEST-REP';
  end if;

  if exists (
    select 1
    from public.employee_source_names as mapping
    join public.employees as employee on employee.id = mapping.employee_id
    where (
        mapping.source_name = v_rep_source_name
        and employee.employee_id is distinct from 'TEST-REP'
      )
      or (
        mapping.source_name = v_hidden_source_name
        and employee.employee_id is distinct from 'PHONE-HIDDEN'
      )
  ) then
    raise exception 'A phone-test salesman name is mapped to an unexpected employee';
  end if;

  select count(*) into v_florida_deals
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  join public.shows as show on show.id = tour.show_id
  where show.name = 'FL 11/18-11/19'
    and show.source_spreadsheet_id = '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk'
    and show.source_sheet_id = 388144267;

  select count(*) into v_florida_canceled
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  join public.shows as show on show.id = tour.show_id
  where show.name = 'FL 11/18-11/19'
    and show.source_spreadsheet_id = '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk'
    and show.source_sheet_id = 388144267
    and deal.confirmed_status = 'canceled';

  select count(*) into v_texas_deals
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  join public.shows as show on show.id = tour.show_id
  where show.name = 'TX 11/11-11/12'
    and show.source_spreadsheet_id = '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk'
    and show.source_sheet_id = 545821852;

  select count(*) into v_texas_canceled
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  join public.shows as show on show.id = tour.show_id
  where show.name = 'TX 11/11-11/12'
    and show.source_spreadsheet_id = '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk'
    and show.source_sheet_id = 545821852
    and deal.confirmed_status = 'canceled';

  select count(*) into v_pay_inputs from public.deal_pay_inputs;
  select count(*) into v_manifest_pay_rows
  from public.manifest_pay_deals as stored
  where stored.spreadsheet_id = '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk';

  if v_florida_deals <> 14 or v_florida_canceled <> 14 or v_texas_deals <> 3 or v_texas_canceled <> 3 then
    raise exception 'Manifest deal counts changed before cleanup';
  end if;

  delete from public.manifest_pay_deals as stored
  where stored.spreadsheet_id = v_spreadsheet_id
    and stored.sheet_id = v_sheet_id;

  delete from public.tour_source_flags as flagged
  where flagged.source_spreadsheet_id = v_spreadsheet_id
    and flagged.source_sheet_id = v_sheet_id;

  delete from public.shows as show
  where show.source_spreadsheet_id = v_spreadsheet_id
    and show.source_sheet_id = v_sheet_id
    and show.name = v_show_name;

  get diagnostics v_removed_shows = row_count;
  if v_removed_shows > 1 then
    raise exception 'Phone test cleanup removed more than one show';
  end if;

  select employee.id
  into v_rep_id
  from public.employees as employee
  where employee.employee_id = 'TEST-REP';

  if v_rep_id is not null
    and not exists (
      select 1
      from public.tour_assignments as assigned
      where assigned.source_name = v_rep_source_name
    ) then
    delete from public.employee_source_names as mapping
    where mapping.source_name = v_rep_source_name
      and mapping.employee_id = v_rep_id;
  end if;

  select employee.id
  into v_hidden_id
  from public.employees as employee
  where employee.employee_id = 'PHONE-HIDDEN';

  if v_hidden_id is not null
    and not exists (
      select 1
      from public.tour_assignments as assigned
      where assigned.source_name = v_hidden_source_name
    ) then
    delete from public.employee_source_names as mapping
    where mapping.source_name = v_hidden_source_name
      and mapping.employee_id = v_hidden_id;
  end if;

  select team.id
  into v_team_id
  from public.teams as team
  where team.name = v_team_name;

  if v_team_id is not null
    and not exists (
      select 1
      from public.tour_road_teams as retained
      where retained.team_id = v_team_id
    ) then
    delete from public.teams as team
    where team.id = v_team_id
      and team.name = v_team_name;
  end if;

  if v_hidden_id is not null
    and exists (
      select 1
      from public.employee_private as person
      where person.employee_id = v_hidden_id
        and person.auth_user_id is null
        and person.given_name = 'Hidden'
        and person.family_name = 'Sample'
    )
    and not exists (
      select 1 from public.employee_roles as role_row
      where role_row.employee_id = v_hidden_id
    )
    and not exists (
      select 1 from public.team_memberships as membership
      where membership.employee_id = v_hidden_id
    )
    and not exists (
      select 1 from public.employee_source_names as mapping
      where mapping.employee_id = v_hidden_id
    )
    and not exists (
      select 1 from public.tour_assignments as assigned
      where assigned.employee_id = v_hidden_id
    )
    and not exists (
      select 1 from public.deal_notes as note
      where note.author_employee_id = v_hidden_id
    ) then
    delete from public.employees as employee
    where employee.id = v_hidden_id
      and not exists (
        select 1
        from public.employee_private as person
        where person.employee_id = employee.id
          and person.auth_user_id is not null
      );
  end if;

  if not exists (
    select 1 from public.employees as employee where employee.employee_id = 'TEST-REP'
  )
  or not exists (
    select 1 from public.employees as employee where employee.employee_id = 'TEST-LEAD'
  )
  or not exists (
    select 1 from public.employees as employee where employee.employee_id = 'TEST-KAI'
  )
  or not exists (
    select 1 from public.employees as employee where employee.employee_id = 'TEST-SUPPORT'
  )
  or not exists (
    select 1 from public.employees as employee where employee.employee_id = 'TEST-FINAL'
  ) then
    raise exception 'Phone test cleanup removed a login account';
  end if;

  if exists (
    select 1
    from public.shows as show
    where show.name = v_show_name
      or (
        show.source_spreadsheet_id = v_spreadsheet_id
        and show.source_sheet_id = v_sheet_id
      )
  )
  or exists (
    select 1
    from public.tours as tour
    where tour.source_spreadsheet_id = v_spreadsheet_id
      and tour.source_sheet_id = v_sheet_id
  )
  or exists (
    select 1
    from public.employee_source_names as mapping
    where mapping.source_name in (v_rep_source_name, v_hidden_source_name)
  )
  or exists (
    select 1
    from public.tour_assignments as assigned
    where assigned.source_name in (v_rep_source_name, v_hidden_source_name, v_team_name)
  )
  or exists (
    select 1 from public.teams as team where team.name = v_team_name
  )
  or exists (
    select 1 from public.employees as employee where employee.employee_id = 'PHONE-HIDDEN'
  ) then
    raise exception 'Phone test cleanup left a filter source behind';
  end if;

  if (
    select count(*)
    from public.deals as deal
    join public.tours as tour on tour.id = deal.tour_id
    join public.shows as show on show.id = tour.show_id
    where show.name = 'FL 11/18-11/19'
      and show.source_sheet_id = 388144267
      and deal.confirmed_status = 'canceled'
  ) <> v_florida_deals
  or (
    select count(*)
    from public.deals as deal
    join public.tours as tour on tour.id = deal.tour_id
    join public.shows as show on show.id = tour.show_id
    where show.name = 'TX 11/11-11/12'
      and show.source_sheet_id = 545821852
      and deal.confirmed_status = 'canceled'
  ) <> v_texas_deals
  or (select count(*) from public.deal_pay_inputs) <> v_pay_inputs
  or (
    select count(*)
    from public.manifest_pay_deals as stored
    where stored.spreadsheet_id = '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk'
  ) <> v_manifest_pay_rows then
    raise exception 'Phone test cleanup changed a manifest deal, office status, or pay input';
  end if;
end;
$cleanup$;

rollback;
