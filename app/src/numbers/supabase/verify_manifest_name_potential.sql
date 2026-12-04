-- Name-based Potential commission for verified manifest bookings.
-- The script rolls back. Do not run it against the hosted database.

begin;

insert into auth.users (id)
values
  ('55555555-5555-4555-8555-555555555555'),
  ('11111111-1111-4111-8111-111111111111'),
  ('66666666-6666-4666-8666-666666666666');

insert into public.employees (employee_id)
values ('NAME-ADMIN'), ('NAME-ADA'), ('NAME-SUPPORT');

insert into public.employee_private (employee_id, auth_user_id, given_name, family_name)
select employee.id, people.auth_id, people.given_name, people.family_name
from (
  values
    ('NAME-ADMIN', '55555555-5555-4555-8555-555555555555'::uuid, 'Casey', 'Admin'),
    ('NAME-ADA', '11111111-1111-4111-8111-111111111111'::uuid, 'Ada', 'Lane'),
    ('NAME-SUPPORT', '66666666-6666-4666-8666-666666666666'::uuid, 'Sam', 'Support')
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
  quote record;
  manifest_count integer;
  saved_id uuid;
begin
  select count(*) into employee_count from public.employees;

  if has_function_privilege(
    'authenticated',
    'public.set_manifest_pay_inputs(text, bigint, text, text, text, text, numeric, integer, integer, boolean, boolean, boolean)',
    'execute'
  )
  or has_function_privilege(
    'anon',
    'public.set_manifest_pay_inputs(text, bigint, text, text, text, text, numeric, integer, integer, boolean, boolean, boolean)',
    'execute'
  ) then
    raise exception 'Browser roles can execute set_manifest_pay_inputs';
  end if;

  perform set_config('request.jwt.claim.role', '', true);

  begin
    perform public.set_manifest_pay_inputs(
      '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
      388144267,
      'FL 11/18-11/19',
      'FL-100',
      'Taylor',
      'NQ',
      1.00,
      0,
      1,
      false,
      false,
      false
    );
    raise exception 'Missing claims stored manifest pay inputs';
  exception
    when insufficient_privilege then
      null;
  end;
  raise notice 'missing claims rejected';

  perform set_config('request.jwt.claims', '', true);
  begin
    perform public.set_manifest_pay_inputs(
      '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
      388144267,
      'FL 11/18-11/19',
      'FL-100',
      'Taylor',
      'NQ',
      1.00,
      0,
      1,
      false,
      false,
      false
    );
    raise exception 'Empty claims stored manifest pay inputs';
  exception
    when insufficient_privilege then
      null;
  end;
  raise notice 'empty claims rejected';

  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  begin
    perform public.set_manifest_pay_inputs(
      '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
      388144267,
      'FL 11/18-11/19',
      'FL-100',
      'Taylor',
      'NQ',
      1.00,
      0,
      1,
      false,
      false,
      false
    );
    raise exception 'authenticated claims stored manifest pay inputs';
  exception
    when insufficient_privilege then
      null;
  end;
  raise notice 'authenticated claims rejected';

  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  begin
    perform public.set_manifest_pay_inputs(
      '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
      388144267,
      'FL 11/18-11/19',
      'FL-100',
      'Taylor',
      'NQ',
      1.00,
      0,
      1,
      false,
      false,
      false
    );
    raise exception 'anon claims stored manifest pay inputs';
  exception
    when insufficient_privilege then
      null;
  end;
  raise notice 'anon claims rejected';

  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role authenticated;
  begin
    perform public.set_manifest_pay_inputs(
      '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
      388144267,
      'FL 11/18-11/19',
      'FL-100',
      'Taylor',
      'NQ',
      1.00,
      0,
      1,
      false,
      false,
      false
    );
    raise exception 'Browser execution stored manifest pay inputs';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;
  raise notice 'browser execute revoked';

  if (select count(*) from public.manifest_pay_deals) <> 0 then
    raise exception 'A rejected claim stored a manifest row';
  end if;
  if pg_catalog.current_setting('request.jwt.claim.role', true) is distinct from '' then
    raise exception 'The role test populated request.jwt.claim.role';
  end if;

  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  begin
    perform public.set_manifest_pay_inputs(
      'phone-test-spreadsheet',
      900001,
      'Phone Test Show',
      'PHONE-VISIBLE',
      'Phone Test Rep',
      'YES',
      1200.00,
      0,
      1,
      false,
      false,
      false
    );
    raise exception 'A phone-test show was stored as a manifest deal';
  exception
    when insufficient_privilege then
      null;
  end;

  select saved.manifest_id
  into saved_id
  from public.set_manifest_pay_inputs(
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
    false
  ) as saved;
  raise notice 'service_role claims stored';

  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  select quoted.*
  into quote
  from public.manifest_potential_review() as quoted
  where quoted.booking_id = 'FL-100';
  if quote.participant_names is distinct from array['Shane', 'Roger']::text[]
    or quote.share_cents is distinct from array[40000, 40000]::bigint[]
    or quote.commission_cents is distinct from 80000
    or quote.rate_basis_points is distinct from 1600
    or quote.week_start is distinct from date '2026-11-14'
    or quote.week_end is distinct from date '2026-11-20'
    or quote.approved is distinct from false
    or quote.approval_eligibility is distinct from 'not_eligible'
    or quote.linked_employee_ids is distinct from array['', '']::text[]
    or quote.paid_off_count is distinct from 0
    or quote.mortgaged_count is distinct from 1 then
    raise exception 'Shane and Roger did not split the Florida deal by name: %', quote;
  end if;

  reset role;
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
  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  select count(*) into manifest_count from public.manifest_potential_review();
  if manifest_count is distinct from 1 then
    raise exception 'Saving again duplicated the manifest deal';
  end if;
  reset role;

  if (select count(*) from public.employees) is distinct from employee_count then
    raise exception 'A salesman name created an employee';
  end if;

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  if exists (select 1 from public.my_potential_commission()) then
    raise exception 'An unlinked salesman name granted account access';
  end if;
  reset role;

  insert into public.employee_source_names (source_name, employee_id)
  select 'Shane', employee.id
  from public.employees as employee
  where employee.employee_id = 'NAME-ADA';

  perform set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  set local role authenticated;
  if exists (select 1 from public.my_potential_commission()) then
    raise exception 'Linking Shane returned Potential pay to the mapped login';
  end if;
  reset role;

  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.set_manifest_pay_inputs(
    '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
    388144267,
    'FL 11/18-11/19',
    'FL-220',
    'Shane',
    'YES',
    2200.00,
    1,
    0,
    false,
    false,
    false
  );
  perform set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
  select quoted.linked_employee_ids, quoted.share_cents, quoted.commission_cents
  into quote
  from public.manifest_potential_review() as quoted
  where quoted.booking_id = 'FL-100';
  if quote.linked_employee_ids[1] is distinct from 'NAME-ADA'
    or quote.share_cents is distinct from array[40000, 40000]::bigint[] then
    raise exception 'Linking Shane changed the stored split: %', quote;
  end if;
  reset role;

  if (
    select coalesce(sum(quoted.share_cents[1]), 0)
    from public.manifest_potential_quote() as quoted
    where quoted.week_start = date '2026-11-14'
      and quoted.participant_names[1] = 'Shane'
      and quoted.share_cents is not null
  ) is distinct from 52000 then
    raise exception 'Shane''s Saturday–Friday total did not add both bookings';
  end if;
end;
$$;

rollback;
