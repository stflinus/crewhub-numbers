-- Read-only road teams for the admin show report.
-- A source name is included only when it maps to one employee and that employee has one road team.
-- Run this whole script once. It commits on success. It does not change tours or deals.

begin;

create function public.confirmed_report_road_teams()
returns table (
  source_name text,
  team_id uuid,
  team_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
    or not exists (
      select 1
      from public.employee_private as person
      join public.employee_roles as role_row
        on role_row.employee_id = person.employee_id
       and role_row.role = 'admin'::public.employee_role
      where person.auth_user_id = (select auth.uid())
    )
  then
    raise exception 'admin_required' using errcode = '42501';
  end if;

  return query
  select mapping.source_name, team.id, team.name
  from public.employee_source_names as mapping
  join public.team_memberships as membership
    on membership.employee_id = mapping.employee_id
  join public.teams as team on team.id = membership.team_id
  where (
      select count(*)
      from public.employee_source_names as same
      where same.source_name = mapping.source_name
    ) = 1
    and (
      select count(*)
      from public.team_memberships as memberships
      where memberships.employee_id = mapping.employee_id
    ) = 1
  order by mapping.source_name;
end;
$$;

comment on function public.confirmed_report_road_teams() is
  'Source names with exactly one employee mapping and exactly one road team. Admin only. The call-center Team column is not used.';

revoke all on function public.confirmed_report_road_teams() from public, anon, authenticated;
grant execute on function public.confirmed_report_road_teams() to authenticated;

commit;
