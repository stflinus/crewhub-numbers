-- Sales projects group Master Manifest shows (seminars) for P&L and reporting.
-- Shows remain owned by the manifest; this layer does not create alternate show rows.
-- Shared project expenses allocate evenly across currently linked shows at report time.
-- Location catalog supports filtering; it does not rewrite tour or show source text.

create table public.sales_projects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  notes text,
  archived boolean not null default false,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  created_by uuid not null references public.people (id),
  constraint sales_projects_name_nonempty check (pg_catalog.btrim(name) <> '')
);

create unique index sales_projects_name_unique
  on public.sales_projects (pg_catalog.lower(pg_catalog.btrim(name)))
  where archived = false;

create table public.sales_project_shows (
  project_id uuid not null references public.sales_projects (id) on delete cascade,
  show_id uuid not null references public.shows (id) on delete cascade,
  primary key (project_id, show_id)
);

create index sales_project_shows_show_id_idx on public.sales_project_shows (show_id);

create table public.sales_project_expenses (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.sales_projects (id) on delete cascade,
  description text not null,
  category text not null,
  amount numeric(12, 2) not null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_by uuid not null references public.people (id),
  constraint sales_project_expenses_description_nonempty check (pg_catalog.btrim(description) <> ''),
  constraint sales_project_expenses_category check (
    category in ('commissions', 'hotels', 'flights', 'venues', 'marketing', 'dialer', 'supplies', 'other')
  ),
  constraint sales_project_expenses_amount check (amount >= 0 and amount = pg_catalog.round(amount, 2))
);

create index sales_project_expenses_project_id_idx on public.sales_project_expenses (project_id);

-- Optional admin annotations for manifest-backed shows (seminars).
create table public.show_seminar_meta (
  show_id uuid primary key references public.shows (id) on delete cascade,
  notes text,
  archived boolean not null default false,
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_by uuid not null references public.people (id)
);

-- Location catalog for filtering. Names match against show titles / tour location_text.
create table public.sales_locations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  notes text,
  archived boolean not null default false,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  created_by uuid not null references public.people (id),
  constraint sales_locations_name_nonempty check (pg_catalog.btrim(name) <> '')
);

create unique index sales_locations_name_unique
  on public.sales_locations (pg_catalog.lower(pg_catalog.btrim(name)));

alter table public.sales_projects enable row level security;
alter table public.sales_projects force row level security;
alter table public.sales_project_shows enable row level security;
alter table public.sales_project_shows force row level security;
alter table public.sales_project_expenses enable row level security;
alter table public.sales_project_expenses force row level security;
alter table public.show_seminar_meta enable row level security;
alter table public.show_seminar_meta force row level security;
alter table public.sales_locations enable row level security;
alter table public.sales_locations force row level security;

revoke all on table public.sales_projects from public, anon, authenticated;
revoke all on table public.sales_project_shows from public, anon, authenticated;
revoke all on table public.sales_project_expenses from public, anon, authenticated;
revoke all on table public.show_seminar_meta from public, anon, authenticated;
revoke all on table public.sales_locations from public, anon, authenticated;

create function public.sales_projects_list(p_include_archived boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if public.app_me() is null then
    raise exception 'sales projects are closed' using errcode = '42501';
  end if;
  if not (
    public.app_has_role('admin'::public.app_role)
    or public.app_has_role('support'::public.app_role)
    or public.app_has_role('team_lead'::public.app_role)
    or public.app_has_role('rep'::public.app_role)
  ) then
    raise exception 'sales projects are closed' using errcode = '42501';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(listed.row_json order by listed.sort_name)
    from (
      select
        pg_catalog.lower(project.name) as sort_name,
        pg_catalog.jsonb_build_object(
          'id', project.id,
          'name', project.name,
          'notes', project.notes,
          'archived', project.archived,
          'createdAt', project.created_at,
          'updatedAt', project.updated_at,
          'showIds', coalesce((
            select pg_catalog.jsonb_agg(link.show_id order by show.name)
            from public.sales_project_shows as link
            join public.shows as show on show.id = link.show_id
            where link.project_id = project.id
          ), '[]'::jsonb),
          'shows', coalesce((
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'id', show.id,
                'name', show.name,
                'startsAt', show.starts_at,
                'endsAt', show.ends_at,
                'spreadsheetId', show.source_spreadsheet_id,
                'sheetId', show.source_sheet_id
              )
              order by show.name
            )
            from public.sales_project_shows as link
            join public.shows as show on show.id = link.show_id
            where link.project_id = project.id
          ), '[]'::jsonb),
          'expenses', coalesce((
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'id', expense.id,
                'description', expense.description,
                'category', expense.category,
                'amount', pg_catalog.to_char(expense.amount, 'FM9999999990.00')
              )
              order by expense.created_at, expense.id
            )
            from public.sales_project_expenses as expense
            where expense.project_id = project.id
          ), '[]'::jsonb)
        ) as row_json
      from public.sales_projects as project
      where p_include_archived or project.archived = false
    ) as listed
  ), '[]'::jsonb);
end;
$$;

create function public.sales_project_upsert(
  p_id uuid,
  p_name text,
  p_notes text,
  p_archived boolean,
  p_show_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me uuid := public.app_me();
  v_id uuid;
  v_name text := pg_catalog.btrim(coalesce(p_name, ''));
  v_notes text := nullif(pg_catalog.btrim(coalesce(p_notes, '')), '');
  v_show_ids uuid[] := coalesce(p_show_ids, '{}'::uuid[]);
begin
  if v_me is null or not public.app_has_role('admin'::public.app_role) then
    raise exception 'sales project write is closed' using errcode = '42501';
  end if;
  if v_name = '' then
    raise exception 'sales project name is not valid' using errcode = '22023';
  end if;
  if exists (
    select 1
    from unnest(v_show_ids) as wanted(id)
    where not exists (select 1 from public.shows as show where show.id = wanted.id)
  ) then
    raise exception 'sales project show is not valid' using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.sales_projects (name, notes, archived, created_by)
    values (v_name, v_notes, coalesce(p_archived, false), v_me)
    returning id into v_id;
  else
    update public.sales_projects as project
    set name = v_name,
        notes = v_notes,
        archived = coalesce(p_archived, false),
        updated_at = pg_catalog.clock_timestamp()
    where project.id = p_id
    returning project.id into v_id;
    if v_id is null then
      raise exception 'sales project is missing' using errcode = 'P0002';
    end if;
  end if;

  delete from public.sales_project_shows as link
  where link.project_id = v_id
    and link.show_id <> all (v_show_ids);

  insert into public.sales_project_shows (project_id, show_id)
  select v_id, wanted.id
  from unnest(v_show_ids) as wanted(id)
  on conflict do nothing;

  return public.sales_projects_list(true);
end;
$$;

create function public.sales_project_delete(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
begin
  if public.app_me() is null or not public.app_has_role('admin'::public.app_role) then
    raise exception 'sales project write is closed' using errcode = '42501';
  end if;
  delete from public.sales_projects as project where project.id = p_id;
  return public.sales_projects_list(true);
end;
$$;

create function public.sales_project_expense_set(
  p_id uuid,
  p_project_id uuid,
  p_description text,
  p_category text,
  p_amount numeric
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me uuid := public.app_me();
  v_description text := pg_catalog.btrim(coalesce(p_description, ''));
begin
  if v_me is null or not public.app_has_role('admin'::public.app_role) then
    raise exception 'sales project expense write is closed' using errcode = '42501';
  end if;
  if v_description = ''
    or p_category not in ('commissions', 'hotels', 'flights', 'venues', 'marketing', 'dialer', 'supplies', 'other')
    or p_amount is null
    or p_amount < 0
    or p_amount <> pg_catalog.round(p_amount, 2)
    or not exists (select 1 from public.sales_projects as project where project.id = p_project_id)
  then
    raise exception 'sales project expense is not valid' using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.sales_project_expenses (project_id, description, category, amount, updated_by)
    values (p_project_id, v_description, p_category, p_amount, v_me);
  else
    update public.sales_project_expenses as expense
    set description = v_description,
        category = p_category,
        amount = p_amount,
        updated_at = pg_catalog.clock_timestamp(),
        updated_by = v_me
    where expense.id = p_id
      and expense.project_id = p_project_id;
    if not found then
      raise exception 'sales project expense is missing' using errcode = 'P0002';
    end if;
  end if;

  return public.sales_projects_list(true);
end;
$$;

create function public.sales_project_expense_delete(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
begin
  if public.app_me() is null or not public.app_has_role('admin'::public.app_role) then
    raise exception 'sales project expense write is closed' using errcode = '42501';
  end if;
  delete from public.sales_project_expenses as expense where expense.id = p_id;
  return public.sales_projects_list(true);
end;
$$;

create function public.sales_seminars_list()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if public.app_me() is null or not (
    public.app_has_role('admin'::public.app_role)
    or public.app_has_role('support'::public.app_role)
  ) then
    raise exception 'sales seminars are closed' using errcode = '42501';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(listed.row_json order by listed.sort_name)
    from (
      select
        pg_catalog.lower(show.name) as sort_name,
        pg_catalog.jsonb_build_object(
          'id', show.id,
          'name', show.name,
          'startsAt', show.starts_at,
          'endsAt', show.ends_at,
          'spreadsheetId', show.source_spreadsheet_id,
          'sheetId', show.source_sheet_id,
          'notes', meta.notes,
          'archived', coalesce(meta.archived, false),
          'projectIds', coalesce((
            select pg_catalog.jsonb_agg(link.project_id order by project.name)
            from public.sales_project_shows as link
            join public.sales_projects as project on project.id = link.project_id
            where link.show_id = show.id
          ), '[]'::jsonb),
          'locationLabel', nullif(pg_catalog.btrim(split_part(show.name, ' — ', 1)), '')
        ) as row_json
      from public.shows as show
      left join public.show_seminar_meta as meta on meta.show_id = show.id
    ) as listed
  ), '[]'::jsonb);
end;
$$;

create function public.show_seminar_meta_set(
  p_show_id uuid,
  p_notes text,
  p_archived boolean
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me uuid := public.app_me();
  v_notes text := nullif(pg_catalog.btrim(coalesce(p_notes, '')), '');
begin
  if v_me is null or not public.app_has_role('admin'::public.app_role) then
    raise exception 'seminar meta write is closed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.shows as show where show.id = p_show_id) then
    raise exception 'seminar is missing' using errcode = 'P0002';
  end if;

  insert into public.show_seminar_meta (show_id, notes, archived, updated_by)
  values (p_show_id, v_notes, coalesce(p_archived, false), v_me)
  on conflict (show_id) do update
    set notes = excluded.notes,
        archived = excluded.archived,
        updated_at = pg_catalog.clock_timestamp(),
        updated_by = excluded.updated_by;

  return public.sales_seminars_list();
end;
$$;

create function public.sales_locations_list(p_include_archived boolean default true)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if public.app_me() is null or not (
    public.app_has_role('admin'::public.app_role)
    or public.app_has_role('support'::public.app_role)
    or public.app_has_role('team_lead'::public.app_role)
    or public.app_has_role('rep'::public.app_role)
  ) then
    raise exception 'sales locations are closed' using errcode = '42501';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(listed.row_json order by listed.sort_name)
    from (
      select
        pg_catalog.lower(location.name) as sort_name,
        pg_catalog.jsonb_build_object(
          'id', location.id,
          'name', location.name,
          'notes', location.notes,
          'archived', location.archived,
          'createdAt', location.created_at,
          'updatedAt', location.updated_at
        ) as row_json
      from public.sales_locations as location
      where p_include_archived or location.archived = false
    ) as listed
  ), '[]'::jsonb);
end;
$$;

create function public.sales_location_upsert(
  p_id uuid,
  p_name text,
  p_notes text,
  p_archived boolean
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_me uuid := public.app_me();
  v_name text := pg_catalog.btrim(coalesce(p_name, ''));
  v_notes text := nullif(pg_catalog.btrim(coalesce(p_notes, '')), '');
begin
  if v_me is null or not public.app_has_role('admin'::public.app_role) then
    raise exception 'sales location write is closed' using errcode = '42501';
  end if;
  if v_name = '' then
    raise exception 'sales location name is not valid' using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.sales_locations (name, notes, archived, created_by)
    values (v_name, v_notes, coalesce(p_archived, false), v_me);
  else
    update public.sales_locations as location
    set name = v_name,
        notes = v_notes,
        archived = coalesce(p_archived, false),
        updated_at = pg_catalog.clock_timestamp()
    where location.id = p_id;
    if not found then
      raise exception 'sales location is missing' using errcode = 'P0002';
    end if;
  end if;

  return public.sales_locations_list(true);
end;
$$;

create function public.sales_location_delete(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
begin
  if public.app_me() is null or not public.app_has_role('admin'::public.app_role) then
    raise exception 'sales location write is closed' using errcode = '42501';
  end if;
  delete from public.sales_locations as location where location.id = p_id;
  return public.sales_locations_list(true);
end;
$$;

revoke all on function public.sales_projects_list(boolean) from public, anon;
revoke all on function public.sales_project_upsert(uuid, text, text, boolean, uuid[]) from public, anon;
revoke all on function public.sales_project_delete(uuid) from public, anon;
revoke all on function public.sales_project_expense_set(uuid, uuid, text, text, numeric) from public, anon;
revoke all on function public.sales_project_expense_delete(uuid) from public, anon;
revoke all on function public.sales_seminars_list() from public, anon;
revoke all on function public.show_seminar_meta_set(uuid, text, boolean) from public, anon;
revoke all on function public.sales_locations_list(boolean) from public, anon;
revoke all on function public.sales_location_upsert(uuid, text, text, boolean) from public, anon;
revoke all on function public.sales_location_delete(uuid) from public, anon;

grant execute on function public.sales_projects_list(boolean) to authenticated;
grant execute on function public.sales_project_upsert(uuid, text, text, boolean, uuid[]) to authenticated;
grant execute on function public.sales_project_delete(uuid) to authenticated;
grant execute on function public.sales_project_expense_set(uuid, uuid, text, text, numeric) to authenticated;
grant execute on function public.sales_project_expense_delete(uuid) to authenticated;
grant execute on function public.sales_seminars_list() to authenticated;
grant execute on function public.show_seminar_meta_set(uuid, text, boolean) to authenticated;
grant execute on function public.sales_locations_list(boolean) to authenticated;
grant execute on function public.sales_location_upsert(uuid, text, text, boolean) to authenticated;
grant execute on function public.sales_location_delete(uuid) to authenticated;

notify pgrst, 'reload schema';
