-- Disposable spreadsheet only. This does not write deals, notes, or pay inputs.
select set_config('request.jwt.claims', '{"role":"service_role"}', false);

select public.publish_report_snapshot($payload${
  "spreadsheetId": "testdata01",
  "shows": [{
    "spreadsheetId": "testdata01",
    "sheetId": 1,
    "tab": "Test show",
    "showStart": "2026-06-01",
    "showEnd": "2026-06-02",
    "range": "A1:R20",
    "teamLeadCell": "Shane",
    "coverage": null,
    "outsideColumnRows": [19],
    "counts": {"headerRows": 1, "blankRows": 0, "sessionRows": 0, "headingRows": 0, "records": 2},
    "records": [
      {"sourceRow": 2, "sectionLabel": null, "bookingId": "T-1", "team": "Phone", "confCxl": "CONF", "showCode": "YES", "salesman": "Shane", "salePrice": "10.00"},
      {"sourceRow": 3, "sectionLabel": null, "bookingId": "T-2", "team": "Phone", "confCxl": "", "showCode": "CONF", "salesman": "Roger", "salePrice": ""}
    ]
  }],
  "missingShows": [{
    "spreadsheetId": "testdata01",
    "sheetId": 2,
    "tab": "Left out",
    "reason": "The Booking ID column is missing."
  }]
}$payload$::jsonb) as first_publish;

do $check$
declare
  v_first uuid;
  v_synced timestamptz;
  v_message text;
begin
  select id, synced_at into v_first, v_synced
  from public.report_snapshots
  where spreadsheet_id = 'testdata01' and state = 'published';
  if v_first is null then
    raise exception 'missing first snapshot';
  end if;

  begin
    perform public.publish_report_snapshot('{"spreadsheetId":"testdata01"}'::jsonb);
    raise exception 'invalid publish was accepted';
  exception
    when sqlstate '22023' then
      null;
  end;

  if (select id from public.report_snapshots where spreadsheet_id = 'testdata01' and state = 'published') is distinct from v_first then
    raise exception 'invalid publish replaced the snapshot';
  end if;

  begin
    perform public.publish_report_snapshot($bad${
      "spreadsheetId": "testdata01",
      "shows": [{
        "spreadsheetId": "testdata01",
        "sheetId": 1,
        "tab": "Test show",
        "showStart": "2026-06-01",
        "showEnd": "2026-06-02",
        "range": "A1:R20",
        "teamLeadCell": null,
        "coverage": null,
        "outsideColumnRows": [],
        "counts": {"headerRows": 1, "blankRows": 0, "sessionRows": 0, "headingRows": 0, "records": 2},
        "records": [
          {"sourceRow": 2, "sectionLabel": null, "bookingId": "T-1", "team": "Phone", "confCxl": "CONF", "showCode": "YES", "salesman": "Shane", "salePrice": "10.00"},
          {"sourceRow": 2, "sectionLabel": null, "bookingId": "T-9", "team": "Phone", "confCxl": "", "showCode": "YES", "salesman": "Shane", "salePrice": "1.00"}
        ]
      }],
      "missingShows": []
    }$bad$::jsonb);
    raise exception 'duplicate row was accepted';
  exception
    when sqlstate '22023' then
      null;
  end;

  perform public.record_report_sync_failure('testdata01', 'The manifest could not be read. The saved report was not replaced.');
  if (select id from public.report_snapshots where spreadsheet_id = 'testdata01' and state = 'published') is distinct from v_first
    or (select synced_at from public.report_snapshots where id = v_first) is distinct from v_synced then
    raise exception 'failed sync replaced the snapshot';
  end if;

  perform public.publish_report_snapshot($again${
    "spreadsheetId": "testdata01",
    "shows": [{
      "spreadsheetId": "testdata01",
      "sheetId": 9,
      "tab": "Second show",
      "showStart": "2026-07-01",
      "showEnd": "2026-07-02",
      "range": "A1:R20",
      "teamLeadCell": "Roger",
      "coverage": null,
      "outsideColumnRows": [],
      "counts": {"headerRows": 1, "blankRows": 0, "sessionRows": 0, "headingRows": 0, "records": 1},
      "records": [
        {"sourceRow": 4, "sectionLabel": null, "bookingId": "T-4", "team": "Phone", "confCxl": "CONF", "showCode": "NQ", "salesman": "Taylor", "salePrice": "20.00"}
      ]
    }],
    "missingShows": []
  }$again$::jsonb);

  if (select count(*) from public.report_snapshots where spreadsheet_id = 'testdata01' and state = 'published') <> 1 then
    raise exception 'repeat sync left more than one published snapshot';
  end if;
  if (select count(*) from public.report_snapshots where spreadsheet_id = 'testdata01' and state = 'archived') <> 0 then
    raise exception 'repeat sync kept an archived snapshot';
  end if;
  if (select count(*) from public.report_snapshots where spreadsheet_id = 'testdata01' and state = 'failed') <> 0 then
    raise exception 'successful sync kept the failure';
  end if;
  if (select count(*) from public.report_snapshot_rows where spreadsheet_id = 'testdata01') <> 1 then
    raise exception 'repeat sync duplicated rows';
  end if;
  if (select sheet_id from public.report_snapshot_shows where spreadsheet_id = 'testdata01') <> 9 then
    raise exception 'repeat sync kept the old show';
  end if;

  perform set_config('request.jwt.claims', '{"role":"authenticated"}', false);
  begin
    perform public.publish_report_snapshot($again${
      "spreadsheetId": "testdata01",
      "shows": [{
        "spreadsheetId": "testdata01",
        "sheetId": 9,
        "tab": "Second show",
        "showStart": "2026-07-01",
        "showEnd": "2026-07-02",
        "range": "A1:R20",
        "teamLeadCell": null,
        "coverage": null,
        "outsideColumnRows": [],
        "counts": {"headerRows": 0, "blankRows": 0, "sessionRows": 0, "headingRows": 0, "records": 1},
        "records": [
          {"sourceRow": 4, "sectionLabel": null, "bookingId": "T-4", "team": "Phone", "confCxl": "", "showCode": "NQ", "salesman": "Taylor", "salePrice": "20.00"}
        ]
      }],
      "missingShows": []
    }$again$::jsonb);
    raise exception 'authenticated publish was accepted';
  exception
    when sqlstate '42501' then
      null;
  end;

  select failure_message into v_message
  from public.report_snapshots
  where spreadsheet_id = 'testdata01' and state = 'published';
  if v_message is not null then
    raise exception 'published snapshot stored a failure message';
  end if;
end;
$check$;

select state, count(*) as snapshots
from public.report_snapshots
where spreadsheet_id = 'testdata01'
group by state
order by state;
