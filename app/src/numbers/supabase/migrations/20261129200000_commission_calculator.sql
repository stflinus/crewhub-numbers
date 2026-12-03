-- Commission amount and approval eligibility.
-- These functions do not read deals, record approval, or open a statement.
-- Clients cannot execute them.
-- Run this whole script once. It commits on success. It does not change hosted data by itself.

begin;

create function public.calculate_commission(
  sale_price numeric,
  deeds text[],
  pop boolean,
  credit_card_preauthorization boolean,
  check_overnighted_before_friday boolean,
  rep_count integer,
  travel_club boolean
)
returns table (
  availability text,
  unavailable_reason text,
  net_cents bigint,
  rate_basis_points integer,
  commission_cents bigint,
  share_cents bigint[]
)
language plpgsql
immutable
set search_path = ''
as $$
declare
  deed text;
  pac_cents bigint := 0;
  sale_cents bigint;
  net bigint;
  rate integer;
  commission bigint;
  product bigint;
  base_share bigint;
  leftover integer;
  rep_index integer;
  shares bigint[] := '{}';
begin
  if travel_club is null then
    return query select 'unavailable', 'missing_travel_club', null::bigint, null::integer, null::bigint, null::bigint[];
    return;
  end if;
  if travel_club then
    return query select 'unavailable', 'travel_club', null::bigint, null::integer, null::bigint, null::bigint[];
    return;
  end if;
  if sale_price is null or sale_price <= 0 or pg_catalog.scale(sale_price) > 2 then
    return query select 'unavailable', 'invalid_sale', null::bigint, null::integer, null::bigint, null::bigint[];
    return;
  end if;
  if deeds is null or coalesce(pg_catalog.cardinality(deeds), 0) = 0 then
    return query select 'unavailable', 'missing_deeds', null::bigint, null::integer, null::bigint, null::bigint[];
    return;
  end if;

  foreach deed in array deeds loop
    if deed = 'loan' then
      pac_cents := pac_cents + 140000;
    elsif deed = 'paid_off' then
      pac_cents := pac_cents + 120000;
    else
      return query select 'unavailable', 'invalid_deed', null::bigint, null::integer, null::bigint, null::bigint[];
      return;
    end if;
  end loop;

  if pop is null then
    return query select 'unavailable', 'missing_pop', null::bigint, null::integer, null::bigint, null::bigint[];
    return;
  end if;
  if credit_card_preauthorization is null then
    return query select 'unavailable', 'missing_card_preauthorization', null::bigint, null::integer, null::bigint, null::bigint[];
    return;
  end if;
  if check_overnighted_before_friday is null then
    return query select 'unavailable', 'missing_check_rule', null::bigint, null::integer, null::bigint, null::bigint[];
    return;
  end if;
  if rep_count is null or rep_count < 1 or rep_count > 4 then
    return query select 'unavailable', 'invalid_reps', null::bigint, null::integer, null::bigint, null::bigint[];
    return;
  end if;

  sale_cents := (sale_price * 100)::bigint;
  net := sale_cents - pac_cents;
  if net <= 0 then
    return query select 'unavailable', 'non_positive_net', null::bigint, null::integer, null::bigint, null::bigint[];
    return;
  end if;

  if check_overnighted_before_friday then
    rate := 2000;
  elsif net < 300000 then
    rate := 1200;
  elsif net < 500000 then
    rate := 1400;
  else
    rate := 1600;
  end if;

  if pop then
    rate := rate + 200;
  end if;
  if credit_card_preauthorization then
    rate := rate + 200;
  end if;
  if rate > 2200 then
    rate := 2200;
  end if;

  product := net * rate;
  commission := product / 10000;
  if (product % 10000) * 2 >= 10000 then
    commission := commission + 1;
  end if;

  base_share := commission / rep_count;
  leftover := (commission % rep_count)::integer;
  for rep_index in 1..rep_count loop
    shares := shares || (base_share + case when rep_index <= leftover then 1 else 0 end);
  end loop;

  return query select 'available', null::text, net, rate, commission, shares;
end;
$$;

comment on function public.calculate_commission(numeric, text[], boolean, boolean, boolean, integer, boolean) is
  'Calculates one deal commission from the sale price, deed list, POP category, credit-card preauthorization, check overnighted before Friday, rep count, and travel-club flag. Missing required inputs return unavailable. Does not read a deal or approve pay.';

create function public.commission_approval_eligibility(
  office_status text,
  rescission_cleared boolean
)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when office_status is null or rescission_cleared is null then 'unavailable'
    when office_status = 'paid_in_full' and rescission_cleared then 'eligible'
    else 'not_eligible'
  end;
$$;

comment on function public.commission_approval_eligibility(text, boolean) is
  'Returns eligible when office status is paid in full and rescission clearance is present. Eligible for approval is not approved pay.';

revoke all on function public.calculate_commission(numeric, text[], boolean, boolean, boolean, integer, boolean)
  from public, anon, authenticated;
revoke all on function public.commission_approval_eligibility(text, boolean)
  from public, anon, authenticated;

commit;
