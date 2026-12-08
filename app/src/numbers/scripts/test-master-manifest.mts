import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  dispatchManifestRequest,
  manifestSourceFromEnv,
  mergeLockedManifestShows,
  runManifestReportSync,
} from '../supabase/functions/_shared/manifest-preview-request.ts';
import { MANIFEST_SPREADSHEET_ID } from '../supabase/functions/_shared/manifest-source.ts';
import { canAccess, visibleNavigation } from '../lib/access.ts';
import {
  bookingChoices,
  bookingStatus,
  bookingSummary,
  centralToday,
  clearedBookingFilters,
  eventDates,
  eventKey,
  groupByEvent,
  matchingBookings,
  parseBookingRows,
  windowStart,
} from '../lib/bookings.ts';
import {
  parseMasterRow,
  showsFromMasterRows,
  type MasterManifestRow,
} from '../supabase/functions/_shared/master-manifest-source.ts';

const OTHER_SPREADSHEET = '1Dm8kbTboT969YlyYdiiwV7gTlYIjLlGtyh11grqXKPY';

function masterRow(overrides: Partial<MasterManifestRow>): MasterManifestRow {
  return {
    row_id: 'R',
    booking_id: '',
    rep: 'Tabatha',
    manifest: 'Tabatha',
    spreadsheet_id: OTHER_SPREADSHEET,
    sheet_id: 1234,
    event_name: 'IN 11/20-11/21',
    event_start: '2026-11-20',
    event_end: '2026-11-21',
    session: 'Friday 3PM',
    source_row: 7,
    first_name: '',
    last_name: '',
    email: '',
    main_phone: '',
    cell: '',
    location: '',
    appointment_time: '',
    resort_name: '',
    caller_name: '',
    team: '',
    booking_date: '',
    conf_cxl: '',
    show_code: '',
    salesman: '',
    amount: '',
    pop_nq_reason: '',
    notes: '',
    synced_at: '2026-12-08T21:00:00.000+00:00',
    ...overrides,
  };
}

// --- Source selection -------------------------------------------------------
assert.equal(manifestSourceFromEnv(undefined), 'master');
assert.equal(manifestSourceFromEnv(''), 'master');
assert.equal(manifestSourceFromEnv('google'), 'google');
assert.equal(manifestSourceFromEnv(' Google '), 'google');
assert.equal(manifestSourceFromEnv('master'), 'master');
assert.equal(manifestSourceFromEnv(' Master '), 'master');

// --- Row validation ---------------------------------------------------------
assert.equal(parseMasterRow(null), null);
assert.equal(parseMasterRow({ ...masterRow({}), spreadsheet_id: 'bad id!' }), null);
assert.equal(parseMasterRow({ ...masterRow({}), sheet_id: -1 }), null);
assert.equal(parseMasterRow({ ...masterRow({}), source_row: 0 }), null);
assert.equal(parseMasterRow({ ...masterRow({}), row_id: '' }), null);
const parsed = parseMasterRow({ ...masterRow({ booking_id: ' C1 ' }), sheet_id: '1234', event_start: '2026-11-20T00:00:00' });
assert.equal(parsed?.booking_id, 'C1');
assert.equal(parsed?.sheet_id, 1234);
assert.equal(parsed?.event_start, '2026-11-20');
assert.equal(parseMasterRow({ ...masterRow({}), event_start: 'soon' })?.event_start, null);

// --- Grouping ---------------------------------------------------------------
const grouped = showsFromMasterRows([
  masterRow({ row_id: 'a', booking_id: 'C61120TW1', source_row: 9, first_name: 'Robert', show_code: 'YES', amount: '$6,400.00' }),
  masterRow({ row_id: 'b', booking_id: 'C61120TW2', source_row: 7, session: 'Friday 3PM' }),
  masterRow({ row_id: 'c', booking_id: '', source_row: 12, first_name: 'Walk', last_name: 'In' }),
  masterRow({ row_id: 'd', booking_id: 'C2', source_row: 30, session: 'Saturday 10AM' }),
  // Same tab, renamed: the newest sync gives the title.
  masterRow({ row_id: 'e', booking_id: 'C3', source_row: 31, event_name: 'IN 11/20-11/21 ', synced_at: '2026-12-08T22:00:00.000+00:00' }),
  // Mike W's cloned spreadsheet.
  masterRow({ row_id: 'f', spreadsheet_id: MANIFEST_SPREADSHEET_ID, sheet_id: 388144267, event_name: 'FL 11/18-11/19', event_start: '2026-11-18', event_end: '2026-11-19', booking_id: 'FL-100', manifest: 'Mike W' }),
  // A tab with no readable date becomes a gap.
  masterRow({ row_id: 'g', sheet_id: 555, event_name: 'SC', event_start: null, event_end: null, booking_id: 'X1' }),
  // A tab with sheet id 0 cannot be published and is skipped.
  masterRow({ row_id: 'h', sheet_id: 0, event_name: 'GA 1/2-1/3', booking_id: 'X2' }),
  // A tab whose rows have no booking ids is not a show.
  masterRow({ row_id: 'i', sheet_id: 777, event_name: 'MO 12/9-12/10', booking_id: '' }),
]);
assert.equal(grouped.shows.length, 2);
const tabatha = grouped.shows.find((show) => show.spreadsheetId === OTHER_SPREADSHEET);
assert.ok(tabatha);
assert.equal(tabatha.tab, 'IN 11/20-11/21');
assert.equal(tabatha.showStart, '2026-11-20');
assert.deepEqual(
  tabatha.entries.map((entry) => (entry.kind === 'record' ? entry.bookingId : entry.kind)),
  ['C61120TW2', 'C61120TW1', 'C2', 'C3'],
);
assert.equal(tabatha.sessions, 2);
assert.equal(tabatha.maxRow, 31);
const robert = tabatha.entries.find((entry) => entry.kind === 'record' && entry.bookingId === 'C61120TW1');
assert.equal(robert?.kind === 'record' && robert.salePrice, '$6,400.00');
assert.equal(robert?.kind === 'record' && robert.sectionLabel, 'Friday 3PM');
assert.deepEqual(grouped.gaps.map((gap) => [gap.tab, gap.sheetId]), [['SC', 555]]);

// --- Locked rows are matched by spreadsheet as well as sheet ------------------
const merged = mergeLockedManifestShows(
  [
    { spreadsheetId: OTHER_SPREADSHEET, sheetId: 11, counts: {}, records: [{ bookingId: 'A' }] },
    { spreadsheetId: MANIFEST_SPREADSHEET_ID, sheetId: 11, counts: {}, records: [{ bookingId: 'B' }] },
  ],
  [{ spreadsheetId: MANIFEST_SPREADSHEET_ID, sheetId: 11, counts: {}, records: [{ bookingId: 'LOCKED' }] }],
);
assert.deepEqual(merged[0]?.records.map((record) => record.bookingId), ['A']);
assert.deepEqual(merged[1]?.records.map((record) => record.bookingId), ['LOCKED', 'B']);

// --- The sync reads the master and publishes one report per spreadsheet --------
type Call = { method: string; url: string; body: string; authorization: string };

function restRow(row: MasterManifestRow): Record<string, unknown> {
  return { ...row };
}

function masterHarness(
  rows: readonly MasterManifestRow[],
  options: { roles?: readonly string[]; masterStatus?: number; pageSize?: number } = {},
) {
  const calls: Call[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? init.body : '';
    const authorization = new Headers(init?.headers).get('Authorization') ?? '';
    calls.push({ method, url, body, authorization });
    if (url.endsWith('/rest/v1/rpc/current_employee')) {
      return Response.json([{ roles: options.roles ?? ['admin'] }]);
    }
    if (url.includes('/rest/v1/master_manifest?')) {
      if (options.masterStatus && options.masterStatus !== 200) {
        return new Response('no', { status: options.masterStatus });
      }
      const offset = Number(new URL(url).searchParams.get('offset') ?? '0');
      const limit = Number(new URL(url).searchParams.get('limit') ?? '1000');
      return Response.json(rows.slice(offset, offset + limit).map(restRow));
    }
    if (url.endsWith('/rest/v1/rpc/begin_manifest_sync')) {
      return Response.json('22222222-2222-2222-2222-222222222222');
    }
    if (url.endsWith('/rest/v1/rpc/finish_manifest_sync')) {
      return Response.json(null);
    }
    if (url.endsWith('/rest/v1/rpc/published_locked_manifest_shows')) {
      return Response.json([]);
    }
    if (url.endsWith('/rest/v1/rpc/record_report_sync_failure')) {
      return Response.json(null);
    }
    if (url.endsWith('/rest/v1/rpc/import_verified_manifest_deals')) {
      const payload = JSON.parse(body) as { payload?: { shows?: { sheetId?: number; records?: { salePrice?: string }[] }[] } };
      return Response.json(
        (payload.payload?.shows ?? []).map((show) => ({
          sheet_id: show.sheetId,
          deal_count: show.records?.length ?? 0,
          sale_cents: (show.records ?? []).reduce((sum, record) => sum + Math.round(Number(record.salePrice) * 100), 0),
        })),
      );
    }
    if (url.endsWith('/rest/v1/rpc/publish_report_snapshot')) {
      const payload = JSON.parse(body) as { payload?: { shows?: { records?: unknown[] }[] } };
      const shows = payload.payload?.shows ?? [];
      return Response.json({
        id: '11111111-1111-1111-1111-111111111111',
        syncedAt: '2026-12-08T21:10:00.000Z',
        showCount: shows.length,
        rowCount: shows.reduce((sum, show) => sum + (show.records?.length ?? 0), 0),
        incomplete: false,
      });
    }
    return new Response('unexpected', { status: 500 });
  };
  return {
    calls,
    runScheduled() {
      return runManifestReportSync(
        {
          method: 'POST',
          authorization: null,
          supabaseUrl: 'https://example.supabase.co',
          supabaseAnonKey: null,
          serviceRoleKey: 'service-role-key',
          serviceAccountJson: null,
          fetchImpl,
          log() {},
          scheduler: true,
          manifestSource: 'master',
        },
        'schedule',
      );
    },
    run(body: unknown, scheduler = false) {
      return dispatchManifestRequest({
        method: 'POST',
        authorization: scheduler ? null : 'Bearer user-token',
        bodyText: JSON.stringify(body),
        supabaseUrl: 'https://example.supabase.co',
        supabaseAnonKey: 'anon-key',
        serviceRoleKey: 'service-role-key',
        serviceAccountJson: null,
        fetchImpl,
        log() {},
        nowMs: 1_700_000_000_000,
        scheduler,
        manifestSource: 'master',
      });
    },
  };
}

const syncRows: MasterManifestRow[] = [
  masterRow({ row_id: 'm1', spreadsheet_id: MANIFEST_SPREADSHEET_ID, sheet_id: 388144267, event_name: 'FL 11/18-11/19', event_start: '2026-11-18', event_end: '2026-11-19', booking_id: 'FL-100', show_code: 'YES', salesman: 'Shane / Roger', amount: '$6,400.00', source_row: 3, manifest: 'Mike W' }),
  masterRow({ row_id: 'm2', spreadsheet_id: MANIFEST_SPREADSHEET_ID, sheet_id: 388144267, event_name: 'FL 11/18-11/19', event_start: '2026-11-18', event_end: '2026-11-19', booking_id: 'FL-CONF', show_code: 'CONF', source_row: 4, manifest: 'Mike W' }),
  masterRow({ row_id: 't1', booking_id: 'C61120TW1', show_code: 'POP', salesman: 'Bo', amount: '1000', source_row: 7 }),
  masterRow({ row_id: 't2', booking_id: 'C61120TW2', source_row: 8 }),
];

const synced = masterHarness(syncRows);
const syncedResult = await synced.run({ action: 'sync-report-snapshot' });
assert.equal(syncedResult.status, 200);
assert.equal(synced.calls.some((call) => call.url.includes('googleapis.com')), false);
assert.equal(syncedResult.body && 'dealCount' in syncedResult.body && syncedResult.body.dealCount, 2);
assert.equal(syncedResult.body && 'saleCents' in syncedResult.body && syncedResult.body.saleCents, 740000);
assert.equal(syncedResult.body && 'spreadsheetId' in syncedResult.body && syncedResult.body.spreadsheetId, 'master');
const masterRead = synced.calls.find((call) => call.url.includes('/rest/v1/master_manifest?'));
assert.equal(masterRead?.authorization, 'Bearer service-role-key');
assert.equal(masterRead?.method, 'GET');

const importCall = synced.calls.find((call) => call.url.endsWith('/rest/v1/rpc/import_verified_manifest_deals'));
const importPayload = JSON.parse(importCall?.body ?? '{}') as {
  payload: { shows: { spreadsheetId: string; sheetId: number; tabTitle: string; records: { bookingId: string; salePrice: string }[] }[] };
};
assert.deepEqual(
  importPayload.payload.shows.map((show) => [show.spreadsheetId, show.sheetId, show.tabTitle, show.records.map((record) => record.bookingId)]),
  [
    [OTHER_SPREADSHEET, 1234, 'IN 11/20-11/21', ['C61120TW1']],
    [MANIFEST_SPREADSHEET_ID, 388144267, 'FL 11/18-11/19', ['FL-100']],
  ],
);
assert.equal(importPayload.payload.shows[1]?.records[0]?.salePrice, '6400.00');

const publishCalls = synced.calls.filter((call) => call.url.endsWith('/rest/v1/rpc/publish_report_snapshot'));
assert.equal(publishCalls.length, 2);
const published = publishCalls.map(
  (call) =>
    JSON.parse(call.body) as {
      payload: { spreadsheetId: string; shows: { spreadsheetId: string; headerInspected: boolean; range: string; records: { bookingId: string }[] }[] };
    },
);
assert.deepEqual(
  published.map((call) => [call.payload.spreadsheetId, call.payload.shows.map((show) => show.records.map((record) => record.bookingId))]),
  [
    [OTHER_SPREADSHEET, [['C61120TW1', 'C61120TW2']]],
    [MANIFEST_SPREADSHEET_ID, [['FL-100', 'FL-CONF']]],
  ],
);
for (const call of published) {
  assert.equal(call.payload.shows.every((show) => show.spreadsheetId === call.payload.spreadsheetId), true);
  assert.equal(call.payload.shows.every((show) => show.headerInspected === false), true);
  assert.match(call.payload.shows[0]?.range ?? '', /^A1:R[1-9][0-9]*$/);
}
assert.equal(synced.calls.some((call) => call.url.includes('record_report_sync_failure')), false);
const finished = synced.calls.find((call) => call.url.endsWith('/rest/v1/rpc/finish_manifest_sync'));
assert.equal(JSON.parse(finished?.body ?? '{}').p_status, 'succeeded');

// The scheduled run needs no signed-in caller.
const scheduled = masterHarness(syncRows);
const scheduledResult = await scheduled.runScheduled();
assert.equal(scheduledResult.status, 200);
assert.equal(scheduled.calls.some((call) => call.url.includes('current_employee')), false);

// Large tables are read a page at a time.
const many: MasterManifestRow[] = Array.from({ length: 2500 }, (_, index) =>
  masterRow({ row_id: `p${index}`, booking_id: `B${index}`, source_row: index + 1 }),
);
const paged = masterHarness(many);
const pagedResult = await paged.run({ action: 'sync-report-snapshot' });
assert.equal(pagedResult.status, 200);
assert.equal(paged.calls.filter((call) => call.url.includes('/rest/v1/master_manifest?')).length, 3);
const pagedPublish = JSON.parse(paged.calls.find((call) => call.url.endsWith('/rest/v1/rpc/publish_report_snapshot'))?.body ?? '{}') as {
  payload: { shows: { records: unknown[] }[] };
};
assert.equal(pagedPublish.payload.shows[0]?.records.length, 2500);

// Only an admin can start a manual sync.
const support = masterHarness(syncRows, { roles: ['support'] });
const supportResult = await support.run({ action: 'sync-report-snapshot' });
assert.equal(supportResult.status, 403);
assert.equal(support.calls.some((call) => call.url.includes('/rest/v1/master_manifest')), false);
assert.equal(support.calls.some((call) => call.url.includes('publish_report_snapshot')), false);

// A failed master read keeps the saved report and records the failure.
const failed = masterHarness(syncRows, { masterStatus: 500 });
const failedResult = await failed.run({ action: 'sync-report-snapshot' });
assert.equal(failedResult.status, 502);
assert.equal(failed.calls.some((call) => call.url.includes('publish_report_snapshot')), false);
assert.equal(failed.calls.some((call) => call.url.includes('import_verified_manifest_deals')), false);
const failureCall = failed.calls.find((call) => call.url.endsWith('/rest/v1/rpc/record_report_sync_failure'));
assert.match(JSON.parse(failureCall?.body ?? '{}').p_message, /master manifest could not be read/);
assert.equal(JSON.parse(failed.calls.find((call) => call.url.endsWith('/rest/v1/rpc/finish_manifest_sync'))?.body ?? '{}').p_status, 'failed');

// An empty master is refused rather than publishing an empty report.
const empty = masterHarness([]);
const emptyResult = await empty.run({ action: 'sync-report-snapshot' });
assert.equal(emptyResult.status, 502);
assert.equal(empty.calls.some((call) => call.url.includes('publish_report_snapshot')), false);

// The manual deal import reads the master too.
const imported = masterHarness(syncRows);
const importedResult = await imported.run({ action: 'import-written-deals' });
assert.equal(importedResult.status, 200);
assert.equal(importedResult.body && 'dealCount' in importedResult.body && importedResult.body.dealCount, 2);
assert.equal(imported.calls.some((call) => call.url.includes('googleapis.com')), false);

// The deployed functions choose the master by default.
for (const name of ['manifest-sync', 'manifest-preview']) {
  const source = fs.readFileSync(new URL(`../supabase/functions/${name}/index.ts`, import.meta.url), 'utf8');
  assert.equal(source.includes("manifestSource: manifestSourceFromEnv(Deno.env.get('MANIFEST_SOURCE'))"), true);
}


// --- Bookings screen ----------------------------------------------------------
assert.equal(canAccess(['admin'], 'bookings'), true);
assert.equal(canAccess(['support'], 'bookings'), true);
assert.equal(canAccess(['rep'], 'bookings'), false);
assert.equal(canAccess(['team_lead'], 'bookings'), false);
assert.equal(canAccess(['final_approver'], 'bookings'), false);
assert.equal(visibleNavigation(['admin']).some((item) => item.href === '/bookings'), true);

assert.equal(parseBookingRows('nope'), null);
assert.equal(parseBookingRows([{ booking_id: 'x' }]), null);
const bookingRows = parseBookingRows([
  { row_id: 'a', booking_id: 'A1', rep: 'Tabatha', manifest: 'Tabatha', spreadsheet_id: OTHER_SPREADSHEET, event_name: 'MO 12/9-12/10', event_start: '2026-12-09', event_end: '2026-12-10', session: 'Wednesday 3PM', source_row: 9, first_name: 'Ann', last_name: 'Lee', conf_cxl: 'CONF', show_code: '', synced_at: '2026-12-08T21:00:00+00:00' },
  { row_id: 'b', booking_id: 'A2', rep: 'Tabatha', manifest: 'Tabatha', spreadsheet_id: OTHER_SPREADSHEET, event_name: 'MO 12/9-12/10', event_start: '2026-12-09', event_end: '2026-12-10', session: 'Wednesday 3PM', source_row: 7, first_name: 'Bob', last_name: 'Ray', conf_cxl: 'CXL', cell: '417-555-0100', synced_at: '2026-12-08T21:05:00+00:00' },
  { row_id: 'c', booking_id: 'B1', rep: 'Dan', manifest: 'Dan', spreadsheet_id: MANIFEST_SPREADSHEET_ID, event_name: 'FL 12/2-12/3', event_start: '2026-12-02', event_end: '2026-12-03', source_row: 5, first_name: 'Cy', show_code: 'yes', amount: '$5,000.00', synced_at: '2026-12-08T20:00:00+00:00' },
  { row_id: 'd', booking_id: 'C1', rep: 'Bo', manifest: 'Bo', spreadsheet_id: OTHER_SPREADSHEET, event_name: 'TX 10/1-10/2', event_start: '2026-10-01', event_end: '2026-10-02', source_row: 5, first_name: 'Di', synced_at: '2026-12-08T20:00:00+00:00' },
]);
assert.ok(bookingRows);
assert.equal(bookingRows.length, 4);
assert.equal(bookingRows[0]?.sourceRow, 9);
assert.equal(bookingStatus(bookingRows[0]!), 'confirmed');
assert.equal(bookingStatus(bookingRows[1]!), 'cancelled');
assert.equal(bookingStatus(bookingRows[2]!), 'showed');
assert.equal(bookingStatus(bookingRows[3]!), 'unconfirmed');

const bookingToday = '2026-12-08';
assert.equal(windowStart('upcoming', bookingToday), '2026-12-08');
assert.equal(windowStart('recent', bookingToday), '2026-11-08');
assert.equal(windowStart('all', bookingToday), null);
assert.match(centralToday(new Date('2026-12-09T03:00:00Z')), /^2026-12-08$/);

assert.deepEqual(matchingBookings(bookingRows, clearedBookingFilters, bookingToday).map((row) => row.bookingId), ['A2', 'A1']);
assert.deepEqual(
  matchingBookings(bookingRows, { ...clearedBookingFilters, window: 'recent' }, bookingToday).map((row) => row.bookingId),
  ['A2', 'A1', 'B1'],
);
assert.deepEqual(
  matchingBookings(bookingRows, { ...clearedBookingFilters, window: 'all', rep: 'Bo' }, bookingToday).map((row) => row.bookingId),
  ['C1'],
);
assert.deepEqual(
  matchingBookings(bookingRows, { ...clearedBookingFilters, window: 'all', status: 'cancelled' }, bookingToday).map((row) => row.bookingId),
  ['A2'],
);
assert.deepEqual(
  matchingBookings(bookingRows, { ...clearedBookingFilters, window: 'all', query: '555-0100' }, bookingToday).map((row) => row.bookingId),
  ['A2'],
);
assert.deepEqual(
  matchingBookings(bookingRows, { ...clearedBookingFilters, window: 'all', event: eventKey(bookingRows[2]!) }, bookingToday).map((row) => row.bookingId),
  ['B1'],
);

const choices = bookingChoices(bookingRows);
assert.deepEqual(choices.reps, ['Bo', 'Dan', 'Tabatha']);
assert.deepEqual(choices.events.map((item) => item.label), ['MO 12/9-12/10 · Tabatha', 'FL 12/2-12/3 · Dan', 'TX 10/1-10/2 · Bo']);

const summary = bookingSummary(bookingRows);
assert.deepEqual(
  [summary.total, summary.events, summary.confirmed, summary.cancelled, summary.unconfirmed, summary.showed],
  [4, 3, 1, 1, 1, 1],
);
assert.equal(summary.latestSync, '2026-12-08T21:05:00+00:00');
assert.deepEqual(groupByEvent(bookingRows).map((group) => group.rows.length), [2, 1, 1]);
assert.equal(eventDates(bookingRows[0]!), 'Dec 9, 2026 – Dec 10, 2026');
assert.equal(eventDates({ eventStart: '2026-07-31', eventEnd: '2026-07-31' }), 'Jul 31, 2026');

console.log('master manifest tests passed');
