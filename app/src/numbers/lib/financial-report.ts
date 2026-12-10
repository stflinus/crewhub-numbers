/**
 * Project / seminar / rep financial reporting helpers.
 *
 * Confirmed CrewHub rules stay authoritative for revenue, show expenses, PAC-as-commission
 * deduction, reimbursements, and delay/permissions. Velocity reference rates for merchant,
 * funding, and Serenity deed fees are exposed only as provisional derived lines and must not
 * be mixed into show-entered expense categories.
 *
 * Collected revenue uses office-entered amount collected only. Written sales and Paid in Full
 * contract values (We Got Paid) stay separate.
 */

import {
  SHOW_EXPENSE_CATEGORIES,
  enteredExpenseTotal,
  formatCents,
  moneyCents,
  type ShowExpenseCategory,
  type ShowProfitLoss,
} from './parse-profit-loss.ts';
import {
  allocateProjectExpenseCents,
  projectExpenseTotalCents,
  type SalesProject,
} from './parse-projects.ts';
import type { OfficeFinanceRow } from './deal-office-finance.ts';
import type { DealRow, DealStatus } from './parse-deals.ts';

export const FINANCIAL_UNAVAILABLE = 'Unavailable';

/** Documented conflicts between Velocity reference behavior and CrewHub confirmed rules. */
export const FINANCIAL_RULE_CONFLICTS = [
  {
    id: 'merchant-funding-rates',
    summary:
      'Velocity books 10% merchant reserve + 4% processing on non-check collected amounts, and 5% loan funding on financed paid deals. CrewHub business rules do not confirm those rates.',
  },
  {
    id: 'deed-fee-vs-pac',
    summary:
      'Velocity books Serenity deed cost as paid-tour deeds × $500 in P&L. CrewHub already deducts PAC ($1,200 paid-off / $1,400 loan) inside commission calculation. Booking both as operating expense and commission protection would double-count deed economics.',
  },
  {
    id: 'presentation-cost',
    summary:
      'Velocity rep profitability charges $500 per weighted tour as presentation cost. CrewHub has no confirmed presentation-cost rule; it is omitted from CrewHub profitability.',
  },
  {
    id: 'reimbursements-in-pnl',
    summary:
      'Velocity Project P&L includes reimbursements while its Seminars-tab P&L omits them. CrewHub keeps paid reimbursements listed separately and out of show/project net totals.',
  },
  {
    id: 'auto-commissions-in-pnl',
    summary:
      'Velocity subtracts calculated sales and director commissions from P&L. CrewHub show P&L only uses manually entered commission category amounts so weekly submissions and calculated commissions are not double-counted.',
  },
  {
    id: 'director-override',
    summary:
      'Director override tiers and PAC interaction remain unresolved in CrewHub business rules and are not invented here.',
  },
] as const;

export type FinancialRuleConflictId = (typeof FINANCIAL_RULE_CONFLICTS)[number]['id'];

/** Velocity provisional rates — display-only until CrewHub confirms. */
export const PROVISIONAL_MERCHANT_RESERVE_BPS = 1000;
export const PROVISIONAL_MERCHANT_PROCESSING_BPS = 400;
export const PROVISIONAL_LOAN_FUNDING_BPS = 500;
export const PROVISIONAL_SERENITY_DEED_CENTS = 50000;

const CHECK_METHOD_MARKERS = [
  'check in hand',
  'check_in_hand',
  'check overnighted',
  'check_overnighted',
  'check arrived slow',
  'check_arrived_slow',
  'overnighted',
] as const;

export type DerivedFeeLine = {
  kind: 'merchant_reserve' | 'merchant_processing' | 'loan_funding' | 'serenity_deed';
  label: string;
  cents: number;
  provisional: true;
  conflictId: FinancialRuleConflictId;
};

export type DerivedFeesResult =
  | { status: 'unavailable'; lines: []; totalCents: null }
  | { status: 'ready'; lines: DerivedFeeLine[]; totalCents: number };

export type FinanceDealInput = {
  amountCollectedCents: number | null;
  paymentMethod: string | null;
  paidOffCount: number;
  mortgagedCount: number;
  pacCents: number;
  /** Confirmed office status. Null when status is not loaded or not yet set. */
  confirmedStatus: DealStatus | null;
};

export function isCheckPaymentMethod(method: string | null | undefined): boolean {
  if (!method) return false;
  const normalized = method.trim().toLowerCase().replace(/_/g, ' ');
  return CHECK_METHOD_MARKERS.some((marker) => normalized.includes(marker.replace(/_/g, ' ')));
}

/** Provisional fees require a confirmed Paid in Full deal — not canceled or unset. */
export function isConfirmedPaidInFull(row: FinanceDealInput): boolean {
  return row.confirmedStatus === 'paid_in_full';
}

/** Office finance row has verified payment info when collected and payment method are both entered. */
export function hasVerifiedPaymentInfo(row: FinanceDealInput): boolean {
  return row.amountCollectedCents !== null && row.paymentMethod !== null;
}

export function isEligibleForMerchantFees(row: FinanceDealInput): boolean {
  return (
    isConfirmedPaidInFull(row)
    && hasVerifiedPaymentInfo(row)
    && (row.amountCollectedCents as number) >= 0
    && !isCheckPaymentMethod(row.paymentMethod)
  );
}

export function isEligibleForLoanFunding(row: FinanceDealInput): boolean {
  return (
    isConfirmedPaidInFull(row)
    && hasVerifiedPaymentInfo(row)
    && row.mortgagedCount > 0
    && (row.amountCollectedCents as number) >= 0
  );
}

export function isEligibleForDeedFees(row: FinanceDealInput): boolean {
  return (
    isConfirmedPaidInFull(row)
    && hasVerifiedPaymentInfo(row)
    && (row.paidOffCount > 0 || row.mortgagedCount > 0 || row.pacCents > 0)
  );
}

export function merchantFeeLines(rows: readonly FinanceDealInput[]): DerivedFeeLine[] {
  const eligible = rows.filter(isEligibleForMerchantFees);
  const base = eligible.reduce((sum, row) => sum + (row.amountCollectedCents as number), 0);
  const reserve = Math.round((base * PROVISIONAL_MERCHANT_RESERVE_BPS) / 10000);
  const processing = Math.round((base * PROVISIONAL_MERCHANT_PROCESSING_BPS) / 10000);
  return [
    {
      kind: 'merchant_reserve',
      label: 'Merchant reserve (provisional 10%)',
      cents: reserve,
      provisional: true,
      conflictId: 'merchant-funding-rates',
    },
    {
      kind: 'merchant_processing',
      label: 'Merchant processing (provisional 4%)',
      cents: processing,
      provisional: true,
      conflictId: 'merchant-funding-rates',
    },
  ];
}

export function loanFundingFeeLine(rows: readonly FinanceDealInput[]): DerivedFeeLine {
  const base = rows
    .filter(isEligibleForLoanFunding)
    .reduce((sum, row) => sum + (row.amountCollectedCents as number), 0);
  return {
    kind: 'loan_funding',
    label: 'Loan funding (provisional 5%)',
    cents: Math.round((base * PROVISIONAL_LOAN_FUNDING_BPS) / 10000),
    provisional: true,
    conflictId: 'merchant-funding-rates',
  };
}

export function serenityDeedFeeLine(rows: readonly FinanceDealInput[]): DerivedFeeLine {
  const deeds = rows
    .filter(isEligibleForDeedFees)
    .reduce((sum, row) => sum + row.paidOffCount + row.mortgagedCount, 0);
  return {
    kind: 'serenity_deed',
    label: 'Serenity deed fee (provisional $500/deed)',
    cents: deeds * PROVISIONAL_SERENITY_DEED_CENTS,
    provisional: true,
    conflictId: 'deed-fee-vs-pac',
  };
}

export function provisionalDerivedFees(rows: readonly FinanceDealInput[]): DerivedFeesResult {
  // Ready only when at least one deal is Paid in Full with verified payment info.
  // Confirmed $0 fee lines stay distinct from Unavailable (no eligible PIF deals).
  if (!rows.some((row) => isConfirmedPaidInFull(row) && hasVerifiedPaymentInfo(row))) {
    return { status: 'unavailable', lines: [], totalCents: null };
  }
  const lines = [...merchantFeeLines(rows), loanFundingFeeLine(rows), serenityDeedFeeLine(rows)];
  return {
    status: 'ready',
    lines,
    totalCents: lines.reduce((sum, line) => sum + line.cents, 0),
  };
}

export function financeRowsToInputs(
  rows: readonly OfficeFinanceRow[],
  statusByDealId: ReadonlyMap<string, DealStatus | null> = new Map(),
): FinanceDealInput[] {
  return rows.map((row) => ({
    amountCollectedCents: row.amountCollectedCents,
    paymentMethod: row.paymentMethod,
    paidOffCount: row.paidOffCount,
    mortgagedCount: row.mortgagedCount,
    pacCents: row.pacCents,
    confirmedStatus: statusByDealId.has(row.dealId) ? (statusByDealId.get(row.dealId) ?? null) : null,
  }));
}

/** Rep names for attribution from an admin deal row (legal names when available). */
export function dealAssigneeRepNames(deal: {
  assigneeNames: string | null;
  assignees: readonly { employeeId: string; sourceName: string | null }[];
}): string[] {
  if (deal.assigneeNames && deal.assigneeNames.trim() !== '') {
    return deal.assigneeNames.split(',').map((name) => name.trim()).filter((name) => name !== '');
  }
  return deal.assignees
    .map((assignee) => {
      const named = assignee.sourceName?.trim() ?? '';
      return named !== '' ? named : assignee.employeeId.trim();
    })
    .filter((name) => name !== '');
}

/** Sum office-entered collected amounts. Null when none are entered. */
export function sumOfficeCollectedCents(rows: readonly FinanceDealInput[]): number | null {
  let sum = 0;
  let entered = 0;
  for (const row of rows) {
    if (row.amountCollectedCents === null) continue;
    sum += row.amountCollectedCents;
    entered += 1;
  }
  return entered > 0 ? sum : null;
}

/**
 * Attribute office-entered collected amounts to reps by unique deal identity.
 * Blank booking IDs stay distinct because finance rows key on dealId.
 * Written / Paid in Full contract values are not used.
 */
export function attributeCollectedByRep(input: {
  finance: readonly OfficeFinanceRow[];
  deals: readonly { dealId: string; repNames: readonly string[] }[];
}): { byRep: Map<string, number>; entered: boolean } {
  const byDeal = new Map(input.deals.map((deal) => [deal.dealId, deal.repNames]));
  const byRep = new Map<string, number>();
  let entered = false;
  for (const row of input.finance) {
    if (row.amountCollectedCents === null) continue;
    entered = true;
    const names = (byDeal.get(row.dealId) ?? []).map((name) => name.trim()).filter((name) => name !== '');
    if (names.length === 0) continue;
    const shares = allocateProjectExpenseCents(row.amountCollectedCents, names.length);
    if (!allocationReconciles(row.amountCollectedCents, shares)) {
      throw new Error('collected attribution does not reconcile');
    }
    names.forEach((name, index) => {
      byRep.set(name, (byRep.get(name) ?? 0) + (shares[index] ?? 0));
    });
  }
  return { byRep, entered };
}

/**
 * Attribute office-entered collected amounts using deal identity when provided,
 * otherwise non-blank booking identity + salesman names.
 * Blank booking IDs are not unique on a sheet and must not be used as map keys.
 * Does not use written sale or Paid in Full contract amounts.
 */
export function attributeCollectedFromBookings(input: {
  finance: readonly OfficeFinanceRow[];
  bookings: readonly {
    dealId?: string;
    spreadsheetId: string;
    sheetId: number;
    bookingId: string;
    repNames: readonly string[];
  }[];
}): { byRep: Map<string, number>; entered: boolean } {
  const byDealId = new Map<string, readonly string[]>();
  const byBooking = new Map<string, readonly string[]>();
  for (const booking of input.bookings) {
    if (booking.dealId) {
      byDealId.set(booking.dealId, booking.repNames);
    }
    // Blank booking IDs collide across deals on the same sheet — skip as keys.
    if (booking.bookingId !== '') {
      byBooking.set(
        `${booking.spreadsheetId}:${booking.sheetId}:${booking.bookingId}`,
        booking.repNames,
      );
    }
  }
  const byRep = new Map<string, number>();
  let entered = false;
  for (const row of input.finance) {
    if (row.amountCollectedCents === null) continue;
    entered = true;
    const fromDeal = byDealId.get(row.dealId);
    const fromBooking =
      row.bookingId !== ''
        ? byBooking.get(`${row.spreadsheetId}:${row.sheetId}:${row.bookingId}`)
        : undefined;
    const names = (fromDeal ?? fromBooking ?? [])
      .map((name) => name.trim())
      .filter((name) => name !== '');
    if (names.length === 0) continue;
    const shares = allocateProjectExpenseCents(row.amountCollectedCents, names.length);
    if (!allocationReconciles(row.amountCollectedCents, shares)) {
      throw new Error('collected attribution does not reconcile');
    }
    names.forEach((name, index) => {
      byRep.set(name, (byRep.get(name) ?? 0) + (shares[index] ?? 0));
    });
  }
  return { byRep, entered };
}

export function showEnteredExpenseCents(show: ShowProfitLoss): number | null {
  const total = enteredExpenseTotal(show.expenses);
  return total === null ? null : moneyCents(total);
}

/**
 * Sum entered show expenses. Empty show list is confirmed $0 (not incomplete).
 * Any show with a blank category makes the total Unavailable (null).
 */
export function sumEnteredShowExpenseCents(shows: readonly ShowProfitLoss[]): number | null {
  return summarizeShowExpenseCents(shows).cents;
}

/** Complete totals vs partially missing expense records. Confirmed $0 stays distinct from partial. */
export type ExpenseCompleteness =
  | { completeness: 'complete'; cents: number }
  | { completeness: 'partial'; cents: null };

export function summarizeShowExpenseCents(shows: readonly ShowProfitLoss[]): ExpenseCompleteness {
  if (shows.length === 0) return { completeness: 'complete', cents: 0 };
  let total = 0;
  for (const show of shows) {
    const cents = showEnteredExpenseCents(show);
    if (cents === null) return { completeness: 'partial', cents: null };
    total += cents;
  }
  return { completeness: 'complete', cents: total };
}

/**
 * Project show-expense total is complete only when every linked show is present and fully entered.
 * Missing linked shows are partial — not confirmed zero.
 */
export function summarizeProjectShowExpenseCents(
  project: SalesProject,
  shows: readonly ShowProfitLoss[],
): ExpenseCompleteness {
  if (project.showIds.length === 0) return { completeness: 'complete', cents: 0 };
  const byId = new Map(shows.map((show) => [show.showId, show]));
  const ordered: ShowProfitLoss[] = [];
  for (const showId of project.showIds) {
    const show = byId.get(showId);
    if (!show) return { completeness: 'partial', cents: null };
    ordered.push(show);
  }
  return summarizeShowExpenseCents(ordered);
}

/** True when allocated parts sum exactly to the original total. */
export function allocationReconciles(totalCents: number, parts: readonly number[]): boolean {
  return parts.reduce((sum, part) => sum + part, 0) === totalCents;
}

/**
 * Allocate each project's shared expenses across its full linked-show list (project.showIds),
 * before any report/UI filter. Filtered views must take each show's precomputed share — they
 * must not re-split the full project total across the filtered subset.
 */
export function allocateProjectSharedByShowId(
  projects: readonly SalesProject[],
): Map<string, number> {
  const allocationByShow = new Map<string, number>();
  for (const project of projects) {
    const shared = projectExpenseTotalCents(project.expenses);
    const fullCount = project.showIds.length;
    if (fullCount === 0) continue;
    const parts = allocateProjectExpenseCents(shared, fullCount);
    if (!allocationReconciles(shared, parts)) {
      throw new Error(`project ${project.id} shared expense allocation does not reconcile`);
    }
    project.showIds.forEach((showId, index) => {
      allocationByShow.set(showId, (allocationByShow.get(showId) ?? 0) + (parts[index] ?? 0));
    });
  }
  return allocationByShow;
}

/** Sum precomputed shared allocations for the applicable (possibly filtered) show IDs only. */
export function sharedAllocationCentsForShowIds(
  allocationByShow: ReadonlyMap<string, number>,
  showIds: readonly string[],
): number {
  return showIds.reduce((sum, showId) => sum + (allocationByShow.get(showId) ?? 0), 0);
}

export type SeminarFinancialRow = {
  showId: string;
  showName: string;
  paidBookingCount: number;
  /** Paid in Full contract sale totals (We Got Paid). Not office-entered collected. */
  weGotPaidCents: number;
  /** Office-entered amount collected for this seminar's shows, when entered. */
  collectedCents: number | null;
  showExpenseCents: number | null;
  sharedAllocationCents: number;
  confirmedExpenseCents: number | null;
  /** Confirmed net using We Got Paid − confirmed expenses (existing show P&L basis). */
  confirmedNetCents: number | null;
  /** Collected − confirmed expenses when collected is available. */
  collectedNetCents: number | null;
};

export type ProjectFinancialSummary = {
  projectId: string;
  projectName: string;
  showCount: number;
  paidBookingCount: number;
  weGotPaidCents: number;
  collectedCents: number | null;
  showExpenseCents: number | null;
  sharedProjectCents: number;
  confirmedExpenseCents: number | null;
  confirmedNetCents: number | null;
  collectedNetCents: number | null;
  marginBps: number | null;
  seminars: SeminarFinancialRow[];
  derivedFees: DerivedFeesResult;
  conflicts: typeof FINANCIAL_RULE_CONFLICTS;
};

function marginBps(netCents: number, revenueCents: number): number | null {
  if (revenueCents <= 0) return null;
  return Math.round((netCents * 10000) / revenueCents);
}

function seminarRowFromShow(
  show: ShowProfitLoss,
  sharedAllocationCents: number,
  collectedByShowId: ReadonlyMap<string, number | null>,
): SeminarFinancialRow {
  const weGotPaidCents = moneyCents(show.weGotPaid);
  const collectedCents = collectedByShowId.has(show.showId)
    ? (collectedByShowId.get(show.showId) ?? null)
    : null;
  const showExpenseCents = showEnteredExpenseCents(show);
  const confirmedExpenseCents =
    showExpenseCents === null ? null : showExpenseCents + sharedAllocationCents;
  return {
    showId: show.showId,
    showName: show.showName,
    paidBookingCount: show.paidBookingCount,
    weGotPaidCents,
    collectedCents,
    showExpenseCents,
    sharedAllocationCents,
    confirmedExpenseCents,
    confirmedNetCents:
      confirmedExpenseCents === null ? null : weGotPaidCents - confirmedExpenseCents,
    collectedNetCents:
      collectedCents === null || confirmedExpenseCents === null
        ? null
        : collectedCents - confirmedExpenseCents,
  };
}

/** Incomplete placeholder when a project-linked show has no P&L record yet. */
function incompleteSeminarRow(
  showId: string,
  showName: string,
  sharedAllocationCents: number,
  collectedByShowId: ReadonlyMap<string, number | null>,
): SeminarFinancialRow {
  const collectedCents = collectedByShowId.has(showId)
    ? (collectedByShowId.get(showId) ?? null)
    : null;
  return {
    showId,
    showName,
    paidBookingCount: 0,
    weGotPaidCents: 0,
    collectedCents,
    showExpenseCents: null,
    sharedAllocationCents,
    confirmedExpenseCents: null,
    confirmedNetCents: null,
    collectedNetCents: null,
  };
}

export function buildProjectFinancialSummary(
  project: SalesProject,
  shows: readonly ShowProfitLoss[],
  financeForProject: readonly FinanceDealInput[],
  collectedByShowId: ReadonlyMap<string, number | null> = new Map(),
): ProjectFinancialSummary {
  const sharedProjectCents = projectExpenseTotalCents(project.expenses);
  // Allocate across the entire project show list first — never re-split by filtered presence.
  const allocationByShow = allocateProjectSharedByShowId([project]);
  const byId = new Map(shows.map((show) => [show.showId, show]));
  const seminars: SeminarFinancialRow[] = project.showIds.map((showId) => {
    const sharedAllocationCents = allocationByShow.get(showId) ?? 0;
    const show = byId.get(showId);
    if (!show) {
      const meta = project.shows.find((item) => item.id === showId);
      return incompleteSeminarRow(
        showId,
        meta?.name ?? showId,
        sharedAllocationCents,
        collectedByShowId,
      );
    }
    return seminarRowFromShow(show, sharedAllocationCents, collectedByShowId);
  });
  // Zero linked shows: shared expenses stay on the project; show expenses are confirmed $0.
  // Missing linked shows or blank categories → partial (null), not a complete understated total.
  const showExpenseCents = summarizeProjectShowExpenseCents(project, shows).cents;
  // We Got Paid sums known seminar contract totals; missing linked shows contribute 0 and keep
  // expense/net totals partial via showExpenseCents === null.
  const weGotPaidCents = seminars.reduce((sum, row) => sum + row.weGotPaidCents, 0);
  const paidBookingCount = seminars.reduce((sum, row) => sum + row.paidBookingCount, 0);
  const collectedCents = sumOfficeCollectedCents(financeForProject);
  const confirmedExpenseCents =
    showExpenseCents === null ? null : showExpenseCents + sharedProjectCents;
  const confirmedNetCents =
    confirmedExpenseCents === null ? null : weGotPaidCents - confirmedExpenseCents;
  const collectedNetCents =
    collectedCents === null || confirmedExpenseCents === null
      ? null
      : collectedCents - confirmedExpenseCents;
  const derivedFees = provisionalDerivedFees(financeForProject);
  return {
    projectId: project.id,
    projectName: project.name,
    showCount: seminars.length,
    paidBookingCount,
    weGotPaidCents,
    collectedCents,
    showExpenseCents,
    sharedProjectCents,
    confirmedExpenseCents,
    confirmedNetCents,
    collectedNetCents,
    marginBps:
      collectedNetCents === null || collectedCents === null
        ? null
        : marginBps(collectedNetCents, collectedCents),
    seminars,
    derivedFees,
    conflicts: FINANCIAL_RULE_CONFLICTS,
  };
}

/**
 * Build seminar rows for the provided show list (including unlinked seminars).
 * Shared project costs are allocated across each project's full showIds first; this view
 * only attaches each show's precomputed share. Unlinked seminars get $0 shared allocation.
 */
export function buildCombinedSeminarFinancials(
  shows: readonly ShowProfitLoss[],
  projects: readonly SalesProject[],
  collectedByShowId: ReadonlyMap<string, number | null> = new Map(),
): SeminarFinancialRow[] {
  const allocationByShow = allocateProjectSharedByShowId(projects);
  return shows.map((show) =>
    seminarRowFromShow(show, allocationByShow.get(show.showId) ?? 0, collectedByShowId),
  );
}

/**
 * Filter seminar rows to an applicable show set after full-project allocation.
 * Shared shares stay as allocated across the whole project (not recomputed).
 */
export function filterSeminarFinancials(
  seminars: readonly SeminarFinancialRow[],
  showIds: ReadonlySet<string>,
): SeminarFinancialRow[] {
  return seminars.filter((row) => showIds.has(row.showId));
}

/** Map office finance rows onto show IDs via project/show spreadsheet identity. */
export function collectedCentsByShowId(
  shows: readonly { id: string; spreadsheetId: string | null; sheetId: number | null }[],
  finance: readonly OfficeFinanceRow[],
): Map<string, number | null> {
  const byKey = new Map<string, { sum: number; entered: number }>();
  for (const row of finance) {
    if (row.amountCollectedCents === null) continue;
    const key = `${row.spreadsheetId}:${row.sheetId}`;
    const current = byKey.get(key) ?? { sum: 0, entered: 0 };
    current.sum += row.amountCollectedCents;
    current.entered += 1;
    byKey.set(key, current);
  }
  const result = new Map<string, number | null>();
  for (const show of shows) {
    if (!show.spreadsheetId || show.sheetId === null) {
      result.set(show.id, null);
      continue;
    }
    const hit = byKey.get(`${show.spreadsheetId}:${show.sheetId}`);
    result.set(show.id, hit && hit.entered > 0 ? hit.sum : null);
  }
  return result;
}

export type ProjectDealBucket = 'paid' | 'unpaid_written';

export type ProjectDealRow = {
  dealId: string;
  bookingId: string;
  showId: string;
  showName: string;
  status: DealStatus;
  salePrice: string;
  saleCents: number;
  collectedCents: number | null;
  assignees: string;
  bucket: ProjectDealBucket;
};

export type ProjectDealReport = {
  paid: ProjectDealRow[];
  unpaidWritten: ProjectDealRow[];
  paidCount: number;
  unpaidCount: number;
  /** Written / Paid in Full contract sale totals. */
  paidSaleCents: number;
  unpaidSaleCents: number;
  /** Office-entered collected on paid deals; null when none entered. */
  paidCollectedCents: number | null;
};

export function buildProjectDealReport(
  deals: readonly DealRow[],
  financeByDealId: ReadonlyMap<string, OfficeFinanceRow> = new Map(),
): ProjectDealReport {
  const rows: ProjectDealRow[] = deals.map((deal) => {
    const saleCents = moneyCents(deal.salePrice);
    const finance = financeByDealId.get(deal.dealId);
    const assignees =
      deal.assigneeNames?.trim()
      || deal.assignees.map((rep) => rep.sourceName || rep.employeeId).filter(Boolean).join(', ')
      || deal.assigneeIds;
    return {
      dealId: deal.dealId,
      bookingId: deal.bookingId,
      showId: deal.showId,
      showName: deal.showName,
      status: deal.confirmedStatus,
      salePrice: deal.salePrice,
      saleCents,
      collectedCents: finance ? finance.amountCollectedCents : null,
      assignees,
      bucket: deal.confirmedStatus === 'paid_in_full' ? 'paid' : 'unpaid_written',
    };
  });
  const paid = rows.filter((row) => row.bucket === 'paid');
  const unpaidWritten = rows.filter((row) => row.bucket === 'unpaid_written');
  let paidCollected = 0;
  let paidCollectedEntered = 0;
  for (const row of paid) {
    if (row.collectedCents === null) continue;
    paidCollected += row.collectedCents;
    paidCollectedEntered += 1;
  }
  return {
    paid,
    unpaidWritten,
    paidCount: paid.length,
    unpaidCount: unpaidWritten.length,
    paidSaleCents: paid.reduce((sum, row) => sum + row.saleCents, 0),
    unpaidSaleCents: unpaidWritten.reduce((sum, row) => sum + row.saleCents, 0),
    paidCollectedCents: paidCollectedEntered > 0 ? paidCollected : null,
  };
}

export type RepProfitabilityRow = {
  repName: string;
  /** Office-entered collected attributed to the rep; null when unavailable. */
  collectedCents: number | null;
  allocatedShowExpenseCents: number | null;
  allocatedSharedCents: number;
  derivedFeeCents: number | null;
  confirmedCostCents: number | null;
  confirmedNetCents: number | null;
  marginBps: number | null;
  score: number | null;
};

/**
 * Allocate show/shared/derived pools across every listed rep (including zero-revenue)
 * so each pool reconciles exactly to its original total. Collected must be office-entered.
 */
export function buildRepProfitability(input: {
  reps: readonly { name: string; collectedCents: number | null }[];
  showExpenseCents: number | null;
  sharedProjectCents: number;
  derivedFeeCents: number | null;
}): RepProfitabilityRow[] {
  const active = input.reps.filter((rep) => rep.name.trim() !== '');
  const count = active.length;
  const showShares =
    input.showExpenseCents === null || count === 0
      ? null
      : allocateProjectExpenseCents(input.showExpenseCents, count);
  const sharedShares = count === 0 ? [] : allocateProjectExpenseCents(input.sharedProjectCents, count);
  const derivedShares =
    input.derivedFeeCents === null || count === 0
      ? null
      : allocateProjectExpenseCents(input.derivedFeeCents, count);
  if (showShares && !allocationReconciles(input.showExpenseCents as number, showShares)) {
    throw new Error('rep show expense allocation does not reconcile');
  }
  // With zero reps, shared costs stay unallocated rather than failing reconcile on [].
  if (count > 0 && !allocationReconciles(input.sharedProjectCents, sharedShares)) {
    throw new Error('rep shared expense allocation does not reconcile');
  }
  if (derivedShares && input.derivedFeeCents !== null && !allocationReconciles(input.derivedFeeCents, derivedShares)) {
    throw new Error('rep derived fee allocation does not reconcile');
  }

  return active.map((rep, index) => {
    const shareShow = showShares ? (showShares[index] ?? 0) : null;
    const shareShared = sharedShares[index] ?? 0;
    const shareDerived = derivedShares ? (derivedShares[index] ?? 0) : null;
    const confirmedCostCents = shareShow === null ? null : shareShow + shareShared;
    const confirmedNetCents =
      rep.collectedCents === null || confirmedCostCents === null
        ? null
        : rep.collectedCents - confirmedCostCents;
    const margin =
      confirmedNetCents === null || rep.collectedCents === null
        ? null
        : marginBps(confirmedNetCents, rep.collectedCents);
    return {
      repName: rep.name,
      collectedCents: rep.collectedCents,
      allocatedShowExpenseCents: shareShow,
      allocatedSharedCents: shareShared,
      derivedFeeCents: shareDerived,
      confirmedCostCents,
      confirmedNetCents,
      marginBps: margin,
      score: margin === null ? null : Math.min(100, Math.max(1, Math.round(margin / 100))),
    };
  }).sort((left, right) => (right.marginBps ?? -99999) - (left.marginBps ?? -99999));
}

export function formatMoneyCents(cents: number | null): string {
  if (cents === null) return FINANCIAL_UNAVAILABLE;
  const negative = cents < 0;
  const absolute = Math.abs(cents);
  const formatted = Number(formatCents(absolute)).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
  });
  return negative ? `-${formatted}` : formatted;
}

export function formatMarginBps(bps: number | null): string {
  if (bps === null) return FINANCIAL_UNAVAILABLE;
  return `${(bps / 100).toFixed(1)}%`;
}

export function expenseCategoryLabels(): readonly (readonly [ShowExpenseCategory, string])[] {
  return SHOW_EXPENSE_CATEGORIES;
}
