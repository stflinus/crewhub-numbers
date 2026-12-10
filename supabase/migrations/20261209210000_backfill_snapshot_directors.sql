-- Restore location-level directors on published snapshots from Master column C
-- (stored on master_manifest.rep during the development-master replace).

update public.report_snapshot_shows as show
set
  director_name = source.director_name,
  header_note = case
    when source.director_name is not null then null
    when source.rep_count = 0 then 'Director is blank for this location.'
    else 'Director is not one name for this location, so it was left blank.'
  end
from (
  select
    master.spreadsheet_id,
    master.sheet_id,
    case
      when count(distinct nullif(btrim(master.rep), '')) = 1
        and max(nullif(btrim(master.rep), '')) !~ '[/\\&,]'
        and max(nullif(btrim(master.rep), '')) !~* '\sand\s'
      then max(nullif(btrim(master.rep), ''))
      else null
    end as director_name,
    count(distinct nullif(btrim(master.rep), ''))::int as rep_count
  from public.master_manifest as master
  group by master.spreadsheet_id, master.sheet_id
) as source
where show.spreadsheet_id = source.spreadsheet_id
  and show.sheet_id = source.sheet_id
  and exists (
    select 1
    from public.report_snapshots as published
    where published.id = show.snapshot_id
      and published.state = 'published'
  );
