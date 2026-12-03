-- Team-lead inheritance, provisional first approval, and retained membership.
-- Historical Numbers migrations stay as they were. This file replaces the
-- current function bodies that decide rep access.
-- Deal and pay tables stay closed. First approval does not open them.

create table public.permissions (
  key text primary key,
  description text not null
);

create table public.role_permissions (
  role public.employee_role not null,
  permission text not null references public.permissions (key) on delete cascade,
  provisional boolean not null default false,
  primary key (role, permission)
);

comment on table public.role_permissions is
  'Same direct grants as the operations database. Delete provisional support and travel_manager rows to remove their first approval. final_approver is not granted by any other role.';

insert into public.permissions (key, description) values
  ('schedule.names', 'Names on schedules, staffing, and trips'),
  ('contact.read_own', 'Own email and phone'),
  ('contact.read_all', 'Email and phone for account administration'),
  ('directory.ids', 'Rep-visible employee ids, without legal names'),
  ('directory.legal_names', 'Legal names in the Numbers directory'),
  ('pay.own', 'Own pay section'),
  ('expense.own', 'Own expenses section'),
  ('deals.own', 'Deals assigned to this person'),
  ('deals.team', 'Deals for a retained team assignment'),
  ('deals.all', 'Every deal'),
  ('deals.change', 'Change office deal status'),
  ('reports.delayed', 'Performance reports on the delayed schedule'),
  ('reports.current', 'Current performance reports'),
  ('commission.first_approve', 'First approval of commission. This does not finalize pay.'),
  ('expense.first_approve', 'First approval of a reimbursement. This does not finalize it.'),
  ('commission.final_approve', 'Final approval of commission. Requires the final_approver role.'),
  ('expense.final_approve', 'Final approval of a reimbursement. Requires the final_approver role.'),
  ('travel.view', 'Travel schedules'),
  ('travel.manage', 'Create and edit travel'),
  ('people.manage', 'Create and manage employee accounts'),
  ('teams.manage', 'Manage the shared team list'),
  ('activity.read', 'Activity log'),
  ('errors.manage', 'Error log'),
  ('helpdesk.manage', 'Help desk queue');

insert into public.role_permissions (role, permission, provisional) values
  ('rep', 'schedule.names', false),
  ('rep', 'contact.read_own', false),
  ('rep', 'directory.ids', false),
  ('rep', 'pay.own', false),
  ('rep', 'expense.own', false),
  ('rep', 'deals.own', false),
  ('rep', 'reports.delayed', false),
  ('rep', 'travel.view', false),
  ('team_lead', 'schedule.names', false),
  ('team_lead', 'contact.read_own', false),
  ('team_lead', 'pay.own', false),
  ('team_lead', 'expense.own', false),
  ('team_lead', 'deals.team', false),
  ('team_lead', 'travel.view', false),
  ('support', 'schedule.names', false),
  ('support', 'contact.read_own', false),
  ('support', 'pay.own', false),
  ('support', 'expense.own', false),
  ('support', 'deals.all', false),
  ('support', 'deals.change', false),
  ('support', 'commission.first_approve', true),
  ('support', 'expense.first_approve', true),
  ('admin', 'schedule.names', false),
  ('admin', 'contact.read_own', false),
  ('admin', 'contact.read_all', false),
  ('admin', 'directory.ids', false),
  ('admin', 'directory.legal_names', false),
  ('admin', 'pay.own', false),
  ('admin', 'expense.own', false),
  ('admin', 'deals.all', false),
  ('admin', 'deals.change', false),
  ('admin', 'reports.delayed', false),
  ('admin', 'reports.current', false),
  ('admin', 'commission.first_approve', false),
  ('admin', 'expense.first_approve', false),
  ('admin', 'travel.view', false),
  ('admin', 'travel.manage', false),
  ('admin', 'people.manage', false),
  ('admin', 'teams.manage', false),
  ('admin', 'activity.read', false),
  ('admin', 'errors.manage', false),
  ('admin', 'helpdesk.manage', false),
  ('travel_manager', 'schedule.names', false),
  ('travel_manager', 'contact.read_own', false),
  ('travel_manager', 'pay.own', false),
  ('travel_manager', 'expense.own', false),
  ('travel_manager', 'travel.view', false),
  ('travel_manager', 'travel.manage', false),
  ('travel_manager', 'commission.first_approve', true),
  ('travel_manager', 'expense.first_approve', true),
  ('call_center', 'schedule.names', false),
  ('call_center', 'contact.read_own', false),
  ('call_center', 'pay.own', false),
  ('call_center', 'expense.own', false),
  ('final_approver', 'schedule.names', false),
  ('final_approver', 'contact.read_own', false),
  ('final_approver', 'pay.own', false),
  ('final_approver', 'expense.own', false),
  ('final_approver', 'commission.final_approve', false),
  ('final_approver', 'expense.final_approve', false);

create function public.numbers_can(permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.employee_private as person
    join public.employee_roles as held
      on held.employee_id = person.employee_id
    join public.role_permissions as granted
      on granted.permission = numbers_can.permission
     and (
       granted.role = held.role
       or (held.role = 'team_lead'::public.employee_role and granted.role = 'rep'::public.employee_role)
     )
    where (select auth.uid()) is not null
      and person.auth_user_id = (select auth.uid())
  )
$$;

comment on function public.numbers_can(text) is
  'Permission check for the signed-in employee. Team lead inherits rep. Admin does not grant final approval.';

revoke all on function public.numbers_can(text) from public, anon, authenticated;
grant execute on function public.numbers_can(text) to authenticated;

-- A team lead can read the rep directory of ids. Legal names stay admin-only.
create or replace function public.employee_directory()
returns table (
  employee_id text,
  given_name text,
  family_name text
)
language sql
stable
security definer
set search_path = ''
as $$
  with caller_roles as (
    select r.role
    from public.employee_private as me
    join public.employee_roles as r on r.employee_id = me.employee_id
    where (select auth.uid()) is not null
      and me.auth_user_id = (select auth.uid())
  )
  select
    e.employee_id,
    case
      when exists (
        select 1 from caller_roles
        where caller_roles.role = 'admin'::public.employee_role
      ) then p.given_name
      else null
    end as given_name,
    case
      when exists (
        select 1 from caller_roles
        where caller_roles.role = 'admin'::public.employee_role
      ) then p.family_name
      else null
    end as family_name
  from public.employees as e
  join public.employee_private as p on p.employee_id = e.id
  where exists (
    select 1
    from caller_roles
    where caller_roles.role in (
      'rep'::public.employee_role,
      'team_lead'::public.employee_role,
      'admin'::public.employee_role
    )
  )
  order by e.employee_id
$$;

-- The first time a road team is stored on a tour, copy the members from that moment.
-- These tables exist before deal_list because that SQL function is parsed immediately.
create table public.retained_team_snapshots (
  tour_id uuid not null references public.tours (id) on delete cascade,
  team_id uuid not null references public.teams (id) on delete restrict,
  retained_at timestamptz not null default pg_catalog.now(),
  primary key (tour_id, team_id)
);

create table public.retained_member_assignments (
  tour_id uuid not null,
  team_id uuid not null,
  employee_id uuid not null references public.employees (id) on delete cascade,
  primary key (tour_id, team_id, employee_id),
  foreign key (tour_id, team_id)
    references public.retained_team_snapshots (tour_id, team_id)
    on delete cascade
);

comment on table public.retained_member_assignments is
  'Employees on the team when that road team was first retained. Later joins are not added.';

-- Own assigned deals include a team lead, because that role inherits rep access.
-- Team deals use the membership retained when the road team was stored.
create or replace function public.deal_list(required_role public.employee_role, scope text)
returns table (
  deal_id uuid,
  booking_id text,
  show_name text,
  show_code text,
  client_given_name text,
  client_family_name text,
  client_email text,
  client_cell text,
  sale_price text,
  confirmed_status text,
  appointment_conf_cxl text,
  call_center_team text,
  road_teams text,
  assignee_ids text,
  assignee_names text
)
language sql
stable
security definer
set search_path = ''
as $$
  with caller as (
    select employee.id as employee_id
    from public.employee_private as person
    join public.employees as employee on employee.id = person.employee_id
    where (select auth.uid()) is not null
      and person.auth_user_id = (select auth.uid())
      and exists (
        select 1
        from public.employee_roles as role_row
        where role_row.employee_id = employee.id
          and (
            role_row.role = required_role
            or (
              required_role = 'rep'::public.employee_role
              and role_row.role = 'team_lead'::public.employee_role
            )
          )
      )
  )
  select
    deal.id as deal_id,
    tour.booking_id,
    show.name as show_name,
    tour.show_code,
    tour.client_given_name,
    tour.client_family_name,
    tour.client_email,
    tour.client_cell,
    btrim(pg_catalog.to_char(deal.sale_price, '999999990.00')) as sale_price,
    deal.confirmed_status::text as confirmed_status,
    tour.conf_cxl as appointment_conf_cxl,
    tour.call_center_team,
    coalesce((
      select string_agg(team.name, ', ' order by team.name)
      from public.tour_road_teams as stored
      join public.teams as team on team.id = stored.team_id
      where stored.tour_id = tour.id
    ), '') as road_teams,
    coalesce((
      select string_agg(employee.employee_id, ', ' order by assigned.position)
      from public.tour_assignments as assigned
      join public.employees as employee on employee.id = assigned.employee_id
      where assigned.tour_id = tour.id
        and assigned.resolution = 'resolved'
    ), '') as assignee_ids,
    case
      when required_role = 'admin'::public.employee_role then coalesce((
        select string_agg(
          employee.employee_id || ' ' || person.given_name || ' ' || person.family_name,
          ', ' order by assigned.position
        )
        from public.tour_assignments as assigned
        join public.employees as employee on employee.id = assigned.employee_id
        join public.employee_private as person on person.employee_id = employee.id
        where assigned.tour_id = tour.id
          and assigned.resolution = 'resolved'
      ), '')
      else null
    end as assignee_names
  from public.deals as deal
  join public.tours as tour on tour.id = deal.tour_id
  join public.shows as show on show.id = tour.show_id
  join caller on true
  where case scope
    when 'mine' then exists (
      select 1
      from public.tour_assignments as assigned
      join caller as me on me.employee_id = assigned.employee_id
      where assigned.tour_id = tour.id
        and assigned.resolution = 'resolved'
    )
    when 'team' then (
      exists (
        select 1
        from public.retained_member_assignments as retained
        join public.tour_road_teams as stored
          on stored.tour_id = retained.tour_id
         and stored.team_id = retained.team_id
        join caller as me on me.employee_id = retained.employee_id
        where retained.tour_id = tour.id
      )
      or (
        not exists (
          select 1
          from public.retained_team_snapshots as snap
          where snap.tour_id = tour.id
        )
        and exists (
          select 1
          from public.tour_road_teams as stored
          join public.team_memberships as lead_team
            on lead_team.team_id = stored.team_id
          join caller as me on me.employee_id = lead_team.employee_id
          where stored.tour_id = tour.id
        )
      )
    )
    when 'all' then true
    else false
  end
  order by show.name, tour.booking_id
$$;

create or replace function public.deal_note_allowed(target_deal uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.employee_private as person
    join public.employees as employee on employee.id = person.employee_id
    where (select auth.uid()) is not null
      and person.auth_user_id = (select auth.uid())
      and exists (
        select 1
        from public.deals as deal
        where deal.id = target_deal
      )
      and (
        exists (
          select 1
          from public.employee_roles as role_row
          where role_row.employee_id = employee.id
            and role_row.role in ('support'::public.employee_role, 'admin'::public.employee_role)
        )
        or exists (
          select 1
          from public.employee_roles as role_row
          join public.deals as deal on deal.id = target_deal
          join public.tour_assignments as assigned
            on assigned.tour_id = deal.tour_id
           and assigned.employee_id = employee.id
           and assigned.resolution = 'resolved'
          where role_row.employee_id = employee.id
            and role_row.role in ('rep'::public.employee_role, 'team_lead'::public.employee_role)
        )
        or exists (
          select 1
          from public.employee_roles as role_row
          join public.deals as deal on deal.id = target_deal
          where role_row.employee_id = employee.id
            and role_row.role = 'team_lead'::public.employee_role
            and (
              exists (
                select 1
                from public.retained_member_assignments as retained
                join public.tour_road_teams as stored
                  on stored.tour_id = retained.tour_id
                 and stored.team_id = retained.team_id
                where retained.tour_id = deal.tour_id
                  and retained.employee_id = employee.id
              )
              or (
                not exists (
                  select 1
                  from public.retained_team_snapshots as snap
                  where snap.tour_id = deal.tour_id
                )
                and exists (
                  select 1
                  from public.tour_road_teams as stored
                  join public.team_memberships as membership
                    on membership.team_id = stored.team_id
                   and membership.employee_id = employee.id
                  where stored.tour_id = deal.tour_id
                )
              )
            )
        )
      )
  )
$$;

create function public.snapshot_retained_members()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  with marker as (
    insert into public.retained_team_snapshots (tour_id, team_id)
    values (new.tour_id, new.team_id)
    on conflict (tour_id, team_id) do nothing
    returning tour_id, team_id
  )
  insert into public.retained_member_assignments (tour_id, team_id, employee_id)
  select marker.tour_id, marker.team_id, membership.employee_id
  from marker
  join public.team_memberships as membership
    on membership.team_id = marker.team_id;
  return new;
end;
$$;

revoke all on function public.snapshot_retained_members() from public, anon, authenticated;

create trigger tour_road_teams_snapshot_members
after insert on public.tour_road_teams
for each row execute function public.snapshot_retained_members();

alter table public.permissions enable row level security;
alter table public.permissions force row level security;
alter table public.role_permissions enable row level security;
alter table public.role_permissions force row level security;
alter table public.retained_team_snapshots enable row level security;
alter table public.retained_team_snapshots force row level security;
alter table public.retained_member_assignments enable row level security;
alter table public.retained_member_assignments force row level security;

revoke all on table
  public.permissions,
  public.role_permissions,
  public.retained_team_snapshots,
  public.retained_member_assignments
from public, anon, authenticated;
