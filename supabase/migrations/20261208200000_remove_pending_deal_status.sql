-- Remove office deal status Pending from use.
-- Existing Pending deals become Canceled. New written deals default to Canceled.
-- The unused enum label remains only because PostgreSQL cannot drop enum values safely;
-- the default, check constraint, and set_deal_status reject Pending.

update public.deals
set confirmed_status = 'canceled'::public.deal_status
where confirmed_status = 'pending'::public.deal_status;

alter table public.deals
  alter column confirmed_status set default 'canceled'::public.deal_status;

alter table public.deals
  drop constraint if exists deals_confirmed_status_allowed;

alter table public.deals
  add constraint deals_confirmed_status_allowed
  check (
    confirmed_status = any (
      array[
        'paid_in_full'::public.deal_status,
        'canceled'::public.deal_status
      ]
    )
  );

comment on column public.deals.confirmed_status is
  'Office deal status. Support and admin set Paid in Full or Canceled immediately. New written deals start as Canceled. A deal change does not require approval.';

create or replace function public.set_deal_status(target_deal uuid, next_status text)
returns table(deal_id uuid, confirmed_status text)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  stored_status public.deal_status;
  confirmer uuid;
begin
  if next_status is null
    or next_status not in ('paid_in_full', 'canceled') then
    raise exception 'deal status must be paid in full or canceled'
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
          'admin'::public.app_role,
          'support'::public.app_role
        )
    ) then
    raise exception 'deal status is not available for this account'
      using errcode = '42501';
  end if;

  select person.employee_id
    into confirmer
  from public.employee_private as person
  where person.auth_user_id = (select auth.uid());

  update public.deals as deal
  set
    confirmed_status = next_status::public.deal_status,
    paid_in_full_at = case
      when next_status = 'paid_in_full' and deal.confirmed_status = 'paid_in_full'::public.deal_status then deal.paid_in_full_at
      when next_status = 'paid_in_full' then pg_catalog.clock_timestamp()
      else null
    end,
    paid_in_full_by = case
      when next_status = 'paid_in_full' and deal.confirmed_status = 'paid_in_full'::public.deal_status then deal.paid_in_full_by
      when next_status = 'paid_in_full' then confirmer
      else null
    end
  where deal.id = target_deal
  returning deal.confirmed_status into stored_status;

  if stored_status is null then
    raise exception 'deal status is not available for this account'
      using errcode = '42501';
  end if;

  return query
  select target_deal, stored_status::text;
end;
$function$;

comment on function public.set_deal_status(uuid, text) is
  'Support or admin sets one written deal to Paid in Full or Canceled. The change is stored immediately and does not require approval.';

revoke all on function public.set_deal_status(uuid, text) from public, anon;
grant execute on function public.set_deal_status(uuid, text) to authenticated;
