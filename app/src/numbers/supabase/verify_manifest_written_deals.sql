-- Written deals imported from the verified manifest shows.
-- The script rolls back. Do not run it against the hosted database.

begin;

insert into auth.users (id)
values
  ('55555555-5555-4555-8555-555555555555'),
  ('11111111-1111-4111-8111-111111111111'),
  ('66666666-6666-4666-8666-666666666666');

insert into public.employees (employee_id)
values ('NAME-ADMIN'), ('NAME-ADA'), ('NAME-SUPPORT'), ('NAME-ROGER');

insert into public.employee_private (employee_id, auth_user_id, given_name, family_name)
select employee.id, people.auth_id, people.given_name, people.family_name
from (
  values
    ('NAME-ADMIN', '55555555-5555-4555-8555-555555555555'::uuid, 'Casey', 'Admin'),
    ('NAME-ADA', '11111111-1111-4111-8111-111111111111'::uuid, 'Ada', 'Lane'),
    ('NAME-SUPPORT', '66666666-6666-4666-8666-666666666666'::uuid, 'Sam', 'Support'),
    ('NAME-ROGER', null::uuid, 'Roger', 'Lane')
) as people(employee_id, auth_id, given_name, family_name)
join public.employees as employee on employee.employee_id = people.employee_id;

insert into public.employee_roles (employee_id, role)
select employee.id, people.role::public.employee_role
from (
  values
    ('NAME-ADMIN', 'admin'),
    ('NAME-ADA', 'rep'),
    ('NAME-SUPPORT', 'support')
) as people(employee_id, role)
join public.employees as employee on employee.employee_id = people.employee_id;

do $$
declare
  employee_count integer;
  stored_count integer;
  stored_cents bigint;
  deal_count integer;
  note_count integer;
  pay_count integer;
  names text;
  support_names text;
  support_ids text;
  status text;
  florida_deal uuid;
begin
  select count(*) into employee_count from public.employees;
  perform set_config('request.jwt.claim.role', '', true);

  if has_function_privilege('authenticated', 'public.import_verified_manifest_deals(jsonb)', 'execute') then
    raise exception 'Browser execution can import manifest deals';
  end if;

  begin
    perform public.import_verified_manifest_deals('{"shows":[]}'::jsonb);
    raise exception 'Missing claims imported manifest deals';
  exception
    when insufficient_privilege then
      null;
  end;
  raise notice 'missing claims rejected';

  set local role authenticated;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  begin
    perform public.import_verified_manifest_deals('{"shows":[]}'::jsonb);
    raise exception 'Browser execution imported manifest deals';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;
  raise notice 'browser execute revoked';

  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  begin
    perform public.import_verified_manifest_deals('{"shows":[]}'::jsonb);
    raise exception 'authenticated claims imported manifest deals';
  exception
    when insufficient_privilege then
      null;
  end;
  raise notice 'authenticated claims rejected';

  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  begin
    perform public.import_verified_manifest_deals(jsonb_build_object(
      'shows', jsonb_build_array(
        jsonb_build_object(
          'spreadsheetId', 'phone-test-spreadsheet',
          'sheetId', 900001,
          'tabTitle', 'Phone Test Show',
          'records', '[]'::jsonb
        ),
        jsonb_build_object(
          'spreadsheetId', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
          'sheetId', 545821852,
          'tabTitle', 'TX 11/11-11/12',
          'records', '[]'::jsonb
        )
      )
    ));
    raise exception 'A phone-test show was imported';
  exception
    when insufficient_privilege then
      null;
  end;

  begin
    perform public.import_verified_manifest_deals(jsonb_build_object(
      'shows', jsonb_build_array(
        jsonb_build_object(
          'spreadsheetId', 'fixture-spreadsheet',
          'sheetId', 501,
          'tabTitle', 'Other Show',
          'records', jsonb_build_array(
            jsonb_build_object(
              'bookingId', 'OTHER-100', 'sourceRow', '4', 'showCode', 'YES',
              'salesman', 'Pat Unknown', 'salePrice', '100.00'
            )
          )
        ),
        jsonb_build_object(
          'spreadsheetId', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
          'sheetId', 545821852,
          'tabTitle', 'TX 11/11-11/12',
          'records', '[]'::jsonb
        )
      )
    ));
    raise exception 'Another spreadsheet stored an unresolved name';
  exception
    when insufficient_privilege then
      null;
  end;

  begin
    perform public.import_verified_manifest_deals(jsonb_build_object(
      'shows', jsonb_build_array(
        jsonb_build_object(
          'spreadsheetId', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
          'sheetId', 1,
          'tabTitle', 'FL 11/18-11/19',
          'records', jsonb_build_array(
            jsonb_build_object(
              'bookingId', 'FL-WRONG', 'sourceRow', '4', 'showCode', 'YES',
              'salesman', 'Pat Unknown', 'salePrice', '100.00'
            )
          )
        ),
        jsonb_build_object(
          'spreadsheetId', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
          'sheetId', 545821852,
          'tabTitle', 'TX 11/11-11/12',
          'records', '[]'::jsonb
        )
      )
    ));
    raise exception 'Another sheet stored an unresolved name';
  exception
    when insufficient_privilege then
      null;
  end;
  raise notice 'other spreadsheets and sheets rejected';

  begin
    perform public.import_verified_manifest_deals(jsonb_build_object(
      'shows', jsonb_build_array(
        jsonb_build_object(
          'spreadsheetId', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
          'sheetId', 388144267,
          'tabTitle', 'FL 11/18-11/19',
          'records', jsonb_build_array(
            jsonb_build_object('bookingId', 'FL-100', 'sourceRow', '12', 'showCode', 'YES', 'salesman', 'Shane', 'salePrice', '10.00'),
            jsonb_build_object('bookingId', 'FL-100', 'sourceRow', '13', 'showCode', 'NQ', 'salesman', 'Taylor', 'salePrice', '1.00')
          )
        ),
        jsonb_build_object(
          'spreadsheetId', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
          'sheetId', 545821852,
          'tabTitle', 'TX 11/11-11/12',
          'records', '[]'::jsonb
        )
      )
    ));
    raise exception 'A duplicate booking was imported';
  exception
    when invalid_parameter_value then
      null;
  end;
  if (select count(*) from public.deals) <> 0 then
    raise exception 'A rejected import stored a deal';
  end if;

  select coalesce(sum(imported.deal_count), 0), coalesce(sum(imported.sale_cents), 0)
  into stored_count, stored_cents
  from public.import_verified_manifest_deals(jsonb_build_object(
    'shows', jsonb_build_array(
      jsonb_build_object(
        'spreadsheetId', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        'sheetId', 388144267,
        'tabTitle', 'FL 11/18-11/19',
        'records', jsonb_build_array(
          jsonb_build_object(
            'bookingId', 'FL-100', 'sourceRow', '12', 'showCode', 'YES',
            'salesman', 'Shane / Roger', 'salePrice', '6400.00',
            'firstName', 'Pat', 'lastName', 'Client'
          ),
          jsonb_build_object(
            'bookingId', 'FL-220', 'sourceRow', '13', 'showCode', 'YES',
            'salesman', 'Shane', 'salePrice', '2200.00'
          )
        )
      ),
      jsonb_build_object(
        'spreadsheetId', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        'sheetId', 545821852,
        'tabTitle', 'TX 11/11-11/12',
        'records', '[]'::jsonb
      )
    )
  )) as imported;
  if stored_count is distinct from 2 or stored_cents is distinct from 860000 then
    raise exception 'Imported totals did not match the manifest: % %', stored_count, stored_cents;
  end if;
  if (select count(*) from public.employees) is distinct from employee_count then
    raise exception 'An unmapped salesman created an employee';
  end if;
  if (select confirmed_status::text from public.deals limit 1) is distinct from 'canceled' then
    raise exception 'A new manifest deal did not start Canceled';
  end if;
  raise notice 'service_role import reconciled';

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  if exists (select 1 from public.my_deals()) then
    raise exception 'An unmapped salesman granted account access';
  end if;
  reset role;

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  set local role authenticated;
  select quoted.assignee_names, quoted.deal_id
  into names, florida_deal
  from public.all_deals() as quoted
  where quoted.booking_id = 'FL-100';
  if names is distinct from 'Shane, Roger' then
    raise exception 'Admin did not see the unmapped salesman names: %', names;
  end if;
  if (
    select quoted.assignee_list
    from public.all_deals() as quoted
    where quoted.booking_id = 'FL-100'
  ) is distinct from jsonb_build_array(
    jsonb_build_object('employee_id', '', 'source_name', 'Shane'),
    jsonb_build_object('employee_id', '', 'source_name', 'Roger')
  ) then
    raise exception 'Admin assignee list did not keep both manifest names';
  end if;
  perform public.set_deal_status(florida_deal, 'paid_in_full');
  perform public.add_deal_note(florida_deal, 'Office note');
  reset role;

  perform set_config('request.jwt.claim.sub', '66666666-6666-4666-8666-666666666666', true);
  set local role authenticated;
  select quoted.assignee_names, quoted.assignee_ids
  into support_names, support_ids
  from public.all_deals() as quoted
  where quoted.booking_id = 'FL-100';
  if support_names is not null or support_ids is distinct from '' then
    raise exception 'Support saw unmapped salesman names: % %', support_names, support_ids;
  end if;
  if exists (
    select 1
    from public.all_deals() as quoted
    where quoted.booking_id = 'FL-100'
      and (
        quoted.assignee_names is not null
        or quoted.assignee_ids <> ''
        or quoted.assignee_list <> '[]'::jsonb
        or pg_catalog.to_jsonb(quoted)::text like '%Shane%'
        or pg_catalog.to_jsonb(quoted)::text like '%Roger%'
      )
  ) then
    raise exception 'Support saw an unmapped salesman name on the deal';
  end if;
  reset role;
  raise notice 'support did not see unmapped salesman names';

  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.import_verified_manifest_deals(jsonb_build_object(
    'shows', jsonb_build_array(
      jsonb_build_object(
        'spreadsheetId', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        'sheetId', 388144267,
        'tabTitle', 'FL 11/18-11/19',
        'records', jsonb_build_array(
          jsonb_build_object(
            'bookingId', 'FL-100', 'sourceRow', '12', 'showCode', 'YES',
            'salesman', 'Shane / Roger', 'salePrice', '7000.00'
          ),
          jsonb_build_object(
            'bookingId', 'FL-220', 'sourceRow', '13', 'showCode', 'YES',
            'salesman', 'Shane', 'salePrice', '2200.00'
          )
        )
      ),
      jsonb_build_object(
        'spreadsheetId', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        'sheetId', 545821852,
        'tabTitle', 'TX 11/11-11/12',
        'records', '[]'::jsonb
      )
    )
  ));

  select count(*), min(deal.confirmed_status::text)
  into deal_count, status
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  where tour.booking_id = 'FL-100';
  select count(*) into note_count from public.deal_notes where deal_id = florida_deal;
  if deal_count is distinct from 1 or status is distinct from 'paid_in_full' or note_count is distinct from 1 then
    raise exception 'Repeat import changed status, notes, or identity: % % %', deal_count, status, note_count;
  end if;
  if (select sale_price from public.deals where id = florida_deal) is distinct from 7000.00 then
    raise exception 'Repeat import did not store the sheet sale amount';
  end if;

  insert into public.employee_source_names (source_name, employee_id)
  select people.source_name, employee.id
  from (
    values ('Shane', 'NAME-ADA'), ('Roger', 'NAME-ROGER')
  ) as people(source_name, employee_id)
  join public.employees as employee on employee.employee_id = people.employee_id;

  perform public.import_verified_manifest_deals(jsonb_build_object(
    'shows', jsonb_build_array(
      jsonb_build_object(
        'spreadsheetId', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        'sheetId', 388144267,
        'tabTitle', 'FL 11/18-11/19',
        'records', jsonb_build_array(
          jsonb_build_object(
            'bookingId', 'FL-100', 'sourceRow', '12', 'showCode', 'YES',
            'salesman', 'Shane / Roger', 'salePrice', '7000.00'
          ),
          jsonb_build_object(
            'bookingId', 'FL-220', 'sourceRow', '13', 'showCode', 'YES',
            'salesman', 'Shane', 'salePrice', '2200.00'
          )
        )
      ),
      jsonb_build_object(
        'spreadsheetId', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        'sheetId', 545821852,
        'tabTitle', 'TX 11/11-11/12',
        'records', '[]'::jsonb
      )
    )
  ));

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  set local role authenticated;
  perform public.set_deal_pay_inputs(florida_deal, 0, 1, false, false, false);
  reset role;

  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.import_verified_manifest_deals(jsonb_build_object(
    'shows', jsonb_build_array(
      jsonb_build_object(
        'spreadsheetId', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        'sheetId', 388144267,
        'tabTitle', 'FL 11/18-11/19',
        'records', jsonb_build_array(
          jsonb_build_object(
            'bookingId', 'FL-100', 'sourceRow', '12', 'showCode', 'YES',
            'salesman', 'Shane / Roger', 'salePrice', '7100.00'
          ),
          jsonb_build_object(
            'bookingId', 'FL-220', 'sourceRow', '13', 'showCode', 'YES',
            'salesman', 'Shane', 'salePrice', '2200.00'
          )
        )
      ),
      jsonb_build_object(
        'spreadsheetId', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        'sheetId', 545821852,
        'tabTitle', 'TX 11/11-11/12',
        'records', '[]'::jsonb
      )
    )
  ));

  select count(*) into pay_count from public.deal_pay_inputs where deal_id = florida_deal;
  select count(*) into note_count from public.deal_notes where deal_id = florida_deal;
  select confirmed_status::text
  into status
  from public.deals
  where id = florida_deal;
  if pay_count is distinct from 1 or note_count is distinct from 1 or status is distinct from 'paid_in_full' then
    raise exception 'Repeat import dropped pay inputs, notes, or status';
  end if;
  if (select sale_price from public.deals where id = florida_deal) is distinct from 7100.00 then
    raise exception 'The last sheet sale amount was not stored';
  end if;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  if (
    select count(*)
    from public.my_deals() as mine
    where mine.booking_id = 'FL-100'
  ) is distinct from 1 then
    raise exception 'A mapped salesman did not see the existing deal';
  end if;
  reset role;
  raise notice 'repeat import preserved status notes and pay inputs';
end;
$$;

do $$
declare
  other_show uuid;
begin
  insert into public.shows (name, source_spreadsheet_id, source_sheet_id)
  values ('Other Show', 'fixture-spreadsheet', 501)
  returning id into other_show;
  insert into public.tours (
    show_id, source_spreadsheet_id, source_sheet_id, booking_id, source_row, show_code, attended
  )
  values (other_show, 'fixture-spreadsheet', 501, 'OTHER-100', 4, 'YES', true);
  insert into public.tour_assignments (tour_id, position, source_name, resolution)
  select tour.id, 1, 'Pat Unknown', 'missing'
  from public.tours as tour
  where tour.booking_id = 'OTHER-100';
  set constraints all immediate;
  raise exception 'fixture-spreadsheet stored an unresolved attended name';
exception
  when check_violation then
    null;
end;
$$;

do $$
declare
  wrong_show uuid;
begin
  insert into public.shows (name, source_spreadsheet_id, source_sheet_id)
  values ('FL 11/18-11/19', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk', 1)
  returning id into wrong_show;
  insert into public.tours (
    show_id, source_spreadsheet_id, source_sheet_id, booking_id, source_row, show_code, attended
  )
  values (wrong_show, '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk', 1, 'FL-WRONG', 4, 'YES', true);
  insert into public.tour_assignments (tour_id, position, source_name, resolution)
  select tour.id, 1, 'Pat Unknown', 'missing'
  from public.tours as tour
  where tour.booking_id = 'FL-WRONG';
  set constraints all immediate;
  raise exception 'An unverified sheet stored an unresolved attended name';
exception
  when check_violation then
    null;
end;
$$;

do $$
declare
  partial_deal uuid;
  quote record;
begin
  delete from public.employee_source_names as mapping
  where mapping.source_name = 'Roger';

  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.import_verified_manifest_deals(jsonb_build_object(
    'shows', jsonb_build_array(
      jsonb_build_object(
        'spreadsheetId', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        'sheetId', 388144267,
        'tabTitle', 'FL 11/18-11/19',
        'records', jsonb_build_array(
          jsonb_build_object(
            'bookingId', 'FL-100', 'sourceRow', '12', 'showCode', 'YES',
            'salesman', 'Shane / Roger', 'salePrice', '6400.00'
          ),
          jsonb_build_object(
            'bookingId', 'FL-220', 'sourceRow', '13', 'showCode', 'YES',
            'salesman', 'Shane', 'salePrice', '2200.00'
          )
        )
      ),
      jsonb_build_object(
        'spreadsheetId', '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
        'sheetId', 545821852,
        'tabTitle', 'TX 11/11-11/12',
        'records', '[]'::jsonb
      )
    )
  ));

  select deal.id
  into partial_deal
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  where tour.booking_id = 'FL-100';

  insert into public.deal_pay_inputs (
    deal_id,
    credit_card_preauthorization,
    check_overnighted_before_friday,
    rescission_cleared
  )
  values (partial_deal, false, false, true)
  on conflict (deal_id) do update
  set credit_card_preauthorization = false,
      check_overnighted_before_friday = false,
      rescission_cleared = true;
  delete from public.deal_deeds where deal_id = partial_deal;
  insert into public.deal_deeds (deal_id, position, condition)
  values (partial_deal, 1, 'loan');

  select quoted.availability, quoted.unavailable_reason, quoted.share_cents, quoted.commission_cents, quoted.approval_eligibility
  into quote
  from public.deal_commission_breakdown() as quoted
  where quoted.deal_id = partial_deal;
  if quote.availability is distinct from 'unavailable'
    or quote.unavailable_reason is distinct from 'unresolved_names'
    or quote.share_cents is not null
    or quote.commission_cents is not null
    or quote.approval_eligibility is distinct from 'not_eligible' then
    raise exception 'Stored quote paid Shane for Roger before the name preview: %', quote;
  end if;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  if exists (select 1 from public.my_potential_commission()) then
    raise exception 'Shane retrieved Potential pay before the name preview';
  end if;
  reset role;
  raise notice 'partial mapping stored quote unavailable';

  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.set_manifest_pay_inputs(
    '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
    388144267,
    'FL 11/18-11/19',
    'FL-100',
    'Shane / Roger',
    'YES',
    6400.00,
    0,
    1,
    false,
    false,
    true
  );

  select quoted.participant_names, quoted.share_cents, quoted.linked_employee_ids, quoted.commission_cents, quoted.approval_eligibility
  into quote
  from public.manifest_potential_quote() as quoted
  where quoted.booking_id = 'FL-100';
  if quote.participant_names is distinct from array['Shane', 'Roger']::text[]
    or quote.share_cents is distinct from array[40000, 40000]::bigint[]
    or quote.linked_employee_ids[1] is distinct from 'NAME-ADA'
    or quote.linked_employee_ids[2] is distinct from ''
    or quote.commission_cents is distinct from 80000
    or quote.approval_eligibility is distinct from 'not_eligible' then
    raise exception 'Name preview did not keep Roger''s half: %', quote;
  end if;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  if exists (select 1 from public.my_potential_commission()) then
    raise exception 'Shane retrieved Roger''s Potential share after the name preview';
  end if;
  reset role;
  raise notice 'partial mapping name preview split';
end;
$$;

rollback;
