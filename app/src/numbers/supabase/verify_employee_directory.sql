-- Ongoing security checks for public.employee_directory().
-- Run after 20261128000100_employee_directory.sql commits.
-- Development employees do not fail this script.
-- Every query below is read-only. A failing check raises an exception.

select
  p.proname,
  p.pronargs,
  pg_get_function_identity_arguments(p.oid) as identity_arguments,
  p.prosecdef as security_definer,
  p.proconfig
from pg_proc as p
join pg_namespace as n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname = 'employee_directory';

select grantee, privilege_type
from information_schema.routine_privileges
where routine_schema = 'public'
  and routine_name = 'employee_directory'
order by grantee, privilege_type;

do $$
declare
  function_count integer;
  identity_arguments text;
  function_def text;
  security_definer boolean;
  function_config text[];
  anon_execute boolean;
  authenticated_execute boolean;
  public_execute boolean;
begin
  select count(*) into function_count
  from pg_proc as p
  join pg_namespace as n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'employee_directory';

  if function_count <> 1 then
    raise exception 'Expected one employee_directory function, found %', function_count;
  end if;

  select
    pg_get_function_identity_arguments(p.oid),
    pg_get_functiondef(p.oid),
    p.prosecdef,
    p.proconfig
  into identity_arguments, function_def, security_definer, function_config
  from pg_proc as p
  join pg_namespace as n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'employee_directory';

  if identity_arguments <> '' then
    raise exception 'employee_directory must take no arguments, found "%"', identity_arguments;
  end if;

  if not security_definer then
    raise exception 'employee_directory must be security definer';
  end if;

  if function_def not like '%auth.uid()%' then
    raise exception 'employee_directory must derive identity from auth.uid()';
  end if;

  if function_config is null or not exists (
    select 1
    from unnest(function_config) as config_item
    where config_item like 'search_path=%'
      and config_item not like '%public%'
      and config_item not like '%auth%'
  ) then
    raise exception 'employee_directory search_path must stay empty, found %', function_config;
  end if;

  select has_function_privilege('anon', 'public.employee_directory()', 'execute')
  into anon_execute;
  select has_function_privilege('authenticated', 'public.employee_directory()', 'execute')
  into authenticated_execute;
  select has_function_privilege('public', 'public.employee_directory()', 'execute')
  into public_execute;

  if anon_execute then
    raise exception 'anon can execute employee_directory';
  end if;

  if public_execute then
    raise exception 'public can execute employee_directory';
  end if;

  if not authenticated_execute then
    raise exception 'authenticated cannot execute employee_directory';
  end if;
end;
$$;
