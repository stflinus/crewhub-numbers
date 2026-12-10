import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  clampDateRangeToRelease,
  clearedDateRange,
  dateRangeEquals,
  dateRangeIsActive,
  dateRangeLabel,
  dayInDateRange,
  normalizeDateRange,
  periodOverlapsDateRange,
  ytdDateRange,
} from '../lib/date-range.ts';
import { matchingBookings, type BookingRow } from '../lib/bookings.ts';
import { clearedDealFilters, matchingDeals } from '../lib/filter-deals.ts';
import {
  filterInvoiceHistory,
  type CommissionInvoice,
  type IssuedInvoiceRecord,
} from '../lib/invoice-report.ts';
import type { DealRow } from '../lib/parse-deals.ts';
import {
  buildCallCenterReport,
  buildShowReport,
  showInCustomDateRange,
  showInYearToDate,
  type ShowTaggedRecord,
} from '../lib/show-report.ts';

assert.deepEqual(clearedDateRange(), { start: null, end: null });
assert.equal(dateRangeIsActive(clearedDateRange()), false);
assert.deepEqual(normalizeDateRange({ start: '2026-03-01', end: '2026-01-15' }), {
  start: '2026-01-15',
  end: '2026-03-01',
});
assert.deepEqual(normalizeDateRange({ start: 'not-a-day', end: '2026-01-01' }), {
  start: null,
  end: '2026-01-01',
});
assert.deepEqual(ytdDateRange('2026-06-15'), { start: '2026-01-01', end: '2026-06-15' });
assert.equal(dateRangeLabel(ytdDateRange('2026-06-15')), 'YTD through 2026-06-15');
assert.equal(dateRangeLabel({ start: '2026-02-01', end: '2026-02-28' }), '2026-02-01 → 2026-02-28');
assert.equal(dateRangeLabel({ start: '2026-02-01', end: null }), 'From 2026-02-01');
assert.equal(dateRangeEquals(ytdDateRange('2026-06-15'), { start: '2026-01-01', end: '2026-06-15' }), true);

assert.deepEqual(
  clampDateRangeToRelease({ start: '2026-01-01', end: '2026-12-31' }, '2026-03-07'),
  { start: '2026-01-01', end: '2026-03-07' },
);
assert.deepEqual(
  clampDateRangeToRelease({ start: '2026-04-01', end: null }, '2026-03-07'),
  { start: '2026-03-07', end: '2026-03-07' },
);
assert.deepEqual(
  clampDateRangeToRelease({ start: null, end: null }, '2026-03-07'),
  { start: null, end: '2026-03-07' },
);

assert.equal(dayInDateRange('2026-02-10', { start: '2026-02-01', end: '2026-02-28' }), true);
assert.equal(dayInDateRange('2026-01-31', { start: '2026-02-01', end: '2026-02-28' }), false);
assert.equal(dayInDateRange(null, { start: '2026-02-01', end: null }), false);
assert.equal(dayInDateRange('2026-02-10', clearedDateRange()), true);
assert.equal(periodOverlapsDateRange('2026-02-01', '2026-02-07', { start: '2026-02-05', end: '2026-02-20' }), true);
assert.equal(periodOverlapsDateRange('2026-01-01', '2026-01-07', { start: '2026-02-01', end: '2026-02-28' }), false);
assert.equal(periodOverlapsDateRange('2026-02-10', null, { start: '2026-02-01', end: '2026-02-28' }), true);

assert.equal(showInCustomDateRange('2026-02-10', { start: '2026-02-01', end: '2026-02-28' }), true);
assert.equal(showInCustomDateRange('2026-03-01', { start: '2026-02-01', end: '2026-02-28' }), false);
assert.equal(showInCustomDateRange('2026-02-10', clearedDateRange()), true);
assert.equal(showInYearToDate('2026-01-01', '2026-11-29'), true);

function tagged(input: {
  sourceRow: number;
  bookingId: string;
  salesman: string;
  salePrice: string;
  showStart: string;
  showName: string;
}): ShowTaggedRecord {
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
    team: 'Phone West',
    bookingDate: '',
    confCxl: '',
    showCode: 'YES',
    salesman: input.salesman,
    salePrice: input.salePrice,
    popNqReason: '',
    notes: '',
    spreadsheetId: 'ss',
    sheetId: input.sourceRow,
    showName: input.showName,
    showStart: input.showStart,
  };
}

const early = tagged({
  sourceRow: 1,
  bookingId: 'A-1',
  salesman: 'Ada',
  salePrice: '1000',
  showStart: '2026-01-15',
  showName: 'Jan',
});
const mid = tagged({
  sourceRow: 2,
  bookingId: 'A-2',
  salesman: 'Ada',
  salePrice: '2000',
  showStart: '2026-03-10',
  showName: 'Mar',
});
const late = tagged({
  sourceRow: 3,
  bookingId: 'A-3',
  salesman: 'Bea',
  salePrice: '3000',
  showStart: '2026-06-01',
  showName: 'Jun',
});

const fullReport = buildShowReport({
  records: [early, mid, late],
  mappings: [],
  rep: null,
  teamId: null,
  showSelection: 'ytd',
  asOf: '2026-12-01',
  missingShows: [],
  outsideColumnRows: [],
  coverage: null,
  coverages: [],
  presenter: null,
  director: null,
  headers: [],
  payments: [],
  officeStatus: 'unavailable',
});
assert.equal(fullReport.reconciliation.deals, 3);

const rangedReport = buildShowReport({
  records: [early, mid, late],
  mappings: [],
  rep: null,
  teamId: null,
  showSelection: 'ytd',
  asOf: '2026-12-01',
  dateRange: { start: '2026-02-01', end: '2026-04-30' },
  missingShows: [],
  outsideColumnRows: [],
  coverage: null,
  coverages: [],
  presenter: null,
  director: null,
  headers: [],
  payments: [],
  officeStatus: 'unavailable',
});
assert.equal(rangedReport.reconciliation.deals, 1);
assert.deepEqual(rangedReport.includedShows, ['Mar']);

const rangedCall = buildCallCenterReport({
  records: [early, mid, late],
  showSelection: 'ytd',
  asOf: '2026-12-01',
  dateRange: { start: '2026-02-01', end: '2026-04-30' },
  team: null,
  presenter: null,
  director: null,
  headers: [],
});
assert.ok(rangedCall.includedShows.includes('Mar'));
assert.equal(rangedCall.includedShows.includes('Jan'), false);
assert.equal(rangedCall.includedShows.includes('Jun'), false);

function booking(overrides: Partial<BookingRow> & Pick<BookingRow, 'rowId' | 'bookingId' | 'eventStart' | 'eventEnd'>): BookingRow {
  return {
    rep: 'Ada',
    manifest: 'Fairfax',
    spreadsheetId: 'sheet-a',
    sheetId: 1,
    eventName: 'Show',
    state: 'VA',
    city: 'Fairfax',
    venue: 'Hotel',
    session: 'AM',
    sessionDate: overrides.eventStart,
    sourceRow: 10,
    firstName: 'Pat',
    lastName: 'Lee',
    email: '',
    mainPhone: '',
    cell: '555-0100',
    location: '',
    appointmentTime: '10:00',
    resortName: '',
    callerName: '',
    team: 'Team A',
    bookingDate: '2026-01-01',
    confCxl: 'CONF',
    showCode: '',
    salesman: '',
    amount: '',
    popNqReason: '',
    notes: '',
    syncedAt: '2026-11-10T12:00:00Z',
    ...overrides,
  };
}

const bookingRows = [
  booking({ rowId: '1', bookingId: 'B1', eventName: 'Feb Show', eventStart: '2026-02-10', eventEnd: '2026-02-12' }),
  booking({ rowId: '2', bookingId: 'B2', eventName: 'Jun Show', eventStart: '2026-06-01', eventEnd: '2026-06-03' }),
];
assert.deepEqual(
  matchingBookings(
    bookingRows,
    {
      window: 'all',
      rep: 'all',
      event: 'all',
      status: 'all',
      query: '',
      dateRange: { start: '2026-02-01', end: '2026-02-28' },
    },
    '2026-12-10',
  ).map((row) => row.bookingId),
  ['B1'],
);

function deal(dealId: string, showId: string, showName: string): DealRow {
  return {
    dealId,
    bookingId: dealId,
    showId,
    showName,
    showCode: 'YES',
    clientGivenName: 'Jamie',
    clientFamilyName: 'Guest',
    clientEmail: 'jamie@example.com',
    clientCell: '555',
    salePrice: '1200.00',
    confirmedStatus: 'canceled',
    appointmentConfCxl: '',
    callCenterTeam: 'Phone West',
    roadTeams: 'North Road',
    roadTeamList: [{ teamId: 't1', teamName: 'North Road' }],
    assignees: [{ employeeId: '', sourceName: 'Ada' }],
    assigneeIds: 'Ada',
    assigneeNames: 'Ada',
    location: null,
    appointmentTime: null,
    resortName: null,
    callerName: null,
    bookingDate: null,
    sourceNotes: null,
    popNqReason: null,
    manifestShowCode: 'YES',
    manifestPopNqReason: null,
    manifestSalePrice: '1200.00',
    correctionStatus: null,
    correctionChangeReason: null,
  };
}

const dealRows = [deal('d1', 'show-feb', 'Feb Show'), deal('d2', 'show-jun', 'Jun Show')];
const showDates = new Map<string, string | null>([
  ['show-feb', '2026-02-10'],
  ['show-jun', '2026-06-01'],
]);
assert.deepEqual(
  matchingDeals(
    dealRows,
    { ...clearedDealFilters, dateRange: { start: '2026-02-01', end: '2026-02-28' } },
    showDates,
  ).map((row) => row.dealId),
  ['d1'],
);
assert.equal(matchingDeals(dealRows, clearedDealFilters, showDates).length, 2);

function invoice(weekStart: string, weekEnd: string, generatedAt: string): CommissionInvoice {
  return {
    invoiceKey: `key-${weekStart}`,
    kind: 'sales_rep',
    title: 'Invoice',
    payee: 'Ada',
    scopeLabel: 'Ada',
    weekStart,
    weekEnd,
    generatedAt,
    rateStatus: 'confirmed',
    paymentGate: 'preview_only',
    lines: [],
    subtotalCents: 0,
    payableSubtotalCents: 0,
    conflicts: [],
    notes: [],
  };
}

const history: IssuedInvoiceRecord[] = [
  {
    invoiceId: 'inv-1',
    issuedAt: '2026-02-10T12:00:00Z',
    invoice: invoice('2026-02-03', '2026-02-09', '2026-02-10T12:00:00Z'),
    claimedKeys: [],
    claimsPayable: false,
  },
  {
    invoiceId: 'inv-2',
    issuedAt: '2026-06-09T12:00:00Z',
    invoice: invoice('2026-06-02', '2026-06-08', '2026-06-09T12:00:00Z'),
    claimedKeys: [],
    claimsPayable: false,
  },
];
assert.deepEqual(
  filterInvoiceHistory(history, { dateRange: { start: '2026-02-01', end: '2026-02-28' } }).map((row) => row.invoiceId),
  ['inv-1'],
);

const webReports = fs.readFileSync(new URL('../../../../web/src/pages/Reports.tsx', import.meta.url), 'utf8');
const webBookings = fs.readFileSync(new URL('../../../../web/src/pages/Bookings.tsx', import.meta.url), 'utf8');
const webDeals = fs.readFileSync(new URL('../../../../web/src/pages/Deals.tsx', import.meta.url), 'utf8');
const webPl = fs.readFileSync(new URL('../../../../web/src/pages/ProfitLoss.tsx', import.meta.url), 'utf8');
const webInvoices = fs.readFileSync(new URL('../../../../web/src/pages/Invoices.tsx', import.meta.url), 'utf8');
const mobileReport = fs.readFileSync(new URL('../components/show-report.tsx', import.meta.url), 'utf8');
const mobileBookings = fs.readFileSync(new URL('../components/booking-list.tsx', import.meta.url), 'utf8');
const mobileDeals = fs.readFileSync(new URL('../components/deal-list.tsx', import.meta.url), 'utf8');
const mobilePl = fs.readFileSync(new URL('../components/profit-loss-panel.tsx', import.meta.url), 'utf8');

for (const [label, source] of [
  ['web Reports', webReports],
  ['web Bookings', webBookings],
  ['web Deals', webDeals],
  ['web ProfitLoss', webPl],
  ['web Invoices', webInvoices],
  ['mobile show-report', mobileReport],
  ['mobile booking-list', mobileBookings],
  ['mobile deal-list', mobileDeals],
  ['mobile profit-loss', mobilePl],
] as const) {
  assert.equal(source.includes('DateRangeFilter'), true, `${label} should mount date-range controls`);
  assert.equal(source.includes('dateRange'), true, `${label} should thread dateRange`);
}

assert.equal(webReports.includes('rep-profitability.csv'), true);
assert.equal(webDeals.includes('dateScopedProjectRows'), true);
assert.equal(webPl.includes('dayInDateRange'), true);
assert.equal(webInvoices.includes('dateRange'), true);

console.log('date-range tests passed');
