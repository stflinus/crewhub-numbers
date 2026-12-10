/**
 * Dry-run of a Master Manifest import. It classifies rows and does not write.
 * A booking id matches an existing deal across spreadsheet ids. A locked week
 * blocks both changes and new rows. Salesman names match only a full employee name.
 */
import { reportingWeekContaining } from '@crewhub/lib/expense-week.ts';
import { readSalesmanTokens } from '@crewhub/lib/show-report.ts';
import { VERIFIED_MANIFEST_SHOWS } from './manifest-source.ts';
import type { DevelopmentMasterParse } from './development-master-sheet.ts';

const CLIENT_ID = 0;
const SOURCE_BOOKING_ID = 1;
const SOURCE_SPREADSHEET_ID = 30;
const SOURCE_SHEET_ID = 31;

export type StoredDeal = {
  spreadsheetId: string;
  sheetId: number;
  bookingId: string;
  cents: number;
  showCode: string;
  salesman: string;
  status: string;
  paid: boolean;
  hasCorrection: boolean;
  hasPayInput: boolean;
  showName: string;
};

export type EmployeeIdentity = {
  code: string;
  givenName: string;
  familyName: string;
  displayName: string;
};

export type SalesmanClassification =
  | { outcome: 'exact'; employeeCode: string }
  | { outcome: 'confirmation'; reason: string }
  | { outcome: 'unresolved'; reason: string };

export type ImportCandidate = {
  sourceRow: number;
  spreadsheetId: string;
  sheetId: number | null;
  bookingId: string;
  cents: number;
  showCode: string;
  salesman: string;
  weekEnd: string | null;
  callerBlank: boolean;
};

export type ImportAction =
  | 'insert'
  | 'insert-on-locked-week'
  | 'update'
  | 'unchanged'
  | 'skip-locked'
  | 'skip-preserved'
  | 'skip-duplicate'
  | 'skip-unidentified';

export type DevelopmentMasterImportPlan = {
  writtenDeals: number;
  writtenCents: number;
  inserted: number;
  insertedOnLockedWeek: number;
  blockedLockedAdditions: number;
  historicalInserts: number;
  historicalInsertCents: number;
  insertCents: number;
  preservedStoredCents: number;
  matchedStoredCents: number;
  matchedMasterCents: number;
  matchedCentDifferences: number;
  expectedDealsAfterImport: number;
  expectedCentsAfterImport: number;
  updated: number;
  unchanged: number;
  skippedLocked: number;
  skippedPreserved: number;
  skippedDuplicate: number;
  skippedUnidentified: number;
  sameSourceMatches: number;
  crossSpreadsheetMatches: number;
  crossSheetMatches: number;
  keptStoredDeals: number;
  absentFromManifest: number;
  onManifestNotWritten: number;
  absentByShow: { show: string; deals: number; cents: number }[];
  onManifestNotWrittenByShow: { show: string; deals: number; cents: number }[];
  storedDeals: number;
  statusPreserved: { status: string; deals: number }[];
  paidPreserved: number;
  correctionsPreserved: number;
  payInputsPreserved: number;
  lockedWeeks: string[];
  ambiguousNames: { name: string; reason: string; deals: number }[];
  confirmationRequired: { name: string; reason: string; deals: number }[];
  exactAssignments: { name: string; employeeCode: string; deals: number }[];
  unresolvedNames: { name: string; deals: number }[];
  unresolvedAssignments: number;
  missingCallCenterRepresentatives: number;
  multipleDirectorLocations: string[];
  reportTotalsMatch: boolean;
};

function cell(row: readonly unknown[], index: number): string {
  const value = row[index];
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return Object.is(value, -0) ? '0' : String(value);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return '';
}

function sheetIdOf(value: string): number | null {
  const digits = value.replace(/,/g, '').trim();
  if (!/^[0-9]+$/.test(digits)) return null;
  const parsed = Number(digits);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function saleCents(source: string): number | null {
  const trimmed = source.trim();
  if (!/^\$?([0-9]{1,3}(,[0-9]{3})+|[0-9]+)(\.[0-9]{1,2})?$/.test(trimmed)) return null;
  const [whole, fraction = ''] = trimmed.replace(/^\$/, '').replace(/,/g, '').split('.');
  const cents = Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

export function salesmanTokens(source: string): { tokens: string[]; problem: 'blank' | 'empty' | 'duplicate' | 'more-than-four' | null } {
  return readSalesmanTokens(source);
}

export function ambiguousSalesmanNames(source: string): { name: string; reason: string }[] {
  const parsed = salesmanTokens(source);
  const flags: { name: string; reason: string }[] = [];
  if (parsed.problem === 'blank') flags.push({ name: '(blank)', reason: 'Salesman is blank.' });
  if (parsed.problem === 'empty') flags.push({ name: source.trim(), reason: 'A separator produced an empty name.' });
  if (parsed.problem === 'duplicate') flags.push({ name: source.trim(), reason: 'A salesman name is repeated.' });
  if (parsed.problem === 'more-than-four') flags.push({ name: source.trim(), reason: 'More than four salesman names.' });
  for (const token of parsed.tokens) {
    if (/^[\p{L}]$/u.test(token)) flags.push({ name: token, reason: 'A single letter stays in an unresolved split and was not assigned.' });
    else if (token.split(/\s+/).length >= 3) flags.push({ name: token, reason: 'The name was not split on /, \\, or &.' });
  }
  return flags;
}

function compactName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

export function classifySalesmanToken(token: string, employees: readonly EmployeeIdentity[]): SalesmanClassification {
  const trimmed = token.trim().replace(/\s+/g, ' ');
  if (trimmed === '') return { outcome: 'unresolved', reason: 'Salesman is blank.' };
  if (/^[\p{L}]$/u.test(trimmed)) return { outcome: 'unresolved', reason: 'A single letter stays in an unresolved split and was not assigned.' };
  const name = compactName(trimmed);
  const fullMatches = new Map<string, EmployeeIdentity>();
  const partial = new Set<string>();
  for (const employee of employees) {
    const given = compactName(employee.givenName);
    const family = compactName(employee.familyName);
    const legal = given !== '' && family !== '' ? [`${given} ${family}`, `${family} ${given}`] : [];
    if (legal.includes(name)) fullMatches.set(employee.code, employee);
    if (name === given || name === family) partial.add(employee.code);
  }
  if (fullMatches.size === 1) {
    const employee = [...fullMatches.values()][0];
    return employee ? { outcome: 'exact', employeeCode: employee.code } : { outcome: 'unresolved', reason: 'No employee record has this full name.' };
  }
  if (fullMatches.size > 1) return { outcome: 'confirmation', reason: 'More than one employee has this full name. It was not assigned.' };
  if (partial.size > 0) return { outcome: 'confirmation', reason: 'The name matches only part of an employee record. It was not assigned.' };
  if (trimmed.split(/\s+/).length >= 3) return { outcome: 'confirmation', reason: 'The name was not split on /, \\, or &.' };
  return { outcome: 'unresolved', reason: 'No employee record has this full name.' };
}

export function manifestIdentityIndex(
  rows: readonly (readonly unknown[])[],
  parsed: DevelopmentMasterParse,
): { bookingIds: string[]; clientIds: string[] } {
  const bookingIds: string[] = [];
  const clientIds: string[] = [];
  for (const show of parsed.shows) {
    for (const entry of show.entries) {
      if (entry.kind !== 'record') continue;
      const raw = rows[entry.sourceRow - 1] ?? [];
      const bookingId = cell(raw, SOURCE_BOOKING_ID);
      const clientId = cell(raw, CLIENT_ID);
      if (bookingId !== '') bookingIds.push(bookingId);
      if (clientId !== '') clientIds.push(clientId);
    }
  }
  return { bookingIds, clientIds };
}

export function lockedVerifiedSheetIds(lockedWeekEnds: readonly string[]): Set<number> {
  const locked = new Set(lockedWeekEnds);
  const sheets = new Set<number>();
  for (const show of VERIFIED_MANIFEST_SHOWS) {
    try {
      if (locked.has(reportingWeekContaining(show.showStart).weekEnd)) sheets.add(show.sheetId);
    } catch {
      continue;
    }
  }
  return sheets;
}

export function writtenImportCandidates(
  rows: readonly (readonly unknown[])[],
  parsed: DevelopmentMasterParse,
): ImportCandidate[] {
  const candidates: ImportCandidate[] = [];
  for (const show of parsed.shows) {
    show.entries.forEach((entry, index) => {
      if (entry.kind !== 'record') return;
      const context = show.contexts[index];
      const cents = saleCents(entry.salePrice);
      const tokens = salesmanTokens(entry.salesman);
      if ((entry.showCode !== 'YES' && entry.showCode !== 'POP' && entry.showCode !== 'NQ') || cents === null || tokens.problem === 'more-than-four') {
        return;
      }
      const raw = rows[entry.sourceRow - 1] ?? [];
      let weekEnd: string | null = null;
      try {
        weekEnd = context ? reportingWeekContaining(context.showDate).weekEnd : null;
      } catch {
        weekEnd = null;
      }
      candidates.push({
        sourceRow: entry.sourceRow,
        spreadsheetId: cell(raw, SOURCE_SPREADSHEET_ID),
        sheetId: sheetIdOf(cell(raw, SOURCE_SHEET_ID)),
        bookingId: cell(raw, SOURCE_BOOKING_ID),
        cents,
        showCode: entry.showCode,
        salesman: entry.salesman.trim(),
        weekEnd,
        callerBlank: entry.callerName.trim() === '',
      });
    });
  }
  return candidates;
}

export function planDevelopmentMasterImport(input: {
  candidates: readonly ImportCandidate[];
  stored: readonly StoredDeal[];
  lockedSheetIds: ReadonlySet<number>;
  lockedWeekEnds: ReadonlySet<string>;
  mappingCounts: ReadonlyMap<string, number>;
  employees?: readonly EmployeeIdentity[];
  manifestBookingIds?: readonly string[];
  oneTimeHistoricalImport?: boolean;
  multipleDirectorLocations: readonly string[];
  expectedDeals: number;
  expectedCents: number;
}): DevelopmentMasterImportPlan {
  const bookingCounts = new Map<string, number>();
  for (const candidate of input.candidates) {
    if (candidate.bookingId === '') continue;
    bookingCounts.set(candidate.bookingId, (bookingCounts.get(candidate.bookingId) ?? 0) + 1);
  }
  const storedByBooking = new Map<string, StoredDeal[]>();
  for (const deal of input.stored) {
    const group = storedByBooking.get(deal.bookingId) ?? [];
    group.push(deal);
    storedByBooking.set(deal.bookingId, group);
  }
  const seenStored = new Set<string>();
  const manifestBookingIds = new Set(input.manifestBookingIds ?? input.candidates.map((candidate) => candidate.bookingId).filter((bookingId) => bookingId !== ''));
  const plan = {
    writtenDeals: input.candidates.length,
    writtenCents: input.candidates.reduce((sum, candidate) => sum + candidate.cents, 0),
    inserted: 0,
    insertedOnLockedWeek: 0,
    blockedLockedAdditions: 0,
    historicalInserts: 0,
    historicalInsertCents: 0,
    insertCents: 0,
    preservedStoredCents: input.stored.reduce((sum, deal) => sum + deal.cents, 0),
    matchedStoredCents: 0,
    matchedMasterCents: 0,
    matchedCentDifferences: 0,
    expectedDealsAfterImport: input.stored.length,
    expectedCentsAfterImport: 0,
    updated: 0,
    unchanged: 0,
    skippedLocked: 0,
    skippedPreserved: 0,
    skippedDuplicate: 0,
    skippedUnidentified: 0,
    sameSourceMatches: 0,
    crossSpreadsheetMatches: 0,
    crossSheetMatches: 0,
    keptStoredDeals: 0,
    storedDeals: input.stored.length,
    statusPreserved: [] as { status: string; deals: number }[],
    paidPreserved: input.stored.filter((deal) => deal.paid).length,
    correctionsPreserved: input.stored.filter((deal) => deal.hasCorrection).length,
    payInputsPreserved: input.stored.filter((deal) => deal.hasPayInput).length,
    lockedWeeks: [...input.lockedWeekEnds].sort(),
    absentFromManifest: 0,
    onManifestNotWritten: 0,
    absentByShow: [] as { show: string; deals: number; cents: number }[],
    onManifestNotWrittenByShow: [] as { show: string; deals: number; cents: number }[],
    ambiguousNames: [] as { name: string; reason: string; deals: number }[],
    confirmationRequired: [] as { name: string; reason: string; deals: number }[],
    exactAssignments: [] as { name: string; employeeCode: string; deals: number }[],
    unresolvedNames: [] as { name: string; deals: number }[],
    unresolvedAssignments: 0,
    missingCallCenterRepresentatives: input.candidates.filter((candidate) => candidate.callerBlank).length,
    multipleDirectorLocations: [...input.multipleDirectorLocations],
    reportTotalsMatch: false,
  };
  const ambiguous = new Map<string, { name: string; reason: string; deals: number }>();
  const confirmation = new Map<string, { name: string; reason: string; deals: number }>();
  const exact = new Map<string, { name: string; employeeCode: string; deals: number }>();
  const unresolved = new Map<string, { name: string; deals: number }>();
  const statusCounts = new Map<string, number>();
  for (const deal of input.stored) statusCounts.set(deal.status, (statusCounts.get(deal.status) ?? 0) + 1);
  plan.statusPreserved = [...statusCounts.entries()].map(([status, deals]) => ({ status, deals })).sort((left, right) => left.status.localeCompare(right.status));

  for (const candidate of input.candidates) {
    for (const flag of ambiguousSalesmanNames(candidate.salesman)) {
      const key = `${flag.reason}\n${flag.name}`;
      const existing = ambiguous.get(key) ?? { ...flag, deals: 0 };
      existing.deals += 1;
      ambiguous.set(key, existing);
    }
    const parsed = salesmanTokens(candidate.salesman);
    for (const token of parsed.tokens) {
      if (input.employees) {
        const classified = classifySalesmanToken(token, input.employees);
        if (classified.outcome === 'exact') {
          const key = `${classified.employeeCode}\n${token}`;
          const existing = exact.get(key) ?? { name: token, employeeCode: classified.employeeCode, deals: 0 };
          existing.deals += 1;
          exact.set(key, existing);
        } else if (classified.outcome === 'confirmation') {
          plan.unresolvedAssignments += 1;
          const key = `${classified.reason}\n${token}`;
          const existing = confirmation.get(key) ?? { name: token, reason: classified.reason, deals: 0 };
          existing.deals += 1;
          confirmation.set(key, existing);
        } else {
          plan.unresolvedAssignments += 1;
          const existing = unresolved.get(token) ?? { name: token, deals: 0 };
          existing.deals += 1;
          unresolved.set(token, existing);
        }
      } else if ((input.mappingCounts.get(token) ?? 0) !== 1) {
        plan.unresolvedAssignments += 1;
      }
    }
    if (candidate.bookingId === '') {
      plan.skippedUnidentified += 1;
      continue;
    }
    const storedGroup = storedByBooking.get(candidate.bookingId) ?? [];
    if ((bookingCounts.get(candidate.bookingId) ?? 0) > 1) {
      plan.skippedDuplicate += 1;
      if (storedGroup.length === 1) seenStored.add(candidate.bookingId);
      continue;
    }
    if (storedGroup.length > 1) {
      plan.skippedDuplicate += 1;
      continue;
    }
    const stored = storedGroup[0];
    const locked = (candidate.sheetId !== null && input.lockedSheetIds.has(candidate.sheetId)) || (candidate.weekEnd !== null && input.lockedWeekEnds.has(candidate.weekEnd));
    if (!stored) {
      if (candidate.spreadsheetId === '' || candidate.sheetId === null) {
        plan.skippedUnidentified += 1;
      } else if (locked && input.oneTimeHistoricalImport) {
        plan.historicalInserts += 1;
        plan.historicalInsertCents += candidate.cents;
      } else if (locked) {
        plan.blockedLockedAdditions += 1;
      } else {
        plan.inserted += 1;
        plan.insertCents += candidate.cents;
      }
      continue;
    }
    seenStored.add(candidate.bookingId);
    plan.matchedStoredCents += stored.cents;
    plan.matchedMasterCents += candidate.cents;
    if (stored.cents !== candidate.cents) plan.matchedCentDifferences += 1;
    if (stored.spreadsheetId === candidate.spreadsheetId && stored.sheetId === candidate.sheetId) plan.sameSourceMatches += 1;
    else plan.crossSpreadsheetMatches += 1;
    if (candidate.sheetId !== null && stored.sheetId !== candidate.sheetId) plan.crossSheetMatches += 1;
    if (candidate.spreadsheetId === '' || candidate.sheetId === null) {
      plan.skippedUnidentified += 1;
      continue;
    }
    if (input.oneTimeHistoricalImport) {
      continue;
    }
    if (stored.paid || stored.hasCorrection || stored.hasPayInput) {
      plan.skippedPreserved += 1;
      continue;
    }
    if (locked) {
      plan.skippedLocked += 1;
      continue;
    }
    if (stored.cents === candidate.cents && stored.showCode === candidate.showCode && stored.salesman === candidate.salesman) {
      plan.unchanged += 1;
    } else {
      plan.updated += 1;
    }
  }
  const absent = new Map<string, { show: string; deals: number; cents: number }>();
  const present = new Map<string, { show: string; deals: number; cents: number }>();
  for (const deal of input.stored) {
    if (seenStored.has(deal.bookingId) || (storedByBooking.get(deal.bookingId)?.length ?? 0) > 1) continue;
    const bucket = manifestBookingIds.has(deal.bookingId) ? present : absent;
    const show = deal.showName || 'Show name not stored';
    const existing = bucket.get(show) ?? { show, deals: 0, cents: 0 };
    existing.deals += 1;
    existing.cents += deal.cents;
    bucket.set(show, existing);
  }
  plan.keptStoredDeals = input.stored.length - seenStored.size;
  plan.absentFromManifest = [...absent.values()].reduce((sum, row) => sum + row.deals, 0);
  plan.onManifestNotWritten = [...present.values()].reduce((sum, row) => sum + row.deals, 0);
  plan.absentByShow = [...absent.values()].sort((left, right) => right.deals - left.deals || left.show.localeCompare(right.show));
  plan.onManifestNotWrittenByShow = [...present.values()].sort((left, right) => right.deals - left.deals || left.show.localeCompare(right.show));
  plan.ambiguousNames = [...ambiguous.values()].sort((left, right) => right.deals - left.deals || left.name.localeCompare(right.name));
  const spellings = new Map<string, { name: string; deals: number }[]>();
  for (const row of unresolved.values()) {
    const key = compactName(row.name);
    const group = spellings.get(key) ?? [];
    group.push(row);
    spellings.set(key, group);
  }
  for (const group of spellings.values()) {
    if (group.length < 2) continue;
    const label = group.map((row) => row.name).sort((left, right) => left.localeCompare(right)).join(', ');
    const deals = group.reduce((sum, row) => sum + row.deals, 0);
    confirmation.set(`spelling\n${label}`, {
      name: label,
      reason: 'The same spelling appears in more than one form. The forms were not combined or assigned.',
      deals,
    });
    for (const row of group) unresolved.delete(row.name);
  }
  plan.confirmationRequired = [...confirmation.values()].sort((left, right) => right.deals - left.deals || left.name.localeCompare(right.name));
  plan.exactAssignments = [...exact.values()].sort((left, right) => right.deals - left.deals || left.name.localeCompare(right.name));
  plan.unresolvedNames = [...unresolved.values()].sort((left, right) => right.deals - left.deals || left.name.localeCompare(right.name));
  plan.reportTotalsMatch = plan.writtenDeals === input.expectedDeals && plan.writtenCents === input.expectedCents;
  plan.expectedDealsAfterImport = input.stored.length + plan.inserted + plan.historicalInserts;
  plan.expectedCentsAfterImport = plan.preservedStoredCents + plan.insertCents + plan.historicalInsertCents;
  return plan;
}
