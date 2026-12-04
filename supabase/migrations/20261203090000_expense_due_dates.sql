-- Confirmed expense due dates, receipts, reminders, and access lock.
-- Due date is the Friday that closes the reporting week, America/Chicago.
-- The time of day on that Friday is unresolved, so Friday itself is not overdue.
-- Weeks that closed before 2026-12-04 are not owed.
-- A submitted week or a submitted no-expenses declaration is complete.
-- Completion unlocks immediately. It is not an approved reimbursement.
-- Whether a submitted week can be edited or deleted stays unresolved.

create function public.expense_week_standing(week_end date, civil_today date, status text)
returns jsonb
language plpgsql
immutable
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_days integer;
  v_complete boolean;
  v_owed boolean;
  v_open boolean;
begin
  if week_end is null or civil_today is null or pg_catalog.date_part('dow', week_end) <> 5 then
    raise exception 'expense due date is not a Friday' using errcode = '22023';
  end if;
  if status not in ('missing', 'draft', 'submitted', 'first_approved', 'final_approved') then
    raise exception 'expense status is not valid' using errcode = '22023';
  end if;
  v_owed := week_end >= date '2026-12-04';
  v_complete := status in ('submitted', 'first_approved', 'final_approved');
  v_days := case when v_owed and civil_today > week_end then (civil_today - week_end) else 0 end;
  v_open := v_owed and not v_complete and v_days > 0;
  return pg_catalog.jsonb_build_object(
    'weekStart', week_end - 6,
    'weekEnd', week_end,
    'daysOverdue', v_days,
    'reminder', v_open and v_days >= 5 and v_days < 12,
    'locked', v_open and v_days >= 12
  );
end;
$$;

create function public.expense_compliance()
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
    select submission.status into v_status
    from public.expense_submissions as submission
    where submission.employee_id = v_me
      and submission.week_end = v_friday;
    v_standing := public.expense_week_standing(v_friday, v_today, coalesce(v_status, 'missing'));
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
  update public.expense_submissions as submission
  set status = 'submitted', submitted_at = pg_catalog.clock_timestamp()
  where submission.id = v_row.id;
  insert into public.expense_events (submission_id, action, actor_employee_id)
  values (v_row.id, 'submitted', public.expense_caller());
  return public.expense_authorized_json(v_row.id);
end;
$$;

revoke all on function public.expense_week_standing(date, date, text) from public, anon, authenticated;
revoke all on function public.expense_compliance() from public, anon, authenticated;
grant execute on function public.expense_week_standing(date, date, text) to authenticated;
grant execute on function public.expense_compliance() to authenticated;

notify pgrst, 'reload schema';
