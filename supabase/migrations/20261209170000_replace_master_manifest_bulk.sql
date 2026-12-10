-- Bulk Master replace with optional append chunks (avoids timeout/body limits on ~5k rows).

drop function if exists public.replace_master_manifest_rows(timestamp with time zone, jsonb);

create or replace function public.replace_master_manifest_rows(
  p_synced_at timestamp with time zone,
  p_rows jsonb,
  p_replace_all boolean default true
)
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_count integer := 0;
begin
  perform public.assert_manifest_service_role();
  if p_synced_at is null or p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'master_manifest_replace_invalid' using errcode = '22023';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_rows) as item(value)
    where jsonb_typeof(item.value) is distinct from 'object'
  ) then
    raise exception 'master_manifest_row_invalid' using errcode = '22023';
  end if;

  if coalesce(p_replace_all, true) then
    -- Hosted Postgres rejects unqualified DELETE; scope the clear explicitly.
    delete from public.master_manifest where true;
  end if;

  insert into public.master_manifest (
    row_id, booking_id, rep, manifest, spreadsheet_id, sheet_id, event_name,
    state, city, venue, event_start, event_end, session, session_date, source_row,
    first_name, last_name, email, main_phone, cell, location, appointment_time,
    resort_name, caller_name, team, booking_date, conf_cxl, show_code, salesman,
    amount, pop_nq_reason, notes, synced_at
  )
  select
    btrim(coalesce(item.value ->> 'rowId', '')),
    btrim(coalesce(item.value ->> 'bookingId', '')),
    btrim(coalesce(item.value ->> 'rep', '')),
    btrim(coalesce(item.value ->> 'manifest', 'Master')),
    btrim(coalesce(item.value ->> 'spreadsheetId', '')),
    (item.value ->> 'sheetId')::bigint,
    btrim(coalesce(item.value ->> 'eventName', '')),
    btrim(coalesce(item.value ->> 'state', '')),
    btrim(coalesce(item.value ->> 'city', '')),
    btrim(coalesce(item.value ->> 'venue', '')),
    nullif(btrim(coalesce(item.value ->> 'eventStart', '')), '')::date,
    nullif(btrim(coalesce(item.value ->> 'eventEnd', '')), '')::date,
    btrim(coalesce(item.value ->> 'session', '')),
    nullif(btrim(coalesce(item.value ->> 'sessionDate', '')), '')::date,
    (item.value ->> 'sourceRow')::integer,
    btrim(coalesce(item.value ->> 'firstName', '')),
    btrim(coalesce(item.value ->> 'lastName', '')),
    btrim(coalesce(item.value ->> 'email', '')),
    btrim(coalesce(item.value ->> 'mainPhone', '')),
    btrim(coalesce(item.value ->> 'cell', '')),
    btrim(coalesce(item.value ->> 'location', '')),
    btrim(coalesce(item.value ->> 'appointmentTime', '')),
    btrim(coalesce(item.value ->> 'resortName', '')),
    btrim(coalesce(item.value ->> 'callerName', '')),
    btrim(coalesce(item.value ->> 'team', '')),
    btrim(coalesce(item.value ->> 'bookingDate', '')),
    btrim(coalesce(item.value ->> 'confCxl', '')),
    btrim(coalesce(item.value ->> 'showCode', '')),
    btrim(coalesce(item.value ->> 'salesman', '')),
    btrim(coalesce(item.value ->> 'amount', '')),
    btrim(coalesce(item.value ->> 'popNqReason', '')),
    btrim(coalesce(item.value ->> 'notes', '')),
    p_synced_at
  from jsonb_array_elements(p_rows) as item(value);

  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;

comment on function public.replace_master_manifest_rows(timestamp with time zone, jsonb, boolean) is
  'Replaces or appends master_manifest rows from a development Master sync. Service role only.';

revoke all on function public.replace_master_manifest_rows(timestamp with time zone, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.replace_master_manifest_rows(timestamp with time zone, jsonb, boolean) to service_role;
