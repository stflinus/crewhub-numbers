-- A stored deal with any unresolved salesman has no commission quote.
-- A mapped rep does not receive the unmapped rep's share.
-- Name-based previews still split across every valid salesman token.
-- Run this after 20261130110000_verified_manifest_written_deals.sql.
-- Run this whole script once. It commits on success.

begin;

create or replace function public.deal_commission_breakdown()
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
  approved boolean,
  paid_off_count integer,
  mortgaged_count integer,
  week_start date,
  week_end date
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
      false,
      stored_paid_off,
      stored_mortgaged,
      assigned_start,
      assigned_end;
  end loop;
end;
$$;

comment on function public.deal_commission_breakdown() is
  'Quotes every written deal from stored inputs. An unresolved salesman makes the quote unavailable. Clients cannot call it.';

commit;
