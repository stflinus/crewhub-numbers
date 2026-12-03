-- Weekly expense submissions on crewhub-dev.
-- Identity is auth.uid(). A submission is not an approved reimbursement.
-- First approval and final approval are separate steps.
-- A Friday deadline, overdue reminders, and access locks are not documented
-- and are not applied here.

create table public.expense_submissions (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.people (id),
  week_start date not null,
  week_end date not null,
  declaration text not null,
  status text not null default 'draft',
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  submitted_at timestamptz,
  constraint expense_submissions_declaration check (declaration in ('lines', 'none')),
  constraint expense_submissions_status check (status in ('draft', 'submitted', 'first_approved', 'final_approved')),
  constraint expense_submissions_saturday check (pg_catalog.date_part('dow', week_start) = 6),
  constraint expense_submissions_friday check (week_end = week_start + 6),
  constraint expense_submissions_submitted_at check (
    (status = 'draft' and submitted_at is null)
    or (status <> 'draft' and submitted_at is not null)
  ),
  constraint expense_submissions_one_week unique (employee_id, week_start)
);

create table public.expense_lines (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.expense_submissions (id) on delete cascade,
  payer text not null,
  amount numeric(12, 2) not null,
  details text not null,
  show_id uuid references public.shows (id),
  project_name text,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  constraint expense_lines_payer check (payer in ('company', 'personal')),
  constraint expense_lines_amount check (amount > 0),
  constraint expense_lines_details check (char_length(details) between 1 and 500),
  constraint expense_lines_project check (
    project_name is null or char_length(project_name) between 1 and 120
  ),
  constraint expense_lines_attribution check (show_id is not null or project_name is not null)
);

create table public.expense_receipts (
  id uuid primary key default gen_random_uuid(),
  line_id uuid not null references public.expense_lines (id) on delete cascade,
  storage_path text not null unique,
  file_name text not null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  constraint expense_receipts_file_name check (char_length(file_name) between 1 and 120)
);

create table public.expense_events (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.expense_submissions (id) on delete cascade,
  action text not null,
  actor_employee_id uuid not null references public.people (id),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  constraint expense_events_action check (action in ('submitted', 'first_approved', 'final_approved'))
);

alter table public.expense_submissions enable row level security;
alter table public.expense_lines enable row level security;
alter table public.expense_receipts enable row level security;
alter table public.expense_events enable row level security;
alter table public.expense_submissions force row level security;
alter table public.expense_lines force row level security;
alter table public.expense_receipts force row level security;
alter table public.expense_events force row level security;

revoke all on table public.expense_submissions, public.expense_lines, public.expense_receipts, public.expense_events
from public, anon, authenticated;

insert into storage.buckets (id, name, public)
values ('receipts', 'receipts', false)
on conflict (id) do update set public = false;

create policy receipts_owner_insert on storage.objects
for insert to authenticated
with check (
  bucket_id = 'receipts'
  and (storage.foldername(name))[1] = public.app_me()::text
  and pg_catalog.array_length(storage.foldername(name), 1) = 1
);

create policy receipts_read on storage.objects
for select to authenticated
using (
  bucket_id = 'receipts'
  and (
    (storage.foldername(name))[1] = public.app_me()::text
    or public.app_has_role('admin'::public.app_role)
    or public.app_can('expense.final_approve')
  )
);

create function public.expense_reporting_week(day date)
returns table (week_start date, week_end date)
language sql
stable
security definer
set search_path to ''
as $$
  with civil as (
    select case
      when day is null then public.chicago_civil_date(pg_catalog.clock_timestamp())
      else day
    end as civil_day
  )
  select
    (civil.civil_day - ((pg_catalog.date_part('dow', civil.civil_day)::integer + 1) % 7)) as week_start,
    (civil.civil_day - ((pg_catalog.date_part('dow', civil.civil_day)::integer + 1) % 7) + 6) as week_end
  from civil
$$;

create function public.expense_caller()
returns uuid
language sql
stable
security definer
set search_path to ''
as $$
  select public.app_me()
$$;

create function public.expense_submission_visible(target public.expense_submissions)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select public.expense_caller() is not null and (
    target.employee_id = public.expense_caller()
    or public.app_has_role('admin'::public.app_role)
    or (
      public.app_can('expense.final_approve')
      and target.status in ('first_approved', 'final_approved')
    )
    or (
      public.app_can('expense.first_approve')
      and target.status = 'submitted'
    )
  )
$$;

create function public.expense_submission_payload(v_row public.expense_submissions, v_read_receipt boolean)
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
    'lines', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'lineId', line.id,
          'payer', line.payer,
          'amount', pg_catalog.to_char(line.amount, 'FM9999999990.00'),
          'details', line.details,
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

create function public.expense_submission_json(target_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_row public.expense_submissions%rowtype;
  v_read_receipt boolean;
begin
  select * into v_row from public.expense_submissions where id = target_id;
  if v_row.id is null or not public.expense_submission_visible(v_row) then
    return null;
  end if;
  v_read_receipt := v_row.employee_id = public.expense_caller()
    or public.app_has_role('admin'::public.app_role)
    or public.app_can('expense.final_approve');
  return public.expense_submission_payload(v_row, v_read_receipt);
end;
$$;

create function public.expense_authorized_json(target_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_row public.expense_submissions%rowtype;
  v_read_receipt boolean;
begin
  select * into v_row from public.expense_submissions where id = target_id;
  if v_row.id is null then
    return null;
  end if;
  v_read_receipt := v_row.employee_id = public.expense_caller()
    or public.app_has_role('admin'::public.app_role)
    or public.app_can('expense.final_approve');
  return public.expense_submission_payload(v_row, v_read_receipt);
end;
$$;

create function public.my_expense_submissions()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(pg_catalog.jsonb_agg(public.expense_submission_json(submission.id) order by submission.week_start desc), '[]'::jsonb)
  from public.expense_submissions as submission
  where submission.employee_id = public.expense_caller()
$$;

create function public.expense_review_queue()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_me uuid := public.expense_caller();
begin
  if v_me is null or not public.app_can('expense.own') then
    return '[]'::jsonb;
  end if;
  if public.app_has_role('admin'::public.app_role) then
    return coalesce((
      select pg_catalog.jsonb_agg(public.expense_submission_json(submission.id) order by submission.week_start desc, submission.created_at)
      from public.expense_submissions as submission
      where submission.employee_id is distinct from v_me
    ), '[]'::jsonb);
  end if;
  if public.app_can('expense.final_approve') then
    return coalesce((
      select pg_catalog.jsonb_agg(public.expense_submission_json(submission.id) order by submission.week_start desc, submission.created_at)
      from public.expense_submissions as submission
      where submission.employee_id is distinct from v_me
        and submission.status in ('first_approved', 'final_approved')
    ), '[]'::jsonb);
  end if;
  if public.app_can('expense.first_approve') then
    return coalesce((
      select pg_catalog.jsonb_agg(public.expense_submission_json(submission.id) order by submission.week_start desc, submission.created_at)
      from public.expense_submissions as submission
      where submission.employee_id is distinct from v_me
        and submission.status = 'submitted'
    ), '[]'::jsonb);
  end if;
  return '[]'::jsonb;
end;
$$;

create function public.expense_show_choices()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select case
    when public.expense_caller() is null or not public.app_can('expense.own') then '[]'::jsonb
    else coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('showId', show.id, 'showName', show.name)
        order by show.name
      )
      from public.shows as show
    ), '[]'::jsonb)
  end
$$;

create function public.expense_require_own_draft(target_id uuid)
returns public.expense_submissions
language plpgsql
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_row public.expense_submissions%rowtype;
begin
  if public.expense_caller() is null or not public.app_can('expense.own') then
    raise exception 'expense submission is closed' using errcode = '42501';
  end if;
  select * into v_row from public.expense_submissions where id = target_id;
  if v_row.id is null or v_row.employee_id is distinct from public.expense_caller() then
    raise exception 'expense submission is closed' using errcode = '42501';
  end if;
  if v_row.status <> 'draft' then
    raise exception 'a submitted expense cannot be changed here' using errcode = '42501';
  end if;
  return v_row;
end;
$$;

create function public.save_expense_draft(week_start date, declaration text)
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
  v_row public.expense_submissions%rowtype;
begin
  if v_me is null or not public.app_can('expense.own') then
    raise exception 'expense submission is closed' using errcode = '42501';
  end if;
  if declaration not in ('lines', 'none') or week_start is null then
    raise exception 'expense week is not valid' using errcode = '22023';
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
    insert into public.expense_submissions (employee_id, week_start, week_end, declaration)
    values (v_me, week_start, v_end, declaration)
    returning * into v_row;
  else
    update public.expense_submissions as submission
    set declaration = save_expense_draft.declaration
    where submission.id = v_row.id
    returning * into v_row;
  end if;
  if declaration = 'none' then
    delete from public.expense_lines where submission_id = v_row.id;
  end if;
  return public.expense_authorized_json(v_row.id);
end;
$$;

create function public.add_expense_line(
  target_submission uuid,
  payer text,
  amount numeric,
  details text,
  show_id uuid,
  project_name text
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
  v_project text := nullif(pg_catalog.btrim(coalesce(project_name, '')), '');
begin
  v_row := public.expense_require_own_draft(target_submission);
  if v_row.declaration <> 'lines' or payer not in ('company', 'personal') or amount is null or amount <= 0 or amount <> pg_catalog.round(amount, 2) then
    raise exception 'expense line is not valid' using errcode = '22023';
  end if;
  if char_length(v_details) < 1 or char_length(v_details) > 500 then
    raise exception 'expense line is not valid' using errcode = '22023';
  end if;
  if v_project is not null and (char_length(v_project) < 1 or char_length(v_project) > 120) then
    raise exception 'expense line is not valid' using errcode = '22023';
  end if;
  if show_id is null and v_project is null then
    raise exception 'an expense needs a show or a project' using errcode = '22023';
  end if;
  if show_id is not null and not exists (select 1 from public.shows as show where show.id = show_id) then
    raise exception 'expense show was not found' using errcode = '22023';
  end if;
  insert into public.expense_lines (submission_id, payer, amount, details, show_id, project_name)
  values (v_row.id, payer, amount, v_details, show_id, v_project);
  return public.expense_authorized_json(v_row.id);
end;
$$;

create function public.remove_expense_line(target_line uuid)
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
  select line.submission_id into v_submission from public.expense_lines as line where line.id = target_line;
  v_row := public.expense_require_own_draft(v_submission);
  delete from public.expense_lines where id = target_line and submission_id = v_row.id;
  return public.expense_authorized_json(v_row.id);
end;
$$;

create function public.attach_expense_receipt(target_line uuid, storage_path text, file_name text)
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

create function public.submit_expense(target_submission uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_row public.expense_submissions%rowtype;
  v_lines integer;
begin
  v_row := public.expense_require_own_draft(target_submission);
  select count(*) into v_lines from public.expense_lines where submission_id = v_row.id;
  if v_row.declaration = 'none' and v_lines <> 0 then
    raise exception 'a week with no expenses cannot include lines' using errcode = '22023';
  end if;
  if v_row.declaration = 'lines' and v_lines < 1 then
    raise exception 'record an expense or declare that there are none' using errcode = '22023';
  end if;
  update public.expense_submissions as submission
  set status = 'submitted', submitted_at = pg_catalog.clock_timestamp()
  where submission.id = v_row.id;
  insert into public.expense_events (submission_id, action, actor_employee_id)
  values (v_row.id, 'submitted', public.expense_caller());
  return public.expense_authorized_json(v_row.id);
end;
$$;

create function public.first_approve_expense(target_submission uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_me uuid := public.expense_caller();
  v_row public.expense_submissions%rowtype;
begin
  if v_me is null or not public.app_can('expense.first_approve') then
    raise exception 'first approval is closed' using errcode = '42501';
  end if;
  select * into v_row from public.expense_submissions where id = target_submission;
  if v_row.id is null then
    raise exception 'first approval is closed' using errcode = '42501';
  end if;
  if v_row.employee_id = v_me then
    raise exception 'first approval does not apply to your own submission' using errcode = '42501';
  end if;
  if v_row.status <> 'submitted' then
    raise exception 'first approval requires a submission that is not yet approved' using errcode = '42501';
  end if;
  update public.expense_submissions set status = 'first_approved' where id = v_row.id;
  insert into public.expense_events (submission_id, action, actor_employee_id)
  values (v_row.id, 'first_approved', v_me);
  return public.expense_authorized_json(v_row.id);
end;
$$;

create function public.final_approve_expense(target_submission uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
#variable_conflict use_variable
declare
  v_me uuid := public.expense_caller();
  v_row public.expense_submissions%rowtype;
begin
  if v_me is null or not public.app_can('expense.final_approve') then
    raise exception 'final approval is closed' using errcode = '42501';
  end if;
  select * into v_row from public.expense_submissions where id = target_submission;
  if v_row.id is null then
    raise exception 'final approval is closed' using errcode = '42501';
  end if;
  if v_row.employee_id = v_me then
    raise exception 'final approval reviews another employee' using errcode = '42501';
  end if;
  if v_row.status <> 'first_approved' then
    raise exception 'final approval requires first approval' using errcode = '42501';
  end if;
  update public.expense_submissions set status = 'final_approved' where id = v_row.id;
  insert into public.expense_events (submission_id, action, actor_employee_id)
  values (v_row.id, 'final_approved', v_me);
  return public.expense_authorized_json(v_row.id);
end;
$$;

revoke all on function public.expense_reporting_week(date) from public, anon, authenticated;
revoke all on function public.expense_caller() from public, anon, authenticated;
revoke all on function public.expense_submission_visible(public.expense_submissions) from public, anon, authenticated;
revoke all on function public.expense_submission_payload(public.expense_submissions, boolean) from public, anon, authenticated;
revoke all on function public.expense_submission_json(uuid) from public, anon, authenticated;
revoke all on function public.expense_authorized_json(uuid) from public, anon, authenticated;
revoke all on function public.expense_require_own_draft(uuid) from public, anon, authenticated;
revoke all on function public.my_expense_submissions() from public, anon;
revoke all on function public.expense_review_queue() from public, anon;
revoke all on function public.expense_show_choices() from public, anon;
revoke all on function public.save_expense_draft(date, text) from public, anon;
revoke all on function public.add_expense_line(uuid, text, numeric, text, uuid, text) from public, anon;
revoke all on function public.remove_expense_line(uuid) from public, anon;
revoke all on function public.attach_expense_receipt(uuid, text, text) from public, anon;
revoke all on function public.submit_expense(uuid) from public, anon;
revoke all on function public.first_approve_expense(uuid) from public, anon;
revoke all on function public.final_approve_expense(uuid) from public, anon;

grant execute on function public.my_expense_submissions() to authenticated;
grant execute on function public.expense_review_queue() to authenticated;
grant execute on function public.expense_show_choices() to authenticated;
grant execute on function public.save_expense_draft(date, text) to authenticated;
grant execute on function public.add_expense_line(uuid, text, numeric, text, uuid, text) to authenticated;
grant execute on function public.remove_expense_line(uuid) to authenticated;
grant execute on function public.attach_expense_receipt(uuid, text, text) to authenticated;
grant execute on function public.submit_expense(uuid) to authenticated;
grant execute on function public.first_approve_expense(uuid) to authenticated;
grant execute on function public.final_approve_expense(uuid) to authenticated;

notify pgrst, 'reload schema';
