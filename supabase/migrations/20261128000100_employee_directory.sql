-- Employee directory for signed-in reps and admins.
-- Takes no employee id and no user id. Identity comes only from auth.uid().
-- Reps receive rep-visible employee IDs and no legal names.
-- Admins receive IDs and legal names, including when they also hold rep.
-- Other roles receive no rows unless they also hold rep or admin.
-- The foundation tables stay closed. Roles stay server-managed.
-- Run this whole script once, after the current_employee migration. It commits on success.

begin;

create function public.employee_directory()
returns table (
  employee_id text,
  given_name text,
  family_name text
)
language sql
stable
security definer
set search_path = ''
as $$
  with caller_roles as (
    select r.role
    from public.employee_private as me
    join public.employee_roles as r on r.employee_id = me.employee_id
    where (select auth.uid()) is not null
      and me.auth_user_id = (select auth.uid())
  )
  select
    e.employee_id,
    case
      when exists (
        select 1
        from caller_roles
        where caller_roles.role = 'admin'::public.employee_role
      ) then p.given_name
      else null
    end as given_name,
    case
      when exists (
        select 1
        from caller_roles
        where caller_roles.role = 'admin'::public.employee_role
      ) then p.family_name
      else null
    end as family_name
  from public.employees as e
  join public.employee_private as p on p.employee_id = e.id
  where exists (
    select 1
    from caller_roles
    where caller_roles.role in (
      'rep'::public.employee_role,
      'admin'::public.employee_role
    )
  )
  order by e.employee_id
$$;

comment on function public.employee_directory() is
  'Rep-visible employee IDs. Legal names are included only for an admin. Takes no id. Identity is auth.uid() only.';

revoke all on function public.employee_directory() from public, anon, authenticated;
grant execute on function public.employee_directory() to authenticated;

commit;
