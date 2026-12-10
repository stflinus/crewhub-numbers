-- Restrict project expense payloads to admins.
-- Scope project/seminar/location reads with reports.current vs reports.delayed,
-- filtering linked shows to released weeks for delayed callers.
-- Expose stable show_id on deal lists for project deal filtering.

create or replace function public.sales_projects_list(p_include_archived boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_as_of date := public.chicago_civil_date(pg_catalog.clock_timestamp());
  v_current boolean := public.app_can('reports.current');
  v_delayed boolean := public.app_can('reports.delayed');
  v_admin boolean := public.app_has_role('admin'::public.app_role);
begin
  if public.app_me() is null or not (v_current or v_delayed) then
    raise exception 'sales projects are closed' using errcode = '42501';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(listed.row_json order by listed.sort_name)
    from (
      select
        pg_catalog.lower(project.name) as sort_name,
        pg_catalog.jsonb_build_object(
          'id', project.id,
          'name', project.name,
          'notes', project.notes,
          'archived', project.archived,
          'createdAt', project.created_at,
          'updatedAt', project.updated_at,
          'showIds', coalesce((
            select pg_catalog.jsonb_agg(visible.id order by visible.name)
            from (
              select show.id, show.name
              from public.sales_project_shows as link
              join public.shows as show on show.id = link.show_id
              where link.project_id = project.id
                and (
                  v_current
                  or (
                    show.starts_at is not null
                    and show.ends_at is not null
                    and public.report_show_released(
                      public.chicago_civil_date(show.starts_at),
                      public.chicago_civil_date(show.ends_at),
                      v_as_of
                    )
                  )
                )
            ) as visible
          ), '[]'::jsonb),
          'shows', coalesce((
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'id', visible.id,
                'name', visible.name,
                'startsAt', visible.starts_at,
                'endsAt', visible.ends_at,
                'spreadsheetId', visible.source_spreadsheet_id,
                'sheetId', visible.source_sheet_id
              )
              order by visible.name
            )
            from (
              select
                show.id,
                show.name,
                show.starts_at,
                show.ends_at,
                show.source_spreadsheet_id,
                show.source_sheet_id
              from public.sales_project_shows as link
              join public.shows as show on show.id = link.show_id
              where link.project_id = project.id
                and (
                  v_current
                  or (
                    show.starts_at is not null
                    and show.ends_at is not null
                    and public.report_show_released(
                      public.chicago_civil_date(show.starts_at),
                      public.chicago_civil_date(show.ends_at),
                      v_as_of
                    )
                  )
                )
            ) as visible
          ), '[]'::jsonb),
          'expenses', case
            when v_admin then coalesce((
              select pg_catalog.jsonb_agg(
                pg_catalog.jsonb_build_object(
                  'id', expense.id,
                  'description', expense.description,
                  'category', expense.category,
                  'amount', pg_catalog.to_char(expense.amount, 'FM9999999990.00')
                )
                order by expense.created_at, expense.id
              )
              from public.sales_project_expenses as expense
              where expense.project_id = project.id
            ), '[]'::jsonb)
            else '[]'::jsonb
          end
        ) as row_json
      from public.sales_projects as project
      where p_include_archived or project.archived = false
    ) as listed
  ), '[]'::jsonb);
end;
$$;

create or replace function public.sales_seminars_list()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_as_of date := public.chicago_civil_date(pg_catalog.clock_timestamp());
  v_current boolean := public.app_can('reports.current');
  v_delayed boolean := public.app_can('reports.delayed');
begin
  if public.app_me() is null or not (v_current or v_delayed) then
    raise exception 'sales seminars are closed' using errcode = '42501';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(listed.row_json order by listed.sort_name)
    from (
      select
        pg_catalog.lower(show.name) as sort_name,
        pg_catalog.jsonb_build_object(
          'id', show.id,
          'name', show.name,
          'startsAt', show.starts_at,
          'endsAt', show.ends_at,
          'spreadsheetId', show.source_spreadsheet_id,
          'sheetId', show.source_sheet_id,
          'notes', meta.notes,
          'archived', coalesce(meta.archived, false),
          'projectIds', coalesce((
            select pg_catalog.jsonb_agg(link.project_id order by project.name)
            from public.sales_project_shows as link
            join public.sales_projects as project on project.id = link.project_id
            where link.show_id = show.id
          ), '[]'::jsonb),
          'locationLabel', nullif(pg_catalog.btrim(split_part(show.name, ' — ', 1)), '')
        ) as row_json
      from public.shows as show
      left join public.show_seminar_meta as meta on meta.show_id = show.id
      where v_current
        or (
          show.starts_at is not null
          and show.ends_at is not null
          and public.report_show_released(
            public.chicago_civil_date(show.starts_at),
            public.chicago_civil_date(show.ends_at),
            v_as_of
          )
        )
    ) as listed
  ), '[]'::jsonb);
end;
$$;

create or replace function public.sales_locations_list(p_include_archived boolean default true)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if public.app_me() is null
    or not (public.app_can('reports.current') or public.app_can('reports.delayed'))
  then
    raise exception 'sales locations are closed' using errcode = '42501';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(listed.row_json order by listed.sort_name)
    from (
      select
        pg_catalog.lower(location.name) as sort_name,
        pg_catalog.jsonb_build_object(
          'id', location.id,
          'name', location.name,
          'notes', location.notes,
          'archived', location.archived,
          'createdAt', location.created_at,
          'updatedAt', location.updated_at
        ) as row_json
      from public.sales_locations as location
      where p_include_archived or location.archived = false
    ) as listed
  ), '[]'::jsonb);
end;
$$;

drop function if exists public.all_deals();
create function public.all_deals()
returns table(
  deal_id uuid,
  booking_id text,
  show_id uuid,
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
  road_team_list jsonb,
  assignee_list jsonb,
  pop_nq_reason text,
  manifest_show_code text,
  manifest_pop_nq_reason text,
  manifest_sale_price text,
  correction_status text,
  correction_change_reason text
)
language sql
stable
security definer
set search_path to ''
as $function$
  with caller as (
    select exists (
      select 1
      from public.employee_roles as admin_role
      where admin_role.employee_id = person.employee_id
        and admin_role.role = 'admin'::public.app_role
    ) as is_admin
    from public.employee_private as person
    where (select auth.uid()) is not null
      and person.auth_user_id = (select auth.uid())
      and exists (
        select 1
        from public.employee_roles as role_row
        where role_row.employee_id = person.employee_id
          and role_row.role in (
            'admin'::public.app_role,
            'support'::public.app_role
          )
      )
  )
  select
    deal.id as deal_id,
    tour.booking_id,
    show.id as show_id,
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
    ), '[]'::jsonb) as road_team_list,
    coalesce((
      select jsonb_agg(
        case
          when caller.is_admin then jsonb_build_object(
            'employee_id', coalesce(employee.employee_id, ''),
            'source_name', assigned.source_name
          )
          else jsonb_build_object('employee_id', employee.employee_id)
        end
        order by assigned.position
      )
      from public.tour_assignments as assigned
      left join public.employees as employee on employee.id = assigned.employee_id
      where assigned.tour_id = tour.id
        and btrim(assigned.source_name) <> ''
        and (caller.is_admin or assigned.resolution = 'resolved')
    ), '[]'::jsonb) as assignee_list,
    tour.pop_nq_reason,
    coalesce(correction.manifest_show_code, tour.show_code) as manifest_show_code,
    coalesce(correction.manifest_pop_nq_reason, tour.pop_nq_reason) as manifest_pop_nq_reason,
    btrim(to_char(coalesce(correction.manifest_sale_price, deal.sale_price), '999999990.00')) as manifest_sale_price,
    correction.approval_status as correction_status,
    correction.change_reason as correction_change_reason
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  join public.shows as show on show.id = tour.show_id
  left join public.deal_office_corrections as correction
    on correction.deal_id = deal.id
   and correction.active
  join caller on true
  order by show.name, tour.booking_id
$function$;

grant execute on function public.all_deals() to authenticated;

drop function if exists public.team_deals();
create function public.team_deals()
returns table(
  deal_id uuid,
  booking_id text,
  show_id uuid,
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
  correction_status text,
  correction_change_reason text,
  team_lead_request_note text
)
language sql
stable
security definer
set search_path to ''
as $function$
  select
    listed.deal_id,
    listed.booking_id,
    tour.show_id,
    listed.show_name,
    listed.show_code,
    listed.client_given_name,
    listed.client_family_name,
    listed.client_email,
    listed.client_cell,
    listed.sale_price,
    listed.confirmed_status,
    listed.appointment_conf_cxl,
    listed.call_center_team,
    listed.road_teams,
    listed.assignee_ids,
    listed.assignee_names,
    correction.approval_status as correction_status,
    correction.change_reason as correction_change_reason,
    coalesce(correction.team_lead_request_note, '') as team_lead_request_note
  from public.deal_list('team_lead'::public.app_role, 'team') as listed
  join public.deals as deal on deal.id = listed.deal_id
  join public.tours as tour on tour.id = deal.tour_id
  left join public.deal_office_corrections as correction
    on correction.deal_id = listed.deal_id
   and correction.active;
$function$;

grant execute on function public.team_deals() to authenticated;

comment on function public.sales_projects_list(boolean) is
  'Lists sales projects for reports.current or reports.delayed. expenses are admin-only. Delayed callers only see released shows.';

comment on function public.sales_seminars_list() is
  'Lists manifest-backed seminars/shows for reports.current or reports.delayed. Delayed callers only see released weeks.';

notify pgrst, 'reload schema';
