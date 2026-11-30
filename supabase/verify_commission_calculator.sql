-- Checks the commission calculator. Do not run this on the hosted database.
-- Apply 20261129200000_commission_calculator.sql first. This script does not change rows.
-- A failing check raises an exception.

do $$
declare
  found record;
begin
  if not exists (
    select 1
    from pg_proc as fn
    join pg_namespace as ns on ns.oid = fn.pronamespace
    where ns.nspname = 'public'
      and fn.proname = 'calculate_commission'
      and fn.prosecdef = false
      and fn.proconfig = array['search_path=""']::text[]
  ) then
    raise exception 'calculate_commission must be invoker with an empty search path';
  end if;

  if not exists (
    select 1
    from pg_proc as fn
    join pg_namespace as ns on ns.oid = fn.pronamespace
    where ns.nspname = 'public'
      and fn.proname = 'commission_approval_eligibility'
      and fn.prosecdef = false
      and fn.proconfig = array['search_path=""']::text[]
  ) then
    raise exception 'commission_approval_eligibility must be invoker with an empty search path';
  end if;

  if exists (
    select 1
    from pg_proc as fn
    join pg_namespace as ns on ns.oid = fn.pronamespace
    cross join lateral aclexplode(coalesce(fn.proacl, acldefault('f', fn.proowner))) as acl
    where ns.nspname = 'public'
      and fn.proname in ('calculate_commission', 'commission_approval_eligibility')
      and acl.privilege_type = 'EXECUTE'
      and (
        acl.grantee = 0
        or acl.grantee in (select role.oid from pg_roles as role where role.rolname in ('anon', 'authenticated'))
      )
  ) then
    raise exception 'commission functions must not be executable by public, anon, or authenticated';
  end if;
end;
$$;

do $$
declare
  quote record;
begin
  select * into quote
  from public.calculate_commission(4199.99, array['paid_off'], false, false, false, 1, false);
  if quote.availability is distinct from 'available'
    or quote.net_cents is distinct from 299999
    or quote.rate_basis_points is distinct from 1200
    or quote.commission_cents is distinct from 36000
    or quote.share_cents is distinct from array[36000]::bigint[] then
    raise exception 'net 2999.99 must use 12 percent: %', quote;
  end if;

  select * into quote
  from public.calculate_commission(4400.00, array['loan'], false, false, false, 1, false);
  if quote.net_cents is distinct from 300000
    or quote.rate_basis_points is distinct from 1400
    or quote.commission_cents is distinct from 42000 then
    raise exception 'net 3000.00 must use 14 percent: %', quote;
  end if;

  select * into quote
  from public.calculate_commission(6199.99, array['paid_off'], false, false, false, 1, false);
  if quote.net_cents is distinct from 499999
    or quote.rate_basis_points is distinct from 1400
    or quote.commission_cents is distinct from 70000 then
    raise exception 'net 4999.99 must use 14 percent: %', quote;
  end if;

  select * into quote
  from public.calculate_commission(6400.00, array['loan'], false, false, false, 1, false);
  if quote.net_cents is distinct from 500000
    or quote.rate_basis_points is distinct from 1600
    or quote.commission_cents is distinct from 80000 then
    raise exception 'net 5000.00 must use 16 percent: %', quote;
  end if;

  select * into quote
  from public.calculate_commission(7600.00, array['loan', 'paid_off'], false, false, false, 1, false);
  if quote.net_cents is distinct from 500000
    or quote.commission_cents is distinct from 80000 then
    raise exception 'one loan and one paid-off deed must deduct 2600: %', quote;
  end if;

  select * into quote
  from public.calculate_commission(6400.00, array['loan'], false, false, true, 1, false);
  if quote.rate_basis_points is distinct from 2000
    or quote.commission_cents is distinct from 100000 then
    raise exception 'a check overnighted before Friday must use 20 percent: %', quote;
  end if;

  select * into quote
  from public.calculate_commission(6400.00, array['loan'], true, true, true, 1, false);
  if quote.rate_basis_points is distinct from 2200
    or quote.commission_cents is distinct from 110000 then
    raise exception '20 percent plus both bonuses must cap at 22 percent: %', quote;
  end if;

  select * into quote
  from public.calculate_commission(6400.00, array['loan'], true, false, true, 1, false);
  if quote.rate_basis_points is distinct from 2200
    or quote.commission_cents is distinct from 110000 then
    raise exception '20 percent plus POP must be 22 percent: %', quote;
  end if;

  select * into quote
  from public.calculate_commission(6400.00, array['loan'], true, true, false, 1, false);
  if quote.rate_basis_points is distinct from 2000
    or quote.commission_cents is distinct from 100000 then
    raise exception '16 percent plus both bonuses must be 20 percent: %', quote;
  end if;

  select * into quote
  from public.calculate_commission(2200.00, array['paid_off'], true, false, false, 1, false);
  if quote.net_cents is distinct from 100000
    or quote.rate_basis_points is distinct from 1400
    or quote.commission_cents is distinct from 14000 then
    raise exception '12 percent plus POP must be 14 percent: %', quote;
  end if;

  select * into quote
  from public.calculate_commission(4400.25, array['loan'], false, false, false, 1, false);
  if quote.net_cents is distinct from 300025
    or quote.rate_basis_points is distinct from 1400
    or quote.commission_cents is distinct from 42004 then
    raise exception 'an exact half cent must round away from zero: %', quote;
  end if;

  select * into quote
  from public.calculate_commission(1300.05, array['paid_off'], false, false, false, 3, false);
  if quote.commission_cents is distinct from 1201
    or quote.share_cents is distinct from array[401, 400, 400]::bigint[]
    or (
      select coalesce(sum(share), 0)
      from unnest(quote.share_cents) as share
    ) is distinct from quote.commission_cents then
    raise exception '1201 cents must split 401, 400, 400: %', quote;
  end if;

  select * into quote
  from public.calculate_commission(6400.00, array['loan'], false, false, false, 3, false);
  if quote.commission_cents is distinct from 80000
    or quote.share_cents is distinct from array[26667, 26667, 26666]::bigint[]
    or (
      select coalesce(sum(share), 0)
      from unnest(quote.share_cents) as share
    ) is distinct from 80000 then
    raise exception '80000 cents across 3 reps must reconcile: %', quote;
  end if;

  select * into quote
  from public.calculate_commission(6400.00, array['loan'], false, false, false, 4, false);
  if quote.share_cents is distinct from array[20000, 20000, 20000, 20000]::bigint[]
    or (
      select coalesce(sum(share), 0)
      from unnest(quote.share_cents) as share
    ) is distinct from quote.commission_cents then
    raise exception '80000 cents across 4 reps must reconcile: %', quote;
  end if;

  select * into quote
  from public.calculate_commission(6400.00, array['loan'], false, false, false, 2, false);
  if quote.share_cents is distinct from array[40000, 40000]::bigint[] then
    raise exception '80000 cents across 2 reps must reconcile: %', quote;
  end if;
end;
$$;

do $$
declare
  quote record;
begin
  select * into quote from public.calculate_commission(6400, null, false, false, false, 1, false);
  if quote.availability is distinct from 'unavailable' or quote.unavailable_reason is distinct from 'missing_deeds' or quote.commission_cents is not null then
    raise exception 'null deeds must be unavailable: %', quote;
  end if;
  select * into quote from public.calculate_commission(6400, array[]::text[], false, false, false, 1, false);
  if quote.unavailable_reason is distinct from 'missing_deeds' then
    raise exception 'empty deeds must be unavailable: %', quote;
  end if;
  select * into quote from public.calculate_commission(6400, array['Loan'], false, false, false, 1, false);
  if quote.unavailable_reason is distinct from 'invalid_deed' then
    raise exception 'unrecognized deed must be unavailable: %', quote;
  end if;
  select * into quote from public.calculate_commission(6400, array['loan'], null, false, false, 1, false);
  if quote.unavailable_reason is distinct from 'missing_pop' then
    raise exception 'missing POP must be unavailable: %', quote;
  end if;
  select * into quote from public.calculate_commission(6400, array['loan'], false, null, false, 1, false);
  if quote.unavailable_reason is distinct from 'missing_card_preauthorization' then
    raise exception 'missing card preauthorization must be unavailable: %', quote;
  end if;
  select * into quote from public.calculate_commission(6400, array['loan'], false, false, null, 1, false);
  if quote.unavailable_reason is distinct from 'missing_check_rule' then
    raise exception 'missing check rule must be unavailable: %', quote;
  end if;
  select * into quote from public.calculate_commission(6400, array['loan'], false, false, false, 1, null);
  if quote.unavailable_reason is distinct from 'missing_travel_club' then
    raise exception 'missing travel-club flag must be unavailable: %', quote;
  end if;
  select * into quote from public.calculate_commission(6400, array['loan'], false, false, false, 1, true);
  if quote.unavailable_reason is distinct from 'travel_club' then
    raise exception 'travel club must be unavailable: %', quote;
  end if;
  select * into quote from public.calculate_commission(null, array['loan'], false, false, false, 1, false);
  if quote.unavailable_reason is distinct from 'invalid_sale' then
    raise exception 'null sale must be unavailable: %', quote;
  end if;
  select * into quote from public.calculate_commission(0, array['loan'], false, false, false, 1, false);
  if quote.unavailable_reason is distinct from 'invalid_sale' then
    raise exception 'zero sale must be unavailable: %', quote;
  end if;
  select * into quote from public.calculate_commission(10.001, array['loan'], false, false, false, 1, false);
  if quote.unavailable_reason is distinct from 'invalid_sale' then
    raise exception 'a third decimal place must be unavailable: %', quote;
  end if;
  select * into quote from public.calculate_commission(6400, array['loan'], false, false, false, 5, false);
  if quote.unavailable_reason is distinct from 'invalid_reps' then
    raise exception 'five reps must be unavailable: %', quote;
  end if;
  select * into quote from public.calculate_commission(6400, array['loan'], false, false, false, 0, false);
  if quote.unavailable_reason is distinct from 'invalid_reps' then
    raise exception 'zero reps must be unavailable: %', quote;
  end if;
  select * into quote from public.calculate_commission(1400, array['loan'], false, false, false, 1, false);
  if quote.unavailable_reason is distinct from 'non_positive_net' then
    raise exception 'a zero net must be unavailable: %', quote;
  end if;
  select * into quote from public.calculate_commission(1000, array['loan'], false, false, false, 1, false);
  if quote.unavailable_reason is distinct from 'non_positive_net' then
    raise exception 'a negative net must be unavailable: %', quote;
  end if;
end;
$$;

do $$
begin
  if public.commission_approval_eligibility('paid_in_full', true) is distinct from 'eligible' then
    raise exception 'paid in full with clearance must be eligible for approval';
  end if;
  if public.commission_approval_eligibility('paid_in_full', false) is distinct from 'not_eligible' then
    raise exception 'paid in full without clearance must not be eligible';
  end if;
  if public.commission_approval_eligibility('pending', true) is distinct from 'not_eligible' then
    raise exception 'pending must not be eligible';
  end if;
  if public.commission_approval_eligibility('canceled', true) is distinct from 'not_eligible' then
    raise exception 'canceled must not be eligible';
  end if;
  if public.commission_approval_eligibility(null, true) is distinct from 'unavailable' then
    raise exception 'missing office status must be unavailable';
  end if;
  if public.commission_approval_eligibility('paid_in_full', null) is distinct from 'unavailable' then
    raise exception 'missing rescission clearance must be unavailable';
  end if;
end;
$$;

do $$
begin
  begin
    set local role authenticated;
    perform *
    from public.calculate_commission(6400, array['loan'], false, false, false, 1, false);
    raise exception 'authenticated calculated a commission';
  exception
    when insufficient_privilege then
      null;
  end;

  begin
    set local role authenticated;
    perform public.commission_approval_eligibility('paid_in_full', true);
    raise exception 'authenticated read approval eligibility';
  exception
    when insufficient_privilege then
      null;
  end;
end;
$$;
