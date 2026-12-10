import type { TabCoverage } from '../supabase/functions/_shared/manifest-source.ts';
import type { ManifestRecord } from '../supabase/functions/_shared/parse-manifest-sheet.ts';
import { commissionPaymentTiming, commissionWeek } from './commission-cutoff.ts';
import { dateRangeIsActive, dayInDateRange, type DateRangeFilter } from './date-range.ts';

export type Rational = { n: number; d: number };

export type MetricGroup = {
  tours: Rational;
  yesTours: Rational;
  popTours: Rational;
  nqTours: Rational;
  deals: Rational;
  yesDeals: Rational;
  popDeals: Rational;
  nqDeals: Rational;
  sales: Rational;
  paidDeals: Rational;
  paidSales: Rational;
  lateDeals: Rational;
  lateSales: Rational;
  untimedPaidDeals: Rational;
  untimedPaidSales: Rational;
  canceledDeals: Rational;
  canceledSales: Rational;
};

export type UnavailableMetric = {
  name: string;
  needs: string;
};

export const unavailableReportMetrics: readonly UnavailableMetric[] = [
  {
    name: 'Amount collected',
    needs: 'Office-entered money collected on the deal. Provisional until Base44 collection is verified.',
  },
  {
    name: 'Deed, loan, and PAC',
    needs: 'Office-entered paid-off and mortgaged deed counts. PAC is calculated from those deeds.',
  },
  {
    name: 'Payment method',
    needs: 'Office-entered payment method on the deal. Provisional until Base44 is verified.',
  },
];

export type ConfirmedRoadTeam = {
  sourceName: string;
  teamId: string;
  teamName: string;
};

export type ReportException = {
  sourceRow: number;
  bookingId: string;
  reason: string;
  salesCents: number;
  sheetId?: number;
};

export type ReportExceptionGroup = {
  summary: string;
  count: number;
  salesCents: number;
  samples: ReportException[];
};

export type ShowTaggedRecord = ManifestRecord & {
  spreadsheetId?: string;
  sheetId?: number;
  showName?: string;
  showStart?: string | null;
  showEnd?: string | null;
  eventDate?: string | null;
};

export type ShowSelection = 'combined' | 'ytd' | number;

export type ShowHeaderAssignment = {
  spreadsheetId: string;
  sheetId: number;
  presenterName: string | null;
  directorName: string | null;
  headerNote: string | null;
  headerInspected: boolean;
};

export const CONFIRMED_PAID_NOTE =
  'Confirmed paid sales are the full sale price of each Paid in Full contract, counted once. Written sales stay separate. Late payments and payments with no confirmation time are already included in confirmed paid sales and are not a second total. They are not assigned to another commission period. A paid contract stays on its original seminar.';

export type ReportPayment = {
  spreadsheetId: string;
  sheetId: number;
  bookingId: string;
  status: 'paid_in_full' | 'canceled';
  saleCents: number;
  paidAt: string | null;
};

export type MissingShow = {
  tab: string;
  sheetId: number;
  reason: string;
};

export type RepCredit = MetricGroup & { name: string };

export type ShowReport = {
  reconciliation: {
    tours: number;
    deals: number;
    salesCents: number;
    yesTours: number;
    popTours: number;
    nqTours: number;
    allocatedSalesCents: number;
    unallocatedSalesCents: number;
    paidDeals: number;
    paidSalesCents: number;
    lateDeals: number;
    lateSalesCents: number;
    untimedPaidDeals: number;
    untimedPaidSalesCents: number;
    canceledDeals: number;
    canceledSalesCents: number;
  };
  officeStatus: 'ready' | 'unavailable';
  selected: MetricGroup;
  reps: RepCredit[];
  repNames: string[];
  teams: ConfirmedRoadTeam[];
  exceptions: ReportException[];
  includedShows: string[];
};

const integer: Rational = { n: 0, d: 1 };

function gcd(left: number, right: number): number {
  let a = Math.abs(left);
  let b = Math.abs(right);
  while (b !== 0) {
    const next = a % b;
    a = b;
    b = next;
  }
  return a || 1;
}

export function reduceRational(numerator: number, denominator: number): Rational {
  const divisor = gcd(numerator, denominator);
  const sign = denominator < 0 ? -1 : 1;
  return { n: (sign * numerator) / divisor, d: (sign * denominator) / divisor };
}

export function addRational(left: Rational, right: Rational): Rational {
  return reduceRational(left.n * right.d + right.n * left.d, left.d * right.d);
}

export function salePriceCents(source: string): number | null {
  const trimmed = source.trim();
  if (!/^\$?([0-9]{1,3}(,[0-9]{3})+|[0-9]+)(\.[0-9]{1,2})?$/.test(trimmed)) {
    return null;
  }
  const normalized = trimmed.replace(/^\$/, '').replace(/,/g, '');
  const [whole, fraction = ''] = normalized.split('.');
  const cents = Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents) || cents <= 0) {
    return null;
  }
  return cents;
}

type TokenRead = {
  tokens: string[];
  problem: 'blank' | 'empty' | 'duplicate' | 'more-than-four' | null;
};

function titleCaseRep(token: string): string {
  return token
    .split(' ')
    .map((word) => {
      const lower = word.toLocaleLowerCase('en-US');
      return lower.charAt(0).toLocaleUpperCase('en-US') + lower.slice(1);
    })
    .join(' ');
}

/** One salesman token from column Y. A single letter stays uppercase. Taylor W stays one name. */
export function normalizeSalesmanToken(token: string): string {
  const trimmed = token.trim().replace(/\s+/g, ' ');
  if (/^[\p{L}]$/u.test(trimmed)) {
    return trimmed.toLocaleUpperCase('en-US');
  }
  const titled = titleCaseRep(trimmed);
  if (isRepName(trimmed) || isRepName(titled)) {
    return titled;
  }
  return trimmed;
}

const FAIRFAX_LETTER_PREVIEW: Readonly<Record<string, string>> = {
  C: 'Collin',
  W: 'Will',
  K: 'Kyle',
};

function fairfaxNovember11Show(record: ShowTaggedRecord): boolean {
  const label = `${record.location} ${record.showName ?? ''}`;
  if (!label.includes('Fairfax, Virginia')) {
    return false;
  }
  if (record.eventDate) {
    return record.eventDate === '2026-11-11' || record.eventDate === '2026-11-12';
  }
  const start = record.showStart ?? '';
  const end = record.showEnd ?? '';
  return start !== '' && end !== '' && start >= '2026-11-11' && end <= '2026-11-12';
}

/** Reporting preview only. It does not create an employee assignment or a commission payment. */
export function provisionalFairfaxPreview(record: ShowTaggedRecord, parsed: TokenRead): TokenRead & { provisional: boolean } {
  if (!fairfaxNovember11Show(record) || parsed.problem !== null) {
    return { ...parsed, provisional: false };
  }
  let mapped = false;
  const tokens = parsed.tokens.map((token) => {
    const name = FAIRFAX_LETTER_PREVIEW[token];
    if (!name) {
      return token;
    }
    mapped = true;
    return name;
  });
  if (!mapped) {
    return { tokens, problem: null, provisional: false };
  }
  const seen = new Set<string>();
  for (const token of tokens) {
    const key = token.toLocaleLowerCase('en-US');
    if (seen.has(key)) {
      return { tokens, problem: 'duplicate', provisional: false };
    }
    seen.add(key);
  }
  return { tokens, problem: null, provisional: true };
}

/** Split salesman text on /, \, &, commas, and "and". Spaces alone keep Taylor W as one name. */
export function splitSalesmanParts(source: string): string[] {
  return source.split(/[/\\&,]|\s+and\s+/i).map((part) => part.trim());
}

export function readSalesmanTokens(source: string): TokenRead {
  if (source.trim() === '') {
    return { tokens: [], problem: 'blank' };
  }
  const parts = splitSalesmanParts(source);
  if (parts.some((token) => token === '')) {
    return { tokens: parts.filter((token) => token !== '').map((token) => normalizeSalesmanToken(token)), problem: 'empty' };
  }
  const tokens = parts.map((token) => normalizeSalesmanToken(token));
  const seen = new Set<string>();
  for (const token of tokens) {
    const key = token.toLocaleLowerCase('en-US');
    if (seen.has(key)) {
      return { tokens, problem: 'duplicate' };
    }
    seen.add(key);
  }
  if (tokens.length > 4) {
    return { tokens, problem: 'more-than-four' };
  }
  return { tokens, problem: null };
}

/** Collapse repetitive row-level warnings into countable groups for the Reports UI. */
export function groupReportExceptions(exceptions: readonly ReportException[]): ReportExceptionGroup[] {
  const groups = new Map<string, ReportExceptionGroup>();
  for (const exception of exceptions) {
    const summary = exceptionSummary(exception.reason);
    const existing = groups.get(summary);
    if (existing) {
      existing.count += 1;
      existing.salesCents += exception.salesCents;
      if (existing.samples.length < 5) {
        existing.samples.push(exception);
      }
      continue;
    }
    groups.set(summary, {
      summary,
      count: 1,
      salesCents: exception.salesCents,
      samples: [exception],
    });
  }
  return [...groups.values()].sort((left, right) => right.count - left.count || left.summary.localeCompare(right.summary));
}

function exceptionSummary(reason: string): string {
  if (reason.includes('Presenter is not a column on the Master tab')) {
    return 'Presenter is not a column on the Master tab.';
  }
  if (reason.includes('Director is not one name for this location')) {
    return 'Director is not one name for a location (column C).';
  }
  if (reason.includes('Director is blank')) {
    return 'Director is blank for a location (column C).';
  }
  if (reason.includes('No participating rep')) {
    return 'No participating rep. Rows stay in the show total.';
  }
  if (reason.includes('empty name')) {
    return 'A salesman separator produced an empty name. Sales stay in the show total.';
  }
  if (reason.includes('repeated in the cell')) {
    return 'A salesman name is repeated in the cell. Sales stay in the show total.';
  }
  if (reason.includes('More than four salesman names')) {
    return 'More than four salesman names. Sales stay in the show total.';
  }
  if (reason.includes('unresolved split')) {
    return 'Letter-only salesman splits are unresolved. Sales stay in the show total.';
  }
  if (reason.includes('not a rep name') || reason.includes('are not rep names')) {
    return 'Salesman text is not a rep name. Shares stay in the show total.';
  }
  if (reason.includes('sale amount is not a positive amount') || reason.includes('sale amount is missing or not a positive amount')) {
    return 'Sale amount is present but not a positive amount. Rows stay out of written deals.';
  }
  if (reason.includes('Team lead')) {
    return 'Team lead is missing or ambiguous. Blank salesman rows stay in the show total.';
  }
  if (reason.includes('outside the mapped') || reason.includes('outside columns')) {
    return 'A value outside the mapped booking columns was read.';
  }
  if (reason.includes('not confirmed to cover the whole tab')) {
    return 'Tab coverage is incomplete for one or more shows.';
  }
  if (reason.includes('has no show date')) {
    return 'One or more loaded shows have no show date and stay out of YTD.';
  }
  if (reason.includes('is not in this read')) {
    return 'One or more verified shows are missing from this read.';
  }
  if (reason.includes('Paid in Full contract is not an attended tour')) {
    return 'Paid in Full contracts without an attended tour row were not added to confirmed paid sales.';
  }
  if (reason.includes('payment confirmation was returned')) {
    return 'Conflicting payment confirmations were not counted.';
  }
  if (reason.includes('confirmed paid sale price differs') || reason.includes('office sale price differs')) {
    return 'Office sale price differs from the written sale price. Amounts stay separate.';
  }
  if (reason.includes('Fairfax, Virginia')) {
    return reason;
  }
  if (reason.includes('Presenter and director were not in this saved report')) {
    return 'Presenter and director were not in this saved report.';
  }
  return reason;
}

const NOTE_WORDS = new Set([
  'a',
  'an',
  'and',
  'been',
  'he',
  'her',
  'him',
  'his',
  'i',
  'lied',
  'me',
  'my',
  'no',
  'not',
  'note',
  'notes',
  'or',
  'said',
  'says',
  'she',
  'that',
  'the',
  'their',
  'them',
  'they',
  'to',
  'was',
  'we',
  'were',
  'you',
]);

/** A salesman token that can be offered as a rep. Notes and sentences are not names. */
export function isRepName(token: string): boolean {
  const trimmed = token.trim();
  if (/^[\p{L}]$/u.test(trimmed)) {
    return false;
  }
  if (!/^[\p{L}]+(?:['’-][\p{L}]+)*(?: [\p{L}]+(?:['’-][\p{L}]+)*){0,2}$/u.test(trimmed)) {
    return false;
  }
  return trimmed.split(' ').every((word) => !NOTE_WORDS.has(word.toLocaleLowerCase('en-US')));
}

export function repNameKey(token: string): string {
  return token.trim().toLocaleLowerCase('en-US');
}

function repKey(token: string): string {
  return repNameKey(token);
}

function simpleTitleCase(token: string): boolean {
  return token.split(' ').every((word) => {
    const lower = word.toLocaleLowerCase('en-US');
    return word === lower.charAt(0).toLocaleUpperCase('en-US') + lower.slice(1);
  });
}

function lettersAndSpaces(token: string): boolean {
  return /^[\p{L}]+(?: [\p{L}]+)*$/u.test(token);
}

/** Display spelling for one cleaned rep. Prefers an observed title-case form. */
export function repDisplayName(spellings: readonly string[]): string {
  const known = spellings.map((token) => token.trim()).filter((token) => token !== '');
  const titled = known.filter(simpleTitleCase).sort((left, right) => left.localeCompare(right));
  if (titled[0]) {
    return titled[0];
  }
  const sample = [...known].sort((left, right) => left.localeCompare(right))[0] ?? '';
  return lettersAndSpaces(sample) ? titleCaseRep(sample) : sample;
}

function emptyGroup(): MetricGroup {
  return {
    tours: integer,
    yesTours: integer,
    popTours: integer,
    nqTours: integer,
    deals: integer,
    yesDeals: integer,
    popDeals: integer,
    nqDeals: integer,
    sales: integer,
    paidDeals: integer,
    paidSales: integer,
    lateDeals: integer,
    lateSales: integer,
    untimedPaidDeals: integer,
    untimedPaidSales: integer,
    canceledDeals: integer,
    canceledSales: integer,
  };
}

type PaidCredit = {
  paidDeals: Rational;
  paidSales: Rational;
  lateDeals: Rational;
  lateSales: Rational;
  untimedPaidDeals: Rational;
  untimedPaidSales: Rational;
  canceledDeals: Rational;
  canceledSales: Rational;
};

const noPaid: PaidCredit = {
  paidDeals: integer,
  paidSales: integer,
  lateDeals: integer,
  lateSales: integer,
  untimedPaidDeals: integer,
  untimedPaidSales: integer,
  canceledDeals: integer,
  canceledSales: integer,
};

function addMetric(
  group: MetricGroup,
  showCode: 'YES' | 'POP' | 'NQ',
  tours: Rational,
  deals: Rational,
  sales: Rational,
  paid: PaidCredit = noPaid,
): MetricGroup {
  const next: MetricGroup = {
    tours: addRational(group.tours, tours),
    yesTours: group.yesTours,
    popTours: group.popTours,
    nqTours: group.nqTours,
    deals: addRational(group.deals, deals),
    yesDeals: group.yesDeals,
    popDeals: group.popDeals,
    nqDeals: group.nqDeals,
    sales: addRational(group.sales, sales),
    paidDeals: addRational(group.paidDeals, paid.paidDeals),
    paidSales: addRational(group.paidSales, paid.paidSales),
    lateDeals: addRational(group.lateDeals, paid.lateDeals),
    lateSales: addRational(group.lateSales, paid.lateSales),
    untimedPaidDeals: addRational(group.untimedPaidDeals, paid.untimedPaidDeals),
    untimedPaidSales: addRational(group.untimedPaidSales, paid.untimedPaidSales),
    canceledDeals: addRational(group.canceledDeals, paid.canceledDeals),
    canceledSales: addRational(group.canceledSales, paid.canceledSales),
  };
  if (showCode === 'YES') {
    next.yesTours = addRational(group.yesTours, tours);
    next.yesDeals = addRational(group.yesDeals, deals);
  } else if (showCode === 'POP') {
    next.popTours = addRational(group.popTours, tours);
    next.popDeals = addRational(group.popDeals, deals);
  } else {
    next.nqTours = addRational(group.nqTours, tours);
    next.nqDeals = addRational(group.nqDeals, deals);
  }
  return next;
}

export function averageWrittenSale(group: MetricGroup): Rational | null {
  if (group.deals.n === 0) {
    return null;
  }
  return reduceRational(group.sales.n * group.deals.d, group.sales.d * group.deals.n);
}

/** Cancellation percentage = canceled deal credit ÷ written deal credit. */
export function cancellationPercentage(group: MetricGroup): string | null {
  if (group.deals.n === 0) {
    return null;
  }
  return formatPercent(group.canceledDeals, group.deals);
}

/** Average confirmed paid sale = confirmed paid sales ÷ confirmed paid deal credit. */
export function averageConfirmedPaidSale(group: MetricGroup): Rational | null {
  if (group.paidDeals.n === 0) {
    return null;
  }
  return reduceRational(group.paidSales.n * group.paidDeals.d, group.paidSales.d * group.paidDeals.n);
}

export const OFFICE_STATUS_UNAVAILABLE = '—';
export const TOUR_REASON_NOT_STORED = '—';
export const UNSPECIFIED_TOUR_REASON = 'Unspecified';
export const UNAVAILABLE_VALUE = '—';

export function officeMetric(status: 'ready' | 'unavailable', ready: string): string {
  return status === 'ready' ? ready : OFFICE_STATUS_UNAVAILABLE;
}

/** Show a dash when a metric is not available, instead of a misleading zero or long explanation. */
export function unavailableDash(ready: string | null | undefined): string {
  if (ready == null || ready === '' || ready.startsWith('Unavailable')) {
    return UNAVAILABLE_VALUE;
  }
  return ready;
}

function repAllowed(
  name: string,
  rep: string | null,
  teamId: string | null,
  teamsByKey: ReadonlyMap<string, ConfirmedRoadTeam>,
): boolean {
  if (rep !== null && repKey(name) !== repKey(rep)) {
    return false;
  }
  if (teamId === null) {
    return true;
  }
  return teamsByKey.get(repKey(name))?.teamId === teamId;
}

export function reportAsOf(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function showInYearToDate(showStart: string, asOf: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(showStart) || !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) {
    return false;
  }
  return showStart >= `${asOf.slice(0, 4)}-01-01` && showStart <= asOf;
}

/** Custom inclusive range on show start. Inactive range keeps every show. */
export function showInCustomDateRange(showStart: string | null | undefined, range: DateRangeFilter | null | undefined): boolean {
  if (!range || !dateRangeIsActive(range)) return true;
  return dayInDateRange(showStart, range);
}

export const UNASSIGNED_CALL_CENTER_TEAM = 'Unassigned';

export type CallCenterMetrics = {
  confirmed: number;
  shown: number;
  yes: number;
  pop: number;
  nq: number;
  purchases: number;
};

export type TourReasonLine = {
  reason: string;
  count: number;
  percentage: string | null;
};

export type TourReasonCategory = {
  available: boolean;
  total: number;
  lines: TourReasonLine[];
};

export type TourReasonReport = {
  yes: TourReasonCategory;
  pop: TourReasonCategory;
  nq: TourReasonCategory;
};

export function tourReasonEntries(
  category: TourReasonCategory,
  noneMessage: string,
): { message: string | null; lines: { reason: string; value: string }[] } {
  if (!category.available) {
    return { message: TOUR_REASON_NOT_STORED, lines: [] };
  }
  if (category.total === 0) {
    return { message: noneMessage, lines: [{ reason: 'Occurrences', value: '0' }] };
  }
  return {
    message: null,
    lines: category.lines.map((line) => ({
      reason: line.reason,
      value: `${line.count} (${line.percentage ?? noneMessage})`,
    })),
  };
}

export function callCenterTeamName(team: string): string {
  const trimmed = team.trim();
  return trimmed === '' ? UNASSIGNED_CALL_CENTER_TEAM : trimmed;
}

/** One representative name. The text is not split, and a blank stays Unassigned. */
export function callCenterRepresentativeName(caller: string): string {
  const trimmed = caller.trim();
  return trimmed === '' ? UNASSIGNED_CALL_CENTER_TEAM : trimmed;
}

export function isConfirmedAppointment(confCxl: string): boolean {
  return confCxl.trim() === 'CONF';
}

export function callCenterShowRate(metrics: CallCenterMetrics): string | null {
  if (metrics.confirmed === 0) {
    return null;
  }
  return formatPercent({ n: metrics.shown, d: 1 }, { n: metrics.confirmed, d: 1 });
}

export function callCenterShare(part: number, shown: number): string | null {
  if (shown === 0) {
    return null;
  }
  return formatPercent({ n: part, d: 1 }, { n: shown, d: 1 });
}

export function buildCallCenterReport(input: {
  records: readonly ShowTaggedRecord[];
  showSelection?: ShowSelection;
  spreadsheetId?: string;
  asOf?: string;
  dateRange?: DateRangeFilter | null;
  team?: string | null;
  representative?: string | null;
  presenter?: string | null;
  director?: string | null;
  headers?: readonly ShowHeaderAssignment[];
}): { teamNames: string[]; representativeNames: string[]; selected: CallCenterMetrics; includedShows: string[]; reasons: TourReasonReport } {
  const selection = input.showSelection ?? 'ytd';
  const asOf = input.asOf ?? '2026-11-29';
  const headers = new Map((input.headers ?? []).map((header) => [headerKey(header.spreadsheetId, header.sheetId), header]));
  const included = input.records.filter((record) =>
    includeRecord(
      record,
      selection,
      asOf,
      input.spreadsheetId,
      headers,
      input.presenter ?? null,
      input.director ?? null,
      input.dateRange,
    ),
  );
  const names = new Set<string>();
  const representatives = new Set<string>();
  const showNames = new Set<string>();
  const selected: CallCenterMetrics = { confirmed: 0, shown: 0, yes: 0, pop: 0, nq: 0, purchases: 0 };
  const reasonBuckets: Record<'YES' | 'POP' | 'NQ', Map<string, number>> = {
    YES: new Map(),
    POP: new Map(),
    NQ: new Map(),
  };
  const reasonMissing: Record<'YES' | 'POP' | 'NQ', boolean> = { YES: false, POP: false, NQ: false };
  const recordReason = (showCode: 'YES' | 'POP' | 'NQ', source: ShowTaggedRecord) => {
    if (source.tourReasonCaptured === false) {
      reasonMissing[showCode] = true;
      return;
    }
    const stored = source.popNqReason.trim();
    const reason = stored === '' ? UNSPECIFIED_TOUR_REASON : stored;
    const bucket = reasonBuckets[showCode];
    bucket.set(reason, (bucket.get(reason) ?? 0) + 1);
  };
  for (const record of included) {
    if (typeof record.showName === 'string' && record.showName !== '') {
      showNames.add(record.showName);
    }
    const team = callCenterTeamName(record.team);
    const representative = callCenterRepresentativeName(record.callerName);
    names.add(team);
    representatives.add(representative);
    if (input.team != null && team !== input.team) {
      continue;
    }
    if (input.representative != null && representative !== input.representative) {
      continue;
    }
    if (isConfirmedAppointment(record.confCxl)) {
      selected.confirmed += 1;
    }
    if (record.showCode === 'YES') {
      selected.yes += 1;
    } else if (record.showCode === 'POP') {
      selected.pop += 1;
    } else if (record.showCode === 'NQ') {
      selected.nq += 1;
    } else {
      continue;
    }
    recordReason(record.showCode, record);
    if (salePriceCents(record.salePrice) !== null) {
      selected.purchases += 1;
    }
  }
  const reasonCategory = (showCode: 'YES' | 'POP' | 'NQ', total: number): TourReasonCategory => {
    if (reasonMissing[showCode]) {
      return { available: false, total, lines: [] };
    }
    const bucket = reasonBuckets[showCode];
    if (total > 0 && !bucket.has(UNSPECIFIED_TOUR_REASON)) {
      bucket.set(UNSPECIFIED_TOUR_REASON, 0);
    }
    const lines = [...bucket.entries()]
      .map(([reason, count]) => ({
        reason,
        count,
        percentage: total === 0 ? null : formatPercent({ n: count, d: 1 }, { n: total, d: 1 }),
      }))
      .sort((left, right) => {
        if (left.reason === UNSPECIFIED_TOUR_REASON) return 1;
        if (right.reason === UNSPECIFIED_TOUR_REASON) return -1;
        return left.reason.localeCompare(right.reason);
      });
    return { available: true, total, lines };
  };
  selected.shown = selected.yes + selected.pop + selected.nq;
  const teamNames = [...names].filter((name) => name !== UNASSIGNED_CALL_CENTER_TEAM).sort((left, right) => left.localeCompare(right));
  if (names.has(UNASSIGNED_CALL_CENTER_TEAM)) {
    teamNames.push(UNASSIGNED_CALL_CENTER_TEAM);
  }
  const representativeNames = [...representatives].filter((name) => name !== UNASSIGNED_CALL_CENTER_TEAM).sort((left, right) => left.localeCompare(right));
  if (representatives.has(UNASSIGNED_CALL_CENTER_TEAM)) {
    representativeNames.push(UNASSIGNED_CALL_CENTER_TEAM);
  }
  return {
    teamNames,
    representativeNames,
    selected,
    includedShows: [...showNames].sort((left, right) => left.localeCompare(right)),
    reasons: {
      yes: reasonCategory('YES', selected.yes),
      pop: reasonCategory('POP', selected.pop),
      nq: reasonCategory('NQ', selected.nq),
    },
  };
}

export function teamLeadName(cell: unknown): { name: string | null; problem: 'missing' | 'ambiguous' | null } {
  if (typeof cell !== 'string' || cell.trim() === '') {
    return { name: null, problem: 'missing' };
  }
  const parsed = readSalesmanTokens(cell);
  if (parsed.problem !== null || parsed.tokens.length !== 1) {
    return { name: null, problem: 'ambiguous' };
  }
  return { name: parsed.tokens[0] ?? null, problem: null };
}

function headerKey(spreadsheetId: string | undefined, sheetId: number | undefined): string {
  if (sheetId === undefined) {
    return '';
  }
  return spreadsheetId ? `${spreadsheetId}:${sheetId}` : String(sheetId);
}

function headerFor(
  record: ShowTaggedRecord,
  headers: ReadonlyMap<string, ShowHeaderAssignment>,
): ShowHeaderAssignment | undefined {
  return headers.get(headerKey(record.spreadsheetId, record.sheetId));
}

/**
 * Master column C is per tour. When a record carries `director`, that name is both
 * director and podium presenter for the tour. Cloned tabs without the field still
 * use the show header.
 */
function tourRoleName(record: ShowTaggedRecord, headerName: string | null | undefined): string | null {
  if (typeof record.director === 'string') {
    const trimmed = record.director.trim();
    return trimmed === '' ? null : trimmed;
  }
  return headerName ?? null;
}

function matchesRoleFilter(
  record: ShowTaggedRecord,
  header: ShowHeaderAssignment | undefined,
  presenter: string | null,
  director: string | null,
): boolean {
  if (presenter === null && director === null) {
    return true;
  }
  if (presenter !== null && tourRoleName(record, header?.presenterName) !== presenter) {
    return false;
  }
  if (director !== null && tourRoleName(record, header?.directorName) !== director) {
    return false;
  }
  return true;
}

function includeRecord(
  record: ShowTaggedRecord,
  selection: ShowSelection,
  asOf: string,
  spreadsheetId: string | undefined,
  headers: ReadonlyMap<string, ShowHeaderAssignment>,
  presenter: string | null,
  director: string | null,
  dateRange?: DateRangeFilter | null,
): boolean {
  if (!matchesRoleFilter(record, headerFor(record, headers), presenter, director)) {
    return false;
  }
  const customRange = dateRange && dateRangeIsActive(dateRange);
  if (customRange && !showInCustomDateRange(record.showStart, dateRange)) {
    return false;
  }
  if (selection === 'combined') {
    return true;
  }
  if (typeof selection === 'number') {
    return record.sheetId === selection && (!spreadsheetId || record.spreadsheetId === spreadsheetId);
  }
  // YTD selection: custom range replaces calendar YTD when active.
  if (customRange) return true;
  return typeof record.showStart === 'string' && showInYearToDate(record.showStart, asOf);
}

function leadKey(record: ShowTaggedRecord): string {
  if (record.sheetId === undefined) {
    return '';
  }
  return record.spreadsheetId ? `${record.spreadsheetId}:${record.sheetId}` : String(record.sheetId);
}

function leadCellFor(
  record: ShowTaggedRecord,
  leads: Readonly<Record<string, unknown>> | undefined,
  fallback: unknown,
): unknown {
  if (!leads || record.sheetId === undefined) {
    return fallback;
  }
  if (record.spreadsheetId) {
    const composite = `${record.spreadsheetId}:${record.sheetId}`;
    if (Object.prototype.hasOwnProperty.call(leads, composite)) {
      return leads[composite];
    }
  }
  const numeric = String(record.sheetId);
  if (Object.prototype.hasOwnProperty.call(leads, numeric)) {
    return leads[numeric];
  }
  return fallback;
}

function sheetIdFromLeadKey(key: string): number | undefined {
  if (key === '') {
    return undefined;
  }
  const sheet = key.includes(':') ? key.slice(key.lastIndexOf(':') + 1) : key;
  const parsed = Number(sheet);
  return Number.isInteger(parsed) ? parsed : undefined;
}

export function buildShowReport(input: {
  records: readonly ShowTaggedRecord[];
  mappings: readonly ConfirmedRoadTeam[];
  rep: string | null;
  teamId: string | null;
  teamLeadCell?: unknown;
  teamLeads?: Readonly<Record<string, unknown>>;
  showSelection?: ShowSelection;
  spreadsheetId?: string;
  asOf?: string;
  dateRange?: DateRangeFilter | null;
  missingShows?: readonly MissingShow[];
  outsideColumnRows: readonly number[];
  coverage: TabCoverage | null;
  coverages?: readonly { showName: string; coverage: TabCoverage | null }[];
  presenter?: string | null;
  director?: string | null;
  headers?: readonly ShowHeaderAssignment[];
  payments?: readonly ReportPayment[];
  officeStatus?: 'ready' | 'unavailable';
}): ShowReport {
  const teamsByName = new Map<string, ConfirmedRoadTeam>();
  for (const mapping of input.mappings) {
    if (teamsByName.has(mapping.sourceName)) {
      teamsByName.delete(mapping.sourceName);
      continue;
    }
    teamsByName.set(mapping.sourceName, mapping);
  }
  const teamsByKey = new Map<string, ConfirmedRoadTeam>();
  const blockedTeamKeys = new Set<string>();
  for (const mapping of teamsByName.values()) {
    const key = repKey(mapping.sourceName);
    if (blockedTeamKeys.has(key)) {
      continue;
    }
    const existing = teamsByKey.get(key);
    if (!existing) {
      teamsByKey.set(key, mapping);
      continue;
    }
    if (existing.teamId !== mapping.teamId) {
      teamsByKey.delete(key);
      blockedTeamKeys.add(key);
    }
  }
  const spellings = new Map<string, Set<string>>();
  const remember = (token: string): string => {
    const key = repKey(token);
    const known = spellings.get(key) ?? new Set<string>();
    known.add(token.trim());
    spellings.set(key, known);
    return key;
  };
  const displayFor = (key: string): string => {
    const known = [...(spellings.get(key) ?? [])];
    const titled = known.filter(simpleTitleCase).sort((left, right) => left.localeCompare(right));
    if (titled[0]) {
      return titled[0];
    }
    const sample = known.sort((left, right) => left.localeCompare(right))[0] ?? key;
    return lettersAndSpaces(sample) ? titleCaseRep(sample) : sample;
  };

  const exceptions: ReportException[] = [];
  let provisionalFairfaxRows = 0;
  const selection = input.showSelection ?? 'combined';
  const asOf = input.asOf ?? '2026-11-29';
  const headerMap = new Map((input.headers ?? []).map((header) => [headerKey(header.spreadsheetId, header.sheetId), header]));
  const presenter = input.presenter ?? null;
  const director = input.director ?? null;
  const included = input.records.filter((record) =>
    includeRecord(record, selection, asOf, input.spreadsheetId, headerMap, presenter, director, input.dateRange),
  );
  const includedShows = [
    ...new Set(included.map((record) => record.showName).filter((name): name is string => typeof name === 'string' && name !== '')),
  ].sort((left, right) => left.localeCompare(right));
  const notedHeaders = new Set<string>();
  for (const record of included) {
    const key = headerKey(record.spreadsheetId, record.sheetId);
    if (notedHeaders.has(key)) {
      continue;
    }
    notedHeaders.add(key);
    const header = headerFor(record, headerMap);
    if (header?.headerNote) {
      exceptions.push({
        sourceRow: 0,
        bookingId: '',
        sheetId: record.sheetId,
        reason: header.headerNote,
        salesCents: 0,
      });
    } else if (input.headers && (!header || !header.headerInspected)) {
      exceptions.push({
        sourceRow: 0,
        bookingId: '',
        sheetId: record.sheetId,
        reason: 'Presenter and director were not in this saved report. Sync the manifest to read the header.',
        salesCents: 0,
      });
    }
  }
  if (selection === 'ytd') {
    const undated = new Set<string>();
    for (const record of input.records) {
      if (!matchesRoleFilter(record, headerFor(record, headerMap), presenter, director)) {
        continue;
      }
      if (typeof record.showStart !== 'string') {
        undated.add(record.showName && record.showName !== '' ? record.showName : 'A loaded show');
      }
    }
    for (const name of undated) {
      exceptions.push({
        sourceRow: 0,
        bookingId: '',
        reason: `${name} has no show date. It stays out of YTD.`,
        salesCents: 0,
      });
    }
  }
  for (const missing of input.missingShows ?? []) {
    exceptions.push({
      sourceRow: 0,
      bookingId: '',
      sheetId: missing.sheetId,
      reason: `${missing.tab} is not in this read. ${missing.reason}`,
      salesCents: 0,
    });
  }
  const leadCells = new Map<string, unknown>();
  if (input.teamLeads) {
    for (const record of included) {
      const key = leadKey(record);
      if (!leadCells.has(key)) {
        leadCells.set(key, leadCellFor(record, input.teamLeads, input.teamLeadCell));
      }
    }
  } else {
    leadCells.set('', input.teamLeadCell);
  }
  const leadByKey = new Map<string, { name: string | null; problem: 'missing' | 'ambiguous' | null }>();
  for (const [key, cell] of leadCells) {
    // Master has no team-lead cell. Null means the source does not provide one — do not invent E12 warnings.
    if (cell == null) {
      leadByKey.set(key, { name: null, problem: null });
      continue;
    }
    const lead = teamLeadName(cell);
    leadByKey.set(key, lead);
    const showName = included.find((record) => leadKey(record) === key)?.showName;
    const prefix = showName ? `${showName}: ` : '';
    if (lead.problem === 'missing') {
      exceptions.push({
        sourceRow: 0,
        bookingId: '',
        sheetId: sheetIdFromLeadKey(key),
        reason: `${prefix}Team lead is blank. Blank salesman rows stay in the show total.`,
        salesCents: 0,
      });
    } else if (lead.problem === 'ambiguous') {
      exceptions.push({
        sourceRow: 0,
        bookingId: '',
        sheetId: sheetIdFromLeadKey(key),
        reason: `${prefix}Team lead does not name one lead. Blank salesman rows stay in the show total.`,
        salesCents: 0,
      });
    }
  }
  const repTotals = new Map<string, RepCredit>();
  let tours = 0;
  let deals = 0;
  let salesCents = 0;
  let yesTours = 0;
  let popTours = 0;
  let nqTours = 0;
  let allocatedSalesCents = 0;
  let paidDeals = 0;
  let paidSalesCents = 0;
  let lateDeals = 0;
  let lateSalesCents = 0;
  let untimedPaidDeals = 0;
  let untimedPaidSalesCents = 0;
  let canceledDeals = 0;
  let canceledSalesCents = 0;
  let selected = emptyGroup();
  const officeStatus = input.officeStatus ?? (input.payments === undefined ? 'unavailable' : 'ready');
  const officePayments = officeStatus === 'ready' ? (input.payments ?? []) : [];
  const paymentsByBooking = new Map<string, ReportPayment>();
  const conflictingPayments = new Set<string>();
  for (const payment of officePayments) {
    const key = `${payment.spreadsheetId}:${payment.sheetId}:${payment.bookingId}`;
    const existing = paymentsByBooking.get(key);
    if (!existing) {
      paymentsByBooking.set(key, payment);
      continue;
    }
    if (existing.status !== payment.status || existing.saleCents !== payment.saleCents || existing.paidAt !== payment.paidAt) {
      conflictingPayments.add(key);
    }
  }
  for (const key of conflictingPayments) {
    paymentsByBooking.delete(key);
    exceptions.push({
      sourceRow: 0,
      bookingId: key.slice(key.lastIndexOf(':') + 1),
      reason: 'More than one payment confirmation was returned for this booking. It was not counted.',
      salesCents: 0,
    });
  }
  const countedPayments = new Set<string>();

  const ensureRep = (name: string): RepCredit => {
    const existing = repTotals.get(name);
    if (existing) {
      return existing;
    }
    const created = { name, ...emptyGroup() };
    repTotals.set(name, created);
    return created;
  };

  for (const record of included) {
    if (record.showCode !== 'YES' && record.showCode !== 'POP' && record.showCode !== 'NQ') {
      continue;
    }
    const showCode = record.showCode;
    const lead = leadByKey.get(leadKey(record)) ?? { name: null, problem: 'missing' as const };
    const price = salePriceCents(record.salePrice);
    const sales = price ?? 0;
    const deal = price !== null;
    // Tours without a purchase are normal. Only flag a non-blank amount that is not a positive sale.
    if (!deal && record.salePrice.trim() !== '') {
      exceptions.push({
        sourceRow: record.sourceRow,
        bookingId: record.bookingId,
        sheetId: record.sheetId,
        reason: 'The sale amount is not a positive amount. This row stays out of written deals.',
        salesCents: 0,
      });
    }
    const parsed = provisionalFairfaxPreview(record, readSalesmanTokens(record.salesman));
    if (parsed.provisional) {
      provisionalFairfaxRows += 1;
    }
    for (const token of parsed.tokens) {
      if (isRepName(token)) {
        remember(token);
      }
    }
    tours += 1;
    deals += deal ? 1 : 0;
    salesCents += sales;
    if (showCode === 'YES') {
      yesTours += 1;
    } else if (showCode === 'POP') {
      popTours += 1;
    } else {
      nqTours += 1;
    }
    const paymentKey = `${record.spreadsheetId ?? ''}:${record.sheetId ?? ''}:${record.bookingId}`;
    const payment = conflictingPayments.has(paymentKey) ? undefined : paymentsByBooking.get(paymentKey);
    let rowStatus: PaidCredit = noPaid;
    if (payment && !countedPayments.has(paymentKey) && (payment.status === 'paid_in_full' || deal)) {
      countedPayments.add(paymentKey);
      const dealShare = reduceRational(1, 1);
      if (payment.status === 'paid_in_full') {
        const week = commissionWeek(record.showStart, record.showEnd);
        const timing = commissionPaymentTiming({
          weekEnd: week?.weekEnd ?? null,
          paidAt: payment.paidAt ? new Date(payment.paidAt) : null,
        });
        const late = timing === 'late';
        const untimed = timing !== 'in_period' && timing !== 'late';
        rowStatus = {
          ...noPaid,
          paidDeals: dealShare,
          paidSales: reduceRational(payment.saleCents, 1),
          lateDeals: late ? dealShare : integer,
          lateSales: late ? reduceRational(payment.saleCents, 1) : integer,
          untimedPaidDeals: untimed ? dealShare : integer,
          untimedPaidSales: untimed ? reduceRational(payment.saleCents, 1) : integer,
        };
        paidDeals += 1;
        paidSalesCents += payment.saleCents;
        if (late) {
          lateDeals += 1;
          lateSalesCents += payment.saleCents;
        }
        if (untimed) {
          untimedPaidDeals += 1;
          untimedPaidSalesCents += payment.saleCents;
        }
        if (deal && price !== payment.saleCents) {
          exceptions.push({
            sourceRow: record.sourceRow,
            bookingId: record.bookingId,
            sheetId: record.sheetId,
            reason: 'The confirmed paid sale price differs from the written sale price. The two amounts stay separate and are not added together.',
            salesCents: 0,
          });
        }
      } else {
        rowStatus = {
          ...noPaid,
          canceledDeals: dealShare,
          canceledSales: reduceRational(payment.saleCents, 1),
        };
        canceledDeals += 1;
        canceledSalesCents += payment.saleCents;
      }
      if (payment.status !== 'paid_in_full' && price !== payment.saleCents) {
        exceptions.push({
          sourceRow: record.sourceRow,
          bookingId: record.bookingId,
          sheetId: record.sheetId,
          reason: 'The office sale price differs from the written sale price. Canceled amounts stay separate from written sales.',
          salesCents: 0,
        });
      }
    }
    const paidForShare = (share: number): PaidCredit => {
      if (rowStatus === noPaid) {
        return noPaid;
      }
      const scale = (value: Rational): Rational => (value.n === 0 ? integer : reduceRational(value.n, value.d * share));
      return {
        paidDeals: scale(rowStatus.paidDeals),
        paidSales: scale(rowStatus.paidSales),
        lateDeals: scale(rowStatus.lateDeals),
        lateSales: scale(rowStatus.lateSales),
        untimedPaidDeals: scale(rowStatus.untimedPaidDeals),
        untimedPaidSales: scale(rowStatus.untimedPaidSales),
        canceledDeals: scale(rowStatus.canceledDeals),
        canceledSales: scale(rowStatus.canceledSales),
      };
    };

    const creditedToLead = parsed.problem === 'blank' && lead.name !== null;
    const allocated = (parsed.problem === null && parsed.tokens.length > 0) || creditedToLead;
    if (!allocated) {
      const reason =
        parsed.problem === 'blank'
          ? 'No participating rep. This row stays in the show total.'
          : parsed.problem === 'empty'
            ? 'A salesman separator produced an empty name. This sale stays in the show total.'
            : parsed.problem === 'duplicate'
              ? 'A salesman name is repeated in the cell. This sale stays in the show total.'
              : 'More than four salesman names. This sale stays in the show total.';
      exceptions.push({
        sourceRow: record.sourceRow,
        bookingId: record.bookingId,
        reason,
        salesCents: sales,
      });
    } else {
      const namesOnRow = creditedToLead && lead.name !== null ? [lead.name] : parsed.tokens;
      const share = namesOnRow.length;
      const assignable: string[] = [];
      const excluded: string[] = [];
      for (const name of namesOnRow) {
        if (isRepName(name)) {
          assignable.push(name);
          remember(name);
        } else {
          excluded.push(name);
        }
      }
      const assignedCents = excluded.length === 0 ? sales : Math.floor((sales * assignable.length) / share);
      const excludedCents = sales - assignedCents;
      if (assignable.length > 0) {
        allocatedSalesCents += assignedCents;
      }
      if (excluded.length > 0) {
        const quoted = excluded.map((value) => `"${value}"`).join(', ');
        const unresolvedLetters = excluded.every((value) => /^[\p{L}]$/u.test(value));
        const reason = unresolvedLetters
          ? `${quoted} ${excluded.length === 1 ? 'stays' : 'stay'} an unresolved split. No letter was assigned commission credit. The sale stays in the show total.`
          : `${quoted} ${excluded.length === 1 ? 'is not a rep name' : 'are not rep names'}. ${excluded.length === 1 ? 'Its share stays' : 'Their shares stay'} in the show total and ${excluded.length === 1 ? 'is' : 'are'} not assigned to a rep.`;
        exceptions.push({
          sourceRow: record.sourceRow,
          bookingId: record.bookingId,
          sheetId: record.sheetId,
          reason,
          salesCents: excludedCents,
        });
      }
      for (const name of assignable) {
        const key = remember(name);
        const tourShare = reduceRational(1, share);
        const dealShare = deal ? tourShare : integer;
        const saleShare = reduceRational(sales, share);
        if (repAllowed(name, null, input.teamId, teamsByKey)) {
          const credit = ensureRep(key);
          const next = addMetric(credit, showCode, tourShare, dealShare, saleShare, paidForShare(share));
          Object.assign(credit, next, { name: key });
        }
        if ((input.rep !== null || input.teamId !== null) && repAllowed(name, input.rep, input.teamId, teamsByKey)) {
          selected = addMetric(selected, showCode, tourShare, dealShare, saleShare, paidForShare(share));
        }
      }
      if (input.rep === null && input.teamId === null) {
        if (excluded.length === 0) {
          for (let index = 0; index < assignable.length; index += 1) {
            const tourShare = reduceRational(1, share);
            const dealShare = deal ? tourShare : integer;
            const saleShare = reduceRational(sales, share);
            selected = addMetric(selected, showCode, tourShare, dealShare, saleShare, paidForShare(share));
          }
        } else {
          selected = addMetric(
            selected,
            showCode,
            reduceRational(1, 1),
            deal ? reduceRational(1, 1) : integer,
            reduceRational(sales, 1),
            paidForShare(1),
          );
        }
      }
    }

    if (!allocated && input.rep === null && input.teamId === null) {
      selected = addMetric(
        selected,
        showCode,
        reduceRational(1, 1),
        deal ? reduceRational(1, 1) : integer,
        reduceRational(sales, 1),
        paidForShare(1),
      );
    }
  }
  const includedSheetKeys = new Set(included.map((record) => headerKey(record.spreadsheetId, record.sheetId)));
  for (const [key, payment] of paymentsByBooking) {
    if (payment.status !== 'paid_in_full' || countedPayments.has(key) || conflictingPayments.has(key)) {
      continue;
    }
    const sheetKey = headerKey(payment.spreadsheetId, payment.sheetId);
    if (!includedSheetKeys.has(sheetKey)) {
      continue;
    }
    exceptions.push({
      sourceRow: 0,
      bookingId: payment.bookingId,
      sheetId: payment.sheetId,
      reason: 'This Paid in Full contract is not an attended tour row in the report. It was not added to confirmed paid sales.',
      salesCents: 0,
    });
  }

  for (const sourceRow of input.outsideColumnRows) {
    exceptions.push({
      sourceRow,
      bookingId: '',
      reason: 'A value outside the mapped booking columns was read. Written sales stay in the show total.',
      salesCents: 0,
    });
  }
  if (input.coverages) {
    for (const item of input.coverages) {
      if (item.coverage !== null && item.coverage.complete) {
        continue;
      }
      const size =
        item.coverage?.gridRows && item.coverage.gridColumns
          ? ` The tab is ${item.coverage.gridRows} rows by ${item.coverage.gridColumns} columns.`
          : ' The hosted read did not report the tab size.';
      exceptions.push({
        sourceRow: 0,
        bookingId: '',
        reason: `${item.showName}: the read is not confirmed to cover the whole tab.${size} Totals below use the rows that were returned.`,
        salesCents: 0,
      });
    }
  } else if (input.coverage === null || !input.coverage.complete) {
    const size =
      input.coverage?.gridRows && input.coverage.gridColumns
        ? ` The tab is ${input.coverage.gridRows} rows by ${input.coverage.gridColumns} columns.`
        : ' The hosted read did not report the tab size.';
    exceptions.push({
      sourceRow: 0,
      bookingId: '',
      reason: `The read is not confirmed to cover the whole tab.${size} Totals below use the rows that were returned.`,
      salesCents: 0,
    });
  }

  if (provisionalFairfaxRows > 0) {
    exceptions.push({
      sourceRow: 0,
      bookingId: '',
      reason:
        'Fairfax, Virginia, November 11–12: C, W, and K preview as Collin, Will, and Kyle in a three-way equal split. The mapping is provisional until Will confirms it and is not a commission payment.',
      salesCents: 0,
    });
  }

  for (const credit of repTotals.values()) {
    credit.name = displayFor(credit.name);
  }
  const visibleReps = [...repTotals.values()]
    .filter((rep) => repAllowed(rep.name, input.rep, input.teamId, teamsByKey))
    .sort((left, right) => left.name.localeCompare(right.name));
  const teamNames = new Map<string, ConfirmedRoadTeam>();
  for (const key of spellings.keys()) {
    const mapping = teamsByKey.get(key);
    if (mapping) {
      teamNames.set(mapping.teamId, mapping);
    }
  }

  return {
    reconciliation: {
      tours,
      deals,
      salesCents,
      yesTours,
      popTours,
      nqTours,
      allocatedSalesCents,
      unallocatedSalesCents: salesCents - allocatedSalesCents,
      paidDeals,
      paidSalesCents,
      lateDeals,
      lateSalesCents,
      untimedPaidDeals,
      untimedPaidSalesCents,
      canceledDeals,
      canceledSalesCents,
    },
    officeStatus,
    selected,
    reps: visibleReps,
    repNames: [...spellings.keys()].map((key) => displayFor(key)).sort((left, right) => left.localeCompare(right)),
    teams: [...teamNames.values()].sort((left, right) => left.teamName.localeCompare(right.teamName)),
    exceptions,
    includedShows,
  };
}

export function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const absolute = Math.abs(cents);
  const dollars = Math.floor(absolute / 100);
  const remainder = String(absolute % 100).padStart(2, '0');
  return `${sign}$${String(dollars).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${remainder}`;
}

export function formatRational(value: Rational): string {
  if (value.d === 1) {
    return String(value.n);
  }
  return `${value.n}/${value.d}`;
}

function roundRationalToCents(value: Rational): number {
  if (value.d === 0) {
    return 0;
  }
  const negative = value.n < 0 !== value.d < 0;
  const numerator = Math.abs(value.n);
  const denominator = Math.abs(value.d);
  const quotient = Math.floor(numerator / denominator);
  const remainder = numerator % denominator;
  const rounded = remainder * 2 >= denominator ? quotient + 1 : quotient;
  return negative ? -rounded : rounded;
}

export function formatRationalCents(value: Rational): string {
  return formatCents(roundRationalToCents(value));
}

export function selectionTitle(showName: string, rep: string | null, teamName: string | null): string {
  const parts = [rep, teamName].filter((part): part is string => part !== null && part !== '');
  if (parts.length === 0) {
    return showName;
  }
  return `${parts.join(' — ')} — ${showName}`;
}

export function formatPercent(part: Rational, whole: Rational): string {
  if (whole.n === 0) {
    return '—';
  }
  const numerator = part.n * whole.d;
  const denominator = part.d * whole.n;
  const scaled = Math.round((numerator * 10000) / denominator);
  const negative = scaled < 0;
  const absolute = Math.abs(scaled);
  const hundredths = String(absolute % 100).padStart(2, '0');
  return `${negative ? '-' : ''}${Math.floor(absolute / 100)}.${hundredths}%`;
}
