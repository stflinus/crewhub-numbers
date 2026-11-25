-- Explicit permissions for the signed-in role. (Newer Supabase projects may not
-- grant these automatically.) The row-level security rules still decide which
-- rows each person can see or change.
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
grant execute on all functions in schema public to authenticated, service_role;

-- Internal helpers stay off-limits to the app.
revoke execute on function public.notify(uuid, text, text, text) from public, authenticated;
revoke execute on function public.log_activity_row(text, text, text, text) from public, authenticated;
revoke execute on function public.purge_resolved_errors() from public, authenticated;
-- Nothing for signed-out visitors.
revoke all on all tables in schema public from anon;
revoke execute on all functions in schema public from anon;
