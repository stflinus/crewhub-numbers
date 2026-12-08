-- Stores the filled reimbursement PDF with the weekly expense record.
-- The file lives in the private receipts bucket. The same people who can read
-- a receipt can read the PDF: the owner, an admin, and a final approver.
-- The path is recorded only while the week is still a draft, before submit.

alter table public.expense_submissions
  add column form_pdf_path text;

alter table public.expense_submissions
  add constraint expense_submissions_form_pdf_path check (
    form_pdf_path is null
    or (
      char_length(form_pdf_path) between 1 and 240
      and form_pdf_path like '%/%'
      and form_pdf_path not like '%..%'
      and right(form_pdf_path, 4) = '.pdf'
    )
  ),
  add constraint expense_submissions_form_pdf_path_unique unique (form_pdf_path);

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

create or replace function public.attach_expense_receipt(target_line uuid, storage_path text, file_name text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_me uuid := public.expense_caller();
  v_submission uuid;
  v_row public.expense_submissions%rowtype;
  v_name text := pg_catalog.btrim(coalesce(file_name, ''));
  v_path text := coalesce(storage_path, '');
begin
  select line.submission_id into v_submission from public.expense_lines as line where line.id = target_line;
  v_row := public.expense_require_own_draft(v_submission);
  if char_length(v_name) < 1 or char_length(v_name) > 120
    or v_path <> pg_catalog.btrim(v_path)
    or v_path not like (v_me::text || '/%')
    or pg_catalog.strpos(pg_catalog.substr(v_path, char_length(v_me::text) + 2), '/') > 0
    or v_path like '%..%'
  then
    raise exception 'receipt file is not valid' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.expense_submissions as submission
    where submission.form_pdf_path = v_path
  ) then
    raise exception 'receipt file is not valid' using errcode = '22023';
  end if;
  if not exists (
    select 1 from storage.objects as object
    where object.bucket_id = 'receipts' and object.name = v_path
  ) then
    raise exception 'receipt file was not stored' using errcode = '22023';
  end if;
  insert into public.expense_receipts (line_id, storage_path, file_name)
  values (target_line, v_path, v_name);
  return public.expense_authorized_json(v_row.id);
end;
$$;

create function public.save_expense_form_pdf(target_submission uuid, storage_path text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_me uuid := public.expense_caller();
  v_row public.expense_submissions%rowtype;
  v_path text := coalesce(storage_path, '');
begin
  v_row := public.expense_require_own_draft(target_submission);
  if v_me is null
    or char_length(v_path) < 1
    or char_length(v_path) > 240
    or v_path <> pg_catalog.btrim(v_path)
    or right(v_path, 4) <> '.pdf'
    or v_path not like (v_me::text || '/%')
    or pg_catalog.strpos(pg_catalog.substr(v_path, char_length(v_me::text) + 2), '/') > 0
    or v_path like '%..%'
  then
    raise exception 'the completed form was not stored' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.expense_receipts as receipt
    where receipt.storage_path = v_path
  ) then
    raise exception 'the completed form was not stored' using errcode = '22023';
  end if;
  if not exists (
    select 1 from storage.objects as object
    where object.bucket_id = 'receipts' and object.name = v_path
  ) then
    raise exception 'the completed form was not stored' using errcode = '22023';
  end if;
  update public.expense_submissions as submission
  set form_pdf_path = v_path
  where submission.id = v_row.id;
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
  if v_row.declaration = 'none' and exists (
    select 1
    from public.expense_lines as line
    join public.expense_receipts as receipt on receipt.line_id = line.id
    where line.submission_id = v_row.id
  ) then
    raise exception 'a week with no expenses cannot include a receipt' using errcode = '22023';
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

revoke all on function public.save_expense_form_pdf(uuid, text) from public, anon, authenticated;
grant execute on function public.save_expense_form_pdf(uuid, text) to authenticated;

notify pgrst, 'reload schema';
