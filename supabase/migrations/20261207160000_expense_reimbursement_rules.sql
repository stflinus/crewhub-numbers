-- Confirmed reimbursement rules.
-- Support and admin give first approval. Final approval stays with final_approver,
-- which is Mike's step. A submitted form and its receipts cannot be edited.
-- Additional expenses, including expenses in the same week, are a new form.
-- Friday 5:00 PM America/Chicago is the on-time deadline. A later filing is late
-- and is still accepted. Reminder day 5 and lock day 12 stay civil days after Friday.

create function public.expense_submission_deadline(week_end date)
returns timestamptz
language sql
immutable
set search_path to ''
as $$
  select (week_end::timestamp + time '17:00') at time zone 'America/Chicago'
$$;

comment on function public.expense_submission_deadline(date) is
  'On-time reimbursement deadline: 5:00 PM America/Chicago on the Friday that ends the reporting week. That instant is on time.';

alter table public.expense_submissions
  drop constraint expense_submissions_one_week;

create unique index expense_submissions_one_draft
  on public.expense_submissions (employee_id, week_start)
  where status = 'draft';

create or replace function public.expense_require_filing_week(employee uuid, week_start date)
returns void
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_today date := public.chicago_civil_date(pg_catalog.clock_timestamp());
  v_start date;
  v_end date;
  v_friday date := date '2026-12-04';
begin
  select assigned.week_start, assigned.week_end into v_start, v_end
  from public.expense_reporting_week(week_start) as assigned;
  if v_start is distinct from week_start then
    raise exception 'expense week must start on Saturday' using errcode = '22023';
  end if;
  if v_end < date '2026-12-04' then
    raise exception 'that reporting week is not required' using errcode = '22023';
  end if;
  if v_end > v_today or week_start > (select assigned.week_start from public.expense_reporting_week(v_today) as assigned) then
    raise exception 'a future expense week is not open' using errcode = '22023';
  end if;
  while v_friday < v_end and v_friday <= v_today loop
    if not exists (
      select 1
      from public.expense_submissions as submission
      where submission.employee_id = employee
        and submission.week_end = v_friday
        and submission.status <> 'draft'
    ) then
      raise exception 'file the earlier reporting week before this one' using errcode = '22023';
    end if;
    v_friday := v_friday + 7;
  end loop;
end;
$$;

create or replace function public.expense_compliance()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_me uuid := public.expense_caller();
  v_today date := public.chicago_civil_date(pg_catalog.clock_timestamp());
  v_friday date := date '2026-12-04';
  v_status text;
  v_standing jsonb;
  v_reminders jsonb := '[]'::jsonb;
  v_locks jsonb := '[]'::jsonb;
begin
  if v_me is null or not public.app_can('expense.own') then
    return pg_catalog.jsonb_build_object('locked', false, 'reminders', '[]'::jsonb, 'locks', '[]'::jsonb);
  end if;
  while v_friday <= v_today loop
    select case
      when exists (
        select 1 from public.expense_submissions as submission
        where submission.employee_id = v_me
          and submission.week_end = v_friday
          and submission.status <> 'draft'
      ) then 'submitted'
      when exists (
        select 1 from public.expense_submissions as submission
        where submission.employee_id = v_me
          and submission.week_end = v_friday
          and submission.status = 'draft'
      ) then 'draft'
      else 'missing'
    end into v_status;
    v_standing := public.expense_week_standing(v_friday, v_today, v_status);
    if (v_standing ->> 'locked')::boolean then
      v_locks := v_locks || pg_catalog.jsonb_build_array(v_standing);
    elsif (v_standing ->> 'reminder')::boolean then
      v_reminders := v_reminders || pg_catalog.jsonb_build_array(v_standing);
    end if;
    v_friday := v_friday + 7;
  end loop;
  return pg_catalog.jsonb_build_object(
    'locked', pg_catalog.jsonb_array_length(v_locks) > 0,
    'reminders', v_reminders,
    'locks', v_locks
  );
end;
$$;

create or replace function public.save_expense_draft(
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
  v_form_name text;
  v_row public.expense_submissions%rowtype;
begin
  if v_me is null or not public.app_can('expense.own') then
    raise exception 'expense submission is closed' using errcode = '42501';
  end if;
  if declaration not in ('lines', 'none') or week_start is null then
    raise exception 'expense week is not valid' using errcode = '22023';
  end if;
  select pg_catalog.btrim(person.full_name) into v_form_name
  from public.people as person
  where person.id = v_me;
  if v_form_name is null or char_length(v_form_name) < 1 or char_length(v_form_name) > 120 then
    raise exception 'contractor name is not valid' using errcode = '22023';
  end if;
  if v_signature is not null and char_length(v_signature) > 120 then
    raise exception 'signature is not valid' using errcode = '22023';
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
  where submission.employee_id = v_me
    and submission.week_start = week_start
    and submission.status = 'draft';
  if v_row.id is null then
    insert into public.expense_submissions (
      employee_id, week_start, week_end, declaration, report_date, signature, signed_on, form_contractor_name
    )
    values (v_me, week_start, v_end, declaration, null, v_signature, signed_on, v_form_name)
    returning * into v_row;
  else
    update public.expense_submissions as submission
    set declaration = save_expense_draft.declaration,
        report_date = null,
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

create or replace function public.return_expense_for_correction(target_submission uuid, reason text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
begin
  raise exception 'a submitted reimbursement cannot be edited. File a separate reimbursement form.'
    using errcode = '42501';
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
    'onTime', case
      when v_row.submitted_at is null then null
      else v_row.submitted_at <= public.expense_submission_deadline(v_row.week_end)
    end,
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

create function public.expense_guard_submitted_row()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_status text;
  v_line uuid;
begin
  if tg_table_name = 'expense_submissions' then
    if tg_op = 'DELETE' and old.status <> 'draft' then
      raise exception 'a submitted reimbursement cannot be edited' using errcode = '42501';
    end if;
    if tg_op = 'UPDATE' and old.status <> 'draft' then
      if new.status = 'draft'
        or new.employee_id is distinct from old.employee_id
        or new.week_start is distinct from old.week_start
        or new.week_end is distinct from old.week_end
        or new.declaration is distinct from old.declaration
        or new.submitted_at is distinct from old.submitted_at
        or new.report_date is distinct from old.report_date
        or new.location is distinct from old.location
        or new.signature is distinct from old.signature
        or new.signed_on is distinct from old.signed_on
        or new.form_contractor_name is distinct from old.form_contractor_name
        or new.form_pdf_path is distinct from old.form_pdf_path
        or new.return_reason is distinct from old.return_reason
        or not (
          (old.status = 'submitted' and new.status = 'first_approved')
          or (old.status = 'first_approved' and new.status = 'final_approved')
          or old.status = new.status
        )
      then
        raise exception 'a submitted reimbursement cannot be edited' using errcode = '42501';
      end if;
    end if;
    return coalesce(new, old);
  end if;

  if tg_table_name = 'expense_lines' then
    select submission.status into v_status
    from public.expense_submissions as submission
    where submission.id = case when tg_op = 'DELETE' then old.submission_id else new.submission_id end;
  else
    v_line := case when tg_op = 'DELETE' then old.line_id else new.line_id end;
    select submission.status into v_status
    from public.expense_lines as line
    join public.expense_submissions as submission on submission.id = line.submission_id
    where line.id = v_line;
  end if;
  if v_status is not null and v_status <> 'draft' then
    raise exception 'a submitted reimbursement cannot be edited' using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger expense_submissions_keep_submitted
before update or delete on public.expense_submissions
for each row execute function public.expense_guard_submitted_row();

create trigger expense_lines_keep_submitted
before insert or update or delete on public.expense_lines
for each row execute function public.expense_guard_submitted_row();

create trigger expense_receipts_keep_submitted
before insert or update or delete on public.expense_receipts
for each row execute function public.expense_guard_submitted_row();

create function public.expense_receipt_locked(storage_path text)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1
    from public.expense_receipts as receipt
    join public.expense_lines as line on line.id = receipt.line_id
    join public.expense_submissions as submission on submission.id = line.submission_id
    where receipt.storage_path = expense_receipt_locked.storage_path
      and submission.status <> 'draft'
  ) or exists (
    select 1
    from public.expense_submissions as submission
    where submission.form_pdf_path = expense_receipt_locked.storage_path
      and submission.status <> 'draft'
  )
$$;

drop policy if exists receipts_owner_delete on storage.objects;

create policy receipts_owner_delete on storage.objects
for delete to authenticated
using (
  bucket_id = 'receipts'
  and (storage.foldername(name))[1] = public.app_me()::text
  and pg_catalog.array_length(storage.foldername(name), 1) = 1
  and not public.expense_receipt_locked(name)
);

update public.role_permissions
set provisional = false
where role = 'support' and permission = 'expense.first_approve';

revoke all on function public.expense_submission_deadline(date) from public, anon, authenticated;
revoke all on function public.expense_guard_submitted_row() from public, anon, authenticated;
revoke all on function public.expense_receipt_locked(text) from public, anon, authenticated;
grant execute on function public.expense_submission_deadline(date) to authenticated;
grant execute on function public.expense_receipt_locked(text) to authenticated;

notify pgrst, 'reload schema';
