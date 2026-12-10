-- Team-lead approval stage for office corrections.
-- Flow: pending_reapproval → first_approved (support/admin, notifies TL)
--        → team_lead_approved (TL, request-changes, or 24h auto)
--        → final_approved (Mike only; never auto).

alter table public.deal_office_corrections
  add column if not exists team_lead_approved_by uuid references public.people (id) on delete restrict,
  add column if not exists team_lead_approved_at timestamp with time zone,
  add column if not exists team_lead_auto_approved boolean not null default false,
  add column if not exists team_lead_request_note text not null default '';

alter table public.deal_office_corrections
  drop constraint if exists deal_office_corrections_approval_check;

alter table public.deal_office_corrections
  add constraint deal_office_corrections_approval_check check (
    approval_status in (
      'pending_reapproval',
      'first_approved',
      'team_lead_approved',
      'final_approved'
    )
  );

alter table public.deal_office_corrections
  drop constraint if exists deal_office_corrections_team_lead_pair_check;

alter table public.deal_office_corrections
  add constraint deal_office_corrections_team_lead_pair_check check (
    (
      team_lead_approved_at is null
      and team_lead_approved_by is null
      and team_lead_auto_approved = false
    )
    or (
      team_lead_approved_at is not null
      and (
        team_lead_approved_by is not null
        or team_lead_auto_approved = true
      )
    )
  );

alter table public.deal_office_corrections
  drop constraint if exists deal_office_corrections_final_requires_first_check;

alter table public.deal_office_corrections
  add constraint deal_office_corrections_final_requires_chain_check check (
    final_approved_by is null
    or (
      first_approved_by is not null
      and team_lead_approved_at is not null
      and approval_status = 'final_approved'
    )
  );

alter table public.deal_office_corrections
  drop constraint if exists deal_office_corrections_request_note_check;

alter table public.deal_office_corrections
  add constraint deal_office_corrections_request_note_check check (
    char_length(team_lead_request_note) <= 500
  );

alter table public.deal_correction_events
  drop constraint if exists deal_correction_events_action_check;

alter table public.deal_correction_events
  alter column actor_employee_id drop not null;

alter table public.deal_correction_events
  add constraint deal_correction_events_action_check check (
    action in (
      'saved',
      'first_approved',
      'team_lead_approved',
      'auto_team_lead_approved',
      'changes_requested',
      'final_approved'
    )
  );

alter table public.deal_correction_events
  drop constraint if exists deal_correction_events_actor_check;

alter table public.deal_correction_events
  add constraint deal_correction_events_actor_check check (
    (action = 'auto_team_lead_approved' and actor_employee_id is null)
    or (action is distinct from 'auto_team_lead_approved' and actor_employee_id is not null)
  );

comment on column public.deal_office_corrections.team_lead_approved_at is
  'When the road-team lead approved, or when the 24-hour auto-approval ran.';

comment on column public.deal_office_corrections.team_lead_auto_approved is
  'True when the team-lead stage advanced after 24 hours with no response. Final approval is never automatic.';

-- Resolve road-team leads for one deal (push targets).
create or replace function public.deal_road_team_lead_ids(target_deal uuid)
returns table(lead_id uuid)
language sql
stable
security definer
set search_path to ''
as $function$
  select distinct team.lead_id
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  join public.tour_road_teams as stored on stored.tour_id = tour.id
  join public.teams as team on team.id = stored.team_id
  where deal.id = target_deal
    and team.lead_id is not null;
$function$;

revoke all on function public.deal_road_team_lead_ids(uuid) from public, anon, authenticated;
grant execute on function public.deal_road_team_lead_ids(uuid) to service_role;

create or replace function public.caller_is_deal_team_lead(target_deal uuid)
returns uuid
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_person uuid;
  v_tour uuid;
begin
  select person.employee_id
  into v_person
  from public.employee_private as person
  where (select auth.uid()) is not null
    and person.auth_user_id = (select auth.uid())
    and exists (
      select 1
      from public.employee_roles as role_row
      where role_row.employee_id = person.employee_id
        and role_row.role = 'team_lead'::public.app_role
    );
  if v_person is null then
    raise exception 'Only a team lead can complete this approval'
      using errcode = '42501';
  end if;
  select deal.tour_id into v_tour from public.deals as deal where deal.id = target_deal;
  if v_tour is null then
    raise exception 'That deal was not found' using errcode = '22023';
  end if;
  if not public.numbers_retained_team_access(v_tour, v_person)
    and not exists (
      select 1
      from public.deal_road_team_lead_ids(target_deal) as leads
      where leads.lead_id = v_person
    )
  then
    raise exception 'Only the assigned team lead can complete this approval'
      using errcode = '42501';
  end if;
  return v_person;
end;
$function$;

revoke all on function public.caller_is_deal_team_lead(uuid) from public, anon, authenticated;
grant execute on function public.caller_is_deal_team_lead(uuid) to authenticated;

create or replace function public.notify_deal_correction_team_leads(
  target_deal uuid,
  p_title text,
  p_body text
)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_lead uuid;
begin
  for v_lead in select lead_id from public.deal_road_team_lead_ids(target_deal)
  loop
    perform public.notify(v_lead, p_title, p_body, '/team-deals');
  end loop;
end;
$function$;

revoke all on function public.notify_deal_correction_team_leads(uuid, text, text) from public, anon, authenticated;

-- Clear team-lead stamps when a correction is re-saved.
create or replace function public.clear_deal_correction_approvals(target_correction uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  update public.deal_office_corrections as correction
  set
    approval_status = 'pending_reapproval',
    first_approved_by = null,
    first_approved_at = null,
    team_lead_approved_by = null,
    team_lead_approved_at = null,
    team_lead_auto_approved = false,
    team_lead_request_note = '',
    final_approved_by = null,
    final_approved_at = null
  where correction.id = target_correction;
end;
$function$;

revoke all on function public.clear_deal_correction_approvals(uuid) from public, anon, authenticated;

create or replace function public.first_approve_deal_correction(target_deal uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor uuid;
  v_correction public.deal_office_corrections%rowtype;
begin
  v_actor := public.caller_can_edit_deals();
  select correction.*
  into v_correction
  from public.deal_office_corrections as correction
  where correction.deal_id = target_deal
    and correction.active;
  if v_correction.id is null then
    raise exception 'That deal has no office correction to approve' using errcode = '22023';
  end if;
  if v_correction.approval_status is distinct from 'pending_reapproval' then
    raise exception 'This correction is not waiting for first approval' using errcode = '22023';
  end if;
  update public.deal_office_corrections as correction
  set
    approval_status = 'first_approved',
    first_approved_by = v_actor,
    first_approved_at = timezone('utc', now()),
    team_lead_approved_by = null,
    team_lead_approved_at = null,
    team_lead_auto_approved = false,
    team_lead_request_note = '',
    final_approved_by = null,
    final_approved_at = null
  where correction.id = v_correction.id
  returning * into v_correction;
  insert into public.deal_correction_events (
    correction_id, deal_id, action, previous_values, new_values, actor_employee_id, change_reason
  ) values (
    v_correction.id,
    target_deal,
    'first_approved',
    jsonb_build_object('approvalStatus', 'pending_reapproval'),
    jsonb_build_object('approvalStatus', 'first_approved'),
    v_actor,
    v_correction.change_reason
  );
  perform public.notify_deal_correction_team_leads(
    target_deal,
    'Deal correction needs your review',
    'Support approved a deal correction. Approve it or request changes within 24 hours.'
  );
  return jsonb_build_object('dealId', target_deal, 'approvalStatus', 'first_approved');
end;
$function$;

create or replace function public.team_lead_approve_deal_correction(target_deal uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor uuid;
  v_correction public.deal_office_corrections%rowtype;
begin
  v_actor := public.caller_is_deal_team_lead(target_deal);
  select correction.*
  into v_correction
  from public.deal_office_corrections as correction
  where correction.deal_id = target_deal
    and correction.active;
  if v_correction.id is null then
    raise exception 'That deal has no office correction to approve' using errcode = '22023';
  end if;
  if v_correction.approval_status is distinct from 'first_approved' then
    raise exception 'This correction is not waiting for team lead approval' using errcode = '22023';
  end if;
  update public.deal_office_corrections as correction
  set
    approval_status = 'team_lead_approved',
    team_lead_approved_by = v_actor,
    team_lead_approved_at = timezone('utc', now()),
    team_lead_auto_approved = false,
    team_lead_request_note = ''
  where correction.id = v_correction.id
  returning * into v_correction;
  insert into public.deal_correction_events (
    correction_id, deal_id, action, previous_values, new_values, actor_employee_id, change_reason
  ) values (
    v_correction.id,
    target_deal,
    'team_lead_approved',
    jsonb_build_object('approvalStatus', 'first_approved'),
    jsonb_build_object('approvalStatus', 'team_lead_approved'),
    v_actor,
    v_correction.change_reason
  );
  return jsonb_build_object('dealId', target_deal, 'approvalStatus', 'team_lead_approved');
end;
$function$;

revoke all on function public.team_lead_approve_deal_correction(uuid) from public, anon;
grant execute on function public.team_lead_approve_deal_correction(uuid) to authenticated;

create or replace function public.request_deal_correction_changes(
  target_deal uuid,
  request_note text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor uuid;
  v_correction public.deal_office_corrections%rowtype;
  v_note text;
begin
  v_actor := public.caller_is_deal_team_lead(target_deal);
  v_note := btrim(coalesce(request_note, ''));
  if v_note = '' or char_length(v_note) > 500 then
    raise exception 'Enter a request-changes note of at most 500 characters'
      using errcode = '22023';
  end if;
  select correction.*
  into v_correction
  from public.deal_office_corrections as correction
  where correction.deal_id = target_deal
    and correction.active;
  if v_correction.id is null then
    raise exception 'That deal has no office correction to return' using errcode = '22023';
  end if;
  if v_correction.approval_status is distinct from 'first_approved' then
    raise exception 'Only a first-approved correction can be returned for changes'
      using errcode = '22023';
  end if;
  update public.deal_office_corrections as correction
  set
    approval_status = 'pending_reapproval',
    first_approved_by = null,
    first_approved_at = null,
    team_lead_approved_by = null,
    team_lead_approved_at = null,
    team_lead_auto_approved = false,
    team_lead_request_note = v_note,
    final_approved_by = null,
    final_approved_at = null
  where correction.id = v_correction.id
  returning * into v_correction;
  insert into public.deal_correction_events (
    correction_id, deal_id, action, previous_values, new_values, actor_employee_id, change_reason
  ) values (
    v_correction.id,
    target_deal,
    'changes_requested',
    jsonb_build_object('approvalStatus', 'first_approved'),
    jsonb_build_object('approvalStatus', 'pending_reapproval', 'requestNote', v_note),
    v_actor,
    v_note
  );
  return jsonb_build_object(
    'dealId', target_deal,
    'approvalStatus', 'pending_reapproval',
    'requestNote', v_note
  );
end;
$function$;

revoke all on function public.request_deal_correction_changes(uuid, text) from public, anon;
grant execute on function public.request_deal_correction_changes(uuid, text) to authenticated;

create or replace function public.final_approve_deal_correction(target_deal uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor uuid;
  v_correction public.deal_office_corrections%rowtype;
begin
  v_actor := public.caller_is_final_approver();
  select correction.*
  into v_correction
  from public.deal_office_corrections as correction
  where correction.deal_id = target_deal
    and correction.active;
  if v_correction.id is null then
    raise exception 'That deal has no office correction to approve' using errcode = '22023';
  end if;
  if v_correction.approval_status is distinct from 'team_lead_approved' then
    raise exception 'Mike’s final approval comes after team lead approval'
      using errcode = '22023';
  end if;
  update public.deal_office_corrections as correction
  set
    approval_status = 'final_approved',
    final_approved_by = v_actor,
    final_approved_at = timezone('utc', now())
  where correction.id = v_correction.id
  returning * into v_correction;
  insert into public.deal_correction_events (
    correction_id, deal_id, action, previous_values, new_values, actor_employee_id, change_reason
  ) values (
    v_correction.id,
    target_deal,
    'final_approved',
    jsonb_build_object('approvalStatus', 'team_lead_approved'),
    jsonb_build_object('approvalStatus', 'final_approved'),
    v_actor,
    v_correction.change_reason
  );
  return jsonb_build_object('dealId', target_deal, 'approvalStatus', 'final_approved');
end;
$function$;

-- 24-hour auto team-lead approval. Never touches final approval.
create or replace function public.auto_team_lead_approve_deal_corrections(
  as_of timestamp with time zone default timezone('utc', now())
)
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_row public.deal_office_corrections%rowtype;
  v_count integer := 0;
begin
  for v_row in
    select correction.*
    from public.deal_office_corrections as correction
    where correction.active
      and correction.approval_status = 'first_approved'
      and correction.first_approved_at is not null
      and correction.first_approved_at <= as_of - interval '24 hours'
    for update
  loop
    update public.deal_office_corrections as correction
    set
      approval_status = 'team_lead_approved',
      team_lead_approved_by = null,
      team_lead_approved_at = as_of,
      team_lead_auto_approved = true
    where correction.id = v_row.id;
    insert into public.deal_correction_events (
      correction_id, deal_id, action, previous_values, new_values, actor_employee_id, change_reason
    ) values (
      v_row.id,
      v_row.deal_id,
      'auto_team_lead_approved',
      jsonb_build_object('approvalStatus', 'first_approved'),
      jsonb_build_object('approvalStatus', 'team_lead_approved', 'auto', true),
      null,
      'Automatic team lead approval after 24 hours with no response'
    );
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$;

revoke all on function public.auto_team_lead_approve_deal_corrections(timestamp with time zone) from public, anon, authenticated;
grant execute on function public.auto_team_lead_approve_deal_corrections(timestamp with time zone) to service_role;

create extension if not exists pg_cron with schema cron;

do $schedule$
declare
  existing_job bigint;
begin
  select job.jobid
    into existing_job
  from cron.job as job
  where job.jobname = 'crewhub-deal-correction-team-lead-auto';
  if existing_job is not null then
    perform cron.unschedule(existing_job);
  end if;
  perform cron.schedule(
    'crewhub-deal-correction-team-lead-auto',
    '*/15 * * * *',
    $cron$
    select public.auto_team_lead_approve_deal_corrections(timezone('utc', now()));
    $cron$
  );
end
$schedule$;

-- Patch save_deal_office_correction to clear team-lead stamps on re-save.

create or replace function public.save_deal_office_correction(
  target_deal uuid,
  next_booking_id text,
  next_show_code text,
  next_pop_nq_reason text,
  next_sale_price text,
  next_representative_ids text[],
  next_change_reason text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_actor uuid;
  v_deal public.deals%rowtype;
  v_tour public.tours%rowtype;
  v_sale numeric(12, 2);
  v_reason text;
  v_pop text;
  v_booking text;
  v_reps text[];
  v_rep_code text;
  v_rep_ids uuid[] := '{}';
  v_rep_uuid uuid;
  v_labels text[] := '{}';
  v_salesman text;
  v_correction public.deal_office_corrections%rowtype;
  v_previous jsonb;
  v_new jsonb;
  v_index integer;
  v_existing_codes text[];
  v_duplicate boolean;
begin
  v_actor := public.caller_can_edit_deals();
  if target_deal is null then
    raise exception 'Choose a deal to correct' using errcode = '22023';
  end if;
  v_booking := btrim(coalesce(next_booking_id, ''));
  if char_length(v_booking) > 200 then
    raise exception 'The booking ID is too long' using errcode = '22023';
  end if;
  if next_show_code is distinct from 'YES'
    and next_show_code is distinct from 'POP'
    and next_show_code is distinct from 'NQ' then
    raise exception 'Tour classification must be YES, POP, or NQ' using errcode = '22023';
  end if;
  v_pop := coalesce(btrim(next_pop_nq_reason), '');
  if char_length(v_pop) > 500 then
    raise exception 'The associated reason is too long' using errcode = '22023';
  end if;
  begin
    v_sale := btrim(coalesce(next_sale_price, ''))::numeric(12, 2);
  exception
    when others then
      raise exception 'Enter a valid sale price' using errcode = '22023';
  end;
  if v_sale is null or v_sale <= 0 or scale(v_sale) > 2 then
    raise exception 'Enter a sale price greater than zero' using errcode = '22023';
  end if;
  v_reason := btrim(coalesce(next_change_reason, ''));
  if v_reason = '' or char_length(v_reason) > 500 then
    raise exception 'Enter the reason for this change' using errcode = '22023';
  end if;
  if next_representative_ids is null
    or cardinality(next_representative_ids) < 1
    or cardinality(next_representative_ids) > 4 then
    raise exception 'Assign one to four sales representatives' using errcode = '22023';
  end if;

  v_reps := '{}';
  foreach v_rep_code in array next_representative_ids loop
    v_rep_code := btrim(coalesce(v_rep_code, ''));
    if v_rep_code = '' then
      raise exception 'Each representative must be an employee code' using errcode = '22023';
    end if;
    if v_rep_code = any (v_reps) then
      raise exception 'A representative cannot be assigned twice' using errcode = '22023';
    end if;
    select employee.id
    into v_rep_uuid
    from public.employees as employee
    where employee.employee_id = v_rep_code;
    if v_rep_uuid is null then
      raise exception 'Unknown sales representative %', v_rep_code using errcode = '22023';
    end if;
    v_reps := v_reps || v_rep_code;
    v_rep_ids := v_rep_ids || v_rep_uuid;
    select coalesce(nullif(btrim(person.given_name || ' ' || person.family_name), ''), v_rep_code)
    into v_salesman
    from public.employee_private as person
    where person.employee_id = v_rep_uuid;
    v_labels := v_labels || coalesce(v_salesman, v_rep_code);
  end loop;
  v_salesman := array_to_string(v_labels, ' / ');

  select deal.* into v_deal from public.deals as deal where deal.id = target_deal;
  if v_deal.id is null then
    raise exception 'That deal was not found' using errcode = '22023';
  end if;
  select tour.* into v_tour from public.tours as tour where tour.id = v_deal.tour_id;
  if v_tour.id is null then
    raise exception 'That deal was not found' using errcode = '22023';
  end if;

  if v_booking <> '' then
    select exists (
      select 1
      from public.tours as other
      where other.booking_id = v_booking
        and other.id is distinct from v_tour.id
    )
    into v_duplicate;
    if v_duplicate then
      raise exception 'That booking ID is already used on another deal' using errcode = '23505';
    end if;
  end if;

  select correction.*
  into v_correction
  from public.deal_office_corrections as correction
  where correction.deal_id = target_deal
    and correction.active;

  select coalesce(array_agg(employee.employee_id order by assigned.position), '{}'::text[])
  into v_existing_codes
  from public.tour_assignments as assigned
  join public.employees as employee on employee.id = assigned.employee_id
  where assigned.tour_id = v_tour.id
    and assigned.resolution = 'resolved';

  v_previous := public.deal_correction_values_json(
    v_tour.booking_id,
    v_tour.show_code,
    v_tour.pop_nq_reason,
    v_deal.sale_price,
    v_existing_codes
  );
  v_new := public.deal_correction_values_json(v_booking, next_show_code, v_pop, v_sale, v_reps);

  perform set_config('crewhub.applying_office_correction', '1', true);

  if v_correction.id is null then
    insert into public.deal_office_corrections (
      deal_id, tour_id,
      manifest_booking_id, booking_id,
      manifest_show_code, manifest_pop_nq_reason, manifest_sale_price, manifest_salesman_text,
      show_code, pop_nq_reason, sale_price, change_reason,
      approval_status, corrected_by, corrected_at, active
    ) values (
      target_deal, v_tour.id,
      v_tour.booking_id, v_booking,
      v_tour.show_code, v_tour.pop_nq_reason, v_deal.sale_price, v_tour.salesman_text,
      next_show_code, v_pop, v_sale, v_reason,
      'pending_reapproval', v_actor, timezone('utc', now()), true
    )
    returning * into v_correction;
  else
    update public.deal_office_corrections as correction
    set
      booking_id = v_booking,
      show_code = next_show_code,
      pop_nq_reason = v_pop,
      sale_price = v_sale,
      change_reason = v_reason,
      approval_status = 'pending_reapproval',
      corrected_by = v_actor,
      corrected_at = timezone('utc', now()),
      first_approved_by = null,
      first_approved_at = null,
      team_lead_approved_by = null,
      team_lead_approved_at = null,
      team_lead_auto_approved = false,
      team_lead_request_note = '',
      final_approved_by = null,
      final_approved_at = null
    where correction.id = v_correction.id
    returning * into v_correction;
    delete from public.deal_office_correction_reps as reps
    where reps.correction_id = v_correction.id;
  end if;

  for v_index in 1..cardinality(v_rep_ids) loop
    insert into public.deal_office_correction_reps (correction_id, position, employee_id)
    values (v_correction.id, v_index::smallint, v_rep_ids[v_index]);
  end loop;

  update public.tours as tour
  set
    booking_id = v_booking,
    show_code = next_show_code,
    pop_nq_reason = v_pop,
    sale_price_text = btrim(to_char(v_sale, '999999990.00')),
    salesman_text = v_salesman
  where tour.id = v_tour.id;

  update public.deals as deal
  set sale_price = v_sale
  where deal.id = target_deal;

  delete from public.tour_assignments as assigned
  where assigned.tour_id = v_tour.id;

  for v_index in 1..cardinality(v_rep_ids) loop
    insert into public.tour_assignments (tour_id, position, source_name, employee_id, resolution)
    values (v_tour.id, v_index, v_labels[v_index], v_rep_ids[v_index], 'resolved');
  end loop;

  insert into public.deal_correction_events (
    correction_id, deal_id, action, previous_values, new_values, actor_employee_id, change_reason
  ) values (
    v_correction.id, target_deal, 'saved', v_previous, v_new, v_actor, v_reason
  );

  return jsonb_build_object(
    'dealId', target_deal,
    'approvalStatus', 'pending_reapproval',
    'bookingId', v_booking,
    'manifestBookingId', v_correction.manifest_booking_id,
    'showCode', next_show_code,
    'popNqReason', v_pop,
    'salePrice', btrim(to_char(v_sale, '999999990.00')),
    'manifestShowCode', v_correction.manifest_show_code,
    'manifestPopNqReason', v_correction.manifest_pop_nq_reason,
    'manifestSalePrice', btrim(to_char(v_correction.manifest_sale_price, '999999990.00')),
    'representativeIds', to_jsonb(v_reps),
    'changeReason', v_reason
  );
end;
$function$;


-- Team deals expose correction status so leads can approve or request changes.
drop function if exists public.team_deals();
create function public.team_deals()
returns table(
  deal_id uuid,
  booking_id text,
  show_name text,
  show_code text,
  client_given_name text,
  client_family_name text,
  client_email text,
  client_cell text,
  sale_price text,
  confirmed_status text,
  appointment_conf_cxl text,
  call_center_team text,
  road_teams text,
  assignee_ids text,
  assignee_names text,
  correction_status text,
  correction_change_reason text,
  team_lead_request_note text
)
language sql
stable
security definer
set search_path to ''
as $function$
  select
    listed.deal_id,
    listed.booking_id,
    listed.show_name,
    listed.show_code,
    listed.client_given_name,
    listed.client_family_name,
    listed.client_email,
    listed.client_cell,
    listed.sale_price,
    listed.confirmed_status,
    listed.appointment_conf_cxl,
    listed.call_center_team,
    listed.road_teams,
    listed.assignee_ids,
    listed.assignee_names,
    correction.approval_status as correction_status,
    correction.change_reason as correction_change_reason,
    coalesce(correction.team_lead_request_note, '') as team_lead_request_note
  from public.deal_list('team_lead'::public.app_role, 'team') as listed
  left join public.deal_office_corrections as correction
    on correction.deal_id = listed.deal_id
   and correction.active;
$function$;

grant execute on function public.team_deals() to authenticated;
