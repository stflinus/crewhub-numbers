-- Admin-entered commission inputs and the quote read from stored deals.
-- Eligible for approval is not approved pay.
-- A non-admin receives only that person's own share.
-- Run this whole script once. It commits on success. It does not change hosted data by itself.

begin;

create table public.deal_pay_inputs (
  deal_id uuid primary key references public.deals (id) on delete cascade,
  credit_card_preauthorization boolean,
  check_overnighted_before_friday boolean,
  rescission_cleared boolean,
  updated_at timestamptz not null default pg_catalog.now()
);

comment on table public.deal_pay_inputs is
  'Admin-entered payment flags and rescission clearance for one written deal. Null means not entered.';

create table public.deal_deeds (
  deal_id uuid not null references public.deals (id) on delete cascade,
  position integer not null,
  condition text not null,
  primary key (deal_id, position),
  constraint deal_deeds_position_positive check (position >= 1),
  constraint deal_deeds_condition_known check (condition in ('loan', 'paid_off'))
);

comment on table public.deal_deeds is
  'Deed list for PAC, in listed order. loan is $1,400. paid_off is $1,200. An empty list is not zero PAC.';

alter table public.deal_pay_inputs enable row level security;
alter table public.deal_deeds enable row level security;
alter table public.deal_pay_inputs force row level security;
alter table public.deal_deeds force row level security;
revoke all on table public.deal_pay_inputs from public, anon, authenticated;
revoke all on table public.deal_deeds from public, anon, authenticated;

create function public.set_deal_pay_inputs(
  target_deal uuid,
  deeds text[],
  credit_card_preauthorization boolean,
  check_overnighted_before_friday boolean,
  rescission_cleared boolean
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
  deed text;
  deed_position integer := 0;
begin
  if (select auth.uid()) is null
    or not exists (
      select 1
      from public.employee_private as person
      join public.employee_roles as role_row
        on role_row.employee_id = person.employee_id
       and role_row.role = 'admin'::public.employee_role
      where person.auth_user_id = (select auth.uid())
    )
    or not exists (select 1 from public.deals as deal where deal.id = target_deal)
  then
    raise exception 'Pay inputs are not available for this account'
      using errcode = '42501';
  end if;

  if deeds is null then
    raise exception 'Deed list is required'
      using errcode = '22023';
  end if;

  foreach deed in array deeds loop
    if deed is distinct from 'loan' and deed is distinct from 'paid_off' then
      raise exception 'A deed must be loan or paid off'
        using errcode = '22023';
    end if;
  end loop;

  insert into public.deal_pay_inputs (
    deal_id,
    credit_card_preauthorization,
    check_overnighted_before_friday,
    rescission_cleared
  )
  values (
    target_deal,
    credit_card_preauthorization,
    check_overnighted_before_friday,
    rescission_cleared
  )
  on conflict (deal_id) do update
  set credit_card_preauthorization = excluded.credit_card_preauthorization,
      check_overnighted_before_friday = excluded.check_overnighted_before_friday,
      rescission_cleared = excluded.rescission_cleared,
      updated_at = pg_catalog.now();

  delete from public.deal_deeds as stored
  where stored.deal_id = target_deal;

  foreach deed in array deeds loop
    deed_position := deed_position + 1;
    insert into public.deal_deeds (deal_id, position, condition)
    values (target_deal, deed_position, deed);
  end loop;

  return query select target_deal;
end;
$$;

comment on function public.set_deal_pay_inputs(uuid, text[], boolean, boolean, boolean) is
  'Admin stores one deal''s deed list, credit-card preauthorization, check overnighted before Friday, and rescission clearance. Does not change office status or approve pay.';

create function public.deal_commission_breakdown()
returns table (
  deal_id uuid,
  booking_id text,
  show_name text,
  show_code text,
  sale_price text,
  confirmed_status text,
  deed_list text,
  credit_card_preauthorization boolean,
  check_overnighted_before_friday boolean,
  rescission_cleared boolean,
  availability text,
  unavailable_reason text,
  explanation text,
  pac_cents bigint,
  net_cents bigint,
  rate_basis_points integer,
  commission_cents bigint,
  assignee_ids text,
  share_cents bigint[],
  approval_eligibility text,
  approved boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  rec record;
  deed_values text[];
  deed text;
  pac bigint;
  shown_net bigint;
  rep_count integer;
  assignee_text text;
  calc record;
begin
  for rec in
    select
      deal.id,
      tour.id as tour_id,
      tour.booking_id,
      tour.show_code,
      show.name as show_name,
      deal.sale_price,
      deal.confirmed_status,
      inputs.credit_card_preauthorization,
      inputs.check_overnighted_before_friday,
      inputs.rescission_cleared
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
        when calc.availability = 'available'
          and rec.confirmed_status = 'paid_in_full'::public.deal_status
          and rec.rescission_cleared is true
          then 'eligible'
        else 'not_eligible'
      end,
      false;
  end loop;
end;
$$;

comment on function public.deal_commission_breakdown() is
  'Quotes every written deal from stored inputs. Clients cannot call it.';

create function public.my_potential_commission()
returns table (
  deal_id uuid,
  booking_id text,
  show_name text,
  sale_price text,
  potential_label text,
  own_share_cents bigint,
  unavailable_reason text,
  explanation text,
  approval_eligibility text,
  approved boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  caller uuid;
  rec record;
  share_index integer;
begin
  select person.employee_id
  into caller
  from public.employee_private as person
  where person.auth_user_id = (select auth.uid());

  if caller is null then
    return;
  end if;

  for rec in
    select quoted.*
    from public.deal_commission_breakdown() as quoted
    order by quoted.show_name, quoted.booking_id, quoted.deal_id
  loop
    share_index := null;
    select ranked.share_index
    into share_index
    from (
      select
        assigned.employee_id,
        pg_catalog.row_number() over (order by assigned.position)::integer as share_index
      from public.tour_assignments as assigned
      join public.deals as deal on deal.tour_id = assigned.tour_id
      where deal.id = rec.deal_id
        and assigned.resolution = 'resolved'
    ) as ranked
    where ranked.employee_id = caller
    order by ranked.share_index
    limit 1;

    if share_index is null then
      continue;
    end if;

    return query
    select
      rec.deal_id,
      rec.booking_id,
      rec.show_name,
      rec.sale_price,
      'Potential'::text,
      case
        when rec.share_cents is null then null
        else rec.share_cents[share_index]
      end,
      rec.unavailable_reason,
      rec.explanation,
      rec.approval_eligibility,
      false;
  end loop;
end;
$$;

comment on function public.my_potential_commission() is
  'Returns the signed-in person''s own Potential share by rank among resolved assignees ordered by position. Another rep''s share is not included.';

create function public.deal_commission_review()
returns table (
  deal_id uuid,
  booking_id text,
  show_name text,
  show_code text,
  sale_price text,
  confirmed_status text,
  deed_list text,
  credit_card_preauthorization boolean,
  check_overnighted_before_friday boolean,
  rescission_cleared boolean,
  availability text,
  unavailable_reason text,
  explanation text,
  pac_cents bigint,
  net_cents bigint,
  rate_basis_points integer,
  commission_cents bigint,
  assignee_ids text,
  share_cents bigint[],
  approval_eligibility text,
  approved boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if (select auth.uid()) is null
    or not exists (
      select 1
      from public.employee_private as person
      join public.employee_roles as role_row
        on role_row.employee_id = person.employee_id
       and role_row.role = 'admin'::public.employee_role
      where person.auth_user_id = (select auth.uid())
    )
  then
    raise exception 'Pay review is not available for this account'
      using errcode = '42501';
  end if;

  return query
  select quoted.*
  from public.deal_commission_breakdown() as quoted;
end;
$$;

comment on function public.deal_commission_review() is
  'Admin review of one calculated commission per written deal. Eligible for approval is not approved pay.';

revoke all on function public.set_deal_pay_inputs(uuid, text[], boolean, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.set_deal_pay_inputs(uuid, text[], boolean, boolean, boolean)
  to authenticated;

revoke all on function public.deal_commission_breakdown() from public, anon, authenticated;

revoke all on function public.my_potential_commission() from public, anon, authenticated;
grant execute on function public.my_potential_commission() to authenticated;

revoke all on function public.deal_commission_review() from public, anon, authenticated;
grant execute on function public.deal_commission_review() to authenticated;

commit;
