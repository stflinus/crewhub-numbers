-- Personal pay returns an approved statement only.
-- Admin approval and final approval are not stored yet, so this returns no amounts.
-- Potential quotes stay on the admin review functions.
-- Run this after 20261130120000_partial_mapping_commission.sql.
-- Run this whole script once. It commits on success.

begin;

create or replace function public.my_potential_commission()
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
  approved boolean,
  week_start date,
  week_end date
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if (select auth.uid()) is null then
    return;
  end if;

  if not exists (
    select 1
    from public.employee_private as person
    where person.auth_user_id = (select auth.uid())
  ) then
    return;
  end if;

  return;
end;
$$;

comment on function public.my_potential_commission() is
  'Personal pay for the signed-in employee. A row requires stored admin approval and stored final approval. Neither is stored yet, so no amounts are returned. Potential quotes are not personal pay.';

revoke all on function public.my_potential_commission() from public, anon, authenticated;
grant execute on function public.my_potential_commission() to authenticated;

commit;
