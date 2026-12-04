-- Support and admin set a written deal to Pending, Paid in Full, or Canceled.
-- The change is stored immediately. There is no approval record and no approver.
-- The caller is auth.uid(). Rep, team lead, and final approver are denied.
-- authenticated cannot update deals directly. Tables stay closed.
-- Run this whole script once, after the support all-deals migration. It commits on success.

begin;

create function public.set_deal_status(target_deal uuid, next_status text)
returns table (
  deal_id uuid,
  confirmed_status text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  stored_status public.deal_status;
begin
  if next_status is null
    or next_status not in ('pending', 'paid_in_full', 'canceled') then
    raise exception 'deal status must be pending, paid in full, or canceled'
      using errcode = '22023';
  end if;

  if (select auth.uid()) is null
    or not exists (
      select 1
      from public.employee_private as person
      join public.employee_roles as role_row
        on role_row.employee_id = person.employee_id
      where person.auth_user_id = (select auth.uid())
        and role_row.role in (
          'admin'::public.employee_role,
          'support'::public.employee_role
        )
    ) then
    raise exception 'deal status is not available for this account'
      using errcode = '42501';
  end if;

  update public.deals as deal
  set confirmed_status = next_status::public.deal_status
  where deal.id = target_deal
  returning deal.confirmed_status into stored_status;

  if stored_status is null then
    raise exception 'deal status is not available for this account'
      using errcode = '42501';
  end if;

  return query
  select target_deal, stored_status::text;
end;
$$;

comment on function public.set_deal_status(uuid, text) is
  'Sets one written deal to pending, paid in full, or canceled for a signed-in admin or support employee. Takes the deal and the status. Stores the change immediately.';

comment on column public.deals.confirmed_status is
  'Office deal status. Support and admin set Pending, Paid in Full, or Canceled immediately. A deal change does not require approval.';

revoke all on function public.set_deal_status(uuid, text) from public, anon, authenticated;
grant execute on function public.set_deal_status(uuid, text) to authenticated;

commit;
