-- Office corrections for written deals.
-- Manifest originals stay on the correction row. Live tour/deal/assignment values
-- hold the office values after save. Manifest sync cannot overwrite an active
-- correction. Commission final approval must run again after a saved change.

create table public.deal_office_corrections (
  id uuid primary key default gen_random_uuid(),
  deal_id uuid not null unique references public.deals (id) on delete cascade,
  tour_id uuid not null references public.tours (id) on delete cascade,
  manifest_show_code text not null,
  manifest_pop_nq_reason text not null default '',
  manifest_sale_price numeric(12, 2) not null,
  manifest_salesman_text text not null default '',
  show_code text not null,
  pop_nq_reason text not null default '',
  sale_price numeric(12, 2) not null,
  change_reason text not null,
  approval_status text not null default 'pending_reapproval',
  corrected_by uuid not null references public.people (id) on delete restrict,
  corrected_at timestamp with time zone not null default timezone('utc', now()),
  first_approved_by uuid references public.people (id) on delete restrict,
  first_approved_at timestamp with time zone,
  final_approved_by uuid references public.people (id) on delete restrict,
  final_approved_at timestamp with time zone,
  active boolean not null default true,
  constraint deal_office_corrections_show_code_check check (show_code in ('YES', 'POP', 'NQ')),
  constraint deal_office_corrections_manifest_show_code_check check (manifest_show_code in ('YES', 'POP', 'NQ')),
  constraint deal_office_corrections_sale_check check (sale_price > 0 and scale(sale_price) <= 2),
  constraint deal_office_corrections_manifest_sale_check check (manifest_sale_price > 0 and scale(manifest_sale_price) <= 2),
  constraint deal_office_corrections_reason_check check (char_length(btrim(change_reason)) between 1 and 500),
  constraint deal_office_corrections_pop_reason_check check (char_length(pop_nq_reason) <= 500),
  constraint deal_office_corrections_manifest_pop_reason_check check (char_length(manifest_pop_nq_reason) <= 500),
  constraint deal_office_corrections_approval_check check (
    approval_status in ('pending_reapproval', 'first_approved', 'final_approved')
  ),
  constraint deal_office_corrections_first_pair_check check (
    (first_approved_by is null) = (first_approved_at is null)
  ),
  constraint deal_office_corrections_final_pair_check check (
    (final_approved_by is null) = (final_approved_at is null)
  ),
  constraint deal_office_corrections_final_requires_first_check check (
    final_approved_by is null
    or (first_approved_by is not null and approval_status = 'final_approved')
  )
);

create unique index deal_office_corrections_tour_uidx
  on public.deal_office_corrections (tour_id)
  where active;

comment on table public.deal_office_corrections is
  'Office corrections for a written deal. Manifest originals are preserved. Live tour and deal values hold the office values after save.';

create table public.deal_office_correction_reps (
  correction_id uuid not null references public.deal_office_corrections (id) on delete cascade,
  position smallint not null,
  employee_id uuid not null references public.people (id) on delete restrict,
  primary key (correction_id, position),
  unique (correction_id, employee_id),
  constraint deal_office_correction_reps_position_check check (position between 1 and 4)
);

comment on table public.deal_office_correction_reps is
  'Equal-split office representatives for a deal correction. One to four unique people.';

create table public.deal_correction_events (
  id uuid primary key default gen_random_uuid(),
  correction_id uuid not null references public.deal_office_corrections (id) on delete cascade,
  deal_id uuid not null references public.deals (id) on delete cascade,
  action text not null,
  previous_values jsonb not null,
  new_values jsonb not null,
  actor_employee_id uuid not null references public.people (id) on delete restrict,
  change_reason text not null,
  created_at timestamp with time zone not null default timezone('utc', now()),
  constraint deal_correction_events_action_check check (
    action in ('saved', 'first_approved', 'final_approved')
  ),
  constraint deal_correction_events_reason_check check (char_length(btrim(change_reason)) between 1 and 500)
);

comment on table public.deal_correction_events is
  'Audit log for deal office corrections. Previous values, new values, actor, and reason are stored.';

alter table public.deal_office_corrections enable row level security;
alter table public.deal_office_correction_reps enable row level security;
alter table public.deal_correction_events enable row level security;
alter table public.deal_office_corrections force row level security;
alter table public.deal_office_correction_reps force row level security;
alter table public.deal_correction_events force row level security;

revoke all on table public.deal_office_corrections from public, anon, authenticated;
revoke all on table public.deal_office_correction_reps from public, anon, authenticated;
revoke all on table public.deal_correction_events from public, anon, authenticated;

create or replace function public.tour_has_active_office_correction(target_tour uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select exists (
    select 1
    from public.deal_office_corrections as correction
    where correction.tour_id = target_tour
      and correction.active
  );
$function$;

create or replace function public.applying_office_correction()
returns boolean
language sql
stable
set search_path to ''
as $function$
  select coalesce(pg_catalog.nullif(pg_catalog.current_setting('crewhub.applying_office_correction', true), ''), '') = '1';
$function$;

create or replace function public.protect_office_corrected_tour()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if public.applying_office_correction() then
    return new;
  end if;
  if not public.tour_has_active_office_correction(old.id) then
    return new;
  end if;
  new.show_code := old.show_code;
  new.pop_nq_reason := old.pop_nq_reason;
  new.salesman_text := old.salesman_text;
  new.sale_price_text := old.sale_price_text;
  return new;
end;
$function$;

create or replace function public.protect_office_corrected_deal_sale()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if public.applying_office_correction() then
    return new;
  end if;
  if not public.tour_has_active_office_correction(old.tour_id) then
    return new;
  end if;
  new.sale_price := old.sale_price;
  return new;
end;
$function$;

create or replace function public.protect_office_corrected_assignments()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_tour uuid;
begin
  if public.applying_office_correction() then
    return coalesce(new, old);
  end if;
  v_tour := coalesce(new.tour_id, old.tour_id);
  if public.tour_has_active_office_correction(v_tour) then
    -- Skip this row change so manifest sync can finish without overwriting office reps.
    return null;
  end if;
  return coalesce(new, old);
end;
$function$;

drop trigger if exists tours_protect_office_correction on public.tours;
create trigger tours_protect_office_correction
  before update on public.tours
  for each row execute function public.protect_office_corrected_tour();

drop trigger if exists deals_protect_office_correction on public.deals;
create trigger deals_protect_office_correction
  before update of sale_price on public.deals
  for each row execute function public.protect_office_corrected_deal_sale();

drop trigger if exists tour_assignments_protect_office_correction on public.tour_assignments;
create trigger tour_assignments_protect_office_correction
  before insert or update or delete on public.tour_assignments
  for each row execute function public.protect_office_corrected_assignments();

create or replace function public.caller_can_edit_deals()
returns uuid
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_person uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in to edit a deal' using errcode = '42501';
  end if;
  select person.employee_id
  into v_person
  from public.employee_private as person
  where person.auth_user_id = (select auth.uid())
    and exists (
      select 1
      from public.employee_roles as role_row
      where role_row.employee_id = person.employee_id
        and role_row.role in ('admin'::public.app_role, 'support'::public.app_role)
    );
  if v_person is null then
    raise exception 'Only support or an administrator can edit a deal' using errcode = '42501';
  end if;
  return v_person;
end;
$function$;

create or replace function public.caller_is_final_approver()
returns uuid
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_person uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in to approve a deal correction' using errcode = '42501';
  end if;
  select person.employee_id
  into v_person
  from public.employee_private as person
  where person.auth_user_id = (select auth.uid())
    and exists (
      select 1
      from public.employee_roles as role_row
      where role_row.employee_id = person.employee_id
        and role_row.role = 'final_approver'::public.app_role
    );
  if v_person is null then
    raise exception 'Only Mike’s final approval role can finalize a deal correction' using errcode = '42501';
  end if;
  return v_person;
end;
$function$;

create or replace function public.deal_correction_values_json(
  p_show_code text,
  p_pop_nq_reason text,
  p_sale_price numeric,
  p_representative_ids text[]
)
returns jsonb
language sql
immutable
set search_path to ''
as $function$
  select jsonb_build_object(
    'showCode', p_show_code,
    'popNqReason', p_pop_nq_reason,
    'salePrice', btrim(to_char(p_sale_price, '999999990.00')),
    'representativeIds', to_jsonb(coalesce(p_representative_ids, '{}'::text[]))
  );
$function$;

create or replace function public.save_deal_office_correction(
  target_deal uuid,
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
begin
  v_actor := public.caller_can_edit_deals();
  if target_deal is null then
    raise exception 'Choose a deal to correct' using errcode = '22023';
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
    v_tour.show_code,
    v_tour.pop_nq_reason,
    v_deal.sale_price,
    v_existing_codes
  );
  v_new := public.deal_correction_values_json(next_show_code, v_pop, v_sale, v_reps);

  perform set_config('crewhub.applying_office_correction', '1', true);

  if v_correction.id is null then
    insert into public.deal_office_corrections (
      deal_id, tour_id,
      manifest_show_code, manifest_pop_nq_reason, manifest_sale_price, manifest_salesman_text,
      show_code, pop_nq_reason, sale_price, change_reason,
      approval_status, corrected_by, corrected_at, active
    ) values (
      target_deal, v_tour.id,
      v_tour.show_code, v_tour.pop_nq_reason, v_deal.sale_price, v_tour.salesman_text,
      next_show_code, v_pop, v_sale, v_reason,
      'pending_reapproval', v_actor, timezone('utc', now()), true
    )
    returning * into v_correction;
  else
    update public.deal_office_corrections as correction
    set
      show_code = next_show_code,
      pop_nq_reason = v_pop,
      sale_price = v_sale,
      change_reason = v_reason,
      approval_status = 'pending_reapproval',
      corrected_by = v_actor,
      corrected_at = timezone('utc', now()),
      first_approved_by = null,
      first_approved_at = null,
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
    first_approved_at = timezone('utc', now())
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
  return jsonb_build_object('dealId', target_deal, 'approvalStatus', 'first_approved');
end;
$function$;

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
  if v_correction.approval_status is distinct from 'first_approved' then
    raise exception 'Mike’s final approval comes after first approval' using errcode = '22023';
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
    jsonb_build_object('approvalStatus', 'first_approved'),
    jsonb_build_object('approvalStatus', 'final_approved'),
    v_actor,
    v_correction.change_reason
  );
  return jsonb_build_object('dealId', target_deal, 'approvalStatus', 'final_approved');
end;
$function$;

create or replace function public.deal_tour_reason_options()
returns table(reason text)
language sql
stable
security definer
set search_path to ''
as $function$
  select distinct btrim(tour.pop_nq_reason) as reason
  from public.tours as tour
  where exists (
      select 1
      from public.employee_private as person
      join public.employee_roles as role_row on role_row.employee_id = person.employee_id
      where person.auth_user_id = (select auth.uid())
        and role_row.role in ('admin'::public.app_role, 'support'::public.app_role)
    )
    and btrim(tour.pop_nq_reason) <> ''
  order by 1;
$function$;

create or replace function public.active_deal_office_corrections()
returns table(
  deal_id uuid,
  spreadsheet_id text,
  sheet_id bigint,
  booking_id text,
  show_code text,
  pop_nq_reason text,
  sale_price text,
  salesman_text text,
  approval_status text
)
language sql
stable
security definer
set search_path to ''
as $function$
  select
    correction.deal_id,
    tour.source_spreadsheet_id,
    tour.source_sheet_id,
    tour.booking_id,
    correction.show_code,
    correction.pop_nq_reason,
    btrim(to_char(correction.sale_price, '999999990.00')),
    tour.salesman_text,
    correction.approval_status
  from public.deal_office_corrections as correction
  join public.tours as tour on tour.id = correction.tour_id
  where correction.active
    and exists (
      select 1
      from public.employee_private as person
      join public.employee_roles as role_row on role_row.employee_id = person.employee_id
      where person.auth_user_id = (select auth.uid())
        and (
          role_row.role in (
            'admin'::public.app_role,
            'support'::public.app_role,
            'rep'::public.app_role,
            'team_lead'::public.app_role
          )
        )
    );
$function$;

revoke all on function public.tour_has_active_office_correction(uuid) from public, anon, authenticated;
revoke all on function public.applying_office_correction() from public, anon, authenticated;
revoke all on function public.protect_office_corrected_tour() from public, anon, authenticated;
revoke all on function public.protect_office_corrected_deal_sale() from public, anon, authenticated;
revoke all on function public.protect_office_corrected_assignments() from public, anon, authenticated;
revoke all on function public.caller_can_edit_deals() from public, anon, authenticated;
revoke all on function public.caller_is_final_approver() from public, anon, authenticated;
revoke all on function public.deal_correction_values_json(text, text, numeric, text[]) from public, anon, authenticated;
revoke all on function public.save_deal_office_correction(uuid, text, text, text, text[], text) from public, anon, authenticated;
revoke all on function public.first_approve_deal_correction(uuid) from public, anon, authenticated;
revoke all on function public.final_approve_deal_correction(uuid) from public, anon, authenticated;
revoke all on function public.deal_tour_reason_options() from public, anon, authenticated;
revoke all on function public.active_deal_office_corrections() from public, anon, authenticated;

grant execute on function public.save_deal_office_correction(uuid, text, text, text, text[], text) to authenticated;
grant execute on function public.first_approve_deal_correction(uuid) to authenticated;
grant execute on function public.final_approve_deal_correction(uuid) to authenticated;
grant execute on function public.deal_tour_reason_options() to authenticated;
grant execute on function public.active_deal_office_corrections() to authenticated;


drop function if exists public.all_deals();
CREATE FUNCTION public.all_deals()
 RETURNS TABLE(deal_id uuid, booking_id text, show_name text, show_code text, client_given_name text, client_family_name text, client_email text, client_cell text, sale_price text, confirmed_status text, appointment_conf_cxl text, call_center_team text, road_teams text, assignee_ids text, assignee_names text, location_text text, appointment_time text, resort_name text, caller_name text, booking_date text, source_notes text, road_team_list jsonb, assignee_list jsonb, pop_nq_reason text, manifest_show_code text, manifest_pop_nq_reason text, manifest_sale_price text, correction_status text, correction_change_reason text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with caller as (
    select exists (
      select 1
      from public.employee_roles as admin_role
      where admin_role.employee_id = person.employee_id
        and admin_role.role = 'admin'::public.app_role
    ) as is_admin
    from public.employee_private as person
    where (select auth.uid()) is not null
      and person.auth_user_id = (select auth.uid())
      and exists (
        select 1
        from public.employee_roles as role_row
        where role_row.employee_id = person.employee_id
          and role_row.role in (
            'admin'::public.app_role,
            'support'::public.app_role
          )
      )
  )
  select
    deal.id as deal_id,
    tour.booking_id,
    show.name as show_name,
    tour.show_code,
    tour.client_given_name,
    tour.client_family_name,
    tour.client_email,
    tour.client_cell,
    btrim(pg_catalog.to_char(deal.sale_price, '999999990.00')) as sale_price,
    deal.confirmed_status::text as confirmed_status,
    tour.conf_cxl as appointment_conf_cxl,
    tour.call_center_team,
    coalesce((
      select string_agg(team.name, ', ' order by team.name)
      from public.tour_road_teams as stored
      join public.teams as team on team.id = stored.team_id
      where stored.tour_id = tour.id
    ), '') as road_teams,
    coalesce((
      select string_agg(employee.employee_id, ', ' order by assigned.position)
      from public.tour_assignments as assigned
      join public.employees as employee on employee.id = assigned.employee_id
      where assigned.tour_id = tour.id
        and assigned.resolution = 'resolved'
    ), '') as assignee_ids,
    case
      when caller.is_admin then coalesce((
        select string_agg(
          case
            when assigned.resolution = 'resolved' then
              employee.employee_id || ' ' || person.given_name || ' ' || person.family_name
            else assigned.source_name
          end,
          ', ' order by assigned.position
        )
        from public.tour_assignments as assigned
        left join public.employees as employee on employee.id = assigned.employee_id
        left join public.employee_private as person on person.employee_id = employee.id
        where assigned.tour_id = tour.id
      ), '')
      else null
    end as assignee_names,
    tour.location_text,
    tour.appointment_time,
    tour.resort_name,
    tour.caller_name,
    tour.booking_date,
    tour.source_notes,
    coalesce((
      select jsonb_agg(
        jsonb_build_object('team_id', team.id, 'team_name', team.name)
        order by team.name
      )
      from public.tour_road_teams as stored
      join public.teams as team on team.id = stored.team_id
      where stored.tour_id = tour.id
    ), '[]'::jsonb) as road_team_list,
    coalesce((
      select jsonb_agg(
        case
          when caller.is_admin then jsonb_build_object(
            'employee_id', coalesce(employee.employee_id, ''),
            'source_name', assigned.source_name
          )
          else jsonb_build_object('employee_id', employee.employee_id)
        end
        order by assigned.position
      )
      from public.tour_assignments as assigned
      left join public.employees as employee on employee.id = assigned.employee_id
      where assigned.tour_id = tour.id
        and btrim(assigned.source_name) <> ''
        and (caller.is_admin or assigned.resolution = 'resolved')
    ), '[]'::jsonb) as assignee_list,
    tour.pop_nq_reason,
    coalesce(correction.manifest_show_code, tour.show_code) as manifest_show_code,
    coalesce(correction.manifest_pop_nq_reason, tour.pop_nq_reason) as manifest_pop_nq_reason,
    btrim(to_char(coalesce(correction.manifest_sale_price, deal.sale_price), '999999990.00')) as manifest_sale_price,
    correction.approval_status as correction_status,
    correction.change_reason as correction_change_reason
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  join public.shows as show on show.id = tour.show_id
  left join public.deal_office_corrections as correction
    on correction.deal_id = deal.id
   and correction.active
  join caller on true
  order by show.name, tour.booking_id
$function$;

grant execute on function public.all_deals() to authenticated;

-- Commission pay cannot stay eligible after an unfinalized office correction.
create or replace function public.deal_requires_correction_reapproval(target_deal uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select exists (
    select 1
    from public.deal_office_corrections as correction
    where correction.deal_id = target_deal
      and correction.active
      and correction.approval_status is distinct from 'final_approved'
  );
$function$;

revoke all on function public.deal_requires_correction_reapproval(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.deal_commission_breakdown()
 RETURNS TABLE(deal_id uuid, booking_id text, show_name text, show_code text, sale_price text, confirmed_status text, deed_list text, credit_card_preauthorization boolean, check_overnighted_before_friday boolean, rescission_cleared boolean, availability text, unavailable_reason text, explanation text, pac_cents bigint, net_cents bigint, rate_basis_points integer, commission_cents bigint, assignee_ids text, share_cents bigint[], approval_eligibility text, approved boolean, paid_off_count integer, mortgaged_count integer, week_start date, week_end date)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
declare
  rec record;
  deed_values text[];
  deed text;
  pac bigint;
  shown_net bigint;
  rep_count integer;
  unresolved_count integer;
  assignee_text text;
  calc record;
  match_count integer;
  show_start date;
  show_end date;
  stored_paid_off integer;
  stored_mortgaged integer;
  assigned_start date;
  assigned_end date;
begin
  for rec in
    select
      deal.id,
      tour.id as tour_id,
      tour.booking_id,
      tour.show_code,
      show.name as show_name,
      show.source_spreadsheet_id,
      show.source_sheet_id,
      deal.sale_price,
      deal.confirmed_status,
      inputs.credit_card_preauthorization,
      inputs.check_overnighted_before_friday,
      inputs.rescission_cleared,
      (inputs.deal_id is not null) as pay_inputs_saved
    from public.deals as deal
    join public.tours as tour on tour.id = deal.tour_id
    join public.shows as show on show.id = tour.show_id
    left join public.deal_pay_inputs as inputs on inputs.deal_id = deal.id
    order by show.name, tour.booking_id, deal.id
  loop
    select pg_catalog.array_agg(stored.condition order by stored.position)
    into deed_values
    from public.deal_deeds as stored
    where stored.deal_id = rec.id;

    pac := null;
    if deed_values is not null then
      pac := 0;
      foreach deed in array deed_values loop
        if deed = 'loan' then
          pac := pac + 140000;
        elsif deed = 'paid_off' then
          pac := pac + 120000;
        else
          pac := null;
          exit;
        end if;
      end loop;
    end if;

    if rec.pay_inputs_saved then
      select
        count(*) filter (where stored.condition = 'paid_off')::integer,
        count(*) filter (where stored.condition = 'loan')::integer
      into stored_paid_off, stored_mortgaged
      from public.deal_deeds as stored
      where stored.deal_id = rec.id;
    else
      stored_paid_off := null;
      stored_mortgaged := null;
    end if;

    match_count := 0;
    show_start := null;
    show_end := null;
    select count(*)::integer, min(dates.show_start), min(dates.show_end)
    into match_count, show_start, show_end
    from public.verified_show_dates(
      rec.source_spreadsheet_id,
      rec.source_sheet_id,
      rec.show_name
    ) as dates;
    if match_count is distinct from 1 then
      show_start := null;
      show_end := null;
    end if;

    select assigned_week.week_start, assigned_week.week_end
    into assigned_start, assigned_end
    from public.commission_show_week(show_start, show_end) as assigned_week;

    select count(*)::integer
    into unresolved_count
    from public.tour_assignments as assigned
    where assigned.tour_id = rec.tour_id
      and assigned.resolution <> 'resolved';

    select
      count(*)::integer,
      coalesce(
        pg_catalog.string_agg(employee.employee_id, ', ' order by assigned.position),
        ''
      )
    into rep_count, assignee_text
    from public.tour_assignments as assigned
    join public.employees as employee on employee.id = assigned.employee_id
    where assigned.tour_id = rec.tour_id
      and assigned.resolution = 'resolved';

    if unresolved_count > 0 then
      return query
      select
        rec.id,
        rec.booking_id,
        rec.show_name,
        rec.show_code,
        btrim(pg_catalog.to_char(rec.sale_price, '999999990.00')),
        rec.confirmed_status::text,
        coalesce(pg_catalog.array_to_string(deed_values, ', '), ''),
        rec.credit_card_preauthorization,
        rec.check_overnighted_before_friday,
        rec.rescission_cleared,
        'unavailable'::text,
        'unresolved_names'::text,
        'Commission is unavailable until every salesman is mapped.'::text,
        pac,
        null::bigint,
        null::integer,
        null::bigint,
        assignee_text,
        null::bigint[],
        'not_eligible'::text,
        false,
        stored_paid_off,
        stored_mortgaged,
        assigned_start,
        assigned_end;
      continue;
    end if;

    select *
    into calc
    from public.calculate_commission(
      rec.sale_price,
      deed_values,
      rec.show_code = 'POP',
      rec.credit_card_preauthorization,
      rec.check_overnighted_before_friday,
      rep_count,
      false
    );

    shown_net := calc.net_cents;
    if calc.unavailable_reason = 'non_positive_net' and pac is not null then
      shown_net := (rec.sale_price * 100)::bigint - pac;
    end if;

    return query
    select
      rec.id,
      rec.booking_id,
      rec.show_name,
      rec.show_code,
      btrim(pg_catalog.to_char(rec.sale_price, '999999990.00')),
      rec.confirmed_status::text,
      coalesce(pg_catalog.array_to_string(deed_values, ', '), ''),
      rec.credit_card_preauthorization,
      rec.check_overnighted_before_friday,
      rec.rescission_cleared,
      calc.availability,
      calc.unavailable_reason,
      case
        when public.deal_requires_correction_reapproval(rec.id) then 'Deal information changed and needs Mike’s final approval again before commission approval.'
        when calc.availability = 'available' then ''
        when calc.unavailable_reason = 'missing_deeds' then 'Deed details are not entered.'
        when calc.unavailable_reason = 'missing_card_preauthorization' then 'Credit-card preauthorization is not entered.'
        when calc.unavailable_reason = 'missing_check_rule' then 'Check eligibility is not entered.'
        else 'Commission is unavailable.'
      end,
      pac,
      shown_net,
      calc.rate_basis_points,
      calc.commission_cents,
      assignee_text,
      calc.share_cents,
      case
        when public.deal_requires_correction_reapproval(rec.id) then 'not_eligible'
        when calc.availability = 'available'
          and rec.confirmed_status = 'paid_in_full'::public.deal_status
          and rec.rescission_cleared is true
          then 'eligible'
        else 'not_eligible'
      end,
      false,
      stored_paid_off,
      stored_mortgaged,
      assigned_start,
      assigned_end;
  end loop;
end;
$function$;

