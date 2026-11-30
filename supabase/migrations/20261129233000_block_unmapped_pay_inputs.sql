-- A stored deal with no resolved salesman cannot receive pay inputs.
-- The admin preview of an unmapped manifest deal does not use this function.
-- Run this after 20261129231000_pay_screen_counts_and_week.sql.
-- Run this whole script once. It commits on success.

begin;

create or replace function public.set_deal_pay_inputs(
  target_deal uuid,
  paid_off_count integer,
  mortgaged_count integer,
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
  deed_position integer := 0;
  repeat_index integer;
  resolved_reps integer;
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

  select count(distinct assigned.employee_id)::integer
  into resolved_reps
  from public.tour_assignments as assigned
  join public.deals as deal on deal.tour_id = assigned.tour_id
  where deal.id = target_deal
    and assigned.resolution = 'resolved';

  if resolved_reps < 1
    or resolved_reps > 4
    or exists (
      select 1
      from public.tour_assignments as assigned
      join public.deals as deal on deal.tour_id = assigned.tour_id
      where deal.id = target_deal
        and assigned.resolution <> 'resolved'
    )
  then
    raise exception 'Pay cannot be assigned until the salesman is mapped'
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

  for repeat_index in 1..paid_off_count loop
    deed_position := deed_position + 1;
    insert into public.deal_deeds (deal_id, position, condition)
    values (target_deal, deed_position, 'paid_off');
  end loop;

  for repeat_index in 1..mortgaged_count loop
    deed_position := deed_position + 1;
    insert into public.deal_deeds (deal_id, position, condition)
    values (target_deal, deed_position, 'loan');
  end loop;

  return query select target_deal;
end;
$$;

comment on function public.set_deal_pay_inputs(uuid, integer, integer, boolean, boolean, boolean) is
  'Admin stores paid-off and mortgaged deed counts, the two payment bonuses, and rescission clearance for a deal whose salesman is already mapped. Does not change office status or approve pay.';

revoke all on function public.set_deal_pay_inputs(uuid, integer, integer, boolean, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.set_deal_pay_inputs(uuid, integer, integer, boolean, boolean, boolean)
  to authenticated;

commit;
