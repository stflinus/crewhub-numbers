-- Remove client execute from Supabase's optional RLS event-trigger helper.
-- The function, its owner, its event trigger, and every other grant stay in place.
-- A database without public.rls_auto_enable() is left unchanged.
-- A function with a different signature or owner stops this script before any revoke.
-- Run this whole script once, after the tours and deals migration. It commits on success.

begin;

do $migration$
declare
  function_count integer;
  identity_arguments text;
  result_type pg_catalog.oid;
  function_owner text;
begin
  select count(*)
  into function_count
  from pg_catalog.pg_proc as proc
  join pg_catalog.pg_namespace as namespace on namespace.oid = proc.pronamespace
  where namespace.nspname = 'public'
    and proc.proname = 'rls_auto_enable';

  if function_count = 0 then
    return;
  end if;

  if function_count <> 1 then
    raise exception 'Expected one public.rls_auto_enable function, found %', function_count;
  end if;

  select
    pg_catalog.pg_get_function_identity_arguments(proc.oid),
    proc.prorettype,
    pg_catalog.pg_get_userbyid(proc.proowner)
  into identity_arguments, result_type, function_owner
  from pg_catalog.pg_proc as proc
  join pg_catalog.pg_namespace as namespace on namespace.oid = proc.pronamespace
  where namespace.nspname = 'public'
    and proc.proname = 'rls_auto_enable';

  if identity_arguments <> ''
    or result_type is distinct from 'pg_catalog.event_trigger'::pg_catalog.regtype
    or function_owner is distinct from 'postgres' then
    raise exception
      'public.rls_auto_enable did not match the expected signature: arguments "%", result type "%", owner "%"',
      identity_arguments,
      pg_catalog.format_type(result_type, null),
      function_owner;
  end if;

  revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
end;
$migration$;

commit;
