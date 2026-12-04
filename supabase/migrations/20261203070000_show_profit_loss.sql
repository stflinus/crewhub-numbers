-- Admin show profit and loss.
-- Demo assumption: "We Got Paid" is the full sale price of each booking whose
-- office status is Paid in Full. Each booking is counted once. Rep splits do
-- not divide it. Pending and Canceled bookings are excluded. The amount is read
-- from live deals, so an office status change updates it without a manifest sync.
-- This is not money collected and it does not approve pay.
-- Show expenses are amounts entered on this page. Weekly expense submissions,
-- travel records, and calculated commissions are not added here.
-- A missing category is the absence of a row. A stored 0 is a confirmed zero.

create table public.show_expense_entries (
  show_id uuid not null references public.shows (id) on delete cascade,
  category text not null,
  amount numeric(12, 2) not null,
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_by uuid not null references public.people (id),
  primary key (show_id, category),
  constraint show_expense_entries_category check (
    category in ('commissions', 'hotels', 'flights', 'venues', 'marketing', 'dialer', 'supplies')
  ),
  constraint show_expense_entries_amount check (amount >= 0)
);

alter table public.show_expense_entries enable row level security;
alter table public.show_expense_entries force row level security;
revoke all on table public.show_expense_entries from public, anon, authenticated;

create function public.show_profit_loss()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
#variable_conflict use_variable
begin
  if public.app_me() is null or not public.app_has_role('admin'::public.app_role) then
    raise exception 'show profit and loss is closed' using errcode = '42501';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(listed.row_json order by listed.show_name)
    from (
      select
        show.name as show_name,
        pg_catalog.jsonb_build_object(
          'showId', show.id,
          'showName', show.name,
          'paidBookingCount', coalesce(paid.booking_count, 0),
          'weGotPaid', pg_catalog.to_char(coalesce(paid.paid_amount, 0), 'FM9999999990.00'),
          'expenses', pg_catalog.jsonb_build_object(
            'commissions', (select pg_catalog.to_char(entry.amount, 'FM9999999990.00') from public.show_expense_entries as entry where entry.show_id = show.id and entry.category = 'commissions'),
            'hotels', (select pg_catalog.to_char(entry.amount, 'FM9999999990.00') from public.show_expense_entries as entry where entry.show_id = show.id and entry.category = 'hotels'),
            'flights', (select pg_catalog.to_char(entry.amount, 'FM9999999990.00') from public.show_expense_entries as entry where entry.show_id = show.id and entry.category = 'flights'),
            'venues', (select pg_catalog.to_char(entry.amount, 'FM9999999990.00') from public.show_expense_entries as entry where entry.show_id = show.id and entry.category = 'venues'),
            'marketing', (select pg_catalog.to_char(entry.amount, 'FM9999999990.00') from public.show_expense_entries as entry where entry.show_id = show.id and entry.category = 'marketing'),
            'dialer', (select pg_catalog.to_char(entry.amount, 'FM9999999990.00') from public.show_expense_entries as entry where entry.show_id = show.id and entry.category = 'dialer'),
            'supplies', (select pg_catalog.to_char(entry.amount, 'FM9999999990.00') from public.show_expense_entries as entry where entry.show_id = show.id and entry.category = 'supplies')
          )
        ) as row_json
      from public.shows as show
      left join lateral (
        select
          count(deal.id)::integer as booking_count,
          sum(deal.sale_price) as paid_amount
        from public.tours as tour
        join public.deals as deal on deal.tour_id = tour.id
        where tour.show_id = show.id
          and deal.confirmed_status = 'paid_in_full'::public.deal_status
      ) as paid on true
    ) as listed
  ), '[]'::jsonb);
end;
$$;

create function public.set_show_expense(p_show_id uuid, p_category text, p_amount numeric)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_me uuid := public.app_me();
begin
  if v_me is null or not public.app_has_role('admin'::public.app_role) then
    raise exception 'show profit and loss is closed' using errcode = '42501';
  end if;
  if p_category not in ('commissions', 'hotels', 'flights', 'venues', 'marketing', 'dialer', 'supplies')
    or not exists (select 1 from public.shows as show where show.id = p_show_id) then
    raise exception 'show expense is not valid' using errcode = '22023';
  end if;
  if p_amount is null then
    delete from public.show_expense_entries as entry
    where entry.show_id = p_show_id and entry.category = p_category;
  elsif p_amount < 0 or p_amount <> pg_catalog.round(p_amount, 2) then
    raise exception 'show expense amount is not valid' using errcode = '22023';
  else
    insert into public.show_expense_entries (show_id, category, amount, updated_by)
    values (p_show_id, p_category, p_amount, v_me)
    on conflict (show_id, category) do update
      set amount = excluded.amount,
          updated_at = pg_catalog.clock_timestamp(),
          updated_by = excluded.updated_by;
  end if;
  return public.show_profit_loss();
end;
$$;

revoke all on function public.show_profit_loss() from public, anon;
revoke all on function public.set_show_expense(uuid, text, numeric) from public, anon;
grant execute on function public.show_profit_loss() to authenticated;
grant execute on function public.set_show_expense(uuid, text, numeric) to authenticated;

notify pgrst, 'reload schema';
