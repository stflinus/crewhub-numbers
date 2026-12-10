/**
 * Velocity-parity reporting helpers built on CrewHub confirmed rules.
 *
 * - Call-center financials group by manifest Team (not Velocity C1/C6 client numbers).
 * - No-contract project tours are attended rows without a valid written sale.
 * - Person tour histories cover salesman / presenter / director from snapshot records.
 * - Seminar expense itemization rolls category totals + linked project expense shares +
 *   associated reimbursement lines (reimbursements stay outside show/project nets).
 * - Project seminar auto-select uses civil-date overlap with seminar start/end.
 *
 * Speculative Velocity rates (merchant, loan, presentation cost, Serenity $500 deed,
 * director tiers) are not added here.
 */

import {
  civilDateFromInstant,
  dateRangeIsActive,
  dayInDateRange,
  periodOverlapsDateRange,
  type DateRangeFilter,
} from './date-range.ts';
import type { OfficeFinanceRow } from './deal-office-finance.ts';
import type { DealRow, DealStatus } from './parse-deals.ts';
import type { ExpenseSubmission } from './parse-expenses.ts';
import {
  allocateProjectExpenseCents,
  type SalesProject,
  type SalesSeminar,
} from './parse-projects.ts';
import {
  SHOW_EXPENSE_CATEGORIES,
  moneyCents,
  type ShowProfitLoss,
} from './parse-profit-loss.ts';
import {
  callCenterTeamName,
  isRepName,
  readSalesmanTokens,
  salePriceCents,
  type ShowTaggedRecord,
} from './show-report.ts';
import { FINANCIAL_UNAVAILABLE, formatMoneyCents } from './financial-report.ts';

const ATTENDED = new Set(['YES', 'POP', 'NQ']);

export type PersonReportRole = 'salesman' | 'presenter' | 'director';

export type TourHistoryRow = {
  bookingId: string;
  showName: string;
  showStart: string | null;
  showCode: string;
  salesman: string;
  presenterDirector: string;
  callCenterTeam: string;
  saleCents: number | null;
  written: boolean;
  officeStatus: DealStatus | null;
  collectedCents: number | null;
  reason: string;
};

export type PersonTourReport = {
  role: PersonReportRole;
  person: string;
  people: string[];
  tours: TourHistoryRow[];
  attendedCount: number;
  yesCount: number;
  popCount: number;
  nqCount: number;
  writtenCount: number;
  paidCount: number;
  unpaidWrittenCount: number;
  writtenSaleCents: number;
  paidSaleCents: number;
  collectedCents: number | null;
};

export type CallCenterFinancialTeam = {
  team: string;
  attendedCount: number;
  writtenCount: number;
  paidCount: number;
  unpaidWrittenCount: number;
  noContractCount: number;
  writtenSaleCents: number;
  paidSaleCents: number;
  unpaidSaleCents: number;
  collectedCents: number | null;
  closeRateBps: number | null;
  unpaidWrittenPctBps: number | null;
  tours: TourHistoryRow[];
};

export type CallCenterFinancialReport = {
  teams: CallCenterFinancialTeam[];
  selected: CallCenterFinancialTeam | null;
};

export type ProjectNoContractTour = {
  bookingId: string;
  showId: string | null;
  showName: string;
  showStart: string | null;
  showCode: string;
  salesman: string;
  presenterDirector: string;
  callCenterTeam: string;
  reason: string;
};

export type ProjectTourBuckets = {
  noContract: ProjectNoContractTour[];
  noContractCount: number;
  attendedCount: number;
};

export type SeminarExpenseItem = {
  source: 'show_category' | 'project_expense' | 'reimbursement';
  label: string;
  detail: string;
  category: string;
  amountCents: number | null;
  /** True when the amount feeds show/project net; reimbursements stay false. */
  inNet: boolean;
};

export type SeminarExpenseItemization = {
  showId: string;
  showName: string;
  items: SeminarExpenseItem[];
  categoryTotalCents: number | null;
  projectShareCents: number;
  reimbursementCents: number;
};

/** Seminars whose civil date span overlaps the inclusive filter range. */
export function seminarsOverlappingDateRange(
  seminars: readonly SalesSeminar[],
  range: DateRangeFilter,
): SalesSeminar[] {
  if (!dateRangeIsActive(range)) return [];
  return seminars.filter((seminar) => {
    const start = civilDateFromInstant(seminar.startsAt);
    const end = civilDateFromInstant(seminar.endsAt) ?? start;
    return periodOverlapsDateRange(start, end, range);
  });
}

export function seminarIdsOverlappingDateRange(
  seminars: readonly SalesSeminar[],
  range: DateRangeFilter,
): string[] {
  return seminarsOverlappingDateRange(seminars, range).map((seminar) => seminar.id);
}

function directorName(record: ShowTaggedRecord): string {
  const raw = typeof record.director === 'string' ? record.director.trim() : '';
  return raw;
}

function bookingKey(record: ShowTaggedRecord): string {
  return `${record.spreadsheetId ?? ''}:${record.sheetId ?? ''}:${record.bookingId}`;
}

function dealKey(deal: DealRow): string {
  return deal.bookingId === '' ? `deal:${deal.dealId}` : `booking:${deal.bookingId}`;
}

function financeForDeal(
  deal: DealRow | undefined,
  financeByDealId: ReadonlyMap<string, OfficeFinanceRow>,
): number | null {
  if (!deal) return null;
  const row = financeByDealId.get(deal.dealId);
  return row ? row.amountCollectedCents : null;
}

function matchesPerson(record: ShowTaggedRecord, role: PersonReportRole, person: string): boolean {
  const needle = person.trim();
  if (needle === '') return false;
  if (role === 'presenter' || role === 'director') {
    return directorName(record) === needle;
  }
  const tokens = readSalesmanTokens(record.salesman).tokens;
  return tokens.some((token) => isRepName(token) && token.trim() === needle);
}

function toHistoryRow(
  record: ShowTaggedRecord,
  deal: DealRow | undefined,
  collectedCents: number | null,
): TourHistoryRow {
  const saleCents = salePriceCents(record.salePrice);
  return {
    bookingId: record.bookingId,
    showName: record.showName ?? '',
    showStart: typeof record.showStart === 'string' ? record.showStart : null,
    showCode: record.showCode,
    salesman: record.salesman,
    presenterDirector: directorName(record),
    callCenterTeam: callCenterTeamName(record.team),
    saleCents,
    written: saleCents !== null,
    officeStatus: deal?.confirmedStatus ?? null,
    collectedCents,
    reason: record.popNqReason?.trim() || '',
  };
}

/** Roster names for a role from attended snapshot rows. */
export function personReportRoster(
  records: readonly ShowTaggedRecord[],
  role: PersonReportRole,
): string[] {
  const names = new Set<string>();
  for (const record of records) {
    if (!ATTENDED.has(record.showCode)) continue;
    if (role === 'presenter' || role === 'director') {
      const name = directorName(record);
      if (name) names.add(name);
      continue;
    }
    for (const token of readSalesmanTokens(record.salesman).tokens) {
      if (isRepName(token)) names.add(token.trim());
    }
  }
  return [...names].sort((left, right) => left.localeCompare(right));
}

export function buildPersonTourReport(input: {
  records: readonly ShowTaggedRecord[];
  role: PersonReportRole;
  person: string;
  deals?: readonly DealRow[];
  financeByDealId?: ReadonlyMap<string, OfficeFinanceRow>;
  dateRange?: DateRangeFilter | null;
}): PersonTourReport {
  const deals = input.deals ?? [];
  const financeByDealId = input.financeByDealId ?? new Map();
  const byBooking = new Map<string, DealRow>();
  for (const deal of deals) {
    if (deal.bookingId !== '') byBooking.set(deal.bookingId, deal);
  }
  const people = personReportRoster(input.records, input.role);
  const tours: TourHistoryRow[] = [];
  for (const record of input.records) {
    if (!ATTENDED.has(record.showCode)) continue;
    if (input.dateRange && dateRangeIsActive(input.dateRange)
      && !dayInDateRange(record.showStart ?? null, input.dateRange)) {
      continue;
    }
    if (!matchesPerson(record, input.role, input.person)) continue;
    const deal = record.bookingId ? byBooking.get(record.bookingId) : undefined;
    tours.push(toHistoryRow(record, deal, financeForDeal(deal, financeByDealId)));
  }
  tours.sort((left, right) =>
    (left.showStart ?? '').localeCompare(right.showStart ?? '')
    || left.bookingId.localeCompare(right.bookingId),
  );

  let writtenSaleCents = 0;
  let paidSaleCents = 0;
  let collected = 0;
  let collectedEntered = 0;
  let writtenCount = 0;
  let paidCount = 0;
  let unpaidWrittenCount = 0;
  let yesCount = 0;
  let popCount = 0;
  let nqCount = 0;
  for (const tour of tours) {
    if (tour.showCode === 'YES') yesCount += 1;
    if (tour.showCode === 'POP') popCount += 1;
    if (tour.showCode === 'NQ') nqCount += 1;
    if (!tour.written || tour.saleCents === null) continue;
    writtenCount += 1;
    writtenSaleCents += tour.saleCents;
    if (tour.officeStatus === 'paid_in_full') {
      paidCount += 1;
      paidSaleCents += tour.saleCents;
      if (tour.collectedCents !== null) {
        collected += tour.collectedCents;
        collectedEntered += 1;
      }
    } else {
      unpaidWrittenCount += 1;
    }
  }

  return {
    role: input.role,
    person: input.person,
    people,
    tours,
    attendedCount: tours.length,
    yesCount,
    popCount,
    nqCount,
    writtenCount,
    paidCount,
    unpaidWrittenCount,
    writtenSaleCents,
    paidSaleCents,
    collectedCents: collectedEntered > 0 ? collected : null,
  };
}

function emptyTeam(team: string): CallCenterFinancialTeam {
  return {
    team,
    attendedCount: 0,
    writtenCount: 0,
    paidCount: 0,
    unpaidWrittenCount: 0,
    noContractCount: 0,
    writtenSaleCents: 0,
    paidSaleCents: 0,
    unpaidSaleCents: 0,
    collectedCents: null,
    closeRateBps: null,
    unpaidWrittenPctBps: null,
    tours: [],
  };
}

function finalizeTeam(team: CallCenterFinancialTeam): CallCenterFinancialTeam {
  let collected = 0;
  let collectedEntered = 0;
  for (const tour of team.tours) {
    if (tour.collectedCents === null) continue;
    collected += tour.collectedCents;
    collectedEntered += 1;
  }
  return {
    ...team,
    collectedCents: collectedEntered > 0 ? collected : null,
    closeRateBps: team.attendedCount > 0
      ? Math.round((team.paidCount * 10000) / team.attendedCount)
      : null,
    unpaidWrittenPctBps: team.writtenCount > 0
      ? Math.round((team.unpaidWrittenCount * 10000) / team.writtenCount)
      : null,
  };
}

/**
 * Financial call-center view by manifest Team cell.
 * Close rate = Paid in Full ÷ attended. Written uses valid sale prices.
 */
export function buildCallCenterFinancialReport(input: {
  records: readonly ShowTaggedRecord[];
  deals?: readonly DealRow[];
  financeByDealId?: ReadonlyMap<string, OfficeFinanceRow>;
  team?: string | null;
  dateRange?: DateRangeFilter | null;
}): CallCenterFinancialReport {
  const deals = input.deals ?? [];
  const financeByDealId = input.financeByDealId ?? new Map();
  const byBooking = new Map<string, DealRow>();
  for (const deal of deals) {
    if (deal.bookingId !== '') byBooking.set(deal.bookingId, deal);
  }
  const teams = new Map<string, CallCenterFinancialTeam>();
  for (const record of input.records) {
    if (!ATTENDED.has(record.showCode)) continue;
    if (input.dateRange && dateRangeIsActive(input.dateRange)
      && !dayInDateRange(record.showStart ?? null, input.dateRange)) {
      continue;
    }
    const team = callCenterTeamName(record.team);
    if (input.team != null && team !== input.team) continue;
    const bucket = teams.get(team) ?? emptyTeam(team);
    const deal = record.bookingId ? byBooking.get(record.bookingId) : undefined;
    const row = toHistoryRow(record, deal, financeForDeal(deal, financeByDealId));
    bucket.attendedCount += 1;
    bucket.tours.push(row);
    if (row.written && row.saleCents !== null) {
      bucket.writtenCount += 1;
      bucket.writtenSaleCents += row.saleCents;
      if (row.officeStatus === 'paid_in_full') {
        bucket.paidCount += 1;
        bucket.paidSaleCents += row.saleCents;
      } else {
        bucket.unpaidWrittenCount += 1;
        bucket.unpaidSaleCents += row.saleCents;
      }
    } else {
      bucket.noContractCount += 1;
    }
    teams.set(team, bucket);
  }
  const list = [...teams.values()]
    .map(finalizeTeam)
    .sort((left, right) => left.team.localeCompare(right.team));
  const selected = input.team
    ? list.find((team) => team.team === input.team) ?? emptyTeam(input.team)
    : list.length === 1
      ? list[0]!
      : finalizeTeam(list.reduce((acc, team) => {
        acc.attendedCount += team.attendedCount;
        acc.writtenCount += team.writtenCount;
        acc.paidCount += team.paidCount;
        acc.unpaidWrittenCount += team.unpaidWrittenCount;
        acc.noContractCount += team.noContractCount;
        acc.writtenSaleCents += team.writtenSaleCents;
        acc.paidSaleCents += team.paidSaleCents;
        acc.unpaidSaleCents += team.unpaidSaleCents;
        acc.tours.push(...team.tours);
        return acc;
      }, emptyTeam('All call-center teams')));
  return { teams: list, selected };
}

/**
 * Attended tours in project shows that did not become written deals (blank/invalid sale).
 * Written paid/unpaid buckets stay on buildProjectDealReport.
 */
export function buildProjectNoContractTours(input: {
  project: SalesProject;
  records: readonly ShowTaggedRecord[];
  dateRange?: DateRangeFilter | null;
}): ProjectTourBuckets {
  const showKeys = new Set<string>();
  const showIdByKey = new Map<string, string>();
  for (const show of input.project.shows) {
    if (!show.spreadsheetId || show.sheetId === null) continue;
    const key = `${show.spreadsheetId}:${show.sheetId}`;
    showKeys.add(key);
    showIdByKey.set(key, show.id);
  }
  const noContract: ProjectNoContractTour[] = [];
  let attendedCount = 0;
  for (const record of input.records) {
    if (!ATTENDED.has(record.showCode)) continue;
    const key = `${record.spreadsheetId ?? ''}:${record.sheetId ?? ''}`;
    if (!showKeys.has(key)) continue;
    if (input.dateRange && dateRangeIsActive(input.dateRange)
      && !dayInDateRange(record.showStart ?? null, input.dateRange)) {
      continue;
    }
    attendedCount += 1;
    if (salePriceCents(record.salePrice) !== null) continue;
    noContract.push({
      bookingId: record.bookingId,
      showId: showIdByKey.get(key) ?? null,
      showName: record.showName ?? '',
      showStart: typeof record.showStart === 'string' ? record.showStart : null,
      showCode: record.showCode,
      salesman: record.salesman,
      presenterDirector: directorName(record),
      callCenterTeam: callCenterTeamName(record.team),
      reason: record.popNqReason?.trim() || '',
    });
  }
  noContract.sort((left, right) =>
    (left.showStart ?? '').localeCompare(right.showStart ?? '')
    || left.bookingId.localeCompare(right.bookingId),
  );
  return { noContract, noContractCount: noContract.length, attendedCount };
}

/** Even split of a reimbursement amount across project show ids (display / association helper). */
export function splitReimbursementAcrossShows(
  amountCents: number,
  showIds: readonly string[],
): { showId: string; amountCents: number }[] {
  if (showIds.length === 0) return [];
  const shares = allocateProjectExpenseCents(amountCents, showIds.length);
  return showIds.map((showId, index) => ({ showId, amountCents: shares[index]! }));
}

/**
 * Location field association for expense drafts:
 * exact show name → seminar; otherwise free-text project/location label.
 */
export function expenseAssociationLocation(input: {
  showName?: string | null;
  projectName?: string | null;
}): string {
  const show = input.showName?.trim() ?? '';
  const project = input.projectName?.trim() ?? '';
  if (show && project) {
    throw new Error('Choose a seminar or a project, not both.');
  }
  return show || project;
}

export function buildSeminarExpenseItemization(input: {
  show: ShowProfitLoss;
  projects?: readonly SalesProject[];
  expenseSubmissions?: readonly ExpenseSubmission[];
}): SeminarExpenseItemization {
  const items: SeminarExpenseItem[] = [];
  let categoryTotal = 0;
  let categoryComplete = true;
  for (const [category, label] of SHOW_EXPENSE_CATEGORIES) {
    const amount = input.show.expenses[category];
    if (amount === null) {
      categoryComplete = false;
      items.push({
        source: 'show_category',
        label,
        detail: 'Not entered',
        category,
        amountCents: null,
        inNet: true,
      });
      continue;
    }
    const cents = moneyCents(amount);
    categoryTotal += cents;
    items.push({
      source: 'show_category',
      label,
      detail: 'Show expense category',
      category,
      amountCents: cents,
      inNet: true,
    });
  }

  let projectShareCents = 0;
  for (const project of input.projects ?? []) {
    if (!project.showIds.includes(input.show.showId)) continue;
    const count = project.showIds.length;
    for (const expense of project.expenses) {
      const total = moneyCents(expense.amount);
      const shares = allocateProjectExpenseCents(total, count);
      const index = project.showIds.indexOf(input.show.showId);
      const share = shares[index] ?? 0;
      projectShareCents += share;
      items.push({
        source: 'project_expense',
        label: expense.description,
        detail: `${project.name} · ${expense.category} (shared)`,
        category: expense.category,
        amountCents: share,
        inNet: true,
      });
    }
  }

  let reimbursementCents = 0;
  for (const submission of input.expenseSubmissions ?? []) {
    if (submission.status !== 'final_approved' && !submission.payment) continue;
    for (const line of submission.lines) {
      if (line.showId !== input.show.showId) continue;
      if (line.payer !== 'personal') continue;
      const cents = moneyCents(line.amount);
      reimbursementCents += cents;
      items.push({
        source: 'reimbursement',
        label: line.item,
        detail: line.details,
        category: 'reimbursement',
        amountCents: cents,
        inNet: false,
      });
    }
  }

  return {
    showId: input.show.showId,
    showName: input.show.showName,
    items,
    categoryTotalCents: categoryComplete ? categoryTotal : null,
    projectShareCents,
    reimbursementCents,
  };
}

export function formatParityRateBps(bps: number | null): string {
  if (bps === null) return FINANCIAL_UNAVAILABLE;
  return `${(bps / 100).toFixed(2)}%`;
}

export function formatParityMoney(cents: number | null): string {
  return formatMoneyCents(cents);
}

/** Stable identity helpers exported for tests. */
export const parityTestHooks = {
  bookingKey,
  dealKey,
  ATTENDED,
};
