import assert from 'node:assert/strict';
import fs from 'node:fs';

import { commissionCutoffInstant, commissionPaymentTiming } from '../lib/commission-cutoff.ts';
import { interpretPaymentConfirmations } from '../lib/payment-confirmations.ts';
import { reportReleaseFriday, reportWeekReleased } from '../lib/report-delay.ts';
import { readShowHeaderRoles } from '../lib/show-header-roles.ts';
import {
  averageConfirmedPaidSale,
  averageWrittenSale,
  buildCallCenterReport,
  buildShowReport,
  cancellationPercentage,
  callCenterShare,
  callCenterShowRate,
  callCenterTeamName,
  isConfirmedAppointment,
  formatCents,
  formatRationalCents,
  formatPercent,
  isRepName,
  repDisplayName,
  repNameKey,
  readSalesmanTokens,
  salePriceCents,
  officeMetric,
  OFFICE_STATUS_UNAVAILABLE,
  selectionTitle,
  showInYearToDate,
  tourReasonEntries,
  TOUR_REASON_NOT_STORED,
  unavailableReportMetrics,
  UNSPECIFIED_TOUR_REASON,
  groupReportExceptions,
  teamLeadName,
  type ConfirmedRoadTeam,
} from '../lib/show-report.ts';
import { readReportSnapshot, reportRecords } from '../lib/report-snapshot.ts';
import { interpretManifestPreview } from '../supabase/functions/_shared/interpret-manifest-preview.ts';
import { MANIFEST_SHEET_ID, MANIFEST_SPREADSHEET_ID, MANIFEST_TAB } from '../supabase/functions/_shared/manifest-source.ts';
import type { ManifestRecord } from '../supabase/functions/_shared/parse-manifest-sheet.ts';

function record(input: {
  sourceRow: number;
  bookingId: string;
  showCode: string;
  salesman: string;
  salePrice: string;
  team?: string;
}): ManifestRecord {
  return {
    kind: 'record',
    sourceRow: input.sourceRow,
    sectionLabel: null,
    bookingId: input.bookingId,
    firstName: 'Hidden',
    lastName: 'Guest',
    email: 'hidden@example.com',
    columnE: '',
    cell: '555',
    location: '',
    time: '',
    resortName: '',
    callerName: '',
    team: input.team ?? 'Phone West',
    bookingDate: '',
    confCxl: '',
    showCode: input.showCode,
    salesman: input.salesman,
    salePrice: input.salePrice,
    popNqReason: '',
    notes: '',
  };
}

assert.equal(salePriceCents('$1,200.00'), 120000);
assert.equal(salePriceCents('4500'), 450000);
assert.equal(salePriceCents('$0'), null);
assert.equal(salePriceCents(''), null);
assert.equal(salePriceCents('call'), null);
assert.deepEqual(readSalesmanTokens(' Shane / Roger '), { tokens: ['Shane', 'Roger'], problem: null });
assert.equal(readSalesmanTokens('Shane/Shane').problem, 'duplicate');
assert.equal(readSalesmanTokens('Shane / ').problem, 'empty');
assert.equal(readSalesmanTokens('A/B/C/D/E').problem, 'more-than-four');

const records = [
  record({ sourceRow: 2, bookingId: 'S-1', showCode: 'YES', salesman: 'Shane', salePrice: '$1,000.00' }),
  record({ sourceRow: 3, bookingId: 'S-2', showCode: 'YES', salesman: 'Shane / Roger', salePrice: '$1,200' }),
  record({ sourceRow: 4, bookingId: 'S-3', showCode: 'POP', salesman: 'Taylor', salePrice: '300' }),
  record({ sourceRow: 5, bookingId: 'S-4', showCode: 'NQ', salesman: 'Riley', salePrice: '' }),
  record({ sourceRow: 6, bookingId: 'S-5', showCode: 'YES', salesman: 'Shane / Shane', salePrice: '$500' }),
  record({ sourceRow: 7, bookingId: 'S-6', showCode: 'NQ', salesman: '', salePrice: '$400' }),
  record({ sourceRow: 8, bookingId: 'S-7', showCode: 'later', salesman: 'Roger', salePrice: '$999' }),
];
const mappings: ConfirmedRoadTeam[] = [
  { sourceName: 'Taylor', teamId: '11111111-1111-4111-8111-111111111111', teamName: 'North Road' },
  { sourceName: 'Roger', teamId: '22222222-2222-4222-8222-222222222222', teamName: 'South Road' },
];

const report = buildShowReport({
  records,
  mappings,
  rep: null,
  teamId: null,
  teamLeadCell: null,
  outsideColumnRows: [2],
  coverage: {
    gridRows: 40,
    gridColumns: 26,
    requestedRows: 40,
    requestedColumns: 26,
    requestedRange: 'A1:Z40',
    complete: true,
  },
});

assert.equal(report.reconciliation.tours, 6);
assert.equal(report.reconciliation.yesTours, 3);
assert.equal(report.reconciliation.popTours, 1);
assert.equal(report.reconciliation.nqTours, 2);
assert.equal(report.reconciliation.deals, 5);
assert.equal(report.reconciliation.salesCents, 340000);
assert.equal(report.reconciliation.unallocatedSalesCents, 90000);
assert.equal(report.reconciliation.allocatedSalesCents + report.reconciliation.unallocatedSalesCents, 340000);
assert.equal(formatCents(report.reconciliation.salesCents), '$3,400.00');
assert.deepEqual(report.repNames, ['Riley', 'Roger', 'Shane', 'Taylor']);
assert.deepEqual(
  report.teams.map((team) => team.teamName),
  ['North Road', 'South Road'],
);
assert.equal(JSON.stringify(report).includes('Phone West'), false);
assert.equal(JSON.stringify(report).includes('hidden@example.com'), false);
assert.equal(formatPercent(report.selected.deals, report.selected.tours), '83.33%');
assert.equal(formatPercent(report.selected.yesDeals, report.selected.yesTours), '100.00%');
assert.equal(formatPercent(report.selected.popDeals, report.selected.popTours), '100.00%');
assert.equal(formatPercent(report.selected.nqDeals, report.selected.nqTours), '50.00%');
assert.equal(formatPercent(report.selected.popTours, report.selected.tours), '16.67%');
assert.equal(formatPercent(report.selected.nqTours, report.selected.tours), '33.33%');
assert.equal(averageWrittenSale(report.selected)?.n, 68000);
assert.equal(report.selected.yesTours.n + report.selected.popTours.n + report.selected.nqTours.n, report.selected.tours.n);

const shane = buildShowReport({
  records,
  mappings,
  rep: 'Shane',
  teamId: null,
  teamLeadCell: null,
  outsideColumnRows: [],
  coverage: report ? {
    gridRows: 40,
    gridColumns: 18,
    requestedRows: 40,
    requestedColumns: 18,
    requestedRange: 'A1:R40',
    complete: true,
  } : null,
});
assert.deepEqual(shane.selected.tours, { n: 3, d: 2 });
assert.deepEqual(shane.selected.deals, { n: 3, d: 2 });
assert.equal(shane.selected.sales.n / shane.selected.sales.d, 160000);
assert.equal(formatPercent(shane.selected.deals, shane.selected.tours), '100.00%');
assert.equal(formatPercent(shane.selected.yesDeals, shane.selected.yesTours), '100.00%');
assert.equal(formatPercent(shane.selected.popDeals, shane.selected.popTours), '—');
assert.deepEqual(averageWrittenSale(shane.selected), { n: 320000, d: 3 });
assert.equal(formatRationalCents(averageWrittenSale(shane.selected)!), '$1,066.67');
const roger = report.reps.find((rep) => rep.name === 'Roger');
assert.equal(formatRationalCents(averageWrittenSale(roger!)!), '$1,200.00');
assert.equal(roger?.sales.n, 60000);
assert.deepEqual(roger?.tours, { n: 1, d: 2 });
assert.deepEqual(roger?.deals, { n: 1, d: 2 });
assert.equal(shane.reconciliation.salesCents, 340000);

const north = buildShowReport({
  records,
  mappings,
  rep: null,
  teamId: '11111111-1111-4111-8111-111111111111',
  teamLeadCell: null,
  outsideColumnRows: [],
  coverage: {
    gridRows: 40,
    gridColumns: 18,
    requestedRows: 40,
    requestedColumns: 18,
    requestedRange: 'A1:R40',
    complete: true,
  },
});
assert.equal(north.reps.map((rep) => rep.name).join(','), 'Taylor');
assert.equal(north.selected.sales.n / north.selected.sales.d, 30000);
assert.equal(north.reconciliation.salesCents, 340000);
assert.equal(formatPercent(north.selected.popTours, north.selected.tours), '100.00%');
assert.equal(formatPercent(north.selected.yesDeals, north.selected.yesTours), '—');
assert.equal(averageWrittenSale(north.selected)?.n, 30000);
assert.deepEqual(north.reps[0]?.tours, north.selected.tours);
assert.deepEqual(north.reps[0]?.deals, north.selected.deals);

const combined = buildShowReport({
  records,
  mappings,
  rep: 'Shane',
  teamId: '11111111-1111-4111-8111-111111111111',
  teamLeadCell: null,
  outsideColumnRows: [],
  coverage: {
    gridRows: 40,
    gridColumns: 18,
    requestedRows: 40,
    requestedColumns: 18,
    requestedRange: 'A1:R40',
    complete: true,
  },
});
assert.equal(combined.selected.tours.n, 0);
assert.equal(combined.reps.length, 0);
assert.equal(averageWrittenSale(combined.selected), null);
assert.equal(combined.reconciliation.salesCents, 340000);

const riley = buildShowReport({
  records,
  mappings,
  rep: 'Riley',
  teamId: null,
  teamLeadCell: null,
  outsideColumnRows: [],
  coverage: {
    gridRows: 40,
    gridColumns: 18,
    requestedRows: 40,
    requestedColumns: 18,
    requestedRange: 'A1:R40',
    complete: true,
  },
});
assert.deepEqual(riley.selected.tours, { n: 1, d: 1 });
assert.equal(riley.selected.deals.n, 0);
assert.equal(averageWrittenSale(riley.selected), null);
assert.equal(formatPercent(riley.selected.nqDeals, riley.selected.nqTours), '0.00%');

const incomplete = buildShowReport({
  records: [record({ sourceRow: 2, bookingId: 'S-1', showCode: 'YES', salesman: 'Shane', salePrice: '100' })],
  mappings: [],
  rep: null,
  teamId: null,
  teamLeadCell: null,
  outsideColumnRows: [],
  coverage: null,
});
assert.equal(incomplete.reconciliation.salesCents, 10000);
assert.equal(incomplete.exceptions.some((exception) => exception.reason.includes('tab size')), true);

const reportUi = fs.readFileSync(new URL('../components/show-report.tsx', import.meta.url), 'utf8');
assert.equal(reportUi.includes('Demo: written deals counted as paid.'), false);
assert.equal(reportUi.includes('CONFIRMED_PAID_NOTE'), false);
assert.equal(reportUi.includes('loaded show'), true);
assert.equal(reportUi.includes('includedShows.join'), false);
assert.equal(reportUi.includes('groupReportExceptions'), true);
assert.equal(unavailableReportMetrics.some((metric) => metric.name === 'Presenter'), false);
assert.equal(reportUi.includes('Testing assumption'), false);
assert.equal(reportUi.includes('Office statuses are not changed'), false);
assert.equal(reportUi.includes('Selected group'), false);
assert.equal(reportUi.includes('group={report.selected}'), true);
assert.equal(reportUi.includes('report.reps.map'), false);
assert.equal(reportUi.includes('Average written sale'), true);
assert.equal(selectionTitle('FL 11/18-11/19', null, null), 'FL 11/18-11/19');
assert.equal(selectionTitle('FL 11/18-11/19', 'Shane', null), 'Shane — FL 11/18-11/19');
assert.equal(selectionTitle('FL 11/18-11/19', null, 'North Road'), 'North Road — FL 11/18-11/19');
assert.equal(selectionTitle('FL 11/18-11/19', 'Shane', 'North Road'), 'Shane — North Road — FL 11/18-11/19');
const reportMath = fs.readFileSync(new URL('../lib/show-report.ts', import.meta.url), 'utf8');
assert.equal(reportMath.includes('Cancellation percentage'), true);
assert.equal(fs.readFileSync(new URL('../docs/business-rules.md', import.meta.url), 'utf8').includes('unexplained `mr` flag'), true);
assert.equal(reportUi.includes('callCenterTeam'), false);
assert.equal(reportUi.includes('client_email'), false);
const reportScreen = fs.readFileSync(new URL('../app/(app)/reports.tsx', import.meta.url), 'utf8');
assert.equal(reportScreen.includes('ShowReportPanel'), true);
assert.equal(reportScreen.includes("hasRole(session.roles, 'admin')"), true);
assert.equal(reportScreen.includes('four weeks behind') === false, true);

const leadRows = [
  record({ sourceRow: 20, bookingId: 'L-1', showCode: 'YES', salesman: 'Shane', salePrice: '6000' }),
  record({ sourceRow: 21, bookingId: 'L-2', showCode: 'YES', salesman: 'Shane', salePrice: '5884.47' }),
  record({ sourceRow: 22, bookingId: 'L-3', showCode: 'POP', salesman: 'Shane', salePrice: '$6,000.00' }),
  record({ sourceRow: 23, bookingId: 'L-4', showCode: 'YES', salesman: 'Shane', salePrice: '' }),
  record({ sourceRow: 24, bookingId: 'L-5', showCode: 'POP', salesman: 'Shane', salePrice: '' }),
  record({ sourceRow: 25, bookingId: 'L-6', showCode: 'NQ', salesman: 'Shane', salePrice: '' }),
  record({ sourceRow: 26, bookingId: 'L-7', showCode: 'YES', salesman: 'Shane', salePrice: '' }),
  record({ sourceRow: 27, bookingId: 'L-8', showCode: 'NQ', salesman: 'Shane', salePrice: '' }),
  record({ sourceRow: 28, bookingId: 'L-9', showCode: 'NQ', salesman: '', salePrice: '' }),
  record({ sourceRow: 29, bookingId: 'L-10', showCode: 'NQ', salesman: '', salePrice: '' }),
  record({ sourceRow: 30, bookingId: 'L-11', showCode: 'YES', salesman: 'Shane/Roger', salePrice: '1200' }),
  record({ sourceRow: 31, bookingId: 'L-12', showCode: 'YES', salesman: 'Shane/Shane', salePrice: '500' }),
];
const leadCoverage = {
  gridRows: 40,
  gridColumns: 18,
  requestedRows: 40,
  requestedColumns: 18,
  requestedRange: 'A1:R40',
  complete: true,
};
const withLead = buildShowReport({
  records: leadRows,
  mappings: [],
  rep: 'Shane',
  teamId: null,
  teamLeadCell: 'Shane',
  outsideColumnRows: [],
  coverage: leadCoverage,
});
assert.deepEqual(withLead.selected.tours, { n: 21, d: 2 });
assert.deepEqual(withLead.selected.deals, { n: 7, d: 2 });
assert.equal(withLead.selected.sales.n / withLead.selected.sales.d, 1788447 + 60000);
assert.equal(formatPercent({ n: 3, d: 1 }, { n: 10, d: 1 }), '30.00%');
assert.equal(formatCents(1788447), '$17,884.47');

const showWithLead = buildShowReport({
  records: leadRows.slice(0, 10),
  mappings: [],
  rep: null,
  teamId: null,
  teamLeadCell: 'Shane',
  outsideColumnRows: [],
  coverage: leadCoverage,
});
const shaneCredit = showWithLead.reps.find((rep) => rep.name === 'Shane');
assert.equal(showWithLead.reconciliation.tours, 10);
assert.equal(showWithLead.reconciliation.deals, 3);
assert.equal(showWithLead.reconciliation.salesCents, 1788447);
assert.equal(showWithLead.reconciliation.unallocatedSalesCents, 0);
assert.deepEqual(shaneCredit?.tours, { n: 10, d: 1 });
assert.deepEqual(shaneCredit?.deals, { n: 3, d: 1 });
assert.equal(shaneCredit?.sales.n, 1788447);
assert.equal(formatPercent(shaneCredit?.deals ?? { n: 0, d: 1 }, shaneCredit?.tours ?? { n: 0, d: 1 }), '30.00%');
assert.equal(showWithLead.selected.tours.n, 10);
assert.equal(showWithLead.exceptions.some((exception) => exception.reason.includes('E12')), false);

const splitPreserved = buildShowReport({
  records: leadRows,
  mappings: [],
  rep: 'Roger',
  teamId: null,
  teamLeadCell: 'Shane',
  outsideColumnRows: [],
  coverage: leadCoverage,
});
assert.deepEqual(splitPreserved.selected.tours, { n: 1, d: 2 });
assert.equal(splitPreserved.selected.sales.n / splitPreserved.selected.sales.d, 60000);
assert.equal(splitPreserved.reconciliation.tours, 12);
assert.equal(splitPreserved.reconciliation.salesCents, 1788447 + 120000 + 50000);
assert.equal(splitPreserved.reconciliation.unallocatedSalesCents, 50000);

const missingLead = buildShowReport({
  records: leadRows.slice(0, 10),
  mappings: [],
  rep: 'Shane',
  teamId: null,
  teamLeadCell: null,
  outsideColumnRows: [],
  coverage: leadCoverage,
});
assert.deepEqual(missingLead.selected.tours, { n: 8, d: 1 });
assert.equal(missingLead.reconciliation.tours, 10);
assert.equal(missingLead.reconciliation.salesCents, 1788447);
assert.equal(missingLead.exceptions.some((exception) => exception.reason.includes('E12')), false);
assert.equal(missingLead.exceptions.some((exception) => exception.reason.includes('Team lead')), false);

const ambiguousLead = buildShowReport({
  records: leadRows.slice(0, 10),
  mappings: [],
  rep: 'Shane',
  teamId: null,
  teamLeadCell: 'Shane/Roger',
  outsideColumnRows: [],
  coverage: leadCoverage,
});
assert.deepEqual(ambiguousLead.selected.tours, { n: 8, d: 1 });
assert.equal(ambiguousLead.exceptions.some((exception) => exception.reason.includes('does not name one lead')), true);
assert.equal(ambiguousLead.exceptions.some((exception) => exception.reason.includes('E12')), false);
assert.equal(reportMath.includes('employee_roles'), false);
assert.equal(reportMath.includes("'Shane'"), false);
assert.equal(reportUi.includes('not grant an account role'), false);
assert.equal(reportUi.includes('Details'), true);

assert.deepEqual(teamLeadName(undefined), { name: null, problem: 'missing' });
assert.deepEqual(teamLeadName(null), { name: null, problem: 'missing' });
assert.deepEqual(teamLeadName(12), { name: null, problem: 'missing' });
assert.deepEqual(teamLeadName({ name: 'Shane' }), { name: null, problem: 'missing' });

const olderBody = {
  spreadsheetId: MANIFEST_SPREADSHEET_ID,
  tab: MANIFEST_TAB,
  sheetId: MANIFEST_SHEET_ID,
  range: 'A1:R40',
  coverage: null,
  outsideColumnRows: [],
  counts: { headerRows: 1, blankRows: 0, sessionRows: 0, headingRows: 0, records: 10 },
  entries: leadRows.slice(0, 10).map((row) => ({ ...row })),
};
const olderPreview = interpretManifestPreview(olderBody);
assert.equal(olderPreview.status, 'ready');
if (olderPreview.status !== 'ready') {
  throw new Error('older preview');
}
const olderReport = buildShowReport({
  records: olderPreview.preview.entries.filter((entry): entry is ManifestRecord => entry.kind === 'record'),
  mappings: [],
  rep: null,
  teamId: null,
  teamLeadCell: olderPreview.preview.teamLeadCell,
  outsideColumnRows: olderPreview.preview.outsideColumnRows,
  coverage: olderPreview.preview.coverage,
});
assert.equal(olderReport.reconciliation.tours, 10);
assert.equal(olderReport.reconciliation.deals, 3);
assert.equal(olderReport.reconciliation.salesCents, 1788447);
assert.equal(olderReport.reps.find((rep) => rep.name === 'Shane')?.tours.n, 8);
assert.equal(olderReport.exceptions.some((exception) => exception.reason.includes('E12')), false);
assert.equal(olderReport.exceptions.some((exception) => exception.reason.includes('Team lead')), false);

const omittedLeadReport = buildShowReport({
  records: leadRows.slice(0, 10),
  mappings: [],
  rep: null,
  teamId: null,
  teamLeadCell: ({} as { teamLeadCell?: unknown }).teamLeadCell,
  outsideColumnRows: [],
  coverage: leadCoverage,
});
assert.equal(omittedLeadReport.reconciliation.tours, 10);
assert.equal(omittedLeadReport.reconciliation.deals, 3);
assert.equal(omittedLeadReport.reconciliation.salesCents, 1788447);
assert.equal(omittedLeadReport.exceptions.some((exception) => exception.reason.includes('E12')), false);
assert.equal(omittedLeadReport.exceptions.some((exception) => exception.reason.includes('Team lead')), false);

const newBody = { ...olderBody, teamLeadCell: 'Shane' };
const newPreview = interpretManifestPreview(newBody);
assert.equal(newPreview.status, 'ready');
if (newPreview.status !== 'ready') {
  throw new Error('new preview');
}
const newReport = buildShowReport({
  records: newPreview.preview.entries.filter((entry): entry is ManifestRecord => entry.kind === 'record'),
  mappings: [],
  rep: 'Shane',
  teamId: null,
  teamLeadCell: newPreview.preview.teamLeadCell,
  outsideColumnRows: newPreview.preview.outsideColumnRows,
  coverage: newPreview.preview.coverage,
});
assert.equal(newReport.reconciliation.tours, olderReport.reconciliation.tours);
assert.equal(newReport.reconciliation.deals, olderReport.reconciliation.deals);
assert.equal(newReport.reconciliation.salesCents, olderReport.reconciliation.salesCents);
assert.deepEqual(newReport.selected.tours, { n: 10, d: 1 });
assert.deepEqual(newReport.selected.deals, { n: 3, d: 1 });
assert.equal(formatPercent(newReport.selected.deals, newReport.selected.tours), '30.00%');
assert.equal(formatCents(1788447), '$17,884.47');

const otherLead = buildShowReport({
  records: leadRows.slice(0, 10),
  mappings: [],
  rep: null,
  teamId: null,
  teamLeadCell: 'Alex',
  outsideColumnRows: [],
  coverage: leadCoverage,
});
assert.equal(otherLead.reps.find((rep) => rep.name === 'Alex')?.tours.n, 2);
assert.equal(otherLead.reps.find((rep) => rep.name === 'Shane')?.tours.n, 8);
assert.equal(otherLead.reconciliation.tours, 10);

const flId = 388144267;
const txId = 545821852;
function pricedShow(input: {
  sheetId: number;
  showName: string;
  showStart: string;
  showEnd: string;
  tours: number;
  deals: number;
  salesCents: number;
  salesman: string;
}): ManifestRecord[] {
  const rows: ManifestRecord[] = [];
  const smallDeals = Math.max(input.deals - 1, 0);
  const remainder = input.salesCents - smallDeals;
  for (let index = 0; index < input.tours; index += 1) {
    const dealIndex = index < input.deals;
    const cents = !dealIndex ? 0 : index === input.deals - 1 ? remainder : 1;
    rows.push({
      ...record({
        sourceRow: 20 + index,
        bookingId: 'SHARED',
        showCode: 'YES',
        salesman: input.salesman,
        salePrice: cents === 0 ? '' : (cents / 100).toFixed(2),
      }),
      spreadsheetId: MANIFEST_SPREADSHEET_ID,
      sheetId: input.sheetId,
      showName: input.showName,
      showStart: input.showStart,
      showEnd: input.showEnd,
    });
  }
  return rows;
}
const loadedShows = [
  ...pricedShow({
    sheetId: flId,
    showName: 'FL 11/18-11/19',
    showStart: '2026-11-18',
    showEnd: '2026-11-19',
    tours: 33,
    deals: 14,
    salesCents: 10_581_358,
    salesman: 'Shane',
  }),
  ...pricedShow({
    sheetId: txId,
    showName: 'TX 11/11-11/12',
    showStart: '2026-11-11',
    showEnd: '2026-11-12',
    tours: 11,
    deals: 3,
    salesCents: 3_345_318,
    salesman: 'Shane',
  }),
];
const loadedCoverage = {
  gridRows: 40,
  gridColumns: 18,
  requestedRows: 40,
  requestedColumns: 18,
  requestedRange: 'A1:R40',
  complete: true,
};
const combinedShows = buildShowReport({
  records: loadedShows,
  mappings: [],
  rep: null,
  teamId: null,
  teamLeads: { [flId]: 'Shane', [txId]: 'Riley' },
  showSelection: 'ytd',
  asOf: '2026-11-29',
  outsideColumnRows: [],
  coverage: loadedCoverage,
});
assert.equal(combinedShows.reconciliation.tours, 44);
assert.equal(combinedShows.reconciliation.deals, 17);
assert.equal(combinedShows.reconciliation.salesCents, 13_926_676);
assert.equal(formatCents(combinedShows.reconciliation.salesCents), '$139,266.76');
assert.equal(formatPercent(combinedShows.selected.deals, combinedShows.selected.tours), '38.64%');
const florida = buildShowReport({
  records: loadedShows,
  mappings: [],
  rep: null,
  teamId: null,
  teamLeads: { [flId]: 'Shane', [txId]: 'Riley' },
  showSelection: flId,
  asOf: '2026-11-29',
  outsideColumnRows: [],
  coverage: loadedCoverage,
});
const texas = buildShowReport({
  records: loadedShows,
  mappings: [],
  rep: 'Shane',
  teamId: null,
  teamLeads: { [flId]: 'Shane', [txId]: 'Riley' },
  showSelection: txId,
  asOf: '2026-11-29',
  outsideColumnRows: [],
  coverage: loadedCoverage,
});
assert.equal(florida.reconciliation.tours, 33);
assert.equal(florida.reconciliation.deals, 14);
assert.equal(florida.reconciliation.salesCents, 10_581_358);
assert.equal(formatCents(florida.reconciliation.salesCents), '$105,813.58');
assert.equal(texas.reconciliation.tours, 11);
assert.equal(texas.reconciliation.deals, 3);
assert.equal(texas.selected.tours.n, 11);
assert.equal(texas.reconciliation.salesCents, 3_345_318);
assert.equal(formatCents(texas.reconciliation.salesCents), '$33,453.18');
const ytdAverage = averageWrittenSale(combinedShows.selected);
assert.ok(ytdAverage);
assert.notEqual(ytdAverage.d, 1);
assert.equal(ytdAverage.n * 17, 13_926_676 * ytdAverage.d);
assert.equal(formatRationalCents(ytdAverage), '$8,192.16');
assert.equal(formatRationalCents(averageWrittenSale(florida.selected)!), '$7,558.11');
assert.equal(formatRationalCents(averageWrittenSale(texas.selected)!), '$11,151.06');
assert.equal(formatRationalCents(averageWrittenSale(combinedShows.reps.find((rep) => rep.name === 'Shane')!)!), '$8,192.16');
assert.equal(formatRationalCents(averageWrittenSale(florida.reps.find((rep) => rep.name === 'Shane')!)!), '$7,558.11');
assert.equal(formatRationalCents(averageWrittenSale(texas.reps.find((rep) => rep.name === 'Shane')!)!), '$11,151.06');
assert.equal(formatRationalCents({ n: 68000, d: 1 }), '$680.00');
assert.equal(formatRationalCents({ n: 1, d: 2 }), '$0.01');
const uneven = buildShowReport({
  records: [
    ...pricedShow({
      sheetId: flId,
      showName: 'FL 11/18-11/19',
      showStart: '2026-11-18',
      showEnd: '2026-11-19',
      tours: 1,
      deals: 1,
      salesCents: 100,
      salesman: 'Shane',
    }),
    ...pricedShow({
      sheetId: txId,
      showName: 'TX 11/11-11/12',
      showStart: '2026-11-11',
      showEnd: '2026-11-12',
      tours: 3,
      deals: 0,
      salesCents: 0,
      salesman: 'Roger',
    }),
  ],
  mappings: [],
  rep: null,
  teamId: null,
  teamLeads: { [flId]: 'Shane', [txId]: 'Riley' },
  showSelection: 'ytd',
  asOf: '2026-11-29',
  outsideColumnRows: [],
  coverage: loadedCoverage,
});
assert.equal(formatPercent(uneven.selected.deals, uneven.selected.tours), '25.00%');
assert.equal(uneven.reps.find((rep) => rep.name === 'Shane')?.tours.n, 1);
assert.equal(uneven.reps.find((rep) => rep.name === 'Roger')?.tours.n, 3);
const ytdEarly = buildShowReport({
  records: loadedShows,
  mappings: [],
  rep: null,
  teamId: null,
  teamLeads: { [flId]: 'Shane', [txId]: 'Riley' },
  showSelection: 'ytd',
  asOf: '2026-11-10',
  outsideColumnRows: [],
  coverage: loadedCoverage,
});
const ytdTexas = buildShowReport({
  records: loadedShows,
  mappings: [],
  rep: null,
  teamId: null,
  teamLeads: { [flId]: 'Shane', [txId]: 'Riley' },
  showSelection: 'ytd',
  asOf: '2026-11-11',
  outsideColumnRows: [],
  coverage: loadedCoverage,
});
const ytdBoth = buildShowReport({
  records: loadedShows,
  mappings: [],
  rep: null,
  teamId: null,
  teamLeads: { [flId]: 'Shane', [txId]: 'Riley' },
  showSelection: 'ytd',
  asOf: '2026-11-29',
  outsideColumnRows: [],
  coverage: loadedCoverage,
});
const ytdNextYear = buildShowReport({
  records: loadedShows,
  mappings: [],
  rep: null,
  teamId: null,
  teamLeads: { [flId]: 'Shane', [txId]: 'Riley' },
  showSelection: 'ytd',
  asOf: '2027-01-01',
  outsideColumnRows: [],
  coverage: loadedCoverage,
});
assert.equal(ytdEarly.reconciliation.tours, 0);
assert.deepEqual(ytdTexas.includedShows, ['TX 11/11-11/12']);
assert.equal(ytdTexas.reconciliation.tours, 11);
assert.equal(ytdBoth.reconciliation.tours, 44);
assert.deepEqual(ytdBoth.includedShows, ['FL 11/18-11/19', 'TX 11/11-11/12']);
assert.equal(ytdNextYear.reconciliation.tours, 0);
assert.equal(showInYearToDate('2026-01-01', '2026-11-29'), true);
assert.equal(showInYearToDate('2026-12-01', '2026-11-29'), false);
assert.equal(showInYearToDate('2025-12-31', '2026-11-29'), false);
const missingRead = buildShowReport({
  records: loadedShows,
  mappings: [],
  rep: null,
  teamId: null,
  teamLeads: { [flId]: 'Shane', [txId]: null },
  showSelection: 'ytd',
  asOf: '2026-11-29',
  missingShows: [{ tab: 'TX 11/11-11/12', sheetId: txId, reason: 'The verified show was not in the spreadsheet read.' }],
  outsideColumnRows: [],
  coverage: null,
  coverages: [
    { showName: 'FL 11/18-11/19', coverage: loadedCoverage },
    { showName: 'TX 11/11-11/12', coverage: null },
  ],
});
assert.equal(missingRead.exceptions.some((exception) => exception.reason.includes('not in this read')), true);
assert.equal(missingRead.exceptions.some((exception) => exception.reason.includes('tab size')), true);
assert.equal(reportUi.includes('YTD — loaded shows'), true);
assert.equal(reportUi.includes("useState('ytd')"), true);
assert.equal(reportUi.includes("{ id: 'combined'"), false);
assert.equal(reportUi.includes('Road reps'), true);
assert.equal(reportUi.includes('Call-center teams'), true);
assert.equal(reportUi.includes('Confirmed appointments'), true);
const roadControls = reportUi.slice(reportUi.indexOf("mode === 'road' ? ("), reportUi.indexOf('label="Call-center team"'));
assert.equal(roadControls.includes('label="Road team"'), true);
assert.equal(roadControls.includes('label="Rep"'), true);
const callCenterCall = reportUi.slice(reportUi.indexOf('buildCallCenterReport({'), reportUi.indexOf('const selectedShow'));
assert.equal(callCenterCall.includes('teamId'), false);
assert.equal(/\brep\b/.test(callCenterCall), false);

assert.equal(callCenterTeamName(' North '), 'North');
assert.equal(callCenterTeamName('North/East'), 'North/East');
assert.equal(callCenterTeamName('   '), 'Unassigned');
assert.equal(isConfirmedAppointment(' CONF '), true);
assert.equal(isConfirmedAppointment('conf'), false);
assert.equal(isConfirmedAppointment('CXL'), false);

function callRow(input: {
  sheetId: number;
  showName: string;
  showStart: string;
  team: string;
  confCxl: string;
  showCode: string;
  salesman?: string;
  salePrice?: string;
}) {
  return {
    ...record({
      sourceRow: 30,
      bookingId: 'SHARED',
      showCode: input.showCode,
      salesman: input.salesman ?? '',
      salePrice: input.salePrice ?? '',
      team: input.team,
    }),
    confCxl: input.confCxl,
    spreadsheetId: MANIFEST_SPREADSHEET_ID,
    sheetId: input.sheetId,
    showName: input.showName,
    showStart: input.showStart,
    showEnd: input.showStart,
  };
}
const callRows = [
  callRow({ sheetId: flId, showName: 'FL 11/18-11/19', showStart: '2026-11-18', team: ' North ', confCxl: 'CONF', showCode: 'YES' }),
  callRow({ sheetId: flId, showName: 'FL 11/18-11/19', showStart: '2026-11-18', team: 'North', confCxl: 'CONF', showCode: 'POP' }),
  callRow({ sheetId: flId, showName: 'FL 11/18-11/19', showStart: '2026-11-18', team: 'North', confCxl: '', showCode: 'YES' }),
  callRow({ sheetId: flId, showName: 'FL 11/18-11/19', showStart: '2026-11-18', team: 'North/East', confCxl: 'CONF', showCode: 'NQ' }),
  callRow({ sheetId: flId, showName: 'FL 11/18-11/19', showStart: '2026-11-18', team: '', confCxl: 'CONF', showCode: 'YES', salesman: '' }),
  callRow({ sheetId: flId, showName: 'FL 11/18-11/19', showStart: '2026-11-18', team: '   ', confCxl: 'CONF', showCode: 'later' }),
  callRow({ sheetId: txId, showName: 'TX 11/11-11/12', showStart: '2026-11-11', team: 'North', confCxl: 'CONF', showCode: 'later' }),
  callRow({ sheetId: txId, showName: 'TX 11/11-11/12', showStart: '2026-11-11', team: 'North', confCxl: 'CONF', showCode: 'maybe' }),
  callRow({ sheetId: txId, showName: 'TX 11/11-11/12', showStart: '2026-11-11', team: 'North', confCxl: 'CONF', showCode: 'CXL' }),
];
const callAll = buildCallCenterReport({ records: callRows, showSelection: 'ytd', asOf: '2026-11-29', team: null });
assert.deepEqual(callAll.teamNames, ['North', 'North/East', 'Unassigned']);
assert.equal(callAll.selected.confirmed, 8);
assert.equal(callAll.selected.yes, 3);
assert.equal(callAll.selected.pop, 1);
assert.equal(callAll.selected.nq, 1);
assert.equal(callAll.selected.shown, 5);
assert.equal(callCenterShowRate(callAll.selected), '62.50%');
const callNorth = buildCallCenterReport({ records: callRows, showSelection: 'ytd', asOf: '2026-11-29', team: 'North' });
assert.equal(callNorth.selected.confirmed, 5);
assert.equal(callNorth.selected.shown, 3);
assert.equal(callNorth.selected.yes, 2);
assert.equal(callNorth.selected.pop, 1);
assert.equal(callNorth.selected.nq, 0);
const callUnassigned = buildCallCenterReport({ records: callRows, showSelection: 'ytd', asOf: '2026-11-29', team: 'Unassigned' });
assert.equal(callUnassigned.selected.confirmed, 2);
assert.equal(callUnassigned.selected.shown, 1);
assert.equal(callUnassigned.teamNames.includes('Shane'), false);
const callFlorida = buildCallCenterReport({ records: callRows, showSelection: flId, asOf: '2026-11-29', team: null });
assert.equal(callFlorida.selected.confirmed, 5);
assert.equal(callFlorida.selected.shown, 5);
const callRate = buildCallCenterReport({
  records: [
    callRow({ sheetId: flId, showName: 'FL 11/18-11/19', showStart: '2026-11-18', team: 'North', confCxl: 'CONF', showCode: 'YES' }),
    callRow({ sheetId: txId, showName: 'TX 11/11-11/12', showStart: '2026-11-11', team: 'North', confCxl: 'CONF', showCode: 'later' }),
    callRow({ sheetId: txId, showName: 'TX 11/11-11/12', showStart: '2026-11-11', team: 'North', confCxl: 'CONF', showCode: 'later' }),
    callRow({ sheetId: txId, showName: 'TX 11/11-11/12', showStart: '2026-11-11', team: 'North', confCxl: 'CONF', showCode: 'later' }),
  ],
  showSelection: 'ytd',
  asOf: '2026-11-29',
  team: null,
});
assert.equal(callCenterShowRate(callRate.selected), '25.00%');
const callEmpty = buildCallCenterReport({
  records: [callRow({ sheetId: flId, showName: 'FL 11/18-11/19', showStart: '2026-11-18', team: 'North', confCxl: 'CXL', showCode: 'YES' })],
  showSelection: flId,
  asOf: '2026-11-29',
  team: null,
});
assert.equal(callEmpty.selected.confirmed, 0);
assert.equal(callEmpty.selected.shown, 1);
assert.equal(callEmpty.selected.purchases, 0);
assert.equal(callCenterShowRate(callEmpty.selected), null);
assert.equal(callCenterShare(callEmpty.selected.yes, callEmpty.selected.shown), '100.00%');
assert.equal(callCenterShare(callEmpty.selected.purchases, callEmpty.selected.shown), '0.00%');
assert.equal(callAll.selected.purchases, 0);
assert.equal(callCenterShare(callAll.selected.yes, callAll.selected.shown), '60.00%');

const purchaseRows = [
  callRow({
    sheetId: flId,
    showName: 'FL 11/18-11/19',
    showStart: '2026-11-18',
    team: 'North',
    confCxl: 'CONF',
    showCode: 'YES',
    salesman: 'Shane/Roger',
    salePrice: '$1,200.00',
  }),
  callRow({
    sheetId: txId,
    showName: 'TX 11/11-11/12',
    showStart: '2026-11-11',
    team: 'South',
    confCxl: 'CONF',
    showCode: 'NQ',
  }),
  callRow({
    sheetId: txId,
    showName: 'TX 11/11-11/12',
    showStart: '2026-11-11',
    team: 'South',
    confCxl: 'CONF',
    showCode: 'NQ',
  }),
  callRow({
    sheetId: txId,
    showName: 'TX 11/11-11/12',
    showStart: '2026-11-11',
    team: 'South',
    confCxl: 'CONF',
    showCode: 'POP',
    salePrice: '0',
  }),
  callRow({
    sheetId: txId,
    showName: 'TX 11/11-11/12',
    showStart: '2026-11-11',
    team: '',
    confCxl: 'CONF',
    showCode: 'later',
    salesman: '',
    salePrice: '$400.00',
  }),
  callRow({
    sheetId: flId,
    showName: 'FL 11/18-11/19',
    showStart: '2026-11-18',
    team: '',
    confCxl: 'CONF',
    showCode: 'YES',
    salesman: '',
    salePrice: '$400',
  }),
];
const purchaseAll = buildCallCenterReport({ records: purchaseRows, showSelection: 'ytd', asOf: '2026-11-29', team: null });
assert.equal(purchaseAll.selected.shown, 5);
assert.equal(purchaseAll.selected.yes, 2);
assert.equal(purchaseAll.selected.pop, 1);
assert.equal(purchaseAll.selected.nq, 2);
assert.equal(purchaseAll.selected.purchases, 2);
assert.equal(purchaseAll.selected.confirmed, 6);
assert.equal(callCenterShare(purchaseAll.selected.yes, purchaseAll.selected.shown), '40.00%');
assert.equal(callCenterShare(purchaseAll.selected.pop, purchaseAll.selected.shown), '20.00%');
assert.equal(callCenterShare(purchaseAll.selected.nq, purchaseAll.selected.shown), '40.00%');
assert.equal(callCenterShare(purchaseAll.selected.purchases, purchaseAll.selected.shown), '40.00%');
assert.equal(callCenterShowRate(purchaseAll.selected), '83.33%');
const purchaseNorth = buildCallCenterReport({ records: purchaseRows, showSelection: flId, asOf: '2026-11-29', team: 'North' });
assert.equal(purchaseNorth.selected.shown, 1);
assert.equal(purchaseNorth.selected.purchases, 1);
assert.equal(callCenterShare(purchaseNorth.selected.yes, purchaseNorth.selected.shown), '100.00%');
assert.equal(callCenterShare(purchaseNorth.selected.purchases, purchaseNorth.selected.shown), '100.00%');
const purchaseSouth = buildCallCenterReport({ records: purchaseRows, showSelection: txId, asOf: '2026-11-29', team: 'South' });
assert.equal(purchaseSouth.selected.shown, 3);
assert.equal(purchaseSouth.selected.purchases, 0);
assert.equal(purchaseSouth.selected.pop, 1);
assert.equal(purchaseSouth.selected.nq, 2);
assert.equal(callCenterShare(purchaseSouth.selected.nq, purchaseSouth.selected.shown), '66.67%');
assert.equal(callCenterShare(purchaseSouth.selected.pop, purchaseSouth.selected.shown), '33.33%');
assert.equal(callCenterShare(purchaseSouth.selected.yes, purchaseSouth.selected.shown), '0.00%');
assert.equal(callCenterShare(purchaseSouth.selected.purchases, purchaseSouth.selected.shown), '0.00%');
const purchaseUnassigned = buildCallCenterReport({
  records: purchaseRows,
  showSelection: 'ytd',
  asOf: '2026-11-29',
  team: 'Unassigned',
});
assert.equal(purchaseUnassigned.selected.purchases, 1);
assert.equal(purchaseUnassigned.selected.shown, 1);
assert.equal(purchaseUnassigned.selected.confirmed, 2);
assert.equal(purchaseUnassigned.teamNames.includes('Shane'), false);
const purchaseLead = buildShowReport({
  records: purchaseRows.filter((row) => row.team.trim() === '' && row.showCode === 'YES'),
  mappings: [],
  rep: null,
  teamId: null,
  teamLeads: { [flId]: 'Shane' },
  showSelection: 'combined',
  outsideColumnRows: [],
  coverage: null,
});
assert.equal(purchaseLead.reps.find((rep) => rep.name === 'Shane')?.deals.n, 1);
const purchaseNone = buildCallCenterReport({
  records: [
    callRow({
      sheetId: txId,
      showName: 'TX 11/11-11/12',
      showStart: '2026-11-11',
      team: 'South',
      confCxl: 'CONF',
      showCode: 'later',
      salePrice: '$900',
    }),
  ],
  showSelection: 'ytd',
  asOf: '2026-11-29',
  team: 'South',
});
assert.equal(purchaseNone.selected.confirmed, 1);
assert.equal(purchaseNone.selected.shown, 0);
assert.equal(purchaseNone.selected.purchases, 0);
assert.equal(callCenterShowRate(purchaseNone.selected), '0.00%');
assert.equal(callCenterShare(purchaseNone.selected.yes, purchaseNone.selected.shown), null);
assert.equal(callCenterShare(purchaseNone.selected.purchases, purchaseNone.selected.shown), null);
const ytdShares = buildCallCenterReport({
  records: [
    callRow({
      sheetId: flId,
      showName: 'FL 11/18-11/19',
      showStart: '2026-11-18',
      team: 'North',
      confCxl: 'CONF',
      showCode: 'YES',
      salePrice: '$100',
    }),
    callRow({ sheetId: txId, showName: 'TX 11/11-11/12', showStart: '2026-11-11', team: 'South', confCxl: 'CONF', showCode: 'NQ' }),
    callRow({ sheetId: txId, showName: 'TX 11/11-11/12', showStart: '2026-11-11', team: 'South', confCxl: 'CONF', showCode: 'NQ' }),
    callRow({ sheetId: txId, showName: 'TX 11/11-11/12', showStart: '2026-11-11', team: 'South', confCxl: 'CONF', showCode: 'NQ' }),
  ],
  showSelection: 'ytd',
  asOf: '2026-11-29',
  team: null,
});
assert.equal(ytdShares.selected.shown, 4);
assert.equal(ytdShares.selected.purchases, 1);
assert.equal(callCenterShare(ytdShares.selected.yes, ytdShares.selected.shown), '25.00%');
assert.equal(callCenterShare(ytdShares.selected.nq, ytdShares.selected.shown), '75.00%');
assert.equal(callCenterShare(ytdShares.selected.pop, ytdShares.selected.shown), '0.00%');
assert.equal(callCenterShare(ytdShares.selected.purchases, ytdShares.selected.shown), '25.00%');
assert.equal(reportUi.includes('YES %'), true);
assert.equal(reportUi.includes('POP %'), true);
assert.equal(reportUi.includes('NQ %'), true);
assert.equal(reportUi.includes('Purchase %'), true);
assert.equal(reportUi.includes('UNAVAILABLE_VALUE'), true);
assert.equal(reportUi.includes('Amount collected'), true);
assert.equal(reportUi.includes('Data exceptions'), false);
assert.equal(reportUi.includes('setPaymentMessage'), false);
assert.equal(reportUi.includes('logQuietError'), true);

assert.equal(isRepName('Taylor'), true);
assert.equal(isRepName('Taylor W'), true);
assert.equal(isRepName('Bo'), true);
assert.equal(isRepName('says he was lied to'), false);
assert.equal(repNameKey(' Keaton '), repNameKey('KEATON'));
assert.equal(repDisplayName(['keaton', 'KEATON', 'Keaton']), 'Keaton');
assert.equal(repDisplayName(['Taylor W']), 'Taylor W');
assert.equal(readSalesmanTokens(' Keaton / keaton ').problem, 'duplicate');
assert.deepEqual(readSalesmanTokens('c/W/k').tokens, ['C', 'W', 'K']);
assert.deepEqual(readSalesmanTokens('taylor / taylor w').tokens, ['Taylor', 'Taylor W']);
assert.equal(readSalesmanTokens('taylor w').tokens.join('|'), 'Taylor W');
assert.equal(isRepName('C'), false);
assert.equal(isRepName('W'), false);
assert.equal(isRepName('K'), false);
assert.equal(readSalesmanTokens('Shane / Roger').problem, null);
assert.equal(readSalesmanTokens('').problem, 'blank');
assert.deepEqual(readSalesmanTokens('Scott and Andrew').tokens, ['Scott', 'Andrew']);
assert.deepEqual(readSalesmanTokens('Tabatha, Kolsen, Taylor').tokens, ['Tabatha', 'Kolsen', 'Taylor']);
assert.deepEqual(readSalesmanTokens('Taylor and Taylor W').tokens, ['Taylor', 'Taylor W']);
assert.equal(readSalesmanTokens('Taylor W').tokens.join('|'), 'Taylor W');
const blankPurchase = buildShowReport({
  records: [
    record({ sourceRow: 2, bookingId: 'P-1', showCode: 'YES', salesman: 'Shane', salePrice: '' }),
    record({ sourceRow: 3, bookingId: 'P-2', showCode: 'POP', salesman: 'Shane', salePrice: 'abc' }),
  ],
  mappings: [],
  rep: null,
  teamId: null,
  outsideColumnRows: [],
  coverage: { gridRows: 10, gridColumns: 28, requestedRows: 10, requestedColumns: 28, requestedRange: 'A1:AB10', complete: true },
});
assert.equal(blankPurchase.reconciliation.tours, 2);
assert.equal(blankPurchase.reconciliation.deals, 0);
assert.equal(blankPurchase.exceptions.some((exception) => exception.reason.includes('sale amount') && exception.bookingId === 'P-1'), false);
assert.equal(blankPurchase.exceptions.some((exception) => exception.reason.includes('sale amount') && exception.bookingId === 'P-2'), true);
assert.equal(groupReportExceptions(blankPurchase.exceptions).every((group) => group.count >= 1), true);

const nameCoverage = {
  gridRows: 40,
  gridColumns: 18,
  requestedRows: 40,
  requestedColumns: 18,
  requestedRange: 'A1:R40',
  complete: true,
};
const cleaned = buildShowReport({
  records: [
    record({ sourceRow: 2, bookingId: 'C-1', showCode: 'YES', salesman: 'Keaton', salePrice: '100' }),
    record({ sourceRow: 3, bookingId: 'C-2', showCode: 'YES', salesman: ' keaton ', salePrice: '200' }),
    record({ sourceRow: 4, bookingId: 'C-3', showCode: 'POP', salesman: 'KEATON', salePrice: '300' }),
    record({ sourceRow: 5, bookingId: 'C-4', showCode: 'YES', salesman: 'says he was lied to', salePrice: '400' }),
    record({ sourceRow: 6, bookingId: 'C-5', showCode: 'YES', salesman: 'Shane / says he was lied to', salePrice: '500' }),
    record({ sourceRow: 7, bookingId: 'C-6', showCode: 'YES', salesman: 'Taylor', salePrice: '600' }),
    record({ sourceRow: 8, bookingId: 'C-7', showCode: 'YES', salesman: 'Taylor W', salePrice: '700' }),
    record({ sourceRow: 9, bookingId: 'C-8', showCode: 'YES', salesman: 'Taylor / Taylor W', salePrice: '800' }),
    record({ sourceRow: 10, bookingId: 'C-9', showCode: 'YES', salesman: 'Shane / Roger', salePrice: '900' }),
    record({ sourceRow: 11, bookingId: 'C-10', showCode: 'NQ', salesman: '', salePrice: '1000' }),
    record({ sourceRow: 12, bookingId: 'C-11', showCode: 'YES', salesman: 'Shane / Shane', salePrice: '1100' }),
  ],
  mappings: [{ sourceName: 'KEATON', teamId: '33333333-3333-4333-8333-333333333333', teamName: 'East Road' }],
  rep: null,
  teamId: null,
  teamLeadCell: 'Shane',
  outsideColumnRows: [],
  coverage: nameCoverage,
});
assert.equal(cleaned.reconciliation.salesCents, 660000);
assert.equal(cleaned.reconciliation.tours, 11);
assert.equal(cleaned.reconciliation.deals, 11);
assert.equal(cleaned.selected.sales.n / cleaned.selected.sales.d, 660000);
assert.deepEqual(cleaned.repNames, ['Keaton', 'Roger', 'Shane', 'Taylor', 'Taylor W']);
assert.equal(cleaned.repNames.includes('says he was lied to'), false);
assert.equal(cleaned.teams.map((team) => team.teamName).join(','), 'East Road');
const keaton = cleaned.reps.find((rep) => rep.name === 'Keaton');
assert.equal(keaton?.sales.n, 60000);
assert.deepEqual(keaton?.tours, { n: 3, d: 1 });
const taylor = cleaned.reps.find((rep) => rep.name === 'Taylor');
const taylorW = cleaned.reps.find((rep) => rep.name === 'Taylor W');
assert.equal(taylor?.sales.n, 100000);
assert.equal(taylorW?.sales.n, 110000);
assert.equal(taylor?.name === taylorW?.name, false);
const shaneClean = cleaned.reps.find((rep) => rep.name === 'Shane');
assert.equal(shaneClean?.sales.n, 170000);
assert.equal(cleaned.reconciliation.unallocatedSalesCents, 175000);
assert.equal(
  cleaned.reconciliation.allocatedSalesCents + cleaned.reconciliation.unallocatedSalesCents,
  cleaned.reconciliation.salesCents,
);
assert.equal(
  cleaned.exceptions.filter((exception) => exception.reason.includes('says he was lied to')).length,
  2,
);
assert.equal(
  cleaned.exceptions.some((exception) => exception.reason.includes('not assigned to a rep')),
  true,
);
const shaneOnly = buildShowReport({
  records: [
    record({ sourceRow: 6, bookingId: 'C-5', showCode: 'YES', salesman: 'Shane / says he was lied to', salePrice: '500' }),
  ],
  mappings: [],
  rep: 'Shane',
  teamId: null,
  teamLeadCell: null,
  outsideColumnRows: [],
  coverage: nameCoverage,
});
assert.equal(shaneOnly.reconciliation.salesCents, 50000);
assert.equal(shaneOnly.selected.sales.n / shaneOnly.selected.sales.d, 25000);
assert.equal(shaneOnly.reps.find((rep) => rep.name === 'Shane')?.sales.n, 25000);
const letterSplit = buildShowReport({
  records: [
    record({ sourceRow: 2, bookingId: 'L-1', showCode: 'YES', salesman: 'C/W/K', salePrice: '300' }),
    record({ sourceRow: 3, bookingId: 'L-2', showCode: 'YES', salesman: 'taylor', salePrice: '600' }),
    record({ sourceRow: 4, bookingId: 'L-3', showCode: 'YES', salesman: 'Taylor W', salePrice: '900' }),
  ],
  mappings: [],
  rep: null,
  teamId: null,
  teamLeadCell: null,
  outsideColumnRows: [],
  coverage: nameCoverage,
});
assert.equal(letterSplit.reconciliation.salesCents, 180000);
assert.equal(letterSplit.reconciliation.deals, 3);
assert.equal(letterSplit.reconciliation.unallocatedSalesCents, 30000);
assert.equal(letterSplit.reps.some((rep) => rep.name === 'C' || rep.name === 'W' || rep.name === 'K'), false);
assert.equal(letterSplit.reps.find((rep) => rep.name === 'Taylor')?.sales.n, 60000);
assert.equal(letterSplit.reps.find((rep) => rep.name === 'Taylor W')?.sales.n, 90000);
assert.equal(letterSplit.exceptions.some((exception) => exception.reason.includes('unresolved split')), true);
const fairfaxPreview = buildShowReport({
  records: [
    {
      ...record({ sourceRow: 2, bookingId: 'F-1', showCode: 'YES', salesman: 'C/W/K', salePrice: '300' }),
      location: 'Fairfax, Virginia',
      showName: 'Fairfax, Virginia — November 2026',
      showStart: '2026-11-11',
      showEnd: '2026-11-12',
      eventDate: '2026-11-11',
    },
    {
      ...record({ sourceRow: 3, bookingId: 'F-2', showCode: 'YES', salesman: 'Taylor / Taylor W', salePrice: '900' }),
      location: 'Fairfax, Virginia',
      showName: 'Fairfax, Virginia — November 2026',
      showStart: '2026-11-11',
      showEnd: '2026-11-12',
      eventDate: '2026-11-12',
    },
    {
      ...record({ sourceRow: 4, bookingId: 'F-3', showCode: 'YES', salesman: 'C/W/K', salePrice: '300' }),
      location: 'Fairfax, Virginia',
      showName: 'Fairfax, Virginia — November 2026',
      showStart: '2026-11-11',
      showEnd: '2026-11-20',
      eventDate: '2026-11-20',
    },
    {
      ...record({ sourceRow: 5, bookingId: 'D-1', showCode: 'YES', salesman: 'C/W/K', salePrice: '300' }),
      location: 'Dallas, Texas',
      showName: 'Dallas, Texas — December 2026',
      showStart: '2026-12-04',
      showEnd: '2026-12-04',
      eventDate: '2026-12-04',
    },
  ],
  mappings: [],
  rep: null,
  teamId: null,
  teamLeadCell: null,
  outsideColumnRows: [],
  coverage: nameCoverage,
});
assert.equal(fairfaxPreview.reconciliation.salesCents, 180000);
assert.equal(fairfaxPreview.reconciliation.deals, 4);
assert.equal(fairfaxPreview.reconciliation.unallocatedSalesCents, 60000);
assert.equal(
  fairfaxPreview.reconciliation.allocatedSalesCents + fairfaxPreview.reconciliation.unallocatedSalesCents,
  fairfaxPreview.reconciliation.salesCents,
);
assert.equal(fairfaxPreview.reps.find((rep) => rep.name === 'Collin')?.sales.n, 10000);
assert.equal(fairfaxPreview.reps.find((rep) => rep.name === 'Will')?.sales.n, 10000);
assert.equal(fairfaxPreview.reps.find((rep) => rep.name === 'Kyle')?.sales.n, 10000);
assert.equal(fairfaxPreview.reps.find((rep) => rep.name === 'Taylor')?.sales.n, 45000);
assert.equal(fairfaxPreview.reps.find((rep) => rep.name === 'Taylor W')?.sales.n, 45000);
assert.equal(fairfaxPreview.reps.some((rep) => rep.name === 'C' || rep.name === 'W' || rep.name === 'K'), false);
assert.equal(fairfaxPreview.exceptions.some((exception) => exception.reason.includes('provisional until Will') && exception.salesCents === 0), true);

const snapshotCoverage = {
  gridRows: 20,
  gridColumns: 18,
  requestedRows: 20,
  requestedColumns: 18,
  requestedRange: 'A1:R20',
  complete: true,
};
const saved = readReportSnapshot({
  syncedAt: '2026-12-03T04:00:00.000Z',
  incomplete: false,
  lastFailure: null,
  snapshots: [{ spreadsheetId: MANIFEST_SPREADSHEET_ID, syncedAt: '2026-12-03T04:00:00.000Z', incomplete: false, showCount: 1, rowCount: 2 }],
  shows: [
    {
      spreadsheetId: MANIFEST_SPREADSHEET_ID,
      sheetId: MANIFEST_SHEET_ID,
      tab: MANIFEST_TAB,
      showStart: '2026-12-04',
      showEnd: '2026-12-05',
      range: 'A1:R20',
      teamLeadCell: 'Shane',
      coverage: snapshotCoverage,
      outsideColumnRows: [],
      counts: { headerRows: 1, blankRows: 0, sessionRows: 0, headingRows: 0, records: 2 },
      records: [
        { sourceRow: 4, sectionLabel: null, bookingId: 'UT-1', team: 'Phone West', confCxl: 'CONF', showCode: 'YES', salesman: 'Keaton', salePrice: '100.00' },
        { sourceRow: 5, sectionLabel: null, bookingId: 'UT-2', team: 'Phone West', confCxl: '', showCode: 'POP', salesman: 'keaton', salePrice: '50.00' },
      ],
    },
  ],
  missingShows: [],
});
assert.equal(saved.status, 'ready');
if (saved.status === 'ready') {
  const fromDatabase = buildShowReport({
    records: reportRecords(saved.snapshot),
    mappings: [],
    rep: null,
    teamId: null,
    teamLeads: { [`${MANIFEST_SPREADSHEET_ID}:${MANIFEST_SHEET_ID}`]: 'Shane' },
    showSelection: MANIFEST_SHEET_ID,
    spreadsheetId: MANIFEST_SPREADSHEET_ID,
    asOf: '2026-12-03',
    outsideColumnRows: [],
    coverage: snapshotCoverage,
    coverages: [{ showName: MANIFEST_TAB, coverage: snapshotCoverage }],
  });
  const fromSheet = buildShowReport({
    records: [
      { ...record({ sourceRow: 4, bookingId: 'UT-1', showCode: 'YES', salesman: 'Keaton', salePrice: '100.00' }), spreadsheetId: MANIFEST_SPREADSHEET_ID, sheetId: MANIFEST_SHEET_ID, showName: MANIFEST_TAB, showStart: '2026-12-04', showEnd: '2026-12-05', confCxl: 'CONF' },
      { ...record({ sourceRow: 5, bookingId: 'UT-2', showCode: 'POP', salesman: 'keaton', salePrice: '50.00' }), spreadsheetId: MANIFEST_SPREADSHEET_ID, sheetId: MANIFEST_SHEET_ID, showName: MANIFEST_TAB, showStart: '2026-12-04', showEnd: '2026-12-05' },
    ],
    mappings: [],
    rep: null,
    teamId: null,
    teamLeads: { [`${MANIFEST_SPREADSHEET_ID}:${MANIFEST_SHEET_ID}`]: 'Shane' },
    showSelection: MANIFEST_SHEET_ID,
    spreadsheetId: MANIFEST_SPREADSHEET_ID,
    asOf: '2026-12-03',
    outsideColumnRows: [],
    coverage: snapshotCoverage,
    coverages: [{ showName: MANIFEST_TAB, coverage: snapshotCoverage }],
  });
  assert.equal(fromDatabase.reconciliation.deals, fromSheet.reconciliation.deals);
  assert.equal(fromDatabase.reconciliation.salesCents, fromSheet.reconciliation.salesCents);
  assert.equal(fromDatabase.reconciliation.salesCents, 15000);
  assert.deepEqual(fromDatabase.repNames, ['Keaton']);
  assert.equal(saved.snapshot.shows[0]?.entries[0]?.email, '');
}
const separated = buildShowReport({
  records: [
    { ...record({ sourceRow: 2, bookingId: 'A-1', showCode: 'YES', salesman: 'Shane', salePrice: '10' }), spreadsheetId: 'sheet-aaaa', sheetId: 11, showName: 'A', showStart: '2026-06-01', showEnd: '2026-06-02' },
    { ...record({ sourceRow: 2, bookingId: 'B-1', showCode: 'YES', salesman: 'Roger', salePrice: '20' }), spreadsheetId: 'sheet-bbbb', sheetId: 11, showName: 'B', showStart: '2026-06-01', showEnd: '2026-06-02' },
  ],
  mappings: [],
  rep: null,
  teamId: null,
  teamLeads: { 'sheet-aaaa:11': 'Shane', 'sheet-bbbb:11': 'Roger' },
  showSelection: 11,
  spreadsheetId: 'sheet-aaaa',
  outsideColumnRows: [],
  coverage: snapshotCoverage,
});
assert.equal(separated.reconciliation.salesCents, 1000);
assert.deepEqual(separated.repNames, ['Shane']);
assert.equal(shaneOnly.repNames.includes('says he was lied to'), false);
assert.equal(saved.status === 'ready' && saved.snapshot.shows[0]?.headerInspected, false);

assert.equal(commissionCutoffInstant('2026-11-20').toISOString(), '2026-11-20T23:00:00.000Z');
assert.equal(commissionCutoffInstant('2026-07-31').toISOString(), '2026-07-31T22:00:00.000Z');
assert.equal(commissionPaymentTiming({ weekEnd: '2026-11-20', paidAt: new Date('2026-11-20T22:59:59.000Z') }), 'in_period');
assert.equal(commissionPaymentTiming({ weekEnd: '2026-11-20', paidAt: new Date('2026-11-20T23:00:00.000Z') }), 'in_period');
assert.equal(commissionPaymentTiming({ weekEnd: '2026-11-20', paidAt: new Date('2026-11-20T23:00:01.000Z') }), 'late');
assert.equal(commissionPaymentTiming({ weekEnd: '2026-11-20', paidAt: null }), 'unconfirmed');
assert.equal(commissionPaymentTiming({ weekEnd: null, paidAt: new Date('2026-11-20T22:00:00.000Z') }), 'week_not_assigned');

function blankHeader(rows = 12): string[][] {
  return Array.from({ length: rows }, () => []);
}
const newerHeader = blankHeader();
newerHeader[8][18] = 'Location';
newerHeader[9][17] = 'Shane';
newerHeader[11][4] = 'Shane';
const newerRead = readShowHeaderRoles(newerHeader);
assert.equal(newerRead.presenterName, 'Shane');
assert.equal(newerRead.directorName, null);
assert.equal(newerRead.headerNote, '');
const olderHeader = blankHeader();
olderHeader[8][17] = 'Location';
olderHeader[9][16] = 'Mike';
olderHeader[11][4] = 'Mike';
const olderRead = readShowHeaderRoles(olderHeader);
assert.equal(olderRead.presenterName, 'Mike');
assert.equal(olderRead.directorName, null);
assert.equal(olderRead.headerNote, '');
const mismatchedHeader = blankHeader();
mismatchedHeader[8][17] = 'Location';
mismatchedHeader[9][16] = 'Mike';
mismatchedHeader[11][4] = 'Shane';
const mismatched = readShowHeaderRoles(mismatchedHeader);
assert.equal(mismatched.presenterName, 'Shane');
assert.equal(mismatched.directorName, null);
assert.equal(mismatched.headerNote.includes('use E12'), false);
assert.equal(mismatched.headerNote.includes('presenter cell'), true);
const podiumHeader = blankHeader();
podiumHeader[7][1] = 'Podium speaker';
podiumHeader[7][2] = 'Shane';
podiumHeader[8][18] = 'Location';
podiumHeader[9][17] = 'Shane';
podiumHeader[11][4] = 'Shane';
const podium = readShowHeaderRoles(podiumHeader);
assert.equal(podium.presenterName, 'Shane');
assert.equal(podium.directorName, null);
assert.equal(podium.headerNote.includes('Podium speaker'), true);
const blankLead = blankHeader();
blankLead[11][4] = 'Shane / Roger';
const ambiguous = readShowHeaderRoles(blankLead);
assert.equal(ambiguous.presenterName, null);
assert.equal(ambiguous.directorName, null);
assert.equal(ambiguous.headerNote.includes('not one presenter'), true);
const headerSource = fs.readFileSync(new URL('../supabase/functions/_shared/show-header-roles.ts', import.meta.url), 'utf8');
assert.equal(headerSource.includes('TODO: CONFIRM WITH MIKE'), false);
assert.equal(headerSource.includes('const directorName = lead.name'), false);
assert.equal(headerSource.includes('const directorName = null'), true);
assert.equal(headerSource.includes('E12'), false);

const seminarRow = {
  ...record({ sourceRow: 16, bookingId: 'B-1', showCode: 'YES', salesman: 'Shane / Roger', salePrice: '$100.00' }),
  spreadsheetId: 'sheet-aaaa',
  sheetId: 11,
  showName: 'A',
  showStart: '2026-11-18',
  showEnd: '2026-11-19',
};
function paidReport(paidAt: string | null, extra: { saleCents?: number; status?: 'paid_in_full' | 'canceled' } = {}) {
  return buildShowReport({
    records: [seminarRow],
    mappings: [],
    rep: null,
    teamId: null,
    outsideColumnRows: [],
    coverage: null,
    payments: [{
      spreadsheetId: 'sheet-aaaa',
      sheetId: 11,
      bookingId: 'B-1',
      status: extra.status ?? 'paid_in_full',
      saleCents: extra.saleCents ?? 10000,
      paidAt,
    }],
  });
}
const beforeCutoff = paidReport('2026-11-20T22:59:59.000Z');
const atCutoff = paidReport('2026-11-20T23:00:00.000Z');
const afterCutoff = paidReport('2026-11-20T23:00:01.000Z');
const untimed = paidReport(null);
assert.equal(beforeCutoff.reconciliation.salesCents, 10000);
assert.equal(beforeCutoff.reconciliation.deals, 1);
assert.equal(beforeCutoff.reconciliation.paidDeals, 1);
assert.equal(beforeCutoff.reconciliation.paidSalesCents, 10000);
assert.equal(beforeCutoff.reconciliation.lateDeals, 0);
assert.equal(atCutoff.reconciliation.lateDeals, 0);
assert.equal(atCutoff.reconciliation.paidSalesCents, 10000);
assert.equal(afterCutoff.reconciliation.salesCents, 10000);
assert.equal(afterCutoff.reconciliation.paidDeals, 1);
assert.equal(afterCutoff.reconciliation.paidSalesCents, 10000);
assert.equal(afterCutoff.reconciliation.lateDeals, 1);
assert.equal(afterCutoff.reconciliation.lateSalesCents, 10000);
assert.equal(untimed.reconciliation.paidDeals, 1);
assert.equal(untimed.reconciliation.untimedPaidDeals, 1);
assert.equal(untimed.reconciliation.lateDeals, 0);
const shanePaid = buildShowReport({
  records: [seminarRow],
  mappings: [],
  rep: 'Shane',
  teamId: null,
  outsideColumnRows: [],
  coverage: null,
  payments: [{ spreadsheetId: 'sheet-aaaa', sheetId: 11, bookingId: 'B-1', status: 'paid_in_full', saleCents: 10000, paidAt: '2026-11-20T22:00:00.000Z' }],
});
assert.deepEqual(shanePaid.selected.paidDeals, { n: 1, d: 2 });
assert.deepEqual(shanePaid.selected.paidSales, { n: 5000, d: 1 });
assert.equal(shanePaid.reconciliation.paidDeals, 1);
const doubled = buildShowReport({
  records: [seminarRow, seminarRow],
  mappings: [],
  rep: null,
  teamId: null,
  outsideColumnRows: [],
  coverage: null,
  payments: [{ spreadsheetId: 'sheet-aaaa', sheetId: 11, bookingId: 'B-1', status: 'paid_in_full', saleCents: 10000, paidAt: '2026-11-20T22:00:00.000Z' }],
});
assert.equal(doubled.reconciliation.paidDeals, 1);
assert.equal(doubled.reconciliation.paidSalesCents, 10000);
const conflicted = buildShowReport({
  records: [seminarRow],
  mappings: [],
  rep: null,
  teamId: null,
  outsideColumnRows: [],
  coverage: null,
  payments: [
    { spreadsheetId: 'sheet-aaaa', sheetId: 11, bookingId: 'B-1', status: 'paid_in_full', saleCents: 10000, paidAt: '2026-11-20T22:00:00.000Z' },
    { spreadsheetId: 'sheet-aaaa', sheetId: 11, bookingId: 'B-1', status: 'paid_in_full', saleCents: 20000, paidAt: '2026-11-20T22:00:00.000Z' },
  ],
});
assert.equal(conflicted.reconciliation.paidDeals, 0);
assert.equal(conflicted.exceptions.some((exception) => exception.reason.includes('not counted')), true);
const differentPrice = paidReport('2026-11-20T22:00:00.000Z', { saleCents: 9000 });
assert.equal(differentPrice.reconciliation.salesCents, 10000);
assert.equal(differentPrice.reconciliation.paidSalesCents, 9000);
assert.equal(differentPrice.exceptions.some((exception) => exception.reason.includes('stay separate')), true);
const canceledOnly = paidReport(null, { status: 'canceled' });
assert.equal(canceledOnly.reconciliation.paidDeals, 0);
assert.equal(canceledOnly.reconciliation.canceledDeals, 1);
assert.equal(canceledOnly.reconciliation.canceledSalesCents, 10000);
assert.equal(canceledOnly.officeStatus, 'ready');
assert.equal(cancellationPercentage(canceledOnly.selected), '100.00%');
assert.equal(averageConfirmedPaidSale(canceledOnly.selected), null);
assert.equal(canceledOnly.reconciliation.salesCents, 10000);
const roleReport = buildShowReport({
  records: [seminarRow],
  mappings: [],
  rep: null,
  teamId: null,
  outsideColumnRows: [],
  coverage: null,
  headers: [{ spreadsheetId: 'sheet-aaaa', sheetId: 11, presenterName: 'Ada', directorName: null, headerNote: 'Director is not labeled above the blue line.', headerInspected: true }],
  presenter: 'Ada',
});
assert.equal(roleReport.reconciliation.tours, 1);
const otherPresenter = buildShowReport({
  records: [seminarRow],
  mappings: [],
  rep: null,
  teamId: null,
  outsideColumnRows: [],
  coverage: null,
  headers: [{ spreadsheetId: 'sheet-aaaa', sheetId: 11, presenterName: 'Ada', directorName: null, headerNote: null, headerInspected: true }],
  presenter: 'Noah',
});
assert.equal(otherPresenter.reconciliation.tours, 0);

const confirmation = interpretPaymentConfirmations([{
  deal_id: '11111111-1111-4111-8111-111111111111',
  spreadsheet_id: 'sheet-aaaa',
  sheet_id: 11,
  booking_id: 'B-1',
  confirmed_status: 'paid_in_full',
  sale_price: '100.00',
  paid_in_full_at: '2026-11-20T23:00:00.000Z',
  confirmed_by_code: 'SUP-1',
}]);
assert.equal(confirmation.status, 'ready');
const numericPrice = interpretPaymentConfirmations([{
  deal_id: '11111111-1111-4111-8111-111111111111',
  spreadsheet_id: 'sheet-aaaa',
  sheet_id: 11,
  booking_id: 'B-1',
  confirmed_status: 'canceled',
  sale_price: 7354.76,
  paid_in_full_at: null,
  confirmed_by_code: null,
}]);
assert.equal(numericPrice.status, 'ready');
if (numericPrice.status === 'ready') assert.equal(numericPrice.rows[0]?.saleCents, 735476);
assert.equal(interpretPaymentConfirmations([{ deal_id: '11111111-1111-4111-8111-111111111111' }]).status, 'invalid');
const blankBookingPayment = interpretPaymentConfirmations([{
  deal_id: '11111111-1111-4111-8111-111111111111',
  spreadsheet_id: 'sheet-aaaa',
  sheet_id: '11',
  booking_id: '',
  confirmed_status: 'paid_in_full',
  sale_price: '100.00',
  paid_in_full_at: '2026-11-20T23:00:00.000Z',
  confirmed_by_code: 'SUP-1',
}]);
assert.equal(blankBookingPayment.status, 'ready');
if (blankBookingPayment.status === 'ready') {
  assert.equal(blankBookingPayment.rows[0]?.bookingId, '');
  assert.equal(blankBookingPayment.rows[0]?.sheetId, 11);
}

const reportingMigration = fs.readFileSync(new URL('../../../../supabase/migrations/20261206140000_seminar_reporting.sql', import.meta.url), 'utf8');
const cutoffAt = reportingMigration.indexOf('TODO: CONFIRM WITH MIKE');
const functionAt = reportingMigration.indexOf('function public.commission_cutoff');
assert.equal(cutoffAt >= 0 && functionAt > cutoffAt && functionAt - cutoffAt < 400, true);
assert.equal(reportReleaseFriday('2026-12-06'), '2026-11-06');
assert.equal(reportReleaseFriday('2026-11-06'), '2026-10-09');
assert.equal(reportReleaseFriday('2026-12-05'), '2026-11-06');
assert.equal(reportWeekReleased('2026-11-04', '2026-11-05', '2026-12-06'), true);
assert.equal(reportWeekReleased('2026-11-18', '2026-11-19', '2026-12-06'), false);
assert.equal(reportWeekReleased('2026-12-04', '2026-12-05', '2026-12-06'), false);
assert.equal(reportingMigration.includes("time '17:00'"), true);
assert.equal(reportingMigration.includes("at time zone 'America/Chicago'"), true);
assert.equal(reportingMigration.includes('paid_in_full_at'), true);
assert.equal(reportingMigration.includes('paid_in_full_by'), true);
const profitQuery = fs.readFileSync(new URL('../../../../supabase/migrations/20261203070000_show_profit_loss.sql', import.meta.url), 'utf8');
assert.equal(profitQuery.includes("deal.confirmed_status = 'paid_in_full'"), true);
assert.equal(profitQuery.includes('paid_in_full_at'), false);
assert.equal(reportingMigration.includes('Confirmation time does not move the amount'), true);

assert.equal(unavailableReportMetrics.some((metric) => metric.name === 'Cancellation percentage'), false);
assert.equal(unavailableReportMetrics.some((metric) => metric.name === 'Pending count'), false);
assert.equal(unavailableReportMetrics.some((metric) => metric.name === 'Amount collected'), true);
assert.equal(reportMath.includes('Cancellation percentage'), true);
assert.equal(officeMetric('unavailable', '$0.00'), OFFICE_STATUS_UNAVAILABLE);
assert.equal(officeMetric('ready', '$0.00'), '$0.00');
const webReport = fs.readFileSync(new URL('../../../../web/src/pages/Reports.tsx', import.meta.url), 'utf8');
assert.equal(webReport.includes('Canceled deals'), true);
assert.equal(webReport.includes('Pending deals'), false);
assert.equal(webReport.includes('YES tour reasons'), true);
assert.equal(webReport.includes('Not in this report'), false);
assert.equal(webReport.includes('Data exceptions'), false);
assert.equal(webReport.includes('Amount collected'), true);
assert.equal(webReport.includes('logQuietError'), true);
// Close-rate subtitle must describe written deals; calculation stays deals ÷ tours.
assert.equal(webReport.includes('written deals / {tourTotal} tours'), true);
assert.equal(webReport.includes('paid / {tourTotal} tours'), false);
assert.equal(webReport.includes("ratioLabel(group.deals, group.tours"), true);
// Report shortcuts must reuse the same role gates as Layout/App.
assert.equal(webReport.includes("to: '/profit-loss'"), true);
assert.equal(webReport.includes("roles: ['admin']"), true);
assert.equal(webReport.includes("to: '/deals'"), true);
assert.equal(webReport.includes("roles: ['admin', 'support', 'team_lead']"), true);
assert.equal(webReport.includes("to: '/bookings'"), true);
assert.equal(webReport.includes("roles: ['admin', 'support']"), true);
assert.equal(webReport.includes('REPORT_SHORTCUTS.filter'), true);
assert.equal(webReport.includes('hasRole(me, role)'), true);
assert.equal(reportUi.includes('Canceled deals'), true);
assert.equal(reportUi.includes('Pending deals'), false);
assert.equal(reportUi.includes('YES tour reasons'), true);
assert.equal(reportUi.includes('Pending count'), false);

const omittedStatus = buildShowReport({
  records: [seminarRow],
  mappings: [],
  rep: null,
  teamId: null,
  outsideColumnRows: [],
  coverage: null,
});
assert.equal(omittedStatus.officeStatus, 'unavailable');
assert.equal(omittedStatus.reconciliation.paidDeals, 0);
assert.equal(omittedStatus.reconciliation.canceledDeals, 0);
const emptyReady = buildShowReport({
  records: [],
  mappings: [],
  rep: null,
  teamId: null,
  outsideColumnRows: [],
  coverage: snapshotCoverage,
  payments: [],
});
assert.equal(emptyReady.officeStatus, 'ready');
assert.equal(emptyReady.reconciliation.canceledDeals, 0);
assert.equal(emptyReady.reconciliation.canceledSalesCents, 0);
assert.equal(cancellationPercentage(emptyReady.selected), null);
assert.equal(averageConfirmedPaidSale(emptyReady.selected), null);

const canceledSplit = buildShowReport({
  records: [seminarRow],
  mappings: [],
  rep: 'Shane',
  teamId: null,
  outsideColumnRows: [],
  coverage: null,
  payments: [{ spreadsheetId: 'sheet-aaaa', sheetId: 11, bookingId: 'B-1', status: 'canceled', saleCents: 10000, paidAt: null }],
});
assert.equal(canceledSplit.reconciliation.canceledDeals, 1);
assert.equal(canceledSplit.reconciliation.canceledSalesCents, 10000);
assert.equal(canceledSplit.reconciliation.paidDeals, 0);
assert.deepEqual(canceledSplit.selected.canceledDeals, { n: 1, d: 2 });
assert.deepEqual(canceledSplit.selected.canceledSales, { n: 5000, d: 1 });
assert.deepEqual(canceledSplit.selected.paidDeals, { n: 0, d: 1 });
assert.equal(cancellationPercentage(canceledSplit.selected), '100.00%');
assert.equal(canceledSplit.reconciliation.salesCents, 10000);

const statusRows = Array.from({ length: 10 }, (_, index) => ({
  ...record({ sourceRow: index + 2, bookingId: `EX-${index}`, showCode: 'YES', salesman: 'Shane', salePrice: '100.00' }),
  spreadsheetId: 'sheet-aaaa',
  sheetId: 11,
  showName: 'Example',
  showStart: '2026-11-18',
  showEnd: '2026-11-19',
}));
const statusPayments = statusRows.map((row, index) => ({
  spreadsheetId: 'sheet-aaaa',
  sheetId: 11,
  bookingId: row.bookingId,
  status: (index < 5 ? 'paid_in_full' : 'canceled') as 'paid_in_full' | 'canceled',
  saleCents: 10000,
  paidAt: index < 5 ? '2026-11-20T22:00:00.000Z' : null,
}));
const statusMix = buildShowReport({
  records: statusRows,
  mappings: [],
  rep: null,
  teamId: null,
  outsideColumnRows: [],
  coverage: snapshotCoverage,
  payments: statusPayments,
});
assert.equal(statusMix.reconciliation.deals, 10);
assert.equal(statusMix.reconciliation.paidDeals, 5);
assert.equal(statusMix.reconciliation.canceledDeals, 5);
assert.equal(statusMix.reconciliation.canceledSalesCents, 50000);
assert.equal(statusMix.reconciliation.salesCents, 100000);
assert.equal(cancellationPercentage(statusMix.selected), '50.00%');
assert.deepEqual(averageConfirmedPaidSale(statusMix.selected), { n: 10000, d: 1 });

const duplicateBooking = buildShowReport({
  records: [
    statusRows[0]!,
    { ...statusRows[0]!, sourceRow: 80 },
  ],
  mappings: [],
  rep: null,
  teamId: null,
  outsideColumnRows: [],
  coverage: snapshotCoverage,
  payments: [statusPayments[0]!],
});
assert.equal(duplicateBooking.reconciliation.deals, 2);
assert.equal(duplicateBooking.reconciliation.paidDeals, 1);
assert.equal(duplicateBooking.reconciliation.canceledDeals, 0);

const conflictedStatus = buildShowReport({
  records: [seminarRow],
  mappings: [],
  rep: null,
  teamId: null,
  outsideColumnRows: [],
  coverage: null,
  payments: [
    { spreadsheetId: 'sheet-aaaa', sheetId: 11, bookingId: 'B-1', status: 'paid_in_full', saleCents: 10000, paidAt: '2026-11-20T22:00:00.000Z' },
    { spreadsheetId: 'sheet-aaaa', sheetId: 11, bookingId: 'B-1', status: 'canceled', saleCents: 10000, paidAt: null },
  ],
});
assert.equal(conflictedStatus.reconciliation.canceledDeals, 0);
assert.equal(conflictedStatus.reconciliation.paidDeals, 0);

const teamId = '11111111-1111-4111-8111-111111111111';
const roadTeam = buildShowReport({
  records: [
    seminarRow,
    { ...seminarRow, bookingId: 'B-2', salesman: 'Roger', sourceRow: 17 },
  ],
  mappings: [{ sourceName: 'Shane', teamId, teamName: 'North Road' }],
  rep: null,
  teamId,
  outsideColumnRows: [],
  coverage: null,
  payments: [
    { spreadsheetId: 'sheet-aaaa', sheetId: 11, bookingId: 'B-1', status: 'canceled', saleCents: 10000, paidAt: null },
    { spreadsheetId: 'sheet-aaaa', sheetId: 11, bookingId: 'B-2', status: 'canceled', saleCents: 4000, paidAt: null },
  ],
});
assert.deepEqual(roadTeam.selected.canceledDeals, { n: 1, d: 2 });
assert.deepEqual(roadTeam.selected.canceledSales, { n: 5000, d: 1 });
assert.equal(roadTeam.reconciliation.canceledDeals, 2);

const outsideYear = buildShowReport({
  records: [
    { ...seminarRow, showStart: '2025-11-18', showEnd: '2025-11-19', bookingId: 'OLD' },
    seminarRow,
  ],
  mappings: [],
  rep: null,
  teamId: null,
  showSelection: 'ytd',
  asOf: '2026-11-29',
  outsideColumnRows: [],
  coverage: snapshotCoverage,
  payments: [
    { spreadsheetId: 'sheet-aaaa', sheetId: 11, bookingId: 'OLD', status: 'canceled', saleCents: 10000, paidAt: null },
    { spreadsheetId: 'sheet-aaaa', sheetId: 11, bookingId: 'B-1', status: 'canceled', saleCents: 10000, paidAt: null },
  ],
});
assert.equal(outsideYear.reconciliation.canceledDeals, 1);
assert.equal(outsideYear.reconciliation.deals, 1);

const presenterFiltered = buildShowReport({
  records: [seminarRow],
  mappings: [],
  rep: null,
  teamId: null,
  outsideColumnRows: [],
  coverage: null,
  headers: [{ spreadsheetId: 'sheet-aaaa', sheetId: 11, presenterName: 'Ada', directorName: 'Ada', headerNote: null, headerInspected: true }],
  presenter: 'Noah',
  payments: [{ spreadsheetId: 'sheet-aaaa', sheetId: 11, bookingId: 'B-1', status: 'canceled', saleCents: 10000, paidAt: null }],
});
assert.equal(presenterFiltered.reconciliation.canceledDeals, 0);
assert.equal(presenterFiltered.reconciliation.deals, 0);
const directorFiltered = buildShowReport({
  records: [seminarRow],
  mappings: [],
  rep: null,
  teamId: null,
  outsideColumnRows: [],
  coverage: null,
  headers: [{ spreadsheetId: 'sheet-aaaa', sheetId: 11, presenterName: 'Ada', directorName: 'Ada', headerNote: null, headerInspected: true }],
  director: 'Noah',
  payments: [{ spreadsheetId: 'sheet-aaaa', sheetId: 11, bookingId: 'B-1', status: 'canceled', saleCents: 10000, paidAt: null }],
});
assert.equal(directorFiltered.reconciliation.canceledDeals, 0);
assert.equal(directorFiltered.reconciliation.deals, 0);

const mixedDirectorRows = [
  {
    ...seminarRow,
    bookingId: 'BO-1',
    director: 'Bo',
    salePrice: '100.00',
  },
  {
    ...seminarRow,
    sourceRow: 21,
    bookingId: 'WILL-1',
    director: 'Will',
    salePrice: '50.00',
  },
  {
    ...seminarRow,
    sourceRow: 22,
    bookingId: 'BO-2',
    director: 'Bo',
    salePrice: '40.00',
  },
];
const mixedDirectorHeaders = [
  {
    spreadsheetId: 'sheet-aaaa',
    sheetId: 11,
    presenterName: null,
    directorName: null,
    headerNote: null,
    headerInspected: true,
  },
];
const boTourReport = buildShowReport({
  records: mixedDirectorRows,
  mappings: [],
  rep: null,
  teamId: null,
  outsideColumnRows: [],
  coverage: null,
  headers: mixedDirectorHeaders,
  director: 'Bo',
  officeStatus: 'ready',
  payments: [
    { spreadsheetId: 'sheet-aaaa', sheetId: 11, bookingId: 'BO-1', status: 'paid_in_full', saleCents: 10000, paidAt: '2026-11-20T22:00:00.000Z' },
    { spreadsheetId: 'sheet-aaaa', sheetId: 11, bookingId: 'WILL-1', status: 'paid_in_full', saleCents: 5000, paidAt: '2026-11-20T22:00:00.000Z' },
    { spreadsheetId: 'sheet-aaaa', sheetId: 11, bookingId: 'BO-2', status: 'paid_in_full', saleCents: 4000, paidAt: '2026-11-20T22:00:00.000Z' },
  ],
});
assert.equal(boTourReport.reconciliation.tours, 2);
assert.equal(boTourReport.reconciliation.deals, 2);
assert.equal(boTourReport.reconciliation.salesCents, 14000);
assert.equal(boTourReport.reconciliation.paidDeals, 2);
assert.equal(boTourReport.reconciliation.paidSalesCents, 14000);
const willTourReport = buildShowReport({
  records: mixedDirectorRows,
  mappings: [],
  rep: null,
  teamId: null,
  outsideColumnRows: [],
  coverage: null,
  headers: mixedDirectorHeaders,
  director: 'Will',
  officeStatus: 'ready',
  payments: [
    { spreadsheetId: 'sheet-aaaa', sheetId: 11, bookingId: 'BO-1', status: 'paid_in_full', saleCents: 10000, paidAt: '2026-11-20T22:00:00.000Z' },
    { spreadsheetId: 'sheet-aaaa', sheetId: 11, bookingId: 'WILL-1', status: 'paid_in_full', saleCents: 5000, paidAt: '2026-11-20T22:00:00.000Z' },
    { spreadsheetId: 'sheet-aaaa', sheetId: 11, bookingId: 'BO-2', status: 'paid_in_full', saleCents: 4000, paidAt: '2026-11-20T22:00:00.000Z' },
  ],
});
assert.equal(willTourReport.reconciliation.tours, 1);
assert.equal(willTourReport.reconciliation.deals, 1);
assert.equal(willTourReport.reconciliation.salesCents, 5000);
assert.equal(willTourReport.reconciliation.paidDeals, 1);
assert.equal(willTourReport.reconciliation.paidSalesCents, 5000);
assert.equal(
  boTourReport.reconciliation.salesCents + willTourReport.reconciliation.salesCents,
  19000,
);

function reasonRow(input: { sourceRow: number; bookingId: string; showCode: string; team: string; reason: string | null; presenter: string }) {
  return {
    ...record({ sourceRow: input.sourceRow, bookingId: input.bookingId, showCode: input.showCode, salesman: 'Shane', salePrice: '', team: input.team }),
    popNqReason: input.reason ?? '',
    tourReasonCaptured: input.reason !== null,
    spreadsheetId: 'sheet-aaaa',
    sheetId: input.presenter === 'Ada' ? 11 : 12,
    showName: input.presenter === 'Ada' ? 'FL' : 'TX',
    showStart: '2026-11-18',
    showEnd: '2026-11-19',
    confCxl: 'CONF',
  };
}
const reasonRecords = [
  reasonRow({ sourceRow: 2, bookingId: 'R-1', showCode: 'YES', team: 'North', reason: 'Spouse', presenter: 'Ada' }),
  reasonRow({ sourceRow: 3, bookingId: 'R-2', showCode: 'YES', team: 'North', reason: 'Spouse', presenter: 'Ada' }),
  reasonRow({ sourceRow: 4, bookingId: 'R-3', showCode: 'YES', team: 'North', reason: '', presenter: 'Ada' }),
  reasonRow({ sourceRow: 5, bookingId: 'R-4', showCode: 'YES', team: 'South', reason: 'Price', presenter: 'Ada' }),
  reasonRow({ sourceRow: 6, bookingId: 'R-5', showCode: 'POP', team: 'North', reason: 'Money', presenter: 'Ada' }),
  reasonRow({ sourceRow: 7, bookingId: 'R-6', showCode: 'NQ', team: 'North', reason: '', presenter: 'Ada' }),
  reasonRow({ sourceRow: 8, bookingId: 'R-7', showCode: 'YES', team: 'North', reason: 'Hidden', presenter: 'Noah' }),
  reasonRow({ sourceRow: 9, bookingId: 'R-8', showCode: 'later', team: 'North', reason: 'Ignored', presenter: 'Ada' }),
];
const reasonHeaders = [
  { spreadsheetId: 'sheet-aaaa', sheetId: 11, presenterName: 'Ada', directorName: 'Ada', headerNote: null, headerInspected: true },
  { spreadsheetId: 'sheet-aaaa', sheetId: 12, presenterName: 'Noah', directorName: 'Noah', headerNote: null, headerInspected: true },
];
const reasonReport = buildCallCenterReport({
  records: reasonRecords,
  showSelection: 'ytd',
  asOf: '2026-11-29',
  team: 'North',
  presenter: 'Ada',
  headers: reasonHeaders,
});
assert.equal(reasonReport.selected.yes, 3);
assert.equal(reasonReport.selected.pop, 1);
assert.equal(reasonReport.selected.nq, 1);
assert.equal(reasonReport.reasons.yes.available, true);
assert.deepEqual(
  reasonReport.reasons.yes.lines.map((line) => [line.reason, line.count, line.percentage]),
  [
    ['Spouse', 2, '66.67%'],
    [UNSPECIFIED_TOUR_REASON, 1, '33.33%'],
  ],
);
assert.deepEqual(reasonReport.reasons.pop.lines.map((line) => [line.reason, line.count, line.percentage]), [
  ['Money', 1, '100.00%'],
  [UNSPECIFIED_TOUR_REASON, 0, '0.00%'],
]);
assert.deepEqual(reasonReport.reasons.nq.lines.map((line) => [line.reason, line.count]), [[UNSPECIFIED_TOUR_REASON, 1]]);
const reasonView = tourReasonEntries(reasonReport.reasons.yes, 'Unavailable. No YES tours.');
assert.equal(reasonView.message, null);
assert.equal(reasonView.lines[0]?.value, '2 (66.67%)');
const noYes = buildCallCenterReport({
  records: reasonRecords.filter((row) => row.showCode !== 'YES'),
  showSelection: 'ytd',
  asOf: '2026-11-29',
  team: null,
  headers: reasonHeaders,
});
assert.equal(noYes.reasons.yes.total, 0);
assert.equal(tourReasonEntries(noYes.reasons.yes, 'Unavailable. No YES tours.').message, 'Unavailable. No YES tours.');
assert.equal(tourReasonEntries(noYes.reasons.yes, 'Unavailable. No YES tours.').lines[0]?.value, '0');
const missingReason = buildCallCenterReport({
  records: [reasonRow({ sourceRow: 2, bookingId: 'R-1', showCode: 'YES', team: 'North', reason: null, presenter: 'Ada' })],
  showSelection: 'ytd',
  asOf: '2026-11-29',
  team: null,
  headers: reasonHeaders,
});
assert.equal(missingReason.reasons.yes.available, false);
assert.equal(missingReason.selected.yes, 1);
assert.equal(tourReasonEntries(missingReason.reasons.yes, 'Unavailable. No YES tours.').message, TOUR_REASON_NOT_STORED);
assert.deepEqual(tourReasonEntries(missingReason.reasons.yes, 'Unavailable. No YES tours.').lines, []);

if (saved.status === 'ready') {
  const historical = buildCallCenterReport({
    records: reportRecords(saved.snapshot),
    showSelection: MANIFEST_SHEET_ID,
    spreadsheetId: MANIFEST_SPREADSHEET_ID,
    asOf: '2026-12-06',
    team: null,
  });
  assert.equal(historical.reasons.yes.available, false);
  assert.equal(saved.snapshot.shows[0]?.entries[0]?.tourReasonCaptured, false);
  const withReason = readReportSnapshot({
    syncedAt: '2026-12-03T04:00:00.000Z',
    incomplete: false,
    lastFailure: null,
    snapshots: [{ spreadsheetId: MANIFEST_SPREADSHEET_ID, syncedAt: '2026-12-03T04:00:00.000Z', incomplete: false, showCount: 1, rowCount: 2 }],
    shows: [
      {
        spreadsheetId: MANIFEST_SPREADSHEET_ID,
        sheetId: MANIFEST_SHEET_ID,
        tab: MANIFEST_TAB,
        showStart: '2026-12-04',
        showEnd: '2026-12-05',
        range: 'A1:R20',
        teamLeadCell: 'Shane',
        coverage: snapshotCoverage,
        outsideColumnRows: [],
        counts: { headerRows: 1, blankRows: 0, sessionRows: 0, headingRows: 0, records: 2 },
        records: [
          { sourceRow: 4, sectionLabel: null, bookingId: 'UT-1', team: 'Phone West', confCxl: 'CONF', showCode: 'YES', salesman: 'Keaton', salePrice: '100.00', popNqReason: '   ' },
          { sourceRow: 5, sectionLabel: null, bookingId: 'UT-2', team: 'Phone West', confCxl: '', showCode: 'POP', salesman: 'keaton', salePrice: '50.00', popNqReason: 'Spouse' },
        ],
      },
    ],
    missingShows: [],
  });
  assert.equal(withReason.status, 'ready');
  if (withReason.status === 'ready') {
    assert.equal(withReason.snapshot.shows[0]?.entries[0]?.tourReasonCaptured, true);
    assert.equal(withReason.snapshot.shows[0]?.entries[0]?.popNqReason, '');
    const storedReasons = buildCallCenterReport({
      records: reportRecords(withReason.snapshot),
      showSelection: MANIFEST_SHEET_ID,
      spreadsheetId: MANIFEST_SPREADSHEET_ID,
      asOf: '2026-12-06',
      team: null,
    });
    assert.equal(storedReasons.reasons.yes.lines.find((line) => line.reason === UNSPECIFIED_TOUR_REASON)?.count, 1);
    assert.equal(storedReasons.reasons.pop.lines.find((line) => line.reason === 'Spouse')?.count, 1);
    assert.equal(storedReasons.selected.purchases, 2);
  }
}
assert.equal(readReportSnapshot({
  syncedAt: '2026-12-03T04:00:00.000Z',
  incomplete: false,
  lastFailure: null,
  snapshots: [{ spreadsheetId: MANIFEST_SPREADSHEET_ID, syncedAt: '2026-12-03T04:00:00.000Z', incomplete: false, showCount: 1, rowCount: 1 }],
  shows: [
    {
      spreadsheetId: MANIFEST_SPREADSHEET_ID,
      sheetId: MANIFEST_SHEET_ID,
      tab: MANIFEST_TAB,
      showStart: '2026-12-04',
      showEnd: '2026-12-05',
      range: 'A1:R20',
      teamLeadCell: null,
      coverage: snapshotCoverage,
      outsideColumnRows: [],
      counts: { headerRows: 1, blankRows: 0, sessionRows: 0, headingRows: 0, records: 1 },
      records: [
        { sourceRow: 4, sectionLabel: null, bookingId: 'UT-1', team: 'Phone West', confCxl: 'CONF', showCode: 'YES', salesman: 'Keaton', salePrice: '100.00', popNqReason: 4 },
      ],
    },
  ],
  missingShows: [],
}).status, 'invalid');

// Master Manifest may publish blank booking IDs; the client must still show the report.
const blankBookingSnapshot = readReportSnapshot({
  syncedAt: '2026-12-09T20:13:28.131495+00:00',
  incomplete: false,
  access: 'current',
  releaseThrough: null,
  lastFailure: null,
  snapshots: [{
    spreadsheetId: '1DR0FulcnjbR05-yxhLGG_JHV1Ry328J8Aqzlwnk-BVI',
    syncedAt: '2026-12-09T20:13:28.131495+00:00',
    incomplete: false,
    showCount: 1,
    rowCount: 2,
  }],
  shows: [
    {
      spreadsheetId: '1DR0FulcnjbR05-yxhLGG_JHV1Ry328J8Aqzlwnk-BVI',
      sheetId: 3238709779,
      tab: 'Fairfax, Virginia — November 2026',
      showStart: '2026-11-18',
      showEnd: '2026-11-19',
      range: 'A1:R353',
      teamLeadCell: null,
      presenterName: null,
      directorName: null,
      headerNote: null,
      headerInspected: false,
      coverage: {
        gridRows: 353,
        gridColumns: 18,
        requestedRows: 353,
        requestedColumns: 18,
        requestedRange: 'A1:R353',
        complete: true,
      },
      outsideColumnRows: [],
      counts: { headerRows: 0, blankRows: 0, sessionRows: 0, headingRows: 0, records: 2 },
      records: [
        {
          sourceRow: 3032,
          sectionLabel: 'Wednesday 7PM',
          bookingId: '',
          team: 'Call Center 6',
          confCxl: 'CONF',
          showCode: 'YES',
          salesman: 'C/W/K',
          salePrice: '4299',
          popNqReason: null,
        },
        {
          sourceRow: 3213,
          sectionLabel: 'Thursday 7PM',
          bookingId: '',
          team: 'Call Center 11',
          confCxl: 'CONF',
          showCode: '',
          salesman: '',
          salePrice: '',
          popNqReason: null,
        },
      ],
    },
  ],
  missingShows: [],
});
assert.equal(blankBookingSnapshot.status, 'ready');
if (blankBookingSnapshot.status === 'ready') {
  assert.equal(blankBookingSnapshot.snapshot.shows[0]?.entries[0]?.bookingId, '');
  assert.equal(blankBookingSnapshot.snapshot.shows[0]?.entries[1]?.bookingId, '');
  assert.equal(blankBookingSnapshot.snapshot.shows[0]?.entries[0]?.tourReasonCaptured, false);
}

const reasonMigration = fs.readFileSync(new URL('../../../../supabase/migrations/20261208120000_report_tour_reasons.sql', import.meta.url), 'utf8');
assert.equal(reasonMigration.includes('pop_nq_reason'), true);
assert.equal(reasonMigration.includes('popNqReason'), true);
assert.equal(reasonMigration.includes('reports.delayed'), true);
assert.equal(reasonMigration.includes('report_show_released'), true);
assert.equal(reasonMigration.includes('report_snapshot_duplicate_row'), true);
assert.equal(reasonMigration.includes('grant execute'), false);
assert.equal(reasonMigration.includes("'0 8,9 * * 1'"), false);
assert.equal(reasonMigration.includes('paid_in_full'), false);

console.log('show_report_checks_passed');
