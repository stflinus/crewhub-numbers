-- Empty-database check for the foundation tables.
-- Run this only when those tables should contain no rows.
-- Development employees make this check fail.
-- Ongoing security checks live in verify_foundation.sql and verify_current_employee.sql.
-- Those security checks still pass when rows exist.

do $$
begin
  if exists (
    select 1 from public.employees
    union all select 1 from public.employee_private
    union all select 1 from public.employee_roles
    union all select 1 from public.teams
    union all select 1 from public.team_memberships
    union all select 1 from public.shows
  ) then
    raise exception 'Foundation tables must stay empty';
  end if;
end;
$$;
