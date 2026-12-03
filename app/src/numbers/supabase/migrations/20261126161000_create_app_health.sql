-- Connectivity probe only.
-- Do not store employee, sales, commission, expense, or payroll data here.

create table public.app_health (
  id integer primary key,
  status text not null,
  constraint app_health_single_row check (id = 1),
  constraint app_health_status_ok check (status = 'ok')
);

comment on table public.app_health is
  'Harmless connectivity probe. Not part of employee or financial data.';

insert into public.app_health (id, status)
values (1, 'ok');

alter table public.app_health enable row level security;
alter table public.app_health force row level security;

revoke all on table public.app_health from public, anon, authenticated;
grant select on table public.app_health to anon, authenticated;

create policy app_health_select
on public.app_health
for select
to anon, authenticated
using (true);
