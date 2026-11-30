-- Potential commission for a verified manifest deal, split by trimmed salesman name.
-- Inputs are stored by spreadsheet, sheet, and booking. A later employee link reads the same row.
-- A name does not create a login and does not approve pay.
-- Run this after 20261129233000_block_unmapped_pay_inputs.sql.
-- Run this whole script once. It commits on success.

begin;

create table public.manifest_pay_deals (
  id uuid primary key default gen_random_uuid(),
  spreadsheet_id text not null,
  sheet_id bigint not null,
  booking_id text not null,
  show_name text not null,
  salesman_text text not null,
  show_code text not null,
  sale_price numeric(12, 2) not null,
  credit_card_preauthorization boolean,
  check_overnighted_before_friday boolean,
  rescission_cleared boolean,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint manifest_pay_deals_identity unique (spreadsheet_id, sheet_id, booking_id),
  constraint manifest_pay_deals_booking_trimmed check (
    booking_id = btrim(booking_id) and char_length(booking_id) > 0
  ),
  constraint manifest_pay_deals_show_code check (show_code in ('YES', 'POP', 'NQ')),
  constraint manifest_pay_deals_sale_positive check (sale_price > 0)
);

comment on table public.manifest_pay_deals is
  'One verified manifest booking and the admin-entered pay inputs. The salesman text is not an account.';

create table public.manifest_pay_deeds (
  manifest_pay_deal_id uuid not null references public.manifest_pay_deals (id) on delete cascade,
  position integer not null,
  condition text not null,
  primary key (manifest_pay_deal_id, position),
  constraint manifest_pay_deeds_position_positive check (position >= 1),
  constraint manifest_pay_deeds_condition_known check (condition in ('loan', 'paid_off'))
);

comment on table public.manifest_pay_deeds is
  'Deed counts for one manifest booking. loan is a mortgaged deed. An empty list is not zero PAC.';

alter table public.manifest_pay_deals enable row level security;
alter table public.manifest_pay_deeds enable row level security;
alter table public.manifest_pay_deals force row level security;
alter table public.manifest_pay_deeds force row level security;
revoke all on table public.manifest_pay_deals from public, anon, authenticated;
revoke all on table public.manifest_pay_deeds from public, anon, authenticated;

create function public.set_manifest_pay_inputs(
  spreadsheet_id text,
  sheet_id bigint,
  show_name text,
  booking_id text,
  salesman_text text,
  show_code text,
  sale_price numeric,
  paid_off_count integer,
  mortgaged_count integer,
  credit_card_preauthorization boolean,
  check_overnighted_before_friday boolean,
  rescission_cleared boolean
)
returns table (
  manifest_id uuid
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  saved_id uuid;
  clean_booking text;
  clean_salesman text;
  deed_position integer := 0;
  repeat_index integer;
  verified_count integer;
  claims_text text;
  claims jsonb;
begin
  claims_text := pg_catalog.current_setting('request.jwt.claims', true);
  if claims_text is null or pg_catalog.btrim(claims_text) = '' then
    raise exception 'Pay inputs are stored from the manifest read'
      using errcode = '42501';
  end if;
  begin
    claims := claims_text::jsonb;
  exception
    when invalid_text_representation then
      raise exception 'Pay inputs are stored from the manifest read'
        using errcode = '42501';
  end;
  if pg_catalog.jsonb_typeof(claims) is distinct from 'object'
    or claims->>'role' is distinct from 'service_role' then
    raise exception 'Pay inputs are stored from the manifest read'
      using errcode = '42501';
  end if;

  clean_booking := btrim(coalesce(booking_id, ''));
  clean_salesman := btrim(coalesce(salesman_text, ''));
  if clean_booking = '' or show_code is null or show_code not in ('YES', 'POP', 'NQ') then
    raise exception 'A verified manifest deal requires a booking and a YES, POP, or NQ category'
      using errcode = '22023';
  end if;
  if sale_price is null or sale_price <= 0 or pg_catalog.scale(sale_price) > 2 then
    raise exception 'A manifest sale price must be a positive amount'
      using errcode = '22023';
  end if;
  if paid_off_count is null or mortgaged_count is null or paid_off_count < 0 or mortgaged_count < 0 then
    raise exception 'A deed count must be zero or greater'
      using errcode = '22023';
  end if;

  select count(*)::integer
  into verified_count
  from public.verified_show_dates(spreadsheet_id, sheet_id, show_name) as dates;
  if verified_count is distinct from 1 then
    raise exception 'Pay records are limited to the verified manifest shows'
      using errcode = '42501';
  end if;

  insert into public.manifest_pay_deals (
    spreadsheet_id,
    sheet_id,
    booking_id,
    show_name,
    salesman_text,
    show_code,
    sale_price,
    credit_card_preauthorization,
    check_overnighted_before_friday,
    rescission_cleared
  )
  values (
    spreadsheet_id,
    sheet_id,
    clean_booking,
    show_name,
    clean_salesman,
    show_code,
    sale_price,
    credit_card_preauthorization,
    check_overnighted_before_friday,
    rescission_cleared
  )
  on conflict (spreadsheet_id, sheet_id, booking_id) do update
  set show_name = excluded.show_name,
      salesman_text = excluded.salesman_text,
      show_code = excluded.show_code,
      sale_price = excluded.sale_price,
      credit_card_preauthorization = excluded.credit_card_preauthorization,
      check_overnighted_before_friday = excluded.check_overnighted_before_friday,
      rescission_cleared = excluded.rescission_cleared,
      updated_at = pg_catalog.now()
  returning id into saved_id;

  delete from public.manifest_pay_deeds as stored
  where stored.manifest_pay_deal_id = saved_id;

  for repeat_index in 1..paid_off_count loop
    deed_position := deed_position + 1;
    insert into public.manifest_pay_deeds (manifest_pay_deal_id, position, condition)
    values (saved_id, deed_position, 'paid_off');
  end loop;
  for repeat_index in 1..mortgaged_count loop
    deed_position := deed_position + 1;
    insert into public.manifest_pay_deeds (manifest_pay_deal_id, position, condition)
    values (saved_id, deed_position, 'loan');
  end loop;

  return query select saved_id;
end;
$$;

comment on function public.set_manifest_pay_inputs(text, bigint, text, text, text, text, numeric, integer, integer, boolean, boolean, boolean) is
  'Stores deed counts and payment flags after the read-only manifest connection has read the booking. Sale amount, category, and salesman names are arguments from that read, not from a browser. This does not approve pay.';

create function public.manifest_potential_quote()
returns table (
  manifest_id uuid,
  spreadsheet_id text,
  sheet_id bigint,
  booking_id text,
  show_name text,
  show_code text,
  sale_price text,
  salesman_text text,
  participant_names text[],
  share_cents bigint[],
  linked_employee_ids text[],
  linked_employee_uuids uuid[],
  paid_off_count integer,
  mortgaged_count integer,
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
  week_start date,
  week_end date,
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
  saved record;
  names text[];
  name_text text;
  deeds text[];
  deed text;
  pac bigint;
  reps integer;
  name_problem text;
  calc record;
  shown_net bigint;
  links text[];
  link_ids uuid[];
  assigned_start date;
  assigned_end date;
  verified_count integer;
  show_start date;
  show_end date;
  every_linked boolean;
  office_paid boolean;
begin
  for saved in
    select deal.*
    from public.manifest_pay_deals as deal
    order by deal.show_name, deal.booking_id, deal.id
  loop
    select pg_catalog.array_agg(token.source_name order by token.token_position)
    into names
    from public.salesman_tokens(saved.salesman_text) as token;

    name_problem := null;
    reps := coalesce(pg_catalog.cardinality(names), 0);
    if reps = 0 then
      name_problem := 'missing_names';
    elsif exists (select 1 from pg_catalog.unnest(names) as token(name) where token.name = '') then
      name_problem := 'invalid_names';
    elsif reps > 4 then
      name_problem := 'invalid_names';
    elsif (
      select count(*)
      from (
        select token.name
        from pg_catalog.unnest(names) as token(name)
        group by token.name
        having count(*) > 1
      ) as repeated
    ) > 0 then
      name_problem := 'invalid_names';
    end if;

    select pg_catalog.array_agg(stored.condition order by stored.position)
    into deeds
    from public.manifest_pay_deeds as stored
    where stored.manifest_pay_deal_id = saved.id;

    pac := null;
    if deeds is not null then
      pac := 0;
      foreach deed in array deeds loop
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

    links := '{}'::text[];
    link_ids := '{}'::uuid[];
    if names is not null then
      foreach name_text in array names loop
        if name_problem is null and (
          select count(*)
          from public.employee_source_names as mapping
          where mapping.source_name = name_text
        ) = 1 then
          links := pg_catalog.array_append(links, coalesce((
            select employee.employee_id
            from public.employee_source_names as mapping
            join public.employees as employee on employee.id = mapping.employee_id
            where mapping.source_name = name_text
          ), ''));
          link_ids := pg_catalog.array_append(link_ids, (
            select mapping.employee_id
            from public.employee_source_names as mapping
            where mapping.source_name = name_text
          ));
        else
          links := pg_catalog.array_append(links, '');
          link_ids := pg_catalog.array_append(link_ids, null);
        end if;
      end loop;
    end if;

    calc := null;
    shown_net := null;
    if name_problem is null then
      select *
      into calc
      from public.calculate_commission(
        saved.sale_price,
        deeds,
        saved.show_code = 'POP',
        saved.credit_card_preauthorization,
        saved.check_overnighted_before_friday,
        reps,
        false
      );
      shown_net := calc.net_cents;
      if calc.unavailable_reason = 'non_positive_net' and pac is not null then
        shown_net := (saved.sale_price * 100)::bigint - pac;
      end if;
    end if;

    verified_count := 0;
    show_start := null;
    show_end := null;
    select count(*)::integer, min(dates.show_start), min(dates.show_end)
    into verified_count, show_start, show_end
    from public.verified_show_dates(saved.spreadsheet_id, saved.sheet_id, saved.show_name) as dates;
    if verified_count is distinct from 1 then
      show_start := null;
      show_end := null;
    end if;
    select assigned_week.week_start, assigned_week.week_end
    into assigned_start, assigned_end
    from public.commission_show_week(show_start, show_end) as assigned_week;

    every_linked := name_problem is null
      and link_ids is not null
      and pg_catalog.cardinality(link_ids) = reps
      and not exists (select 1 from pg_catalog.unnest(link_ids) as linked(employee_id) where linked.employee_id is null);
    office_paid := exists (
      select 1
      from public.deals as deal
      join public.tours as tour on tour.id = deal.tour_id
      where tour.source_spreadsheet_id = saved.spreadsheet_id
        and tour.source_sheet_id = saved.sheet_id
        and tour.booking_id = saved.booking_id
        and deal.confirmed_status = 'paid_in_full'::public.deal_status
    );

    return query
    select
      saved.id,
      saved.spreadsheet_id,
      saved.sheet_id,
      saved.booking_id,
      saved.show_name,
      saved.show_code,
      btrim(pg_catalog.to_char(saved.sale_price, '999999990.00')),
      saved.salesman_text,
      coalesce(names, '{}'::text[]),
      case when name_problem is null then calc.share_cents else null::bigint[] end,
      coalesce(links, '{}'::text[]),
      coalesce(link_ids, '{}'::uuid[]),
      (
        select count(*)::integer
        from public.manifest_pay_deeds as stored
        where stored.manifest_pay_deal_id = saved.id
          and stored.condition = 'paid_off'
      ),
      (
        select count(*)::integer
        from public.manifest_pay_deeds as stored
        where stored.manifest_pay_deal_id = saved.id
          and stored.condition = 'loan'
      ),
      saved.credit_card_preauthorization,
      saved.check_overnighted_before_friday,
      saved.rescission_cleared,
      case when name_problem is null then calc.availability else 'unavailable' end,
      case
        when name_problem is not null then name_problem
        else calc.unavailable_reason
      end,
      case
        when name_problem = 'missing_names' then 'Salesman names are not entered.'
        when name_problem is not null then 'Commission is unavailable.'
        when calc.availability = 'available' then ''
        when calc.unavailable_reason = 'missing_deeds' then 'Deed details are not entered.'
        when calc.unavailable_reason = 'missing_card_preauthorization' then 'Credit-card preauthorization is not entered.'
        when calc.unavailable_reason = 'missing_check_rule' then 'Check eligibility is not entered.'
        else 'Commission is unavailable.'
      end,
      pac,
      shown_net,
      case when name_problem is null then calc.rate_basis_points else null::integer end,
      case when name_problem is null then calc.commission_cents else null::bigint end,
      assigned_start,
      assigned_end,
      case
        when name_problem is null
          and calc.availability = 'available'
          and saved.rescission_cleared is true
          and every_linked
          and office_paid
          then 'eligible'
        else 'not_eligible'
      end,
      false;
  end loop;
end;
$$;

comment on function public.manifest_potential_quote() is
  'Quotes stored manifest bookings by trimmed salesman name. Clients cannot call it.';

create function public.manifest_potential_review()
returns table (
  manifest_id uuid,
  spreadsheet_id text,
  sheet_id bigint,
  booking_id text,
  show_name text,
  show_code text,
  sale_price text,
  salesman_text text,
  participant_names text[],
  share_cents bigint[],
  linked_employee_ids text[],
  paid_off_count integer,
  mortgaged_count integer,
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
  week_start date,
  week_end date,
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
  select
    quoted.manifest_id,
    quoted.spreadsheet_id,
    quoted.sheet_id,
    quoted.booking_id,
    quoted.show_name,
    quoted.show_code,
    quoted.sale_price,
    quoted.salesman_text,
    quoted.participant_names,
    quoted.share_cents,
    quoted.linked_employee_ids,
    quoted.paid_off_count,
    quoted.mortgaged_count,
    quoted.credit_card_preauthorization,
    quoted.check_overnighted_before_friday,
    quoted.rescission_cleared,
    quoted.availability,
    quoted.unavailable_reason,
    quoted.explanation,
    quoted.pac_cents,
    quoted.net_cents,
    quoted.rate_basis_points,
    quoted.commission_cents,
    quoted.week_start,
    quoted.week_end,
    quoted.approval_eligibility,
    quoted.approved
  from public.manifest_potential_quote() as quoted;
end;
$$;

comment on function public.manifest_potential_review() is
  'Admin preview of name-based Potential commission for stored manifest bookings. Approved pay stays no.';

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
declare
  caller uuid;
  rec record;
  manifest_rec record;
  share_index integer;
  name_index integer;
  own_share bigint;
  name_matched boolean;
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
    if exists (
      select 1
      from public.deals as deal
      join public.tours as tour on tour.id = deal.tour_id
      join public.manifest_pay_deals as saved
        on saved.spreadsheet_id = tour.source_spreadsheet_id
       and saved.sheet_id = tour.source_sheet_id
       and saved.booking_id = tour.booking_id
      where deal.id = rec.deal_id
    ) then
      continue;
    end if;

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

  for manifest_rec in
    select quoted.*
    from public.manifest_potential_quote() as quoted
    order by quoted.show_name, quoted.booking_id, quoted.manifest_id
  loop
    name_matched := false;
    own_share := 0;
    if manifest_rec.linked_employee_uuids is not null then
      for name_index in 1..pg_catalog.cardinality(manifest_rec.linked_employee_uuids) loop
        if manifest_rec.linked_employee_uuids[name_index] = caller then
          name_matched := true;
          if manifest_rec.share_cents is null then
            own_share := null;
          elsif own_share is not null then
            own_share := own_share + coalesce(manifest_rec.share_cents[name_index], 0);
          end if;
        end if;
      end loop;
    end if;

    if not name_matched then
      continue;
    end if;

    return query
    select
      manifest_rec.manifest_id,
      manifest_rec.booking_id,
      manifest_rec.show_name,
      manifest_rec.sale_price,
      'Potential'::text,
      own_share,
      manifest_rec.unavailable_reason,
      manifest_rec.explanation,
      manifest_rec.approval_eligibility,
      false,
      manifest_rec.week_start,
      manifest_rec.week_end;
  end loop;
end;
$$;

revoke all on function public.set_manifest_pay_inputs(text, bigint, text, text, text, text, numeric, integer, integer, boolean, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.set_manifest_pay_inputs(text, bigint, text, text, text, text, numeric, integer, integer, boolean, boolean, boolean)
  to service_role;

revoke all on function public.manifest_potential_quote() from public, anon, authenticated;

revoke all on function public.manifest_potential_review() from public, anon, authenticated;
grant execute on function public.manifest_potential_review() to authenticated;

revoke all on function public.my_potential_commission() from public, anon, authenticated;
grant execute on function public.my_potential_commission() to authenticated;

commit;
