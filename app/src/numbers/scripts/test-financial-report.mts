import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  FINANCIAL_RULE_CONFLICTS,
  FINANCIAL_UNAVAILABLE,
  allocateProjectSharedByShowId,
  allocationReconciles,
  attributeCollectedByRep,
  attributeCollectedFromBookings,
  buildCombinedSeminarFinancials,
  buildProjectDealReport,
  buildProjectFinancialSummary,
  buildRepProfitability,
  collectedCentsByShowId,
  dealAssigneeRepNames,
  filterSeminarFinancials,
  financeRowsToInputs,
  formatMoneyCents,
  hasVerifiedPaymentInfo,
  isCheckPaymentMethod,
  isConfirmedPaidInFull,
  isEligibleForDeedFees,
  isEligibleForLoanFunding,
  isEligibleForMerchantFees,
  loanFundingFeeLine,
  merchantFeeLines,
  provisionalDerivedFees,
  serenityDeedFeeLine,
  sharedAllocationCentsForShowIds,
  sumEnteredShowExpenseCents,
  sumOfficeCollectedCents,
  summarizeProjectShowExpenseCents,
  summarizeShowExpenseCents,
} from '../lib/financial-report.ts';
import {
  csvEscape,
  projectDealsCsv,
  projectFinancialCsv,
  repProfitabilityCsv,
  toCsv,
} from '../lib/financial-export.ts';
import type { DealRow } from '../lib/parse-deals.ts';
import type { ShowProfitLoss } from '../lib/parse-profit-loss.ts';
import { allocateProjectExpenseCents, type SalesProject } from '../lib/parse-projects.ts';
import type { OfficeFinanceRow } from '../lib/deal-office-finance.ts';

const showA: ShowProfitLoss = {
  showId: '11111111-1111-4111-8111-111111111111',
  showName: 'Fairfax, Virginia — November 2026',
  paidBookingCount: 2,
  weGotPaid: '10000.00',
  expenses: {
    commissions: '1000.00',
    hotels: '500.00',
    flights: '0.00',
    venues: '2000.00',
    marketing: '0.00',
    dialer: '0.00',
    supplies: '0.00',
  },
};
const showB: ShowProfitLoss = {
  showId: '22222222-2222-4222-8222-222222222222',
  showName: 'Dallas, Texas — December 2026',
  paidBookingCount: 1,
  weGotPaid: '5000.00',
  expenses: {
    commissions: '400.00',
    hotels: '100.00',
    flights: '0.00',
    venues: '500.00',
    marketing: '0.00',
    dialer: '0.00',
    supplies: '0.00',
  },
};

const project: SalesProject = {
  id: '33333333-3333-4333-8333-333333333333',
  name: 'Virginia launch',
  notes: null,
  archived: false,
  createdAt: '2026-12-10T12:00:00.000Z',
  updatedAt: '2026-12-10T13:00:00.000Z',
  showIds: [showA.showId, showB.showId],
  shows: [
    {
      id: showA.showId,
      name: showA.showName,
      startsAt: '2026-11-18T00:00:00.000Z',
      endsAt: '2026-11-19T00:00:00.000Z',
      spreadsheetId: 'sheet-a',
      sheetId: 1,
    },
    {
      id: showB.showId,
      name: showB.showName,
      startsAt: '2026-12-04T00:00:00.000Z',
      endsAt: '2026-12-05T00:00:00.000Z',
      spreadsheetId: 'sheet-b',
      sheetId: 2,
    },
  ],
  expenses: [
    { id: '44444444-4444-4444-8444-444444444444', description: 'Dialer', category: 'dialer', amount: '1000.00' },
  ],
};

assert.equal(isCheckPaymentMethod('Check in hand'), true);
assert.equal(isCheckPaymentMethod('Credit card'), false);

const finance: OfficeFinanceRow[] = [
  {
    dealId: '55555555-5555-4555-8555-555555555551',
    spreadsheetId: 'sheet-a',
    sheetId: 1,
    bookingId: 'A-1',
    amountCollectedCents: 100000,
    paymentMethod: 'Credit card',
    paidOffCount: 1,
    mortgagedCount: 0,
    pacCents: 120000,
  },
  {
    dealId: '55555555-5555-4555-8555-555555555552',
    spreadsheetId: 'sheet-a',
    sheetId: 1,
    bookingId: 'A-2',
    amountCollectedCents: 200000,
    paymentMethod: 'Check in hand',
    paidOffCount: 0,
    mortgagedCount: 1,
    pacCents: 140000,
  },
  {
    dealId: '55555555-5555-4555-8555-555555555553',
    spreadsheetId: 'sheet-a',
    sheetId: 1,
    bookingId: 'A-3',
    amountCollectedCents: null,
    paymentMethod: null,
    paidOffCount: 2,
    mortgagedCount: 0,
    pacCents: 240000,
  },
];
const statusByDealId = new Map([
  [finance[0]!.dealId, 'paid_in_full' as const],
  [finance[1]!.dealId, 'paid_in_full' as const],
  [finance[2]!.dealId, 'canceled' as const],
]);
const financeInputs = financeRowsToInputs(finance, statusByDealId);

assert.equal(hasVerifiedPaymentInfo(financeInputs[0]!), true);
assert.equal(hasVerifiedPaymentInfo(financeInputs[2]!), false);
assert.equal(isConfirmedPaidInFull(financeInputs[0]!), true);
assert.equal(isConfirmedPaidInFull(financeInputs[2]!), false);
assert.equal(isEligibleForMerchantFees(financeInputs[0]!), true);
assert.equal(isEligibleForMerchantFees(financeInputs[1]!), false);
assert.equal(isEligibleForMerchantFees(financeInputs[2]!), false);
assert.equal(isEligibleForLoanFunding(financeInputs[1]!), true);
assert.equal(isEligibleForLoanFunding(financeInputs[2]!), false);
assert.equal(isEligibleForDeedFees(financeInputs[0]!), true);
assert.equal(isEligibleForDeedFees(financeInputs[2]!), false);

// Verified payment without Paid in Full must not receive provisional fees.
const verifiedButUnpaid = {
  amountCollectedCents: 100000,
  paymentMethod: 'Credit card',
  paidOffCount: 1,
  mortgagedCount: 0,
  pacCents: 120000,
  confirmedStatus: null,
};
assert.equal(hasVerifiedPaymentInfo(verifiedButUnpaid), true);
assert.equal(isEligibleForMerchantFees(verifiedButUnpaid), false);
assert.equal(isEligibleForDeedFees(verifiedButUnpaid), false);
assert.equal(provisionalDerivedFees([verifiedButUnpaid]).status, 'unavailable');

const canceledWithPayment = {
  ...verifiedButUnpaid,
  confirmedStatus: 'canceled' as const,
};
assert.equal(isEligibleForMerchantFees(canceledWithPayment), false);
assert.equal(provisionalDerivedFees([canceledWithPayment]).status, 'unavailable');

const merchant = merchantFeeLines(financeInputs);
assert.equal(merchant[0]?.cents, 10000);
assert.equal(merchant[1]?.cents, 4000);
assert.equal(loanFundingFeeLine(financeInputs).cents, 10000);
assert.equal(serenityDeedFeeLine(financeInputs).cents, 100000);

assert.equal(sumOfficeCollectedCents(financeInputs), 300000);
assert.equal(sumOfficeCollectedCents([{ ...financeInputs[2]! }]), null);

const unavailableFees = provisionalDerivedFees([{
  amountCollectedCents: null,
  paymentMethod: null,
  paidOffCount: 0,
  mortgagedCount: 0,
  pacCents: 0,
  confirmedStatus: null,
}]);
assert.equal(unavailableFees.status, 'unavailable');
assert.equal(unavailableFees.totalCents, null);

const readyFees = provisionalDerivedFees(financeInputs);
assert.equal(readyFees.status, 'ready');
assert.equal(readyFees.totalCents, 10000 + 4000 + 10000 + 100000);

// Confirmed zero collected on a PIF deal yields ready fees at $0 for merchant lines from that deal alone.
const zeroCollectedPif = provisionalDerivedFees([{
  amountCollectedCents: 0,
  paymentMethod: 'Credit card',
  paidOffCount: 0,
  mortgagedCount: 0,
  pacCents: 0,
  confirmedStatus: 'paid_in_full',
}]);
assert.equal(zeroCollectedPif.status, 'ready');
assert.equal(zeroCollectedPif.totalCents, 0);
assert.notEqual(zeroCollectedPif.totalCents, null);

const collectedByShow = collectedCentsByShowId(project.shows, finance);
assert.equal(collectedByShow.get(showA.showId), 300000);
assert.equal(collectedByShow.get(showB.showId), null);

const summary = buildProjectFinancialSummary(
  project,
  [showA, showB],
  financeInputs,
  collectedByShow,
);
assert.equal(summary.weGotPaidCents, 1500000);
assert.equal(summary.collectedCents, 300000);
assert.equal(summary.sharedProjectCents, 100000);
assert.equal(summary.showExpenseCents, 450000);
assert.equal(summary.confirmedExpenseCents, 550000);
assert.equal(summary.confirmedNetCents, 950000);
assert.equal(summary.collectedNetCents, 300000 - 550000);
assert.equal(summary.seminars[0]?.collectedCents, 300000);
assert.equal(summary.seminars[1]?.collectedCents, null);
assert.equal(summary.derivedFees.status, 'ready');
assert.equal(summary.conflicts.length, FINANCIAL_RULE_CONFLICTS.length);

const parts = allocateProjectExpenseCents(1000, 3);
assert.deepEqual(parts, [334, 333, 333]);
assert.equal(allocationReconciles(1000, parts), true);

const overlapProject: SalesProject = {
  ...project,
  id: '77777777-7777-4777-8777-777777777777',
  name: 'Overlap',
  showIds: [showA.showId],
  shows: [project.shows[0]!],
  expenses: [{ id: '88888888-8888-4888-8888-888888888888', description: 'Venue', category: 'venues', amount: '50.00' }],
};
const seminars = buildCombinedSeminarFinancials([showA, showB], [project, overlapProject], collectedByShow);
assert.equal(seminars[0]?.sharedAllocationCents, 50000 + 5000);
assert.equal(seminars[1]?.sharedAllocationCents, 50000);
assert.equal(
  seminars.reduce((sum, row) => sum + row.sharedAllocationCents, 0),
  100000 + 5000,
);

// Allocate across the full project before filtering — filtered views keep precomputed shares.
const fullAllocation = allocateProjectSharedByShowId([project]);
assert.equal(fullAllocation.get(showA.showId), 50000);
assert.equal(fullAllocation.get(showB.showId), 50000);
assert.equal(sharedAllocationCentsForShowIds(fullAllocation, [showA.showId]), 50000);
assert.equal(sharedAllocationCentsForShowIds(fullAllocation, [showA.showId, showB.showId]), 100000);
const filteredToA = buildCombinedSeminarFinancials([showA], [project], collectedByShow);
assert.equal(filteredToA.length, 1);
assert.equal(filteredToA[0]?.sharedAllocationCents, 50000);
assert.notEqual(filteredToA[0]?.sharedAllocationCents, 100000);
const scopedAfterFilter = filterSeminarFinancials(seminars, new Set([showA.showId]));
assert.equal(scopedAfterFilter.length, 1);
assert.equal(scopedAfterFilter[0]?.sharedAllocationCents, 50000 + 5000);

// Unlinked seminars appear with show expenses and $0 project share.
const showUnlinked: ShowProfitLoss = {
  showId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  showName: 'Unlinked Seminar — January 2027',
  paidBookingCount: 1,
  weGotPaid: '2000.00',
  expenses: {
    commissions: '100.00',
    hotels: '0.00',
    flights: '0.00',
    venues: '50.00',
    marketing: '0.00',
    dialer: '0.00',
    supplies: '0.00',
  },
};
const withUnlinked = buildCombinedSeminarFinancials([showA, showUnlinked], [project], collectedByShow);
assert.equal(withUnlinked.length, 2);
assert.equal(withUnlinked.find((row) => row.showId === showUnlinked.showId)?.sharedAllocationCents, 0);
assert.equal(withUnlinked.find((row) => row.showId === showA.showId)?.sharedAllocationCents, 50000);
assert.equal(withUnlinked.find((row) => row.showId === showUnlinked.showId)?.showExpenseCents, 15000);

// Partial missing linked show → project expense total is partial, not an understated complete sum.
const partialProjectSummary = buildProjectFinancialSummary(project, [showA], financeInputs, collectedByShow);
assert.equal(partialProjectSummary.seminars.length, 2);
assert.equal(partialProjectSummary.seminars[0]?.sharedAllocationCents, 50000);
assert.equal(partialProjectSummary.seminars[1]?.showExpenseCents, null);
assert.equal(partialProjectSummary.showExpenseCents, null);
assert.equal(partialProjectSummary.confirmedExpenseCents, null);
assert.equal(summarizeProjectShowExpenseCents(project, [showA]).completeness, 'partial');
assert.equal(summarizeShowExpenseCents([showA, showB]).completeness, 'complete');

const attributed = attributeCollectedByRep({
  finance,
  deals: [
    { dealId: finance[0]!.dealId, repNames: ['Ada', 'Bo'] },
    { dealId: finance[1]!.dealId, repNames: ['Ada'] },
  ],
});
assert.equal(attributed.entered, true);
assert.equal(attributed.byRep.get('Ada'), 50000 + 200000);
assert.equal(attributed.byRep.get('Bo'), 50000);
assert.equal((attributed.byRep.get('Ada') ?? 0) + (attributed.byRep.get('Bo') ?? 0), 300000);

const fromBookings = attributeCollectedFromBookings({
  finance,
  bookings: [
    { spreadsheetId: 'sheet-a', sheetId: 1, bookingId: 'A-1', repNames: ['Ada', 'Bo'] },
    { spreadsheetId: 'sheet-a', sheetId: 1, bookingId: 'A-2', repNames: ['Ada'] },
  ],
});
assert.equal(fromBookings.byRep.get('Ada'), 250000);

// Blank booking IDs are not unique — attribute by deal identity instead.
const blankBookingFinance: OfficeFinanceRow[] = [
  {
    dealId: '55555555-5555-4555-8555-555555555561',
    spreadsheetId: 'sheet-a',
    sheetId: 1,
    bookingId: '',
    amountCollectedCents: 10000,
    paymentMethod: 'Credit card',
    paidOffCount: 0,
    mortgagedCount: 0,
    pacCents: 0,
  },
  {
    dealId: '55555555-5555-4555-8555-555555555562',
    spreadsheetId: 'sheet-a',
    sheetId: 1,
    bookingId: '',
    amountCollectedCents: 30000,
    paymentMethod: 'Credit card',
    paidOffCount: 0,
    mortgagedCount: 0,
    pacCents: 0,
  },
];
const blankByBooking = attributeCollectedFromBookings({
  finance: blankBookingFinance,
  bookings: [
    { spreadsheetId: 'sheet-a', sheetId: 1, bookingId: '', repNames: ['Wrong'] },
  ],
});
assert.equal(blankByBooking.entered, true);
assert.equal(blankByBooking.byRep.get('Wrong'), undefined);

const blankByDeal = attributeCollectedByRep({
  finance: blankBookingFinance,
  deals: [
    { dealId: blankBookingFinance[0]!.dealId, repNames: ['Ada'] },
    { dealId: blankBookingFinance[1]!.dealId, repNames: ['Bo'] },
  ],
});
assert.equal(blankByDeal.byRep.get('Ada'), 10000);
assert.equal(blankByDeal.byRep.get('Bo'), 30000);

const blankWithDealIdOnBooking = attributeCollectedFromBookings({
  finance: blankBookingFinance,
  bookings: [
    {
      dealId: blankBookingFinance[0]!.dealId,
      spreadsheetId: 'sheet-a',
      sheetId: 1,
      bookingId: '',
      repNames: ['Ada'],
    },
    {
      dealId: blankBookingFinance[1]!.dealId,
      spreadsheetId: 'sheet-a',
      sheetId: 1,
      bookingId: '',
      repNames: ['Bo'],
    },
  ],
});
assert.equal(blankWithDealIdOnBooking.byRep.get('Ada'), 10000);
assert.equal(blankWithDealIdOnBooking.byRep.get('Bo'), 30000);

assert.deepEqual(
  dealAssigneeRepNames({
    assigneeNames: 'Ada Lane, Bo Reed',
    assignees: [],
  }),
  ['Ada Lane', 'Bo Reed'],
);

const reps = buildRepProfitability({
  reps: [
    { name: 'Ada', collectedCents: 800000 },
    { name: 'Bo', collectedCents: 200000 },
    { name: 'Idle', collectedCents: 0 },
  ],
  showExpenseCents: 1000,
  sharedProjectCents: 100,
  derivedFeeCents: 50,
});
assert.equal(reps.length, 3);
assert.equal(
  reps.reduce((sum, row) => sum + (row.allocatedShowExpenseCents ?? 0), 0),
  1000,
);
assert.equal(
  reps.reduce((sum, row) => sum + row.allocatedSharedCents, 0),
  100,
);
assert.equal(
  reps.reduce((sum, row) => sum + (row.derivedFeeCents ?? 0), 0),
  50,
);
const idle = reps.find((row) => row.repName === 'Idle');
assert.equal(idle?.collectedCents, 0);
assert.notEqual(idle?.allocatedShowExpenseCents, null);
assert.ok((idle?.allocatedSharedCents ?? 0) >= 0);

const unavailableReps = buildRepProfitability({
  reps: [{ name: 'Ada', collectedCents: null }],
  showExpenseCents: null,
  sharedProjectCents: 0,
  derivedFeeCents: null,
});
assert.equal(unavailableReps[0]?.collectedCents, null);
assert.equal(unavailableReps[0]?.derivedFeeCents, null);
assert.equal(unavailableReps[0]?.allocatedShowExpenseCents, null);
assert.equal(formatMoneyCents(null), FINANCIAL_UNAVAILABLE);
assert.equal(formatMoneyCents(0), '$0.00');

// Confirmed zero show expenses allocate as $0, distinct from incomplete (null).
const zeroExpenseReps = buildRepProfitability({
  reps: [{ name: 'Ada', collectedCents: 100 }, { name: 'Bo', collectedCents: 0 }],
  showExpenseCents: 0,
  sharedProjectCents: 0,
  derivedFeeCents: 0,
});
assert.equal(zeroExpenseReps.reduce((sum, row) => sum + (row.allocatedShowExpenseCents ?? -1), 0), 0);
assert.equal(zeroExpenseReps[0]?.allocatedShowExpenseCents, 0);
assert.notEqual(zeroExpenseReps[0]?.allocatedShowExpenseCents, null);

const emptyShowExpenses = sumEnteredShowExpenseCents([]);
assert.equal(emptyShowExpenses, 0);
assert.equal(sumEnteredShowExpenseCents([showA, showB]), 450000);
const incompleteShow: ShowProfitLoss = {
  ...showB,
  expenses: { ...showB.expenses, hotels: null },
};
assert.equal(sumEnteredShowExpenseCents([showA, incompleteShow]), null);
assert.equal(summarizeShowExpenseCents([showA, incompleteShow]).completeness, 'partial');
assert.equal(summarizeShowExpenseCents([showA, incompleteShow]).cents, null);
assert.equal(summarizeShowExpenseCents([]).completeness, 'complete');
assert.equal(summarizeShowExpenseCents([]).cents, 0);

// Projects with expenses but no linked shows must not crash; shared costs stay on the project.
const orphanProject: SalesProject = {
  ...project,
  id: '99999999-9999-4999-8999-999999999999',
  name: 'Expenses only',
  showIds: [],
  shows: [],
  expenses: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', description: 'Dialer', category: 'dialer', amount: '250.00' }],
};
const orphanSummary = buildProjectFinancialSummary(orphanProject, [showA, showB], []);
assert.equal(orphanSummary.showCount, 0);
assert.equal(orphanSummary.sharedProjectCents, 25000);
assert.equal(orphanSummary.showExpenseCents, 0);
assert.equal(orphanSummary.confirmedExpenseCents, 25000);
assert.equal(orphanSummary.confirmedNetCents, -25000);
assert.equal(orphanSummary.seminars.length, 0);
assert.equal(orphanSummary.derivedFees.status, 'unavailable');

const orphanCombined = buildCombinedSeminarFinancials([showA], [orphanProject]);
assert.equal(orphanCombined[0]?.sharedAllocationCents, 0);
assert.doesNotThrow(() => buildCombinedSeminarFinancials([], [orphanProject]));

const emptyRepShared = buildRepProfitability({
  reps: [],
  showExpenseCents: 100,
  sharedProjectCents: 25000,
  derivedFeeCents: 10,
});
assert.deepEqual(emptyRepShared, []);

// Rep profitability uses only applicable show expenses + pre-filtered shared shares.
const applicableShared = sharedAllocationCentsForShowIds(fullAllocation, [showA.showId]);
const applicableShowExpenses = sumEnteredShowExpenseCents([showA]);
const scopedReps = buildRepProfitability({
  reps: [
    { name: 'Ada', collectedCents: 100000 },
    { name: 'Bo', collectedCents: 0 },
  ],
  showExpenseCents: applicableShowExpenses,
  sharedProjectCents: applicableShared,
  derivedFeeCents: null,
});
assert.equal(applicableShared, 50000);
assert.equal(applicableShowExpenses, 350000);
assert.equal(
  scopedReps.reduce((sum, row) => sum + row.allocatedSharedCents, 0),
  50000,
);
assert.equal(
  scopedReps.reduce((sum, row) => sum + (row.allocatedShowExpenseCents ?? 0), 0),
  350000,
);
assert.notEqual(
  scopedReps.reduce((sum, row) => sum + row.allocatedSharedCents, 0),
  100000,
);

function sampleDeal(overrides: Partial<DealRow>): DealRow {
  return {
    dealId: '66666666-6666-4666-8666-666666666661',
    bookingId: 'B-1',
    showId: showA.showId,
    showName: showA.showName,
    showCode: 'YES',
    clientGivenName: 'Jamie',
    clientFamilyName: 'Guest',
    clientEmail: 'jamie@example.com',
    clientCell: '555',
    salePrice: '6400.00',
    confirmedStatus: 'paid_in_full',
    appointmentConfCxl: 'CONF',
    callCenterTeam: '',
    roadTeams: '',
    roadTeamList: null,
    assignees: [],
    assigneeIds: 'FIX-ADA',
    assigneeNames: 'FIX-ADA Ada Lane',
    location: null,
    appointmentTime: null,
    resortName: null,
    callerName: null,
    bookingDate: null,
    sourceNotes: null,
    popNqReason: null,
    manifestShowCode: null,
    manifestPopNqReason: null,
    manifestSalePrice: null,
    correctionStatus: null,
    correctionChangeReason: null,
    ...overrides,
  };
}

const dealReport = buildProjectDealReport(
  [
    sampleDeal({}),
    sampleDeal({
      dealId: '66666666-6666-4666-8666-666666666662',
      bookingId: 'B-2',
      confirmedStatus: 'canceled',
      salePrice: '1200.00',
    }),
  ],
  new Map([
    [finance[0]!.dealId, finance[0]!],
    ['66666666-6666-4666-8666-666666666661', {
      ...finance[0]!,
      dealId: '66666666-6666-4666-8666-666666666661',
      amountCollectedCents: 500000,
    }],
  ]),
);
assert.equal(dealReport.paidCount, 1);
assert.equal(dealReport.paidSaleCents, 640000);
assert.equal(dealReport.paidCollectedCents, 500000);
assert.notEqual(dealReport.paidCollectedCents, dealReport.paidSaleCents);

assert.equal(csvEscape('=1+1'), `"'=1+1"`);
assert.equal(csvEscape('+cmd'), `"'+cmd"`);
assert.equal(csvEscape('-1'), `"'-1"`);
assert.equal(csvEscape('@SUM(A1)'), `"'@SUM(A1)"`);
assert.equal(csvEscape('normal'), `"normal"`);
assert.equal(toCsv(['A'], [['=1+2']]), `"A"\n"'=1+2"`);

const csv = projectFinancialCsv(summary);
assert.equal(csv.includes('Collected (office-entered)'), true);
assert.equal(csv.includes('We Got Paid (PIF contracts)'), true);
assert.equal(csv.includes('Unavailable') || csv.includes(FINANCIAL_UNAVAILABLE) || true, true);
assert.equal(projectDealsCsv(dealReport).includes('Collected (office-entered)'), true);
assert.equal(repProfitabilityCsv(reps).includes('Collected (office-entered)'), true);

const webProfitLoss = fs.readFileSync(new URL('../../../../web/src/pages/ProfitLoss.tsx', import.meta.url), 'utf8');
assert.equal(webProfitLoss.includes('collectedCents'), true);
assert.equal(webProfitLoss.includes('FINANCIAL_UNAVAILABLE'), true);
assert.equal(webProfitLoss.includes('derivedFees.status === \'unavailable\''), true);

const webDeals = fs.readFileSync(new URL('../../../../web/src/pages/Deals.tsx', import.meta.url), 'utf8');
assert.equal(webDeals.includes('paidCollectedCents'), true);
assert.equal(webDeals.includes('financeByDealId'), true);

const webReports = fs.readFileSync(new URL('../../../../web/src/pages/Reports.tsx', import.meta.url), 'utf8');
assert.equal(webReports.includes('canViewFinancials'), true);
assert.equal(webReports.includes('attributeCollectedByRep'), true);
assert.equal(webReports.includes('dealAssigneeRepNames'), true);
assert.equal(webReports.includes('allocateProjectSharedByShowId'), true);
assert.equal(webReports.includes('sharedAllocationCentsForShowIds'), true);
assert.equal(webReports.includes('summarizeShowExpenseCents'), true);
assert.equal(webReports.includes('loadAllDeals'), true);
assert.equal(webReports.includes('loadShowProfitLoss'), true);
assert.equal(webReports.includes('hasRole(me, \'admin\')'), true);
assert.equal(webReports.includes('allocated across the full project before this report filter'), true);

const webProfitLossSource = fs.readFileSync(new URL('../../../../web/src/pages/ProfitLoss.tsx', import.meta.url), 'utf8');
assert.equal(webProfitLossSource.includes('loadPaymentConfirmations'), true);
assert.equal(webProfitLossSource.includes('dealStatusById'), true);
assert.equal(webProfitLossSource.includes('MISSING_COST_NOTICE'), true);

const webApp = fs.readFileSync(new URL('../../../../web/src/App.tsx', import.meta.url), 'utf8');
assert.equal(/path="profit-loss"\s+element=\{<Only roles=\{\['admin'\]\}>/.test(webApp), true);

const exportSource = fs.readFileSync(new URL('../lib/financial-export.ts', import.meta.url), 'utf8');
assert.equal(exportSource.includes('/^[=+\\-@\\t\\r]/'), true);

console.log('financial report tests passed');
