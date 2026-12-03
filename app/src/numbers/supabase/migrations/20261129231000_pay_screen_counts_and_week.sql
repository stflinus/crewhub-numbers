-- Deed counts, verified show weeks, and the pay-screen quote.
-- Potential commission uses the show's Saturday–Friday week in America/Chicago.
-- A missing or ambiguous verified show date stays unassigned.
-- This replaces the hosted pay-input function. It does not approve pay.
-- Run this whole script once. It commits on success.

begin;

create function public.chicago_civil_date(show_day date)
returns date
language sql
immutable
set search_path = ''
as $$
  select ((show_day::timestamp at time zone 'America/Chicago') at time zone 'America/Chicago')::date;
$$;

create function public.chicago_civil_date(moment timestamptz)
returns date
language sql
immutable
set search_path = ''
as $$
  select (moment at time zone 'America/Chicago')::date;
$$;

create function public.commission_show_week(show_start date, show_end date)
returns table (
  week_start date,
  week_end date
)
language plpgsql
immutable
set search_path = ''
as $$
#variable_conflict use_column
declare
  start_day date;
  end_day date;
  start_week date;
  end_week date;
begin
  if show_start is null or show_end is null or show_start > show_end then
    return query select null::date, null::date;
    return;
  end if;

  start_day := public.chicago_civil_date(show_start);
  end_day := public.chicago_civil_date(show_end);
  start_week := start_day - ((pg_catalog.date_part('dow', start_day)::integer + 1) % 7);
  end_week := end_day - ((pg_catalog.date_part('dow', end_day)::integer + 1) % 7);
  if start_week is distinct from end_week then
    return query select null::date, null::date;
    return;
  end if;

  return query select start_week, (start_week + 6);
end;
$$;

create function public.verified_show_dates(
  spreadsheet_id text,
  sheet_id bigint,
  show_name text
)
returns table (
  show_start date,
  show_end date
)
language sql
immutable
set search_path = ''
as $$
  select dates.show_start, dates.show_end
  from (
    values
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk'::text,
        388144267::bigint,
        'FL 11/18-11/19'::text,
        date '2026-11-18',
        date '2026-11-19'
      ),
      (
        '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        545821852,
        'TX 11/11-11/12',
        date '2026-11-11',
        date '2026-11-12'
      )
  ) as dates (spreadsheet_id, sheet_id, show_name, show_start, show_end)
  where dates.spreadsheet_id = verified_show_dates.spreadsheet_id
    and dates.sheet_id = verified_show_dates.sheet_id
    and dates.show_name = verified_show_dates.show_name;
$$;

comment on function public.commission_show_week(date, date) is
  'Saturday–Friday week containing both verified show dates in America/Chicago. A missing date or a show that crosses Friday returns no week.';

comment on function public.verified_show_dates(text, bigint, text) is
  'Dates for one verified manifest show. Spreadsheet, sheet, and title must all match.';

revoke all on function public.chicago_civil_date(date) from public, anon, authenticated;
revoke all on function public.chicago_civil_date(timestamptz) from public, anon, authenticated;
revoke all on function public.commission_show_week(date, date) from public, anon, authenticated;
revoke all on function public.verified_show_dates(text, bigint, text) from public, anon, authenticated;

drop function public.set_deal_pay_inputs(uuid, text[], boolean, boolean, boolean);
drop function public.deal_commission_breakdown();
drop function public.my_potential_commission();
drop function public.deal_commission_review();

create function public.set_deal_pay_inputs(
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
  'Admin stores paid-off and mortgaged deed counts, the two payment bonuses, and rescission clearance. Does not change office status or approve pay.';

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
      false,
      stored_paid_off,
      stored_mortgaged,
      assigned_start,
      assigned_end;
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
      false,
      rec.week_start,
      rec.week_end;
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

revoke all on function public.set_deal_pay_inputs(uuid, integer, integer, boolean, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.set_deal_pay_inputs(uuid, integer, integer, boolean, boolean, boolean)
  to authenticated;

revoke all on function public.deal_commission_breakdown() from public, anon, authenticated;

revoke all on function public.my_potential_commission() from public, anon, authenticated;
grant execute on function public.my_potential_commission() to authenticated;

revoke all on function public.deal_commission_review() from public, anon, authenticated;
grant execute on function public.deal_commission_review() to authenticated;

commit;
