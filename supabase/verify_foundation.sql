-- Ongoing security checks for the foundation tables.
-- Run after 20261126162000_create_foundation.sql commits.
-- Rows in those tables are allowed. Development employees do not fail this script.
-- Empty-database checks are in verify_foundation_empty.sql.
-- Every query below is read-only. A failing check raises an exception.
-- Expected client privileges: no rows. Expected storage warning: no rows.

select table_name
from information_schema.tables
where table_schema = 'public'
  and table_name in (
    'employees',
    'employee_private',
    'employee_roles',
    'teams',
    'team_memberships',
    'shows'
  )
order by table_name;

select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as rls_forced
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in (
    'employees',
    'employee_private',
    'employee_roles',
    'teams',
    'team_memberships',
    'shows'
  )
order by c.relname;

select tablename, policyname, roles, cmd
from pg_policies
where schemaname = 'public'
  and tablename in (
    'employees',
    'employee_private',
    'employee_roles',
    'teams',
    'team_memberships',
    'shows'
  )
order by tablename, policyname;

select grantee, table_name, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and grantee in ('anon', 'authenticated', 'PUBLIC')
  and table_name in (
    'employees',
    'employee_private',
    'employee_roles',
    'teams',
    'team_memberships',
    'shows'
  )
order by table_name, grantee, privilege_type;

select id, name, public as is_public
from storage.buckets
where id = 'receipts';

select policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'storage'
  and tablename = 'objects'
  and (
    coalesce(qual, '') !~ 'bucket_id'
    or coalesce(qual, '') ~ 'receipts'
    or coalesce(with_check, '') ~ 'receipts'
  )
order by policyname;

do $$
declare
  table_count integer;
  locked_count integer;
  policy_count integer;
  grant_count integer;
  bucket_public boolean;
  open_storage_policies integer;
  health_grants integer;
  health_policies integer;
begin
  select count(*) into table_count
  from information_schema.tables
  where table_schema = 'public'
    and table_name in (
      'employees',
      'employee_private',
      'employee_roles',
      'teams',
      'team_memberships',
      'shows'
    );

  if table_count <> 6 then
    raise exception 'Expected 6 foundation tables, found %', table_count;
  end if;

  select count(*) into locked_count
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname in (
      'employees',
      'employee_private',
      'employee_roles',
      'teams',
      'team_memberships',
      'shows'
    )
    and c.relrowsecurity
    and c.relforcerowsecurity;

  if locked_count <> 6 then
    raise exception 'Expected RLS enabled and forced on 6 tables, found %', locked_count;
  end if;

  select count(*) into policy_count
  from pg_policies
  where schemaname = 'public'
    and tablename in (
      'employees',
      'employee_private',
      'employee_roles',
      'teams',
      'team_memberships',
      'shows'
    );

  if policy_count <> 0 then
    raise exception 'Expected no client policies on foundation tables, found %', policy_count;
  end if;

  select count(*) into grant_count
  from information_schema.role_table_grants
  where table_schema = 'public'
    and grantee in ('anon', 'authenticated', 'PUBLIC')
    and table_name in (
      'employees',
      'employee_private',
      'employee_roles',
      'teams',
      'team_memberships',
      'shows'
    );

  if grant_count <> 0 then
    raise exception 'Expected no anon/authenticated/PUBLIC grants, found %', grant_count;
  end if;

  if not exists (
    select 1
    from pg_trigger
    where tgname = 'employee_roles_reject_client_assignment'
      and not tgisinternal
  ) then
    raise exception 'employee role assignment trigger is missing';
  end if;

  if position(
    'auth.uid()' in pg_get_functiondef('public.reject_client_role_assignment()'::regprocedure)
  ) = 0 then
    raise exception 'employee role assignment guard must derive identity from auth.uid()';
  end if;

  select b.public into bucket_public
  from storage.buckets as b
  where b.id = 'receipts';

  if bucket_public is null then
    raise exception 'Private receipts bucket was not created';
  end if;

  if bucket_public then
    raise exception 'Receipts bucket is public';
  end if;

  select count(*) into open_storage_policies
  from pg_policies
  where schemaname = 'storage'
    and tablename = 'objects'
    and (
      coalesce(qual, '') !~ 'bucket_id'
      or coalesce(qual, '') ~ 'receipts'
      or coalesce(with_check, '') ~ 'receipts'
    );

  if open_storage_policies <> 0 then
    raise exception 'A storage.objects policy can reach the receipts bucket (% policies)', open_storage_policies;
  end if;

  select count(*) into health_grants
  from information_schema.role_table_grants
  where table_schema = 'public'
    and table_name = 'app_health'
    and grantee in ('anon', 'authenticated')
    and privilege_type = 'SELECT';

  select count(*) into health_policies
  from pg_policies
  where schemaname = 'public'
    and tablename = 'app_health'
    and policyname = 'app_health_select'
    and cmd = 'SELECT';

  if health_grants <> 2 or health_policies <> 1 then
    raise exception 'app_health access changed';
  end if;
end;
$$;
