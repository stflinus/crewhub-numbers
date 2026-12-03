-- Expense reimbursement form fields on the existing weekly expense records.
-- Contractor identity stays the signed-in employee. A receipt is attached only
-- when a file is stored. Company-paid and personal lines, the no-expenses
-- declaration, private receipts, and both approval steps stay in place.

alter table public.expense_submissions
  add column report_date date,
  add column location text,
  add column signature text,
  add column signed_on date;

alter table public.expense_submissions
  add constraint expense_submissions_location check (
    location is null or char_length(location) between 1 and 120
  ),
  add constraint expense_submissions_signature check (
    signature is null or char_length(signature) between 1 and 120
  );

alter table public.expense_lines
  add column spent_on date,
  add column item text;

alter table public.expense_lines
  add constraint expense_lines_item check (
    item is null or char_length(item) between 1 and 80
  );

create or replace function public.expense_submission_payload(v_row public.expense_submissions, v_read_receipt boolean)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select pg_catalog.jsonb_build_object(
    'submissionId', v_row.id,
    'weekStart', v_row.week_start,
    'weekEnd', v_row.week_end,
    'declaration', v_row.declaration,
    'status', v_row.status,
    'submittedAt', v_row.submitted_at,
    'employeeId', v_row.employee_id,
    'employeeCode', (select employee.employee_id from public.employees as employee where employee.id = v_row.employee_id),
    'contractorName', coalesce(
      (select person.full_name from public.people as person where person.id = v_row.employee_id),
      (select employee.employee_id from public.employees as employee where employee.id = v_row.employee_id)
    ),
    'reportDate', v_row.report_date,
    'location', v_row.location,
    'signature', v_row.signature,
    'signedOn', v_row.signed_on,
    'lines', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'lineId', line.id,
          'payer', line.payer,
          'amount', pg_catalog.to_char(line.amount, 'FM9999999990.00'),
          'details', line.details,
          'spentOn', line.spent_on,
          'item', line.item,
          'showId', line.show_id,
          'showName', show.name,
          'projectName', line.project_name,
          'receipts', coalesce((
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'receiptId', receipt.id,
                'fileName', receipt.file_name,
                'storagePath', case when v_read_receipt then receipt.storage_path else null end
              )
              order by receipt.created_at, receipt.id
            )
            from public.expense_receipts as receipt
            where receipt.line_id = line.id
          ), '[]'::jsonb)
        )
        order by line.created_at, line.id
      )
      from public.expense_lines as line
      left join public.shows as show on show.id = line.show_id
      where line.submission_id = v_row.id
    ), '[]'::jsonb),
    'events', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'eventId', event.id,
          'action', event.action,
          'createdAt', event.created_at,
          'actorCode', (select employee.employee_id from public.employees as employee where employee.id = event.actor_employee_id)
        )
        order by event.created_at, event.id
      )
      from public.expense_events as event
      where event.submission_id = v_row.id
    ), '[]'::jsonb)
  )
$$;

create or replace function public.expense_place_lines(target_id uuid, v_location text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_place text := nullif(pg_catalog.btrim(coalesce(v_location, '')), '');
  v_show uuid;
  v_matches integer;
begin
  if v_place is null then
    if exists (select 1 from public.expense_lines where submission_id = target_id) then
      raise exception 'enter a location before recording expenses' using errcode = '22023';
    end if;
    update public.expense_submissions set location = null where id = target_id;
    return;
  end if;
  if char_length(v_place) > 120 then
    raise exception 'location is not valid' using errcode = '22023';
  end if;
  select count(*) into v_matches
  from public.shows as show
  where show.name = v_place;
  if v_matches = 1 then
    select show.id into v_show from public.shows as show where show.name = v_place;
  end if;
  update public.expense_submissions set location = v_place where id = target_id;
  if v_matches = 1 then
    update public.expense_lines
    set show_id = v_show, project_name = null
    where submission_id = target_id;
  else
    update public.expense_lines
    set show_id = null, project_name = v_place
    where submission_id = target_id;
  end if;
end;
$$;

drop function public.save_expense_draft(date, text);

create function public.save_expense_draft(
  week_start date,
  declaration text,
  report_date date,
  location text,
  signature text,
  signed_on date
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_me uuid := public.expense_caller();
  v_current date;
  v_end date;
  v_today date := public.chicago_civil_date(pg_catalog.clock_timestamp());
  v_signature text := nullif(pg_catalog.btrim(coalesce(signature, '')), '');
  v_row public.expense_submissions%rowtype;
begin
  if v_me is null or not public.app_can('expense.own') then
    raise exception 'expense submission is closed' using errcode = '42501';
  end if;
  if declaration not in ('lines', 'none') or week_start is null then
    raise exception 'expense week is not valid' using errcode = '22023';
  end if;
  if v_signature is not null and char_length(v_signature) > 120 then
    raise exception 'signature is not valid' using errcode = '22023';
  end if;
  if report_date is not null and report_date > v_today then
    raise exception 'the report date cannot be in the future' using errcode = '22023';
  end if;
  if signed_on is not null and signed_on > v_today then
    raise exception 'the signature date cannot be in the future' using errcode = '22023';
  end if;
  select assigned.week_start, assigned.week_end into v_current, v_end
  from public.expense_reporting_week(week_start) as assigned;
  if v_current is distinct from week_start then
    raise exception 'expense week must start on Saturday' using errcode = '22023';
  end if;
  if week_start > (select assigned.week_start from public.expense_reporting_week(null::date) as assigned) then
    raise exception 'a future expense week is not open' using errcode = '22023';
  end if;
  select * into v_row
  from public.expense_submissions as submission
  where submission.employee_id = v_me and submission.week_start = week_start;
  if v_row.id is not null and v_row.status <> 'draft' then
    raise exception 'a submitted expense cannot be changed here' using errcode = '42501';
  end if;
  if v_row.id is null then
    insert into public.expense_submissions (
      employee_id, week_start, week_end, declaration, report_date, signature, signed_on
    )
    values (v_me, week_start, v_end, declaration, report_date, v_signature, signed_on)
    returning * into v_row;
  else
    update public.expense_submissions as submission
    set declaration = save_expense_draft.declaration,
        report_date = save_expense_draft.report_date,
        signature = v_signature,
        signed_on = save_expense_draft.signed_on
    where submission.id = v_row.id
    returning * into v_row;
  end if;
  if declaration = 'none' then
    delete from public.expense_lines where submission_id = v_row.id;
  end if;
  perform public.expense_place_lines(v_row.id, location);
  return public.expense_authorized_json(v_row.id);
end;
$$;

drop function public.add_expense_line(uuid, text, numeric, text, uuid, text);

create function public.add_expense_line(
  target_submission uuid,
  payer text,
  amount numeric,
  details text,
  spent_on date,
  item text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_row public.expense_submissions%rowtype;
  v_details text := pg_catalog.btrim(coalesce(details, ''));
  v_item text := pg_catalog.btrim(coalesce(item, ''));
  v_show uuid;
  v_matches integer;
begin
  v_row := public.expense_require_own_draft(target_submission);
  if v_row.declaration <> 'lines' or v_row.location is null
    or payer not in ('company', 'personal')
    or amount is null or amount <= 0 or amount <> pg_catalog.round(amount, 2)
    or spent_on is null or spent_on < v_row.week_start or spent_on > v_row.week_end
    or char_length(v_details) < 1 or char_length(v_details) > 500
    or char_length(v_item) < 1 or char_length(v_item) > 80
  then
    raise exception 'expense line is not valid' using errcode = '22023';
  end if;
  select count(*) into v_matches
  from public.shows as show
  where show.name = v_row.location;
  if v_matches = 1 then
    select show.id into v_show from public.shows as show where show.name = v_row.location;
  end if;
  insert into public.expense_lines (submission_id, payer, amount, details, show_id, project_name, spent_on, item)
  values (
    v_row.id,
    payer,
    amount,
    v_details,
    case when v_matches = 1 then v_show else null end,
    case when v_matches = 1 then null else v_row.location end,
    spent_on,
    v_item
  );
  return public.expense_authorized_json(v_row.id);
end;
$$;

create function public.update_expense_line(
  target_line uuid,
  payer text,
  amount numeric,
  details text,
  spent_on date,
  item text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_submission uuid;
  v_row public.expense_submissions%rowtype;
  v_details text := pg_catalog.btrim(coalesce(details, ''));
  v_item text := pg_catalog.btrim(coalesce(item, ''));
begin
  select line.submission_id into v_submission from public.expense_lines as line where line.id = target_line;
  v_row := public.expense_require_own_draft(v_submission);
  if v_row.declaration <> 'lines'
    or payer not in ('company', 'personal')
    or amount is null or amount <= 0 or amount <> pg_catalog.round(amount, 2)
    or spent_on is null or spent_on < v_row.week_start or spent_on > v_row.week_end
    or char_length(v_details) < 1 or char_length(v_details) > 500
    or char_length(v_item) < 1 or char_length(v_item) > 80
  then
    raise exception 'expense line is not valid' using errcode = '22023';
  end if;
  update public.expense_lines as line
  set payer = update_expense_line.payer,
      amount = update_expense_line.amount,
      details = v_details,
      spent_on = update_expense_line.spent_on,
      item = v_item
  where line.id = target_line and line.submission_id = v_row.id;
  return public.expense_authorized_json(v_row.id);
end;
$$;

create or replace function public.submit_expense(target_submission uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_row public.expense_submissions%rowtype;
  v_lines integer;
  v_today date := public.chicago_civil_date(pg_catalog.clock_timestamp());
begin
  v_row := public.expense_require_own_draft(target_submission);
  select count(*) into v_lines from public.expense_lines where submission_id = v_row.id;
  if v_row.report_date is null or v_row.report_date > v_today
    or v_row.location is null
    or v_row.signature is null
    or v_row.signed_on is null or v_row.signed_on > v_today
  then
    raise exception 'the reimbursement form needs a report date, location, signature, and signature date' using errcode = '22023';
  end if;
  if v_row.declaration = 'none' and v_lines <> 0 then
    raise exception 'a week with no expenses cannot include lines' using errcode = '22023';
  end if;
  if v_row.declaration = 'lines' and v_lines < 1 then
    raise exception 'record an expense or declare that there are none' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.expense_lines as line
    where line.submission_id = v_row.id
      and (
        line.spent_on is null
        or line.spent_on < v_row.week_start
        or line.spent_on > v_row.week_end
        or line.item is null
      )
  ) then
    raise exception 'each expense needs a date in this reporting week and an expense item' using errcode = '22023';
  end if;
  update public.expense_submissions as submission
  set status = 'submitted', submitted_at = pg_catalog.clock_timestamp()
  where submission.id = v_row.id;
  insert into public.expense_events (submission_id, action, actor_employee_id)
  values (v_row.id, 'submitted', public.expense_caller());
  return public.expense_authorized_json(v_row.id);
end;
$$;

revoke all on function public.expense_place_lines(uuid, text) from public, anon, authenticated;
revoke all on function public.save_expense_draft(date, text, date, text, text, date) from public, anon;
revoke all on function public.add_expense_line(uuid, text, numeric, text, date, text) from public, anon;
revoke all on function public.update_expense_line(uuid, text, numeric, text, date, text) from public, anon;

grant execute on function public.save_expense_draft(date, text, date, text, text, date) to authenticated;
grant execute on function public.add_expense_line(uuid, text, numeric, text, date, text) to authenticated;
grant execute on function public.update_expense_line(uuid, text, numeric, text, date, text) to authenticated;

notify pgrst, 'reload schema';
