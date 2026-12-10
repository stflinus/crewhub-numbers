-- Restore POP/NQ reasons on locked weekly rows. Master cutover dropped popNqReason
-- from published_locked_manifest_shows; later syncs then republished null reasons.

create or replace function public.published_locked_manifest_shows()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rows jsonb;
begin
  perform public.assert_manifest_service_role();
  select coalesce(pg_catalog.jsonb_agg(item.show_json), '[]'::jsonb)
    into v_rows
  from (
    select pg_catalog.jsonb_build_object(
      'spreadsheetId', show.spreadsheet_id,
      'sheetId', show.sheet_id,
      'counts', show.counts,
      'records', coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'sourceRow', source_row.source_row,
            'sectionLabel', source_row.section_label,
            'bookingId', source_row.booking_id,
            'team', source_row.team,
            'confCxl', source_row.conf_cxl,
            'showCode', source_row.show_code,
            'salesman', source_row.salesman,
            'salePrice', source_row.sale_price,
            'popNqReason', source_row.pop_nq_reason
          )
          order by source_row.source_row
        )
        from public.report_snapshot_rows as source_row
        where source_row.snapshot_id = show.snapshot_id
          and source_row.sheet_id = show.sheet_id
      ), '[]'::jsonb)
    ) as show_json
    from public.report_snapshot_shows as show
    join public.report_snapshots as snapshot
      on snapshot.id = show.snapshot_id
     and snapshot.state = 'published'
    where exists (
      select 1
      from public.verified_manifest_shows() as catalog
      cross join lateral public.commission_show_week(catalog.show_start, catalog.show_end) as week
      join public.manifest_week_locks as week_lock on week_lock.week_end = week.week_end
      where catalog.spreadsheet_id = show.spreadsheet_id
        and catalog.sheet_id = show.sheet_id
        and week.week_end is not null
    )
  ) as item;
  return v_rows;
end;
$$;

comment on function public.published_locked_manifest_shows() is
  'Published rows for locked reporting weeks, with spreadsheet and popNqReason. A later sync keeps locked sale fields, backfills a missing POP/NQ reason from the fresh read when present, and may append a new booking.';

-- Recover reasons already lost on published snapshots (locked merges had dropped the field).
update public.report_snapshot_rows as snap
set pop_nq_reason = btrim(master.pop_nq_reason)
from public.master_manifest as master
where snap.spreadsheet_id = master.spreadsheet_id
  and snap.sheet_id = master.sheet_id
  and snap.booking_id is not distinct from master.booking_id
  and snap.source_row = master.source_row
  and snap.pop_nq_reason is null
  and nullif(btrim(master.pop_nq_reason), '') is not null
  and exists (
    select 1
    from public.report_snapshots as published
    where published.id = snap.snapshot_id
      and published.state = 'published'
  );
