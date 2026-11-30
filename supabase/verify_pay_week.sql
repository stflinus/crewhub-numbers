-- Saturday–Friday show weeks in America/Chicago.
-- Run after 20261129231000_pay_screen_counts_and_week.sql on a local database.
-- These checks do not write rows. Do not run this against the hosted database.

do $$
declare
  week_start date;
  week_end date;
  civil date;
  matches integer;
begin
  if has_function_privilege('authenticated', 'public.commission_show_week(date, date)', 'execute')
    or has_function_privilege('authenticated', 'public.verified_show_dates(text, bigint, text)', 'execute')
    or has_function_privilege('authenticated', 'public.chicago_civil_date(date)', 'execute')
    or has_function_privilege('authenticated', 'public.chicago_civil_date(timestamptz)', 'execute')
    or has_function_privilege('anon', 'public.commission_show_week(date, date)', 'execute') then
    raise exception 'A client can execute a show-week helper';
  end if;

  select public.chicago_civil_date(timestamptz '2026-11-21 04:30:00+00')
  into civil;
  if civil is distinct from date '2026-11-20' then
    raise exception 'A Chicago Friday was read as the UTC Saturday: %', civil;
  end if;

  select public.chicago_civil_date(timestamptz '2026-10-31 04:30:00+00')
  into civil;
  if civil is distinct from date '2026-10-30' then
    raise exception 'A Chicago Friday before the time change was shifted: %', civil;
  end if;

  select assigned.week_start, assigned.week_end
  into week_start, week_end
  from public.commission_show_week(date '2026-11-14', date '2026-11-14') as assigned;
  if week_start is distinct from date '2026-11-14' or week_end is distinct from date '2026-11-20' then
    raise exception 'Saturday did not open its own week: % %', week_start, week_end;
  end if;

  select assigned.week_start, assigned.week_end
  into week_start, week_end
  from public.commission_show_week(date '2026-11-15', date '2026-11-15') as assigned;
  if week_start is distinct from date '2026-11-14' or week_end is distinct from date '2026-11-20' then
    raise exception 'Sunday did not stay in the Saturday week: % %', week_start, week_end;
  end if;

  select assigned.week_start, assigned.week_end
  into week_start, week_end
  from public.commission_show_week(date '2026-11-20', date '2026-11-20') as assigned;
  if week_start is distinct from date '2026-11-14' or week_end is distinct from date '2026-11-20' then
    raise exception 'Friday did not close the Saturday week: % %', week_start, week_end;
  end if;

  select assigned.week_start, assigned.week_end
  into week_start, week_end
  from public.commission_show_week(date '2026-11-20', date '2026-11-21') as assigned;
  if week_start is not null or week_end is not null then
    raise exception 'A show crossing Friday received a week: % %', week_start, week_end;
  end if;

  select assigned.week_start, assigned.week_end
  into week_start, week_end
  from public.commission_show_week(null, date '2026-11-19') as assigned;
  if week_start is not null or week_end is not null then
    raise exception 'A missing show date received a week';
  end if;

  select assigned.week_start, assigned.week_end
  into week_start, week_end
  from public.commission_show_week(date '2026-11-18', date '2026-11-19') as assigned;
  if week_start is distinct from date '2026-11-14' or week_end is distinct from date '2026-11-20' then
    raise exception 'FL show dates were not Nov 14–Nov 20: % %', week_start, week_end;
  end if;

  select assigned.week_start, assigned.week_end
  into week_start, week_end
  from public.commission_show_week(date '2026-11-11', date '2026-11-12') as assigned;
  if week_start is distinct from date '2026-11-07' or week_end is distinct from date '2026-11-13' then
    raise exception 'TX show dates were not Nov 7–Nov 13: % %', week_start, week_end;
  end if;

  select count(*)
  into matches
  from public.verified_show_dates(
    '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
    388144267,
    'FL 11/18-11/19'
  ) as dates;
  if matches is distinct from 1 then
    raise exception 'The verified Florida show did not match sheet and title';
  end if;

  select count(*)
  into matches
  from public.verified_show_dates(
    '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
    388144267,
    'FL 11/18-11/20'
  ) as dates;
  if matches is distinct from 0 then
    raise exception 'A different title matched the Florida sheet';
  end if;

  select count(*)
  into matches
  from public.verified_show_dates(
    'phone-test-spreadsheet',
    388144267,
    'FL 11/18-11/19'
  ) as dates;
  if matches is distinct from 0 then
    raise exception 'Another spreadsheet matched a verified show';
  end if;

  select count(*)
  into matches
  from public.verified_show_dates(
    '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk',
    900001,
    'FL 11/18-11/19'
  ) as dates;
  if matches is distinct from 0 then
    raise exception 'A different sheet matched the Florida title';
  end if;
end;
$$;
