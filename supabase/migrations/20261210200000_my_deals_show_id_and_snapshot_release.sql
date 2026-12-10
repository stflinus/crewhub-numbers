-- Return stable show_id from my_deals without changing personal-deal visibility.
-- Filter project/seminar delayed visibility with Master Manifest snapshot dates
-- (report_snapshot_shows.show_start/show_end), matching reports and payment confirmations.

drop function if exists public.my_deals();
create function public.my_deals()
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
  assignee_names text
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
    listed.assignee_names
  from public.deal_list('rep'::public.app_role, 'mine') as listed
  join public.deals as deal on deal.id = listed.deal_id
  join public.tours as tour on tour.id = deal.tour_id;
$function$;

comment on function public.my_deals() is
  'Own written deals for the signed-in rep or team lead. Includes show_id for stable project filtering. Visibility remains deal_list mine scope.';

grant execute on function public.my_deals() to authenticated;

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
                  or exists (
                    select 1
                    from public.report_snapshot_shows as snapshot_show
                    join public.report_snapshots as published
                      on published.id = snapshot_show.snapshot_id
                     and published.state = 'published'
                    where snapshot_show.spreadsheet_id = show.source_spreadsheet_id
                      and snapshot_show.sheet_id = show.source_sheet_id
                      and public.report_show_released(
                        snapshot_show.show_start,
                        snapshot_show.show_end,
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
                  or exists (
                    select 1
                    from public.report_snapshot_shows as snapshot_show
                    join public.report_snapshots as published
                      on published.id = snapshot_show.snapshot_id
                     and published.state = 'published'
                    where snapshot_show.spreadsheet_id = show.source_spreadsheet_id
                      and snapshot_show.sheet_id = show.source_sheet_id
                      and public.report_show_released(
                        snapshot_show.show_start,
                        snapshot_show.show_end,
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
        or exists (
          select 1
          from public.report_snapshot_shows as snapshot_show
          join public.report_snapshots as published
            on published.id = snapshot_show.snapshot_id
           and published.state = 'published'
          where snapshot_show.spreadsheet_id = show.source_spreadsheet_id
            and snapshot_show.sheet_id = show.source_sheet_id
            and public.report_show_released(
              snapshot_show.show_start,
              snapshot_show.show_end,
              v_as_of
            )
        )
    ) as listed
  ), '[]'::jsonb);
end;
$$;

comment on function public.sales_projects_list(boolean) is
  'Lists sales projects for reports.current or reports.delayed. expenses are admin-only. Delayed callers only see shows released via published Master Manifest snapshot dates.';

comment on function public.sales_seminars_list() is
  'Lists manifest-backed seminars/shows for reports.current or reports.delayed. Delayed callers only see shows released via published Master Manifest snapshot dates.';

notify pgrst, 'reload schema';
