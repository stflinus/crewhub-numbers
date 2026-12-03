import assert from 'node:assert/strict';
import fs from 'node:fs';

import { readReportSnapshot, reportRecords, reportTeamLeads } from '../lib/report-snapshot.ts';
import {
  buildCallCenterReport,
  buildShowReport,
  reportAsOf,
  type ShowSelection,
  type ShowTaggedRecord,
} from '../lib/show-report.ts';
import { interpretManifestPreview } from '../supabase/functions/_shared/interpret-manifest-preview.ts';

const root = new URL('../../../../', import.meta.url);
const env = fs.readFileSync(new URL('web/.env', root), 'utf8');
const credentials = fs.readFileSync(new URL('.local/crewhub-dev-test-accounts.credentials', root), 'utf8');
const url = env.match(/^VITE_SUPABASE_URL=(.*)$/m)?.[1]?.trim();
const key = env.match(/^VITE_SUPABASE_ANON_KEY=(.*)$/m)?.[1]?.trim();
const password = credentials.match(/^password=(.*)$/m)?.[1]?.trim();
if (!url || !key || !password) {
  throw new Error('Missing crewhub-dev connection settings');
}

async function signIn(email: string): Promise<string> {
  const response = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: key ?? '', 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const body = (await response.json()) as { access_token?: string };
  if (!response.ok || !body.access_token) {
    throw new Error(`Sign-in failed for ${email} (${response.status})`);
  }
  return body.access_token;
}

async function timed<T>(run: () => Promise<T>): Promise<{ elapsedMs: number; value: T }> {
  const started = performance.now();
  const value = await run();
  return { elapsedMs: Math.round(performance.now() - started), value };
}

async function post(path: string, token: string, body: string): Promise<{ status: number; json: unknown }> {
  const response = await fetch(`${url}${path}`, {
    method: 'POST',
    headers: {
      apikey: key ?? '',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body,
  });
  const json = (await response.json()) as unknown;
  return { status: response.status, json };
}

function sheetRecords(preview: ReturnType<typeof interpretManifestPreview> & { status: 'ready' }): ShowTaggedRecord[] {
  return preview.preview.shows.flatMap((show) =>
    show.entries
      .filter((entry) => entry.kind === 'record')
      .map((record) => ({
        ...record,
        spreadsheetId: show.spreadsheetId,
        sheetId: show.sheetId,
        showName: show.tab,
        showStart: show.showStart,
        showEnd: show.showEnd,
      })),
  );
}

function signature(report: ReturnType<typeof buildShowReport>) {
  return {
    deals: report.reconciliation.deals,
    salesCents: report.reconciliation.salesCents,
    tours: report.reconciliation.tours,
    yesTours: report.reconciliation.yesTours,
    popTours: report.reconciliation.popTours,
    nqTours: report.reconciliation.nqTours,
    allocatedSalesCents: report.reconciliation.allocatedSalesCents,
    unallocatedSalesCents: report.reconciliation.unallocatedSalesCents,
    selected: report.selected,
    repNames: report.repNames,
    includedShows: report.includedShows,
    exceptions: report.exceptions.map((exception) => ({
      sourceRow: exception.sourceRow,
      bookingId: exception.bookingId,
      sheetId: exception.sheetId ?? null,
      reason: exception.reason,
      salesCents: exception.salesCents,
    })),
  };
}

const admin = await signIn('admin@test.com');
if (process.argv.includes('--sync-only')) {
  const only = await timed(() =>
    post('/functions/v1/manifest-preview', admin, JSON.stringify({ action: 'sync-report-snapshot' })),
  );
  const after = await post('/rest/v1/rpc/current_report_snapshot', admin, '{}');
  const savedOnly = readReportSnapshot(after.json);
  const summary =
    savedOnly.status === 'ready'
      ? {
          shows: savedOnly.snapshot.shows.length,
          rows: savedOnly.snapshot.snapshots[0]?.rowCount,
          snapshots: savedOnly.snapshot.snapshots.length,
          failure: savedOnly.snapshot.lastFailure?.message ?? null,
        }
      : { status: savedOnly.status };
  console.log(JSON.stringify({ status: only.value.status, elapsedMs: only.elapsedMs, error: only.value.json, saved: summary }));
  process.exit(only.value.status === 200 ? 0 : 1);
}
const rep = await signIn('rep@test.com');

const blockedSnapshot = await post('/rest/v1/rpc/current_report_snapshot', rep, '{}');
const blockedSync = await post('/functions/v1/manifest-preview', rep, JSON.stringify({ action: 'sync-report-snapshot' }));
assert.equal(blockedSnapshot.status >= 400, true);
assert.equal(blockedSync.status, 403);

const previewRead = await timed(() => post('/functions/v1/manifest-preview', admin, '{}'));
assert.equal(previewRead.value.status, 200);
const preview = interpretManifestPreview(previewRead.value.json);
assert.equal(preview.status, 'ready');
if (preview.status !== 'ready') {
  throw new Error('Preview was not ready');
}

const syncRead = await timed(() =>
  post('/functions/v1/manifest-preview', admin, JSON.stringify({ action: 'sync-report-snapshot' })),
);
assert.equal(syncRead.value.status, 200);
const snapshotRead = await timed(() => post('/rest/v1/rpc/current_report_snapshot', admin, '{}'));
assert.equal(snapshotRead.value.status, 200);
const saved = readReportSnapshot(snapshotRead.value.json);
assert.equal(saved.status, 'ready');
if (saved.status !== 'ready') {
  throw new Error('Saved report was not ready');
}

const sheetRows = sheetRecords(preview);
const savedRows = reportRecords(saved.snapshot);
const asOf = reportAsOf(new Date());
const selections: { label: string; showSelection: ShowSelection; spreadsheetId?: string }[] = [
  { label: 'YTD', showSelection: 'ytd' },
  ...preview.preview.shows.map((show) => ({
    label: show.tab,
    showSelection: show.sheetId as ShowSelection,
    spreadsheetId: show.spreadsheetId,
  })),
];
const roadBase = buildShowReport({
  records: sheetRows,
  mappings: [],
  rep: null,
  teamId: null,
  teamLeads: Object.fromEntries(preview.preview.shows.map((show) => [`${show.spreadsheetId}:${show.sheetId}`, show.teamLeadCell])),
  showSelection: 'ytd',
  asOf,
  missingShows: preview.preview.missingShows,
  outsideColumnRows: preview.preview.shows.flatMap((show) => show.outsideColumnRows),
  coverage: null,
  coverages: preview.preview.shows.map((show) => ({ showName: show.tab, coverage: show.coverage })),
});
const callBase = buildCallCenterReport({ records: sheetRows, showSelection: 'ytd', asOf, team: null });
let compared = 0;
for (const selection of selections) {
  const reps = [null, ...roadBase.repNames];
  for (const repName of reps) {
    const shared = {
      showSelection: selection.showSelection,
      spreadsheetId: selection.spreadsheetId,
      asOf,
    };
    const fromSheet = buildShowReport({
      records: sheetRows,
      mappings: [],
      rep: repName,
      teamId: null,
      teamLeads: Object.fromEntries(preview.preview.shows.map((show) => [`${show.spreadsheetId}:${show.sheetId}`, show.teamLeadCell])),
      missingShows: preview.preview.missingShows,
      outsideColumnRows: preview.preview.shows.flatMap((show) => show.outsideColumnRows),
      coverage: null,
      coverages: preview.preview.shows.map((show) => ({ showName: show.tab, coverage: show.coverage })),
      ...shared,
    });
    const fromDatabase = buildShowReport({
      records: savedRows,
      mappings: [],
      rep: repName,
      teamId: null,
      teamLeads: reportTeamLeads(saved.snapshot),
      missingShows: saved.snapshot.missingShows,
      outsideColumnRows: saved.snapshot.shows.flatMap((show) => show.outsideColumnRows),
      coverage: null,
      coverages: saved.snapshot.shows.map((show) => ({ showName: show.tab, coverage: show.coverage })),
      ...shared,
    });
    assert.deepEqual(signature(fromDatabase), signature(fromSheet), `${selection.label} rep ${repName ?? 'all'}`);
    compared += 1;
  }
  for (const team of [null, ...callBase.teamNames]) {
    const fromSheet = buildCallCenterReport({
      records: sheetRows,
      showSelection: selection.showSelection,
      spreadsheetId: selection.spreadsheetId,
      asOf,
      team,
    });
    const fromDatabase = buildCallCenterReport({
      records: savedRows,
      showSelection: selection.showSelection,
      spreadsheetId: selection.spreadsheetId,
      asOf,
      team,
    });
    assert.deepEqual(fromDatabase, fromSheet, `${selection.label} call center ${team ?? 'all'}`);
    compared += 1;
  }
}

const florida = buildShowReport({
  records: savedRows,
  mappings: [],
  rep: null,
  teamId: null,
  teamLeads: reportTeamLeads(saved.snapshot),
  showSelection: 388144267,
  spreadsheetId: saved.snapshot.shows.find((show) => show.sheetId === 388144267)?.spreadsheetId,
  asOf,
  missingShows: saved.snapshot.missingShows,
  outsideColumnRows: saved.snapshot.shows.flatMap((show) => show.outsideColumnRows),
  coverage: null,
  coverages: saved.snapshot.shows.map((show) => ({ showName: show.tab, coverage: show.coverage })),
});
const shane = buildShowReport({
  ...{
    records: savedRows,
    mappings: [],
    teamId: null,
    teamLeads: reportTeamLeads(saved.snapshot),
    showSelection: 388144267,
    spreadsheetId: saved.snapshot.shows.find((show) => show.sheetId === 388144267)?.spreadsheetId,
    asOf,
    missingShows: saved.snapshot.missingShows,
    outsideColumnRows: saved.snapshot.shows.flatMap((show) => show.outsideColumnRows),
    coverage: null,
    coverages: saved.snapshot.shows.map((show) => ({ showName: show.tab, coverage: show.coverage })),
  },
  rep: 'Shane',
});
assert.equal(roadBase.reconciliation.deals, 287);
assert.equal(roadBase.reconciliation.salesCents, 211081705);
assert.equal(florida.reconciliation.deals, 14);
assert.equal(florida.reconciliation.salesCents, 10581358);
const shaneCredit = shane.reps.find((person) => person.name === 'Shane');
assert.equal(shaneCredit?.deals.n, 3);
assert.equal(shaneCredit?.deals.d, 1);
assert.equal(shaneCredit?.sales.n, 1788447);
assert.equal(shaneCredit?.sales.d, 1);

let repeat = await timed(() =>
  post('/functions/v1/manifest-preview', admin, JSON.stringify({ action: 'sync-report-snapshot' })),
);
if (repeat.value.status !== 200) {
  await new Promise((resolve) => setTimeout(resolve, 20000));
  repeat = await timed(() =>
    post('/functions/v1/manifest-preview', admin, JSON.stringify({ action: 'sync-report-snapshot' })),
  );
}
assert.equal(repeat.value.status, 200, JSON.stringify(repeat.value.json));
const repeatSnapshot = await post('/rest/v1/rpc/current_report_snapshot', admin, '{}');
const repeatSaved = readReportSnapshot(repeatSnapshot.json);
assert.equal(repeatSaved.status, 'ready');
if (repeatSaved.status === 'ready') {
  assert.equal(repeatSaved.snapshot.snapshots.length, 1);
  assert.equal(repeatSaved.snapshot.shows.length, saved.snapshot.shows.length);
  const repeatRows = reportRecords(repeatSaved.snapshot);
  const repeatReport = buildShowReport({
    records: repeatRows,
    mappings: [],
    rep: null,
    teamId: null,
    teamLeads: reportTeamLeads(repeatSaved.snapshot),
    showSelection: 'ytd',
    asOf,
    missingShows: repeatSaved.snapshot.missingShows,
    outsideColumnRows: repeatSaved.snapshot.shows.flatMap((show) => show.outsideColumnRows),
    coverage: null,
    coverages: repeatSaved.snapshot.shows.map((show) => ({ showName: show.tab, coverage: show.coverage })),
  });
  assert.equal(repeatReport.reconciliation.deals, 287);
  assert.equal(repeatReport.reconciliation.salesCents, 211081705);
}

console.log(JSON.stringify({
  previewMs: previewRead.elapsedMs,
  syncMs: syncRead.elapsedMs,
  snapshotMs: snapshotRead.elapsedMs,
  repeatSyncMs: repeat.elapsedMs,
  compared,
  shows: saved.snapshot.shows.length,
  rows: saved.snapshot.snapshots[0]?.rowCount,
  missing: saved.snapshot.missingShows.length,
  incomplete: saved.snapshot.incomplete,
  syncedAt: saved.snapshot.syncedAt,
  repBlocked: blockedSnapshot.status,
  repSyncBlocked: blockedSync.status,
}));
