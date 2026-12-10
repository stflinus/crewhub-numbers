/**
 * Development-only reconcile: buildShowReport against published snapshot rows
 * from crewhub-dev, compared to master_manifest tour/sale totals.
 */
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildShowReport, groupReportExceptions, salePriceCents } from '../src/numbers/lib/show-report.ts';
import { reportHeaders, reportRecords, reportTeamLeads, readReportSnapshot } from '../src/numbers/lib/report-snapshot.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = Object.fromEntries(
  readFileSync(join(root, '.env'), 'utf8')
    .split('\n')
    .filter((line) => line && !line.startsWith('#') && line.includes('='))
    .map((line) => {
      const i = line.indexOf('=');
      return [line.slice(0, i), line.slice(i + 1)];
    }),
);

const url = env.EXPO_PUBLIC_SUPABASE_URL;
const key = env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
assert.ok(url && key, 'missing supabase env');

const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const { data: snapshotBody, error: snapshotError } = await supabase.rpc('current_report_snapshot');
assert.equal(snapshotError, null, snapshotError?.message ?? 'snapshot');
const saved = readReportSnapshot(snapshotBody);
assert.equal(saved.state, 'ready', saved.state === 'error' ? saved.message : saved.state);
const snapshot = saved.snapshot;

const { data: masterRows, error: masterError } = await supabase.from('master_manifest').select('show_code,amount,salesman');
assert.equal(masterError, null, masterError?.message ?? 'master');

let masterTours = 0;
let masterPurchases = 0;
let masterSales = 0;
for (const row of masterRows ?? []) {
  const code = String(row.show_code ?? '').trim().toUpperCase();
  if (code !== 'YES' && code !== 'POP' && code !== 'NQ') continue;
  masterTours += 1;
  const cents = salePriceCents(String(row.amount ?? ''));
  if (cents !== null) {
    masterPurchases += 1;
    masterSales += cents;
  }
}

const records = reportRecords(snapshot);
const report = buildShowReport({
  records,
  mappings: [],
  rep: null,
  teamId: null,
  teamLeads: reportTeamLeads(snapshot),
  showSelection: 'combined',
  missingShows: snapshot.missingShows,
  outsideColumnRows: snapshot.shows.flatMap((show) => show.outsideColumnRows),
  coverage: null,
  coverages: snapshot.shows.map((show) => ({ showName: show.tab, coverage: show.coverage })),
  headers: reportHeaders(snapshot),
  officeStatus: 'unavailable',
});

const groups = groupReportExceptions(report.exceptions);
console.log(
  JSON.stringify(
    {
      master: { tours: masterTours, purchases: masterPurchases, writtenSalesCents: masterSales },
      report: {
        tours: report.reconciliation.tours,
        deals: report.reconciliation.deals,
        writtenSalesCents: report.reconciliation.salesCents,
        allocatedSalesCents: report.reconciliation.allocatedSalesCents,
        unallocatedSalesCents: report.reconciliation.unallocatedSalesCents,
        exceptionRows: report.exceptions.length,
        exceptionGroups: groups.map((group) => ({ summary: group.summary, count: group.count })),
      },
      match: {
        tours: report.reconciliation.tours === masterTours,
        purchases: report.reconciliation.deals === masterPurchases,
        sales: report.reconciliation.salesCents === masterSales,
      },
    },
    null,
    2,
  ),
);

assert.equal(report.reconciliation.tours, masterTours, 'tour count mismatch');
assert.equal(report.reconciliation.deals, masterPurchases, 'purchase/deal count mismatch');
assert.equal(report.reconciliation.salesCents, masterSales, 'written sales mismatch');
assert.equal(
  report.reconciliation.allocatedSalesCents + report.reconciliation.unallocatedSalesCents,
  report.reconciliation.salesCents,
);
assert.equal(report.exceptions.some((item) => item.reason.includes('E12')), false);
assert.equal(report.exceptions.some((item) => /sale amount is missing/i.test(item.reason)), false);
console.log('master_report_reconcile_passed');
