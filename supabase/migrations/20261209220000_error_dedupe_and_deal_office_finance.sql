-- Deduplicate open Errors by area+message, and add provisional office finance
-- fields (amount collected, payment method) with deed/PAC entry for support+admin.
-- Manifest sync does not touch these rows. Written sales and confirmed paid sales stay separate.

alter table public.error_log
  add column if not exists occurrence_count integer not null default 1;

alter table public.error_log
  drop constraint if exists error_log_occurrence_count_check;

alter table public.error_log
  add constraint error_log_occurrence_count_check check (occurrence_count >= 1);

comment on column public.error_log.occurrence_count is
  'How many times this open area+message was reported. New inserts start at 1; duplicates bump the count.';

create or replace function public.log_error(
  p_area text,
  p_message text,
  p_details jsonb default null,
  p_user_agent text default null,
  p_url text default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_area text := left(p_area, 80);
  v_message text := left(p_message, 1000);
  v_code text;
begin
  if auth.uid() is null then
    return null;
  end if;

  update public.error_log as existing
  set
    occurrence_count = existing.occurrence_count + 1,
    details = coalesce(p_details, existing.details),
    user_agent = coalesce(left(p_user_agent, 400), existing.user_agent),
    url = coalesce(left(p_url, 400), existing.url),
    person_id = coalesce(public.app_me(), existing.person_id)
  where existing.status = 'open'
    and existing.area = v_area
    and existing.message = v_message
  returning existing.code into v_code;

  if v_code is not null then
    return v_code;
  end if;

  insert into public.error_log (area, message, details, person_id, user_agent, url)
  values (v_area, v_message, p_details, public.app_me(), left(p_user_agent, 400), left(p_url, 400))
  returning code into v_code;
  return v_code;
end;
$$;

comment on function public.log_error(text, text, jsonb, text, text) is
  'Records an app error. Open rows with the same area and message are deduplicated by bumping occurrence_count.';

-- Presenter = director from Master column C until a separate presenter source exists.
update public.report_snapshot_shows as show
set presenter_name = show.director_name
where show.presenter_name is null
  and show.director_name is not null
  and exists (
    select 1
    from public.report_snapshots as published
    where published.id = show.snapshot_id
      and published.state = 'published'
  );

alter table public.deal_pay_inputs
  add column if not exists amount_collected numeric(12, 2);

alter table public.deal_pay_inputs
  add column if not exists payment_method text;

alter table public.deal_pay_inputs
  drop constraint if exists deal_pay_inputs_amount_collected_check;

alter table public.deal_pay_inputs
  add constraint deal_pay_inputs_amount_collected_check check (
    amount_collected is null
    or (amount_collected >= 0 and scale(amount_collected) <= 2)
  );

alter table public.deal_pay_inputs
  drop constraint if exists deal_pay_inputs_payment_method_check;

alter table public.deal_pay_inputs
  add constraint deal_pay_inputs_payment_method_check check (
    payment_method is null
    or char_length(btrim(payment_method)) between 1 and 40
  );

comment on column public.deal_pay_inputs.amount_collected is
  'Provisional office-entered money collected. Separate from written sale price and confirmed paid sales. Preserved across manifest sync.';

comment on column public.deal_pay_inputs.payment_method is
  'Provisional office-entered payment method. Preserved across manifest sync.';

create table if not exists public.deal_office_finance_events (
  id uuid primary key default gen_random_uuid(),
  deal_id uuid not null references public.deals (id) on delete cascade,
  action text not null,
  previous_values jsonb not null,
  new_values jsonb not null,
  actor_employee_id uuid not null references public.people (id) on delete restrict,
  created_at timestamp with time zone not null default timezone('utc', now()),
  constraint deal_office_finance_events_action_check check (action in ('saved'))
);

comment on table public.deal_office_finance_events is
  'Audit history for office finance fields: amount collected, payment method, and deed counts.';

alter table public.deal_office_finance_events enable row level security;
alter table public.deal_office_finance_events force row level security;
revoke all on table public.deal_office_finance_events from public, anon, authenticated;

create or replace function public.set_deal_office_finance(
  target_deal uuid,
  amount_collected numeric,
  payment_method text,
  paid_off_count integer,
  mortgaged_count integer
)
returns table (
  deal_id uuid
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_actor uuid;
  v_method text;
  v_previous jsonb;
  v_new jsonb;
  deed_position integer := 0;
  repeat_index integer;
  v_paid integer;
  v_loan integer;
begin
  if (select auth.uid()) is null
    or not exists (
      select 1
      from public.employee_private as person
      join public.employee_roles as role_row
        on role_row.employee_id = person.employee_id
      where person.auth_user_id = (select auth.uid())
        and role_row.role in ('admin'::public.app_role, 'support'::public.app_role)
    )
  then
    raise exception 'Office finance is not available for this account'
      using errcode = '42501';
  end if;

  select person.employee_id
  into v_actor
  from public.employee_private as person
  where person.auth_user_id = (select auth.uid());

  if v_actor is null or not exists (select 1 from public.deals as deal where deal.id = target_deal) then
    raise exception 'Office finance is not available for this account'
      using errcode = '42501';
  end if;

  if paid_off_count is null or mortgaged_count is null then
    raise exception 'Deed counts are required'
      using errcode = '22023';
  end if;

  if paid_off_count < 0 or mortgaged_count < 0 then
    raise exception 'A deed count must be zero or greater'
      using errcode = '22023';
  end if;

  if amount_collected is not null and (amount_collected < 0 or pg_catalog.scale(amount_collected) > 2) then
    raise exception 'Amount collected must be zero or greater with at most two decimals'
      using errcode = '22023';
  end if;

  v_method := nullif(pg_catalog.btrim(coalesce(payment_method, '')), '');
  if v_method is not null and pg_catalog.char_length(v_method) > 40 then
    raise exception 'Payment method is too long'
      using errcode = '22023';
  end if;

  select jsonb_build_object(
    'amount_collected', inputs.amount_collected,
    'payment_method', inputs.payment_method,
    'paid_off_count', coalesce((
      select count(*)::integer from public.deal_deeds as deed
      where deed.deal_id = target_deal and deed.condition = 'paid_off'
    ), 0),
    'mortgaged_count', coalesce((
      select count(*)::integer from public.deal_deeds as deed
      where deed.deal_id = target_deal and deed.condition = 'loan'
    ), 0)
  )
  into v_previous
  from public.deal_pay_inputs as inputs
  where inputs.deal_id = target_deal;

  if v_previous is null then
    v_previous := jsonb_build_object(
      'amount_collected', null,
      'payment_method', null,
      'paid_off_count', 0,
      'mortgaged_count', 0
    );
  end if;

  insert into public.deal_pay_inputs (
    deal_id,
    amount_collected,
    payment_method
  )
  values (
    target_deal,
    amount_collected,
    v_method
  )
  on conflict (deal_id) do update
  set amount_collected = excluded.amount_collected,
      payment_method = excluded.payment_method,
      updated_at = pg_catalog.now();

  delete from public.deal_deeds as stored
  where stored.deal_id = target_deal;

  v_paid := paid_off_count;
  v_loan := mortgaged_count;

  for repeat_index in 1..v_paid loop
    deed_position := deed_position + 1;
    insert into public.deal_deeds (deal_id, position, condition)
    values (target_deal, deed_position, 'paid_off');
  end loop;

  for repeat_index in 1..v_loan loop
    deed_position := deed_position + 1;
    insert into public.deal_deeds (deal_id, position, condition)
    values (target_deal, deed_position, 'loan');
  end loop;

  v_new := jsonb_build_object(
    'amount_collected', amount_collected,
    'payment_method', v_method,
    'paid_off_count', v_paid,
    'mortgaged_count', v_loan
  );

  insert into public.deal_office_finance_events (
    deal_id,
    action,
    previous_values,
    new_values,
    actor_employee_id
  )
  values (
    target_deal,
    'saved',
    v_previous,
    v_new,
    v_actor
  );

  return query select target_deal;
end;
$$;

comment on function public.set_deal_office_finance(uuid, numeric, text, integer, integer) is
  'Support or admin stores amount collected, payment method, and deed counts. Does not change written sales or confirmed paid status. Preserved across manifest sync.';

revoke all on function public.set_deal_office_finance(uuid, numeric, text, integer, integer)
  from public, anon;
grant execute on function public.set_deal_office_finance(uuid, numeric, text, integer, integer)
  to authenticated;

create or replace function public.deal_office_finance()
returns table (
  deal_id uuid,
  spreadsheet_id text,
  sheet_id bigint,
  booking_id text,
  amount_collected numeric,
  payment_method text,
  paid_off_count integer,
  mortgaged_count integer,
  pac_cents bigint
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
    or not (
      public.app_can('deals.all')
      or public.app_can('deals.change')
      or public.app_can('reports.current')
      or public.app_can('reports.delayed')
    )
  then
    raise exception 'Office finance is not available for this account'
      using errcode = '42501';
  end if;

  return query
  select
    deal.id,
    tour.source_spreadsheet_id,
    tour.source_sheet_id,
    tour.booking_id,
    inputs.amount_collected,
    inputs.payment_method,
    coalesce((
      select count(*)::integer from public.deal_deeds as deed
      where deed.deal_id = deal.id and deed.condition = 'paid_off'
    ), 0),
    coalesce((
      select count(*)::integer from public.deal_deeds as deed
      where deed.deal_id = deal.id and deed.condition = 'loan'
    ), 0),
    (
      coalesce((
        select count(*)::bigint from public.deal_deeds as deed
        where deed.deal_id = deal.id and deed.condition = 'paid_off'
      ), 0) * 120000
      + coalesce((
        select count(*)::bigint from public.deal_deeds as deed
        where deed.deal_id = deal.id and deed.condition = 'loan'
      ), 0) * 140000
    )
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  left join public.deal_pay_inputs as inputs on inputs.deal_id = deal.id
  where inputs.deal_id is not null
     or exists (select 1 from public.deal_deeds as deed where deed.deal_id = deal.id);
end;
$$;

comment on function public.deal_office_finance() is
  'Office finance fields for reports: amount collected, payment method, deed counts, and PAC. Separate from written and confirmed paid sales.';

revoke all on function public.deal_office_finance() from public, anon;
grant execute on function public.deal_office_finance() to authenticated;

-- Admin/support read of finance audit history.
create or replace function public.deal_office_finance_events(target_deal uuid)
returns table (
  id uuid,
  deal_id uuid,
  action text,
  previous_values jsonb,
  new_values jsonb,
  actor_employee_id uuid,
  created_at timestamp with time zone
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
    or not exists (
      select 1
      from public.employee_private as person
      join public.employee_roles as role_row
        on role_row.employee_id = person.employee_id
      where person.auth_user_id = (select auth.uid())
        and role_row.role in ('admin'::public.app_role, 'support'::public.app_role)
    )
  then
    raise exception 'Office finance history is not available for this account'
      using errcode = '42501';
  end if;

  return query
  select
    event.id,
    event.deal_id,
    event.action,
    event.previous_values,
    event.new_values,
    event.actor_employee_id,
    event.created_at
  from public.deal_office_finance_events as event
  where event.deal_id = target_deal
  order by event.created_at desc;
end;
$$;

revoke all on function public.deal_office_finance_events(uuid) from public, anon;
grant execute on function public.deal_office_finance_events(uuid) to authenticated;
