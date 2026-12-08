-- Filing opens the oldest required week and stays there until it is submitted.
-- Required weeks start on the existing Friday cutoff and never include a future week.
-- A draft does not finish the week. Submit, including no expenses, does.
-- Approved weeks are not reopened by this check.

create function public.expense_require_filing_week(employee uuid, week_start date)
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
  v_status text;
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
    select submission.status into v_status
    from public.expense_submissions as submission
    where submission.employee_id = employee and submission.week_end = v_friday;
    if v_status is null or v_status = 'draft' then
      raise exception 'file the earlier reporting week before this one' using errcode = '22023';
    end if;
    v_friday := v_friday + 7;
  end loop;
end;
$$;

create function public.expense_guard_filing_week()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.status = 'draft' or (tg_op = 'UPDATE' and old.status = 'draft' and new.status = 'submitted') then
    perform public.expense_require_filing_week(new.employee_id, new.week_start);
  end if;
  return new;
end;
$$;

create trigger expense_submissions_filing_week
before insert or update on public.expense_submissions
for each row execute function public.expense_guard_filing_week();

revoke all on function public.expense_require_filing_week(uuid, date) from public, anon, authenticated;
revoke all on function public.expense_guard_filing_week() from public, anon, authenticated;
