-- Tours and written deals.
-- A tour is one source booking. YES, POP, and NQ mean the client attended.
-- Those three categories stay distinct. Any other SHOW value is stored and is not attended.
-- An active attended tour must have resolved rep assignments.
-- An unresolved attended source row is flagged and does not become a tour.
-- Assignments live on the tour. A valid sale price creates one Pending deal
-- only when 1–4 employees are resolved.
-- A tour's road teams are established from those assignments and then retained.
-- A rep's later or extra memberships do not add team-lead access.
-- Appointment CONF/CXL stays on the tour. It does not set the deal status.
-- Call-center team text stays separate from road-team membership.
-- Source identity is spreadsheet id, sheet id, and booking id.
-- Import updates source cells and does not remove override rows.
-- This slice does not apply override rows and does not edit deal status.
-- The foundation tables stay closed. These tables stay closed.
-- Run this whole script once, after the employee directory migration. It commits on success.

begin;

alter table public.shows
  add column source_spreadsheet_id text,
  add column source_sheet_id bigint,
  add constraint shows_source_identity_pair check (
    (
      source_spreadsheet_id is null
      and source_sheet_id is null
    )
    or (
      source_spreadsheet_id is not null
      and source_sheet_id is not null
      and char_length(btrim(source_spreadsheet_id)) > 0
    )
  );

comment on table public.shows is
  'Shows. A source show stores its spreadsheet and sheet identity. Sale amounts stay on deals.';

comment on column public.shows.source_spreadsheet_id is
  'Source spreadsheet identity. Paired with source_sheet_id. A tab rename does not change this pair.';

comment on column public.shows.source_sheet_id is
  'Source sheet identity. Row movement inside the sheet does not change it.';

create unique index shows_source_identity_key
  on public.shows (source_spreadsheet_id, source_sheet_id)
  where source_spreadsheet_id is not null;

create table public.employee_source_names (
  source_name text not null,
  employee_id uuid not null references public.employees (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (source_name, employee_id),
  constraint employee_source_names_not_blank check (char_length(btrim(source_name)) > 0),
  constraint employee_source_names_trimmed check (source_name = btrim(source_name))
);

comment on table public.employee_source_names is
  'Explicit salesman-token mappings. More than one employee for a token is ambiguous. Legal names are not consulted.';

create table public.tours (
  id uuid primary key default gen_random_uuid(),
  show_id uuid not null references public.shows (id) on delete cascade,
  source_spreadsheet_id text not null,
  source_sheet_id bigint not null,
  booking_id text not null,
  source_row integer not null,
  client_given_name text not null default '',
  client_family_name text not null default '',
  client_email text not null default '',
  client_cell text not null default '',
  location_text text not null default '',
  appointment_time text not null default '',
  resort_name text not null default '',
  caller_name text not null default '',
  call_center_team text not null default '',
  booking_date text not null default '',
  conf_cxl text not null default '',
  show_code text not null default '',
  attended boolean not null,
  salesman_text text not null default '',
  sale_price_text text not null default '',
  pop_nq_reason text not null default '',
  source_notes text not null default '',
  column_e text not null default '',
  assignment_hold text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tours_source_identity_key unique (
    source_spreadsheet_id,
    source_sheet_id,
    booking_id
  ),
  constraint tours_booking_id_not_blank check (char_length(btrim(booking_id)) > 0),
  constraint tours_booking_id_trimmed check (booking_id = btrim(booking_id)),
  constraint tours_source_row_positive check (source_row >= 1),
  constraint tours_attended_show_code check (
    attended = (show_code in ('YES', 'POP', 'NQ'))
  ),
  constraint tours_spreadsheet_not_blank check (
    char_length(btrim(source_spreadsheet_id)) > 0
  )
);

comment on table public.tours is
  'One active source booking. An attended row exists here only with resolved rep assignments.';

comment on column public.tours.call_center_team is
  'Manifest Team value. This is not a road-team membership and does not grant team-lead access.';

comment on column public.tours.conf_cxl is
  'Source appointment confirmation or cancellation. It is not the office deal status.';

comment on column public.tours.show_code is
  'Manifest SHOW value. YES, POP, and NQ are attended and stay distinct. Other values stay as supplied.';

comment on column public.tours.sale_price_text is
  'Source AMOUNT text. It is the sale price, not money collected.';

comment on column public.tours.assignment_hold is
  'Set when the latest salesman text was not applied, or when the retained road team is ambiguous. Null when assignments and road teams are current.';

comment on column public.tours.column_e is
  'Unlabeled source column. No business meaning is assigned here.';

create table public.tour_assignments (
  tour_id uuid not null references public.tours (id) on delete cascade,
  position integer not null,
  source_name text not null,
  employee_id uuid references public.employees (id) on delete restrict,
  resolution text not null,
  primary key (tour_id, position),
  constraint tour_assignments_position_positive check (position >= 1),
  constraint tour_assignments_resolution_known check (
    resolution in ('resolved', 'missing', 'ambiguous', 'duplicate_token', 'empty')
  ),
  constraint tour_assignments_resolution_employee check (
    (
      resolution = 'resolved'
      and employee_id is not null
    )
    or (
      resolution <> 'resolved'
      and employee_id is null
    )
  )
);

comment on table public.tour_assignments is
  'Check-in assignments parsed from SALESMAN. Stored on the tour for buyers and non-buyers.';

create type public.deal_status as enum (
  'pending',
  'paid_in_full',
  'canceled'
);

create table public.deals (
  id uuid primary key default gen_random_uuid(),
  tour_id uuid not null unique references public.tours (id) on delete cascade,
  sale_price numeric(12, 2) not null,
  confirmed_status public.deal_status not null default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint deals_sale_price_positive check (sale_price > 0)
);

comment on table public.deals is
  'One written deal for a tour. Created from a valid sale price and 1–4 resolved employees.';

comment on column public.deals.confirmed_status is
  'Office deal status. This slice creates Pending and has no client edit. Payment and cancellation updates wait for admin review and final approval.';

comment on column public.deals.sale_price is
  'Sale price copied from a valid source amount. An invalid later source amount does not delete the deal.';

create table public.tour_overrides (
  id uuid primary key default gen_random_uuid(),
  tour_id uuid not null references public.tours (id) on delete cascade,
  field_name text not null,
  override_value text not null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  constraint tour_overrides_field_not_blank check (char_length(btrim(field_name)) > 0),
  constraint tour_overrides_field_key unique (tour_id, field_name)
);

comment on table public.tour_overrides is
  'Room for an approved admin correction. Import does not update or delete these rows, and deal reads do not apply them yet.';

create table public.tour_source_flags (
  id uuid primary key default gen_random_uuid(),
  source_spreadsheet_id text not null,
  source_sheet_id bigint not null,
  booking_id text not null,
  source_row integer not null,
  show_code text not null,
  salesman_text text not null,
  sale_price_text text not null,
  client_given_name text not null default '',
  client_email text not null default '',
  flag_reason text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tour_source_flags_identity_key unique (
    source_spreadsheet_id,
    source_sheet_id,
    booking_id
  ),
  constraint tour_source_flags_booking_id_not_blank check (char_length(btrim(booking_id)) > 0),
  constraint tour_source_flags_reason_not_blank check (char_length(btrim(flag_reason)) > 0),
  constraint tour_source_flags_source_row_positive check (source_row >= 1)
);

comment on table public.tour_source_flags is
  'Unresolved attended source rows held for correction. These rows are not active tours.';

create table public.tour_road_teams (
  tour_id uuid not null references public.tours (id) on delete cascade,
  team_id uuid not null references public.teams (id) on delete restrict,
  primary key (tour_id, team_id)
);

comment on table public.tour_road_teams is
  'Road teams established for one tour and retained. Extra memberships added later are not inserted here.';

create index tours_show_id_idx on public.tours (show_id);
create index tour_road_teams_team_id_idx on public.tour_road_teams (team_id);
create index tour_assignments_employee_id_idx on public.tour_assignments (employee_id);

create trigger tours_set_updated_at
before update on public.tours
for each row
execute function public.set_updated_at();

create trigger deals_set_updated_at
before update on public.deals
for each row
execute function public.set_updated_at();

create trigger tour_source_flags_set_updated_at
before update on public.tour_source_flags
for each row
execute function public.set_updated_at();

alter table public.employee_source_names enable row level security;
alter table public.tours enable row level security;
alter table public.tour_assignments enable row level security;
alter table public.deals enable row level security;
alter table public.tour_overrides enable row level security;
alter table public.tour_source_flags enable row level security;
alter table public.tour_road_teams enable row level security;

alter table public.employee_source_names force row level security;
alter table public.tours force row level security;
alter table public.tour_assignments force row level security;
alter table public.deals force row level security;
alter table public.tour_overrides force row level security;
alter table public.tour_source_flags force row level security;
alter table public.tour_road_teams force row level security;

revoke all on table public.employee_source_names from public, anon, authenticated;
revoke all on table public.tours from public, anon, authenticated;
revoke all on table public.tour_assignments from public, anon, authenticated;
revoke all on table public.deals from public, anon, authenticated;
revoke all on table public.tour_overrides from public, anon, authenticated;
revoke all on table public.tour_source_flags from public, anon, authenticated;
revoke all on table public.tour_road_teams from public, anon, authenticated;

grant select, insert, update, delete on table
  public.employee_source_names,
  public.tours,
  public.tour_assignments,
  public.deals,
  public.tour_overrides,
  public.tour_source_flags,
  public.tour_road_teams
to service_role;

-- A sale price is valid when the trimmed text is a positive number.
-- An optional leading $ and thousands commas are accepted. Zero, blanks, and other text are not.
-- At most two decimal places are accepted.
create function public.sale_price_amount(source_text text)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
  trimmed text := btrim(coalesce(source_text, ''));
  normalized text;
  amount numeric;
begin
  if trimmed !~ '^\$?([0-9]{1,3}(,[0-9]{3})+|[0-9]+)(\.[0-9]{1,2})?$' then
    return null;
  end if;

  normalized := replace(ltrim(trimmed, '$'), ',', '');
  amount := normalized::numeric;
  if amount <= 0 then
    return null;
  end if;

  return amount;
end;
$$;

comment on function public.sale_price_amount(text) is
  'Parses a source sale price. Returns null when the text is not a positive amount.';

-- Splits a salesman cell on / \ and & and trims each token. Empty tokens are kept.
-- A blank cell has no tokens. Other punctuation, including commas and the word and, stays inside a token.
create function public.salesman_tokens(source_text text)
returns table (
  token_position integer,
  source_name text
)
language sql
immutable
set search_path = ''
as $$
  select split.ord::integer, btrim(split.part)
  from regexp_split_to_table(coalesce(source_text, ''), '[/\\&]') with ordinality as split(part, ord)
  where btrim(coalesce(source_text, '')) <> ''
$$;

comment on function public.salesman_tokens(text) is
  'Salesman tokens in source order. Separators are / \ and & only.';

create function public.preview_tour_assignments(source_salesman text)
returns table (
  token_position integer,
  source_name text,
  employee_id uuid,
  resolution text
)
language sql
stable
security definer
set search_path = ''
as $$
  with tokens as (
    select
      token.token_position,
      token.source_name,
      count(*) filter (where token.source_name <> '')
        over (partition by token.source_name) as name_count
    from public.salesman_tokens(source_salesman) as token
  ),
  classified as (
    select
      tokens.token_position,
      tokens.source_name,
      tokens.name_count,
      (
        select count(*)
        from public.employee_source_names as mapping
        where mapping.source_name = tokens.source_name
      ) as mapping_count
    from tokens
  )
  select
    classified.token_position,
    classified.source_name,
    case
      when classified.source_name <> ''
        and classified.name_count = 1
        and classified.mapping_count = 1
      then (
        select mapping.employee_id
        from public.employee_source_names as mapping
        where mapping.source_name = classified.source_name
      )
      else null
    end as employee_id,
    case
      when classified.source_name = '' then 'empty'
      when classified.name_count > 1 then 'duplicate_token'
      when classified.mapping_count = 0 then 'missing'
      when classified.mapping_count = 1 then 'resolved'
      else 'ambiguous'
    end as resolution
  from classified
  order by classified.token_position
$$;

comment on function public.preview_tour_assignments(text) is
  'Resolves salesman tokens through explicit mappings. Missing and ambiguous tokens resolve no employee.';

create function public.assignment_hold_reason(
  source_attended boolean,
  source_salesman text
)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select string_agg(reason.issue, ' ' order by reason.sort_order)
      from (
        select 'empty_token'::text as issue, 1 as sort_order
        where exists (
          select 1
          from public.preview_tour_assignments(source_salesman) as row
          where row.resolution = 'empty'
        )
        union all
        select 'duplicate_token', 2
        where exists (
          select 1
          from public.preview_tour_assignments(source_salesman) as row
          where row.resolution = 'duplicate_token'
        )
        union all
        select 'missing_mapping', 3
        where exists (
          select 1
          from public.preview_tour_assignments(source_salesman) as row
          where row.resolution = 'missing'
        )
        union all
        select 'ambiguous_mapping', 4
        where exists (
          select 1
          from public.preview_tour_assignments(source_salesman) as row
          where row.resolution = 'ambiguous'
        )
        union all
        select 'more_than_four', 5
        where exists (
          select 1
          from (
            select
              count(*) filter (where row.resolution <> 'resolved') as unresolved_count,
              count(distinct row.employee_id) filter (where row.resolution = 'resolved') as rep_count
            from public.preview_tour_assignments(source_salesman) as row
          ) as counts
          where counts.unresolved_count = 0
            and counts.rep_count > 4
        )
      ) as reason
    ),
    case
      when source_attended then 'attended_unassigned'
      else 'unassigned'
    end
  )
$$;

comment on function public.assignment_hold_reason(boolean, text) is
  'Why a salesman cell did not resolve to 1–4 employees.';

create function public.reject_deal_without_assignees()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  rep_count integer;
  unresolved_count integer;
begin
  select
    count(distinct assignment.employee_id) filter (where assignment.resolution = 'resolved'),
    count(*) filter (where assignment.resolution <> 'resolved')
  into rep_count, unresolved_count
  from public.tour_assignments as assignment
  where assignment.tour_id = new.tour_id;

  if unresolved_count <> 0 or rep_count < 1 or rep_count > 4 then
    raise exception 'a written deal requires 1 to 4 resolved employees'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

comment on function public.reject_deal_without_assignees() is
  'Rejects a written deal unless the tour has 1–4 resolved employees and no unresolved tokens.';

create trigger deals_require_assignees
before insert or update of tour_id on public.deals
for each row
execute function public.reject_deal_without_assignees();

create function public.reject_broken_deal_assignments()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  affected_tour uuid;
  rep_count integer;
  unresolved_count integer;
begin
  affected_tour := coalesce(new.tour_id, old.tour_id);
  if not exists (
    select 1
    from public.deals as deal
    where deal.tour_id = affected_tour
  ) then
    return null;
  end if;

  select
    count(distinct assignment.employee_id) filter (where assignment.resolution = 'resolved'),
    count(*) filter (where assignment.resolution <> 'resolved')
  into rep_count, unresolved_count
  from public.tour_assignments as assignment
  where assignment.tour_id = affected_tour;

  if unresolved_count <> 0 or rep_count < 1 or rep_count > 4 then
    raise exception 'a written deal requires 1 to 4 resolved employees'
      using errcode = '23514';
  end if;

  return null;
end;
$$;

comment on function public.reject_broken_deal_assignments() is
  'Keeps a written deal attached to 1–4 resolved employees after assignment changes commit.';

create constraint trigger tour_assignments_keep_deal_reps
after insert or update or delete on public.tour_assignments
deferrable initially deferred
for each row
execute function public.reject_broken_deal_assignments();

create function public.reject_unassigned_attended_tour()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  affected_tour uuid;
  is_attended boolean;
  rep_count integer;
  unresolved_count integer;
begin
  if tg_table_name = 'tours' then
    affected_tour := coalesce(new.id, old.id);
  else
    affected_tour := coalesce(new.tour_id, old.tour_id);
  end if;

  select tour.attended
  into is_attended
  from public.tours as tour
  where tour.id = affected_tour;

  if not coalesce(is_attended, false) then
    return null;
  end if;

  select
    count(distinct assignment.employee_id) filter (where assignment.resolution = 'resolved'),
    count(*) filter (where assignment.resolution <> 'resolved')
  into rep_count, unresolved_count
  from public.tour_assignments as assignment
  where assignment.tour_id = affected_tour;

  if unresolved_count <> 0 or rep_count < 1 then
    raise exception 'an attended tour requires resolved rep assignments'
      using errcode = '23514';
  end if;

  return null;
end;
$$;

comment on function public.reject_unassigned_attended_tour() is
  'An attended tour cannot be stored without resolved rep assignments.';

create constraint trigger tours_require_resolved_reps
after insert or update on public.tours
deferrable initially deferred
for each row
execute function public.reject_unassigned_attended_tour();

create constraint trigger tour_assignments_require_resolved_reps
after insert or update or delete on public.tour_assignments
deferrable initially deferred
for each row
execute function public.reject_unassigned_attended_tour();

-- The retained road team is the one team shared by every resolved assignee.
-- If there is no single shared team, but every assignee has exactly one team,
-- those teams are retained. That covers a real split without using anyone's extra teams.
-- Once stored, later memberships are not added. A team is removed only when none of the
-- current assignees still belong to it.
create function public.sync_tour_road_teams(affected_tour uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  assignee_count integer;
  common_count integer;
  stored_count integer;
begin
  select count(*)
  into stored_count
  from public.tour_road_teams as stored
  where stored.tour_id = affected_tour;

  if stored_count > 0 then
    delete from public.tour_road_teams as stored
    where stored.tour_id = affected_tour
      and not exists (
        select 1
        from public.tour_assignments as assigned
        join public.team_memberships as membership
          on membership.employee_id = assigned.employee_id
          and membership.team_id = stored.team_id
        where assigned.tour_id = affected_tour
          and assigned.resolution = 'resolved'
      );

    if exists (
      select 1
      from public.tour_road_teams as stored
      where stored.tour_id = affected_tour
    ) then
      return 'retained';
    end if;

    return 'cleared';
  end if;

  select count(distinct assigned.employee_id)
  into assignee_count
  from public.tour_assignments as assigned
  where assigned.tour_id = affected_tour
    and assigned.resolution = 'resolved';

  select count(*)
  into common_count
  from (
    select membership.team_id
    from public.tour_assignments as assigned
    join public.team_memberships as membership
      on membership.employee_id = assigned.employee_id
    where assigned.tour_id = affected_tour
      and assigned.resolution = 'resolved'
    group by membership.team_id
    having count(distinct assigned.employee_id) = assignee_count
  ) as common_team;

  if common_count = 1 then
    insert into public.tour_road_teams (tour_id, team_id)
    select affected_tour, membership.team_id
    from public.tour_assignments as assigned
    join public.team_memberships as membership
      on membership.employee_id = assigned.employee_id
    where assigned.tour_id = affected_tour
      and assigned.resolution = 'resolved'
    group by membership.team_id
    having count(distinct assigned.employee_id) = assignee_count;
    return 'established';
  end if;

  if assignee_count > 0 and not exists (
    select 1
    from public.tour_assignments as assigned
    where assigned.tour_id = affected_tour
      and assigned.resolution = 'resolved'
      and (
        select count(*)
        from public.team_memberships as membership
        where membership.employee_id = assigned.employee_id
      ) <> 1
  ) then
    insert into public.tour_road_teams (tour_id, team_id)
    select distinct affected_tour, membership.team_id
    from public.tour_assignments as assigned
    join public.team_memberships as membership
      on membership.employee_id = assigned.employee_id
    where assigned.tour_id = affected_tour
      and assigned.resolution = 'resolved';
    return 'established';
  end if;

  if exists (
    select 1
    from public.tour_assignments as assigned
    join public.team_memberships as membership
      on membership.employee_id = assigned.employee_id
    where assigned.tour_id = affected_tour
      and assigned.resolution = 'resolved'
  ) then
    return 'ambiguous';
  end if;

  return 'unteamed';
end;
$$;

comment on function public.sync_tour_road_teams(uuid) is
  'Establishes or retains a tour road team. Does not add a team from a rep’s extra memberships.';

create function public.upsert_tour_source_flag(
  p_spreadsheet text,
  p_sheet bigint,
  p_booking text,
  p_row integer,
  p_show_code text,
  p_salesman text,
  p_sale_price text,
  p_given_name text,
  p_email text,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.tour_source_flags (
    source_spreadsheet_id,
    source_sheet_id,
    booking_id,
    source_row,
    show_code,
    salesman_text,
    sale_price_text,
    client_given_name,
    client_email,
    flag_reason
  )
  values (
    p_spreadsheet,
    p_sheet,
    p_booking,
    p_row,
    p_show_code,
    p_salesman,
    p_sale_price,
    p_given_name,
    p_email,
    p_reason
  )
  on conflict on constraint tour_source_flags_identity_key
  do update set
    source_row = excluded.source_row,
    show_code = excluded.show_code,
    salesman_text = excluded.salesman_text,
    sale_price_text = excluded.sale_price_text,
    client_given_name = excluded.client_given_name,
    client_email = excluded.client_email,
    flag_reason = excluded.flag_reason;
end;
$$;

comment on function public.upsert_tour_source_flag(text, bigint, text, integer, text, text, text, text, text, text) is
  'Records an unresolved attended source row without creating an active tour.';

-- Replaces source cells for one unique booking identity.
-- A repeated booking id in the same payload is rejected and does not change the stored client.
-- A missing booking is left in place. Row movement updates source_row on the same tour.
-- When the salesman text resolves, assignments are replaced and the road team is established or retained.
-- A valid sale price then creates the Pending deal, or updates the stored sale price, only for 1–4 reps.
-- It does not change confirmed_status.
-- An unresolved attended row is flagged. It does not create an active tour.
-- When an active tour already has resolved reps, a bad later source leaves those reps and the retained road team in place.
-- Override rows are not updated, deleted, or applied.
create function public.apply_tour_import(payload jsonb)
returns table (
  booking_id text,
  outcome text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_spreadsheet text;
  v_sheet bigint;
  v_title text;
  v_show_id uuid;
  v_item jsonb;
  v_booking text;
  v_row_text text;
  v_row integer;
  v_tour_id uuid;
  v_existing_deal boolean;
  v_price numeric;
  v_attended boolean;
  v_show_code text;
  v_salesman text;
  v_sale_text text;
  v_token_count integer;
  v_unresolved integer;
  v_distinct_reps integer;
  v_resolved boolean;
  v_deal_ready boolean;
  v_duplicate_ids text[];
  v_hold text;
  v_team_state text;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'tour import payload must be an object'
      using errcode = '22023';
  end if;

  v_spreadsheet := btrim(coalesce(payload ->> 'spreadsheetId', ''));
  if coalesce(payload ->> 'sheetId', '') !~ '^[0-9]+$' then
    raise exception 'tour import sheet id is invalid'
      using errcode = '22023';
  end if;
  v_sheet := (payload ->> 'sheetId')::bigint;
  v_title := btrim(coalesce(payload ->> 'tabTitle', ''));
  if v_spreadsheet = '' or v_title = '' then
    raise exception 'tour import source identity is incomplete'
      using errcode = '22023';
  end if;
  if jsonb_typeof(payload -> 'records') <> 'array' then
    raise exception 'tour import records must be an array'
      using errcode = '22023';
  end if;

  select coalesce(array_agg(duplicate_booking.booking_id), '{}'::text[])
  into v_duplicate_ids
  from (
    select btrim(item ->> 'bookingId') as booking_id
    from jsonb_array_elements(payload -> 'records') as item
    where jsonb_typeof(item) = 'object'
      and btrim(coalesce(item ->> 'bookingId', '')) <> ''
    group by 1
    having count(*) > 1
  ) as duplicate_booking;

  select show.id
  into v_show_id
  from public.shows as show
  where show.source_spreadsheet_id = v_spreadsheet
    and show.source_sheet_id = v_sheet;

  if v_show_id is null then
    insert into public.shows (name, source_spreadsheet_id, source_sheet_id)
    values (v_title, v_spreadsheet, v_sheet)
    returning id into v_show_id;
  else
    update public.shows
    set name = v_title
    where id = v_show_id;
  end if;

  for v_item in
    select item.value
    from jsonb_array_elements(payload -> 'records') as item(value)
  loop
    if jsonb_typeof(v_item) <> 'object' then
      return query select ''::text, 'rejected_invalid'::text;
      continue;
    end if;

    v_booking := btrim(coalesce(v_item ->> 'bookingId', ''));
    if v_booking = '' then
      return query select ''::text, 'rejected_blank'::text;
      continue;
    end if;

    if v_booking = any (v_duplicate_ids) then
      return query select v_booking, 'rejected_duplicate'::text;
      continue;
    end if;

    v_row_text := btrim(coalesce(v_item ->> 'sourceRow', ''));
    if v_row_text !~ '^[1-9][0-9]{0,6}$' then
      return query select v_booking, 'rejected_invalid'::text;
      continue;
    end if;
    v_row := v_row_text::integer;

    v_show_code := btrim(coalesce(v_item ->> 'showCode', ''));
    v_attended := v_show_code in ('YES', 'POP', 'NQ');
    v_salesman := btrim(coalesce(v_item ->> 'salesman', ''));
    v_sale_text := btrim(coalesce(v_item ->> 'salePrice', ''));
    v_price := public.sale_price_amount(v_sale_text);

    select tour.id
    into v_tour_id
    from public.tours as tour
    where tour.source_spreadsheet_id = v_spreadsheet
      and tour.source_sheet_id = v_sheet
      and tour.booking_id = v_booking;

    select
      count(*)::integer,
      count(*) filter (where resolved.resolution <> 'resolved')::integer,
      count(distinct resolved.employee_id) filter (
        where resolved.resolution = 'resolved'
      )::integer
    into v_token_count, v_unresolved, v_distinct_reps
    from public.preview_tour_assignments(v_salesman) as resolved;

    v_resolved := v_token_count > 0
      and coalesce(v_unresolved, 0) = 0
      and coalesce(v_distinct_reps, 0) >= 1;
    v_deal_ready := v_resolved and coalesce(v_distinct_reps, 0) <= 4;
    v_hold := public.assignment_hold_reason(v_attended, v_salesman);

    if v_attended and not v_resolved then
      perform public.upsert_tour_source_flag(
        v_spreadsheet,
        v_sheet,
        v_booking,
        v_row,
        v_show_code,
        v_salesman,
        v_sale_text,
        btrim(coalesce(v_item ->> 'firstName', '')),
        btrim(coalesce(v_item ->> 'email', '')),
        case
          when v_tour_id is null then v_hold
          else 'source_not_applied ' || v_hold
        end
      );

      if v_tour_id is not null then
        update public.tours as tour
        set
          source_row = v_row,
          client_given_name = btrim(coalesce(v_item ->> 'firstName', '')),
          client_family_name = btrim(coalesce(v_item ->> 'lastName', '')),
          client_email = btrim(coalesce(v_item ->> 'email', '')),
          client_cell = btrim(coalesce(v_item ->> 'cell', '')),
          location_text = btrim(coalesce(v_item ->> 'location', '')),
          appointment_time = btrim(coalesce(v_item ->> 'time', '')),
          resort_name = btrim(coalesce(v_item ->> 'resortName', '')),
          caller_name = btrim(coalesce(v_item ->> 'callerName', '')),
          call_center_team = btrim(coalesce(v_item ->> 'callCenterTeam', '')),
          booking_date = btrim(coalesce(v_item ->> 'bookingDate', '')),
          conf_cxl = btrim(coalesce(v_item ->> 'confCxl', '')),
          salesman_text = v_salesman,
          sale_price_text = v_sale_text,
          pop_nq_reason = btrim(coalesce(v_item ->> 'popNqReason', '')),
          source_notes = btrim(coalesce(v_item ->> 'notes', '')),
          column_e = btrim(coalesce(v_item ->> 'columnE', '')),
          show_code = case when tour.attended then v_show_code else tour.show_code end,
          attended = tour.attended,
          assignment_hold = 'source_not_applied ' || v_hold
        where tour.id = v_tour_id;
      end if;

      return query select v_booking, 'flagged'::text;
      continue;
    end if;

    if v_tour_id is null then
      insert into public.tours (
        show_id,
        source_spreadsheet_id,
        source_sheet_id,
        booking_id,
        source_row,
        client_given_name,
        client_family_name,
        client_email,
        client_cell,
        location_text,
        appointment_time,
        resort_name,
        caller_name,
        call_center_team,
        booking_date,
        conf_cxl,
        show_code,
        attended,
        salesman_text,
        sale_price_text,
        pop_nq_reason,
        source_notes,
        column_e
      )
      values (
        v_show_id,
        v_spreadsheet,
        v_sheet,
        v_booking,
        v_row,
        btrim(coalesce(v_item ->> 'firstName', '')),
        btrim(coalesce(v_item ->> 'lastName', '')),
        btrim(coalesce(v_item ->> 'email', '')),
        btrim(coalesce(v_item ->> 'cell', '')),
        btrim(coalesce(v_item ->> 'location', '')),
        btrim(coalesce(v_item ->> 'time', '')),
        btrim(coalesce(v_item ->> 'resortName', '')),
        btrim(coalesce(v_item ->> 'callerName', '')),
        btrim(coalesce(v_item ->> 'callCenterTeam', '')),
        btrim(coalesce(v_item ->> 'bookingDate', '')),
        btrim(coalesce(v_item ->> 'confCxl', '')),
        v_show_code,
        v_attended,
        v_salesman,
        v_sale_text,
        btrim(coalesce(v_item ->> 'popNqReason', '')),
        btrim(coalesce(v_item ->> 'notes', '')),
        btrim(coalesce(v_item ->> 'columnE', ''))
      )
      returning id into v_tour_id;
    else
      update public.tours as tour
      set
        show_id = v_show_id,
        source_row = v_row,
        client_given_name = btrim(coalesce(v_item ->> 'firstName', '')),
        client_family_name = btrim(coalesce(v_item ->> 'lastName', '')),
        client_email = btrim(coalesce(v_item ->> 'email', '')),
        client_cell = btrim(coalesce(v_item ->> 'cell', '')),
        location_text = btrim(coalesce(v_item ->> 'location', '')),
        appointment_time = btrim(coalesce(v_item ->> 'time', '')),
        resort_name = btrim(coalesce(v_item ->> 'resortName', '')),
        caller_name = btrim(coalesce(v_item ->> 'callerName', '')),
        call_center_team = btrim(coalesce(v_item ->> 'callCenterTeam', '')),
        booking_date = btrim(coalesce(v_item ->> 'bookingDate', '')),
        conf_cxl = btrim(coalesce(v_item ->> 'confCxl', '')),
        show_code = v_show_code,
        attended = v_attended,
        salesman_text = v_salesman,
        sale_price_text = v_sale_text,
        pop_nq_reason = btrim(coalesce(v_item ->> 'popNqReason', '')),
        source_notes = btrim(coalesce(v_item ->> 'notes', '')),
        column_e = btrim(coalesce(v_item ->> 'columnE', ''))
      where tour.id = v_tour_id;
    end if;

    select exists (
      select 1
      from public.deals as deal
      where deal.tour_id = v_tour_id
    )
    into v_existing_deal;

    if v_existing_deal and not v_deal_ready then
      update public.tours
      set assignment_hold = 'source_not_applied ' || v_hold
      where id = v_tour_id;
    elsif v_resolved then
      delete from public.tour_assignments
      where tour_id = v_tour_id;

      insert into public.tour_assignments (
        tour_id,
        position,
        source_name,
        employee_id,
        resolution
      )
      select
        v_tour_id,
        resolved.token_position,
        resolved.source_name,
        resolved.employee_id,
        resolved.resolution
      from public.preview_tour_assignments(v_salesman) as resolved;

      v_team_state := public.sync_tour_road_teams(v_tour_id);
      update public.tours
      set assignment_hold = case
        when not v_deal_ready then 'more_than_four'
        when v_team_state in ('ambiguous', 'cleared') then 'ambiguous_road_team'
        else null
      end
      where id = v_tour_id;

      delete from public.tour_source_flags as flagged
      where flagged.source_spreadsheet_id = v_spreadsheet
        and flagged.source_sheet_id = v_sheet
        and flagged.booking_id = v_booking;

      if v_price is not null and v_deal_ready and not v_existing_deal then
        insert into public.deals (tour_id, sale_price)
        values (v_tour_id, v_price);
      elsif v_price is not null and v_deal_ready and v_existing_deal then
        update public.deals
        set sale_price = v_price
        where tour_id = v_tour_id;
      end if;
    else
      delete from public.tour_assignments
      where tour_id = v_tour_id;

      insert into public.tour_assignments (
        tour_id,
        position,
        source_name,
        employee_id,
        resolution
      )
      select
        v_tour_id,
        resolved.token_position,
        resolved.source_name,
        resolved.employee_id,
        resolved.resolution
      from public.preview_tour_assignments(v_salesman) as resolved;

      update public.tours
      set assignment_hold = case
        when v_token_count = 0 then null
        else v_hold
      end
      where id = v_tour_id;
    end if;

    return query select v_booking, 'applied'::text;
  end loop;
end;
$$;

comment on function public.apply_tour_import(jsonb) is
  'Stores source tours for one sheet. Rejects ambiguous booking ids. Does not call Google or edit deal status.';

-- Deal reads. required_role and scope are not client arguments.
-- Team-lead access uses only the road teams retained on the tour.
-- call_center_team is returned as its own text and is not used for access.
create function public.deal_list(required_role public.employee_role, scope text)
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
          and role_row.role = required_role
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
    when 'team' then exists (
      select 1
      from public.tour_road_teams as stored
      join public.team_memberships as lead_team
        on lead_team.team_id = stored.team_id
      join caller as me on me.employee_id = lead_team.employee_id
      where stored.tour_id = tour.id
    )
    when 'all' then true
    else false
  end
  order by show.name, tour.booking_id
$$;

comment on function public.deal_list(public.employee_role, text) is
  'Internal deal read. Clients call my_deals, team_deals, or all_deals instead.';

create function public.my_deals()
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
  select
    deal_id,
    booking_id,
    show_name,
    show_code,
    client_given_name,
    client_family_name,
    client_email,
    client_cell,
    sale_price,
    confirmed_status,
    appointment_conf_cxl,
    call_center_team,
    road_teams,
    assignee_ids,
    assignee_names
  from public.deal_list('rep'::public.employee_role, 'mine')
$$;

comment on function public.my_deals() is
  'Deals assigned to the signed-in rep, with that client’s name and contact details. Takes no id.';

create function public.team_deals()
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
  select
    deal_id,
    booking_id,
    show_name,
    show_code,
    client_given_name,
    client_family_name,
    client_email,
    client_cell,
    sale_price,
    confirmed_status,
    appointment_conf_cxl,
    call_center_team,
    road_teams,
    assignee_ids,
    assignee_names
  from public.deal_list('team_lead'::public.employee_role, 'team')
$$;

comment on function public.team_deals() is
  'Deals whose retained road team includes the signed-in team lead. Extra rep memberships do not grant access. Takes no id.';

create function public.all_deals()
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
  select
    deal_id,
    booking_id,
    show_name,
    show_code,
    client_given_name,
    client_family_name,
    client_email,
    client_cell,
    sale_price,
    confirmed_status,
    appointment_conf_cxl,
    call_center_team,
    road_teams,
    assignee_ids,
    assignee_names
  from public.deal_list('admin'::public.employee_role, 'all')
$$;

comment on function public.all_deals() is
  'Every written deal for a signed-in admin, including client details and assignee legal names. Takes no id.';

revoke all on function public.sale_price_amount(text) from public, anon, authenticated;
revoke all on function public.salesman_tokens(text) from public, anon, authenticated;
revoke all on function public.preview_tour_assignments(text) from public, anon, authenticated;
revoke all on function public.assignment_hold_reason(boolean, text) from public, anon, authenticated;
revoke all on function public.reject_unassigned_attended_tour() from public, anon, authenticated;
revoke all on function public.sync_tour_road_teams(uuid) from public, anon, authenticated;
revoke all on function public.upsert_tour_source_flag(text, bigint, text, integer, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.reject_deal_without_assignees() from public, anon, authenticated;
revoke all on function public.reject_broken_deal_assignments() from public, anon, authenticated;
revoke all on function public.apply_tour_import(jsonb) from public, anon, authenticated;
revoke all on function public.deal_list(public.employee_role, text) from public, anon, authenticated;
revoke all on function public.my_deals() from public, anon, authenticated;
revoke all on function public.team_deals() from public, anon, authenticated;
revoke all on function public.all_deals() from public, anon, authenticated;

grant execute on function public.apply_tour_import(jsonb) to service_role;
grant execute on function public.my_deals() to authenticated;
grant execute on function public.team_deals() to authenticated;
grant execute on function public.all_deals() to authenticated;

commit;
