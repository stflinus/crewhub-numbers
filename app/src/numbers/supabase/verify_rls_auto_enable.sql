-- Read-only checks for the optional public.rls_auto_enable() helper.
-- Run after 20261128140000_revoke_rls_auto_enable_client_execute.sql.
-- Absence is valid. Presence must keep the inspected signature and event trigger,
-- and must not grant execute to client roles.
-- This check does not add the helper to the client function allowlist.

do $$
declare
  function_count integer;
  identity_arguments text;
  result_type pg_catalog.oid;
  function_owner text;
  anon_execute boolean;
  authenticated_execute boolean;
  public_execute boolean;
  event_trigger_count integer;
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
    raise exception 'Expected at most one public.rls_auto_enable function, found %', function_count;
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
      'public.rls_auto_enable signature changed: arguments "%", result type "%", owner "%"',
      identity_arguments,
      pg_catalog.format_type(result_type, null),
      function_owner;
  end if;

  select pg_catalog.has_function_privilege('anon', 'public.rls_auto_enable()', 'execute')
  into anon_execute;
  select pg_catalog.has_function_privilege('authenticated', 'public.rls_auto_enable()', 'execute')
  into authenticated_execute;
  select pg_catalog.has_function_privilege('public', 'public.rls_auto_enable()', 'execute')
  into public_execute;

  if anon_execute or authenticated_execute or public_execute then
    raise exception 'Clients can execute public.rls_auto_enable()';
  end if;

  select count(*)
  into event_trigger_count
  from pg_catalog.pg_event_trigger
  where evtfoid = 'public.rls_auto_enable()'::pg_catalog.regprocedure;

  if event_trigger_count < 1 then
    raise exception 'public.rls_auto_enable() is no longer used by an event trigger';
  end if;
end;
$$;
