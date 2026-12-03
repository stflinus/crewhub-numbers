-- All deals returns each salesman as a separate object.
-- Admin objects use the exact manifest name. An unmapped name has an empty employee id.
-- Support objects are resolved employee ids only and do not include manifest names.
-- Run this after 20261130130000_approved_personal_pay.sql.
-- Run this whole script once. It commits on success.

begin;

drop function public.all_deals();

create function public.all_deals()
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
  road_team_list jsonb,
  assignee_list jsonb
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
    ), '[]'::jsonb) as assignee_list
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  join public.shows as show on show.id = tour.show_id
  join caller on true
  order by show.name, tour.booking_id
$$;

comment on function public.all_deals() is
  'Every written deal for a signed-in admin or support employee. Client details are included. Assignee legal names and manifest names require admin. Support assignee_list contains resolved employee ids only. Takes no id.';

revoke all on function public.all_deals() from public, anon, authenticated;
grant execute on function public.all_deals() to authenticated;

commit;
