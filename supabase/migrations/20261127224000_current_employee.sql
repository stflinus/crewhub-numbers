-- Signed-in employee profile.
-- Takes no employee id and no user id. Identity comes only from auth.uid().
-- The foundation tables stay closed. Roles stay server-managed.
-- Run this whole script once, after the foundation migration. It commits on success.

begin;

create function public.current_employee()
returns table (
  id uuid,
  employee_id text,
  given_name text,
  family_name text,
  roles public.employee_role[]
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    e.id,
    e.employee_id,
    p.given_name,
    p.family_name,
    coalesce(
      (
        select pg_catalog.array_agg(r.role order by r.role)
        from public.employee_roles as r
        where r.employee_id = e.id
      ),
      '{}'::public.employee_role[]
    ) as roles
  from public.employee_private as p
  join public.employees as e on e.id = p.employee_id
  where (select auth.uid()) is not null
    and p.auth_user_id = (select auth.uid())
$$;

comment on function public.current_employee() is
  'Signed-in employee and roles. Takes no id. Identity is auth.uid() only.';

revoke all on function public.current_employee() from public, anon, authenticated;
grant execute on function public.current_employee() to authenticated;

commit;
