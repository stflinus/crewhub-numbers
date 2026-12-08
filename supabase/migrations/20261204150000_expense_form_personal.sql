-- The reimbursement PDF is a personal form. Company-paid lines already on a
-- week stay in the record and are not deleted when the week has no personal
-- expenses. The name typed on the form is stored separately from the account.

alter table public.expense_submissions
  add column form_contractor_name text;

alter table public.expense_submissions
  add constraint expense_submissions_form_contractor_name check (
    form_contractor_name is null or char_length(form_contractor_name) <= 120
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
      nullif(pg_catalog.btrim(v_row.form_contractor_name), ''),
      (select person.full_name from public.people as person where person.id = v_row.employee_id),
      (select employee.employee_id from public.employees as employee where employee.id = v_row.employee_id)
    ),
    'formContractorName', v_row.form_contractor_name,
    'reportDate', v_row.report_date,
    'location', v_row.location,
    'signature', v_row.signature,
    'signedOn', v_row.signed_on,
    'formPdfPath', case when v_read_receipt then v_row.form_pdf_path else null end,
    'formStored', v_row.form_pdf_path is not null,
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

drop function public.save_expense_draft(date, text, date, text, text, date);

create function public.save_expense_draft(
  week_start date,
  declaration text,
  report_date date,
  location text,
  signature text,
  signed_on date,
  form_contractor_name text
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
  v_form_name text := pg_catalog.btrim(coalesce(form_contractor_name, ''));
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
  if char_length(v_form_name) > 120 then
    raise exception 'contractor name is not valid' using errcode = '22023';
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
      employee_id, week_start, week_end, declaration, report_date, signature, signed_on, form_contractor_name
    )
    values (v_me, week_start, v_end, declaration, report_date, v_signature, signed_on, v_form_name)
    returning * into v_row;
  else
    update public.expense_submissions as submission
    set declaration = save_expense_draft.declaration,
        report_date = save_expense_draft.report_date,
        signature = v_signature,
        signed_on = save_expense_draft.signed_on,
        form_contractor_name = v_form_name
    where submission.id = v_row.id
    returning * into v_row;
  end if;
  if declaration = 'none' then
    delete from public.expense_lines as line
    where line.submission_id = v_row.id and line.payer = 'personal';
  end if;
  perform public.expense_place_lines(v_row.id, location);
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
  v_today date := public.chicago_civil_date(pg_catalog.clock_timestamp());
begin
  v_row := public.expense_require_own_draft(target_submission);
  if v_row.report_date is null or v_row.report_date > v_today
    or v_row.location is null
    or v_row.signature is null
    or v_row.signed_on is null or v_row.signed_on > v_today
  then
    raise exception 'the reimbursement form needs a report date, location, signature, and signature date' using errcode = '22023';
  end if;
  if v_row.declaration = 'none' and exists (
    select 1
    from public.expense_lines as line
    join public.expense_receipts as receipt on receipt.line_id = line.id
    where line.submission_id = v_row.id and line.payer = 'personal'
  ) then
    raise exception 'a week with no expenses cannot include a receipt' using errcode = '22023';
  end if;
  if v_row.declaration = 'none' and exists (
    select 1 from public.expense_lines as line
    where line.submission_id = v_row.id and line.payer = 'personal'
  ) then
    raise exception 'a week with no expenses cannot include lines' using errcode = '22023';
  end if;
  if v_row.declaration = 'lines' and not exists (
    select 1 from public.expense_lines as line
    where line.submission_id = v_row.id and line.payer = 'personal'
  ) then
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
  if v_row.declaration = 'lines' and exists (
    select 1
    from public.expense_lines as line
    where line.submission_id = v_row.id
      and not exists (
        select 1 from public.expense_receipts as receipt where receipt.line_id = line.id
      )
  ) then
    raise exception 'each expense needs a supporting receipt' using errcode = '22023';
  end if;
  if v_row.form_pdf_path is null then
    raise exception 'the completed reimbursement form was not stored' using errcode = '22023';
  end if;
  update public.expense_submissions as submission
  set status = 'submitted', submitted_at = pg_catalog.clock_timestamp()
  where submission.id = v_row.id;
  insert into public.expense_events (submission_id, action, actor_employee_id)
  values (v_row.id, 'submitted', public.expense_caller());
  return public.expense_authorized_json(v_row.id);
end;
$$;

revoke all on function public.save_expense_draft(date, text, date, text, text, date, text) from public, anon, authenticated;
grant execute on function public.save_expense_draft(date, text, date, text, text, date, text) to authenticated;

notify pgrst, 'reload schema';
