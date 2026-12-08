-- Return a report for correction on the same row, then record one payment
-- after final approval. Approval does not create a payment.
-- Paid reimbursements are stored here. They are not added to show category
-- totals or show net profit, because those amounts are entered separately.

alter table public.expense_submissions
  add column return_reason text;

alter table public.expense_submissions
  add constraint expense_submissions_return_reason check (
    return_reason is null or char_length(btrim(return_reason)) between 1 and 500
  );

alter table public.expense_events
  drop constraint expense_events_action;

alter table public.expense_events
  add constraint expense_events_action check (
    action in ('submitted', 'first_approved', 'final_approved', 'returned')
  );

alter table public.expense_events
  add column note text;

alter table public.expense_events
  add constraint expense_events_note check (
    (action = 'returned' and note is not null and char_length(btrim(note)) between 1 and 500)
    or (action <> 'returned' and note is null)
  );

create table public.expense_payments (
  submission_id uuid primary key references public.expense_submissions (id) on delete cascade,
  amount numeric(12, 2) not null,
  paid_on date not null,
  recorded_by uuid not null references public.people (id),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  constraint expense_payments_amount check (amount > 0)
);

alter table public.expense_payments enable row level security;
alter table public.expense_payments force row level security;
revoke all on table public.expense_payments from public, anon, authenticated;

create or replace function public.expense_guard_filing_week()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if tg_op = 'INSERT' or old.status = 'draft' then
    if new.status = 'draft' or new.status = 'submitted' then
      perform public.expense_require_filing_week(new.employee_id, new.week_start);
    end if;
  end if;
  return new;
end;
$$;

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
    'returnReason', v_row.return_reason,
    'payment', (
      select pg_catalog.jsonb_build_object(
        'amount', pg_catalog.to_char(payment.amount, 'FM9999999990.00'),
        'paidOn', payment.paid_on,
        'recordedByCode', (select employee.employee_id from public.employees as employee where employee.id = payment.recorded_by)
      )
      from public.expense_payments as payment
      where payment.submission_id = v_row.id
    ),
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
          'actorCode', (select employee.employee_id from public.employees as employee where employee.id = event.actor_employee_id),
          'note', event.note
        )
        order by event.created_at, event.id
      )
      from public.expense_events as event
      where event.submission_id = v_row.id
    ), '[]'::jsonb)
  )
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
  set status = 'submitted',
      submitted_at = pg_catalog.clock_timestamp(),
      return_reason = null
  where submission.id = v_row.id;
  insert into public.expense_events (submission_id, action, actor_employee_id)
  values (v_row.id, 'submitted', public.expense_caller());
  return public.expense_authorized_json(v_row.id);
end;
$$;

create function public.return_expense_for_correction(target_submission uuid, reason text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_me uuid := public.expense_caller();
  v_row public.expense_submissions%rowtype;
  v_reason text := pg_catalog.btrim(reason);
begin
  if v_me is null then
    raise exception 'returning an expense is closed' using errcode = '42501';
  end if;
  if v_reason is null or char_length(v_reason) < 1 or char_length(v_reason) > 500 then
    raise exception 'a correction needs a reason' using errcode = '22023';
  end if;
  select * into v_row from public.expense_submissions where id = target_submission;
  if v_row.id is null or v_row.employee_id = v_me then
    raise exception 'returning an expense is closed' using errcode = '42501';
  end if;
  if exists (select 1 from public.expense_payments as payment where payment.submission_id = v_row.id) then
    raise exception 'a paid reimbursement cannot be returned' using errcode = '42501';
  end if;
  if v_row.status = 'submitted' and public.app_can('expense.first_approve') then
    null;
  elsif v_row.status in ('first_approved', 'final_approved') and public.app_can('expense.final_approve') then
    null;
  else
    raise exception 'returning an expense is closed' using errcode = '42501';
  end if;
  update public.expense_submissions as submission
  set status = 'draft',
      submitted_at = null,
      return_reason = v_reason
  where submission.id = v_row.id;
  insert into public.expense_events (submission_id, action, actor_employee_id, note)
  values (v_row.id, 'returned', v_me, v_reason);
  return public.expense_authorized_json(v_row.id);
end;
$$;

create function public.record_expense_payment(target_submission uuid, amount numeric, paid_on date)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_me uuid := public.expense_caller();
  v_row public.expense_submissions%rowtype;
  v_due numeric(12, 2);
  v_today date := public.chicago_civil_date(pg_catalog.clock_timestamp());
begin
  if v_me is null or not (
    public.app_has_role('admin'::public.app_role) or public.app_can('expense.final_approve')
  ) then
    raise exception 'recording a reimbursement payment is closed' using errcode = '42501';
  end if;
  select * into v_row from public.expense_submissions where id = target_submission;
  if v_row.id is null or v_row.employee_id = v_me then
    raise exception 'recording a reimbursement payment is closed' using errcode = '42501';
  end if;
  if v_row.status <> 'final_approved' or v_row.declaration <> 'lines' then
    raise exception 'payment requires final approval of a reimbursement' using errcode = '42501';
  end if;
  if paid_on is null or paid_on > v_today then
    raise exception 'the payment date cannot be in the future' using errcode = '22023';
  end if;
  select coalesce(sum(line.amount), 0) into v_due
  from public.expense_lines as line
  where line.submission_id = v_row.id and line.payer = 'personal';
  if v_due <= 0 then
    raise exception 'there is no personal reimbursement to pay' using errcode = '22023';
  end if;
  if amount is distinct from v_due then
    raise exception 'the payment amount must match the personal reimbursement' using errcode = '22023';
  end if;
  if exists (select 1 from public.expense_payments as payment where payment.submission_id = v_row.id) then
    raise exception 'this reimbursement is already paid' using errcode = '23505';
  end if;
  insert into public.expense_payments (submission_id, amount, paid_on, recorded_by)
  values (v_row.id, amount, paid_on, v_me);
  return public.expense_authorized_json(v_row.id);
end;
$$;

create function public.paid_reimbursements()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if public.app_me() is null or not public.app_has_role('admin'::public.app_role) then
    raise exception 'paid reimbursements are closed' using errcode = '42501';
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(listed.row_json order by listed.paid_on, listed.submission_id)
    from (
      select
        payment.paid_on,
        payment.submission_id,
        pg_catalog.jsonb_build_object(
          'submissionId', payment.submission_id,
          'employeeCode', (select employee.employee_id from public.employees as employee where employee.id = submission.employee_id),
          'weekStart', submission.week_start,
          'weekEnd', submission.week_end,
          'amount', pg_catalog.to_char(payment.amount, 'FM9999999990.00'),
          'paidOn', payment.paid_on,
          'recordedByCode', (select employee.employee_id from public.employees as employee where employee.id = payment.recorded_by)
        ) as row_json
      from public.expense_payments as payment
      join public.expense_submissions as submission on submission.id = payment.submission_id
    ) as listed
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.return_expense_for_correction(uuid, text) from public, anon;
revoke all on function public.record_expense_payment(uuid, numeric, date) from public, anon;
revoke all on function public.paid_reimbursements() from public, anon;
grant execute on function public.return_expense_for_correction(uuid, text) to authenticated;
grant execute on function public.record_expense_payment(uuid, numeric, date) to authenticated;
grant execute on function public.paid_reimbursements() to authenticated;

notify pgrst, 'reload schema';
