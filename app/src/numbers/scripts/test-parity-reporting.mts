import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  buildCallCenterFinancialReport,
  buildPersonTourReport,
  buildProjectNoContractTours,
  buildSeminarExpenseItemization,
  expenseAssociationLocation,
  seminarIdsOverlappingDateRange,
  splitReimbursementAcrossShows,
} from '../lib/parity-reporting.ts';
import type { ShowTaggedRecord } from '../lib/show-report.ts';
import type { SalesProject, SalesSeminar } from '../lib/parse-projects.ts';
import type { ShowProfitLoss } from '../lib/parse-profit-loss.ts';

function record(input: Partial<ShowTaggedRecord> & Pick<ShowTaggedRecord, 'bookingId' | 'showCode' | 'salesman'>): ShowTaggedRecord {
  return {
    kind: 'record',
    sourceRow: 1,
    sectionLabel: null,
    firstName: 'A',
    lastName: 'B',
    email: '',
    columnE: '',
    cell: '',
    location: '',
    time: '',
    resortName: '',
    callerName: '',
    team: 'Phone West',
    bookingDate: '',
    confCxl: 'CONF',
    salePrice: '',
    popNqReason: '',
    notes: '',
    spreadsheetId: 'ss',
    sheetId: 1,
    showName: 'Feb Show',
    showStart: '2026-02-10',
    director: 'Dana',
    ...input,
  };
}

const attendedNoSale = record({ bookingId: 'N1', showCode: 'YES', salesman: 'Ada', salePrice: '' });
const written = record({
  bookingId: 'W1',
  showCode: 'YES',
  salesman: 'Ada',
  salePrice: '1200.00',
  sourceRow: 2,
});
const otherTeam = record({
  bookingId: 'N2',
  showCode: 'POP',
  salesman: 'Bea',
  team: 'Phone East',
  salePrice: '',
  sourceRow: 3,
  showStart: '2026-03-01',
  showName: 'Mar Show',
  sheetId: 2,
});

const project: SalesProject = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Spring',
  notes: null,
  archived: false,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  showIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
  shows: [{
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    name: 'Feb Show',
    startsAt: '2026-02-10T12:00:00Z',
    endsAt: '2026-02-11T12:00:00Z',
    spreadsheetId: 'ss',
    sheetId: 1,
  }],
  expenses: [{
    id: '22222222-2222-4222-8222-222222222222',
    description: 'Shared venue',
    category: 'venues',
    amount: '100.00',
  }],
};

const noContract = buildProjectNoContractTours({
  project,
  records: [attendedNoSale, written, otherTeam],
});
assert.equal(noContract.attendedCount, 2);
assert.equal(noContract.noContractCount, 1);
assert.equal(noContract.noContract[0]?.bookingId, 'N1');

const financial = buildCallCenterFinancialReport({
  records: [attendedNoSale, written, otherTeam],
});
assert.ok(financial.teams.some((team) => team.team === 'Phone West'));
const west = financial.teams.find((team) => team.team === 'Phone West')!;
assert.equal(west.attendedCount, 2);
assert.equal(west.writtenCount, 1);
assert.equal(west.noContractCount, 1);
assert.equal(west.writtenSaleCents, 120000);

const person = buildPersonTourReport({
  records: [attendedNoSale, written, otherTeam],
  role: 'salesman',
  person: 'Ada',
});
assert.equal(person.attendedCount, 2);
assert.equal(person.writtenCount, 1);
assert.deepEqual(person.people.includes('Ada'), true);

const director = buildPersonTourReport({
  records: [attendedNoSale, written],
  role: 'director',
  person: 'Dana',
});
assert.equal(director.attendedCount, 2);

const seminars: SalesSeminar[] = [
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    name: 'Feb',
    startsAt: '2026-02-10T12:00:00Z',
    endsAt: '2026-02-12T12:00:00Z',
    spreadsheetId: 'ss',
    sheetId: 1,
    notes: null,
    archived: false,
    projectIds: [],
    locationLabel: null,
  },
  {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    name: 'Jun',
    startsAt: '2026-06-01T12:00:00Z',
    endsAt: '2026-06-02T12:00:00Z',
    spreadsheetId: 'ss',
    sheetId: 2,
    notes: null,
    archived: false,
    projectIds: [],
    locationLabel: null,
  },
];
assert.deepEqual(
  seminarIdsOverlappingDateRange(seminars, { start: '2026-02-01', end: '2026-02-28' }),
  ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
);

assert.equal(expenseAssociationLocation({ showName: 'Feb Show' }), 'Feb Show');
assert.equal(expenseAssociationLocation({ projectName: 'Spring' }), 'Spring');
assert.throws(() => expenseAssociationLocation({ showName: 'Feb', projectName: 'Spring' }));

assert.deepEqual(
  splitReimbursementAcrossShows(10001, ['a', 'b']),
  [
    { showId: 'a', amountCents: 5001 },
    { showId: 'b', amountCents: 5000 },
  ],
);

const showPl: ShowProfitLoss = {
  showId: project.showIds[0]!,
  showName: 'Feb Show',
  paidBookingCount: 0,
  weGotPaid: '0.00',
  expenses: {
    commissions: '10.00',
    hotels: '20.00',
    flights: '0.00',
    venues: '0.00',
    marketing: '0.00',
    dialer: '0.00',
    supplies: '0.00',
  },
};
const items = buildSeminarExpenseItemization({ show: showPl, projects: [project], expenseSubmissions: [] });
assert.equal(items.categoryTotalCents, 3000);
assert.equal(items.projectShareCents, 10000);
assert.ok(items.items.some((item) => item.source === 'project_expense'));

const webProjects = fs.readFileSync(new URL('../../../../web/src/pages/Projects.tsx', import.meta.url), 'utf8');
const webReports = fs.readFileSync(new URL('../../../../web/src/pages/Reports.tsx', import.meta.url), 'utf8');
const webDeals = fs.readFileSync(new URL('../../../../web/src/pages/Deals.tsx', import.meta.url), 'utf8');
const webPl = fs.readFileSync(new URL('../../../../web/src/pages/ProfitLoss.tsx', import.meta.url), 'utf8');
const webExpenses = fs.readFileSync(new URL('../../../../web/src/pages/Expenses.tsx', import.meta.url), 'utf8');
const mobileReport = fs.readFileSync(new URL('../components/show-report.tsx', import.meta.url), 'utf8');

assert.equal(webProjects.includes('seminarIdsOverlappingDateRange'), true);
assert.equal(webReports.includes('buildCallCenterFinancialReport'), true);
assert.equal(webReports.includes('buildPersonTourReport'), true);
assert.equal(webDeals.includes('buildProjectNoContractTours'), true);
assert.equal(webPl.includes('buildSeminarExpenseItemization'), true);
assert.equal(webExpenses.includes('expenseAssociationLocation'), true);
assert.equal(mobileReport.includes("id: 'people'"), true);

console.log('parity reporting tests passed');
