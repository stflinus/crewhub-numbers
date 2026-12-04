-- Contractor name comes from the signed-in profile. A draft does not record a
-- submission date. Successful submit stores the America/Chicago date.
-- A receipt can be removed from the owner's own draft. The owner can delete a
-- file in their own receipts folder. Approvals, payment, and show P&L are unchanged.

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
  where submission.employee_id = v_me and submission.week_start = week_start;
  if v_row.id is not null and v_row.status <> 'draft' then
    raise exception 'a submitted expense cannot be changed here' using errcode = '42501';
  end if;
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
  v_name text;
begin
  v_row := public.expense_require_own_draft(target_submission);
  select pg_catalog.btrim(person.full_name) into v_name
  from public.people as person
  where person.id = public.expense_caller();
  if v_name is null or char_length(v_name) < 1 or char_length(v_name) > 120 then
    raise exception 'contractor name is not valid' using errcode = '22023';
  end if;
  if v_row.location is null
    or v_row.signature is null
    or v_row.signed_on is null or v_row.signed_on > v_today
  then
    raise exception 'the reimbursement form needs a location, signature, and signature date' using errcode = '22023';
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
      report_date = v_today,
      form_contractor_name = v_name,
      return_reason = null
  where submission.id = v_row.id;
  insert into public.expense_events (submission_id, action, actor_employee_id)
  values (v_row.id, 'submitted', public.expense_caller());
  return public.expense_authorized_json(v_row.id);
end;
$$;

create function public.remove_expense_receipt(target_receipt uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_submission uuid;
  v_row public.expense_submissions%rowtype;
begin
  select line.submission_id into v_submission
  from public.expense_receipts as receipt
  join public.expense_lines as line on line.id = receipt.line_id
  where receipt.id = target_receipt;
  v_row := public.expense_require_own_draft(v_submission);
  delete from public.expense_receipts as receipt
  where receipt.id = target_receipt;
  return public.expense_authorized_json(v_row.id);
end;
$$;

create policy receipts_owner_delete on storage.objects
for delete to authenticated
using (
  bucket_id = 'receipts'
  and (storage.foldername(name))[1] = public.app_me()::text
  and pg_catalog.array_length(storage.foldername(name), 1) = 1
);

revoke all on function public.remove_expense_receipt(uuid) from public, anon, authenticated;
grant execute on function public.remove_expense_receipt(uuid) to authenticated;

notify pgrst, 'reload schema';
