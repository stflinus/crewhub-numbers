import type { ShowHeaderAssignment, ShowTaggedRecord } from './show-report';
import type { TabCoverage } from '../supabase/functions/_shared/manifest-source';
import type { ManifestRecord } from '../supabase/functions/_shared/parse-manifest-sheet';

export type SavedReportShow = {
  spreadsheetId: string;
  tab: string;
  sheetId: number;
  range: string;
  coverage: TabCoverage | null;
  outsideColumnRows: number[];
  teamLeadCell: string | null;
  presenterName: string | null;
  directorName: string | null;
  headerNote: string | null;
  headerInspected: boolean;
  counts: {
    headerRows: number;
    blankRows: number;
    sessionRows: number;
    headingRows: number;
    records: number;
  };
  entries: ManifestRecord[];
  showStart: string;
  showEnd: string;
};

export type SavedReportGap = {
  spreadsheetId: string;
  tab: string;
  sheetId: number;
  reason: string;
};

export type SavedReportMeta = {
  spreadsheetId: string;
  syncedAt: string;
  incomplete: boolean;
  showCount: number;
  rowCount: number;
};

export type SavedReportFailure = {
  at: string;
  spreadsheetId: string;
  message: string;
};

export type SavedReportSnapshot = {
  syncedAt: string;
  incomplete: boolean;
  access: 'current' | 'delayed';
  releaseThrough: string | null;
  lastFailure: SavedReportFailure | null;
  snapshots: SavedReportMeta[];
  shows: SavedReportShow[];
  missingShows: SavedReportGap[];
};

export type ReportSnapshotRead =
  | { status: 'ready'; snapshot: SavedReportSnapshot }
  | { status: 'empty'; lastFailure: SavedReportFailure | null }
  | { status: 'invalid' };

const rangePattern = /^[A-Z]+1:[A-Z]+[1-9][0-9]*$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const spreadsheetPattern = /^[A-Za-z0-9_-]{8,200}$/;

export function reportShowKey(spreadsheetId: string, sheetId: number): string {
  return `${spreadsheetId}:${sheetId}`;
}

export function parseReportShowKey(value: string): { spreadsheetId: string; sheetId: number } | null {
  const split = value.lastIndexOf(':');
  if (split <= 0) {
    return null;
  }
  const spreadsheetId = value.slice(0, split);
  const sheetId = Number(value.slice(split + 1));
  if (!spreadsheetPattern.test(spreadsheetId) || !Number.isSafeInteger(sheetId) || sheetId <= 0) {
    return null;
  }
  return { spreadsheetId, sheetId };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function whole(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function positive(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function optionalPerson(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.length > 80) {
    return undefined;
  }
  return trimmed;
}

function optionalNote(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  if (typeof value !== 'string' || value.length > 500) {
    return undefined;
  }
  return value;
}

function optionalFlag(value: unknown): boolean | undefined {
  if (value === undefined || value === null) {
    return false;
  }
  return typeof value === 'boolean' ? value : undefined;
}

function coverage(value: unknown): TabCoverage | null | undefined {
  if (value == null) {
    return null;
  }
  if (!isObject(value)) {
    return undefined;
  }
  const gridRows = value.gridRows === null ? null : positive(value.gridRows);
  const gridColumns = value.gridColumns === null ? null : positive(value.gridColumns);
  const requestedRows = positive(value.requestedRows);
  const requestedColumns = positive(value.requestedColumns);
  if (
    (value.gridRows !== null && gridRows === null) ||
    (value.gridColumns !== null && gridColumns === null) ||
    requestedRows === null ||
    requestedColumns === null ||
    typeof value.requestedRange !== 'string' ||
    !rangePattern.test(value.requestedRange) ||
    typeof value.complete !== 'boolean'
  ) {
    return undefined;
  }
  const complete =
    value.complete === true &&
    gridRows !== null &&
    gridColumns !== null &&
    requestedRows >= gridRows &&
    requestedColumns >= gridColumns;
  if (value.complete !== complete) {
    return undefined;
  }
  return {
    gridRows,
    gridColumns,
    requestedRows,
    requestedColumns,
    requestedRange: value.requestedRange,
    complete,
  };
}

function counts(value: unknown): SavedReportShow['counts'] | null {
  if (!isObject(value)) {
    return null;
  }
  const headerRows = whole(value.headerRows);
  const blankRows = whole(value.blankRows);
  const sessionRows = whole(value.sessionRows);
  const headingRows = whole(value.headingRows);
  const records = whole(value.records);
  if (headerRows === null || blankRows === null || sessionRows === null || headingRows === null || records === null) {
    return null;
  }
  return { headerRows, blankRows, sessionRows, headingRows, records };
}

function record(value: unknown): ManifestRecord | null {
  if (!isObject(value) || positive(value.sourceRow) === null) {
    return null;
  }
  const bookingId = text(value.bookingId);
  const team = text(value.team);
  const confCxl = text(value.confCxl);
  const showCode = text(value.showCode);
  const salesman = text(value.salesman);
  const salePrice = text(value.salePrice);
  // Blank booking IDs stay in sales reporting until support or admin corrects them.
  if (bookingId === null || team === null || confCxl === null || showCode === null || salesman === null || salePrice === null) {
    return null;
  }
  if (!(value.sectionLabel == null || typeof value.sectionLabel === 'string')) {
    return null;
  }
  const tourReason = readTourReason(value);
  if (!tourReason) {
    return null;
  }
  const director =
    Object.prototype.hasOwnProperty.call(value, 'director')
      ? text(value.director)
      : undefined;
  if (director === null) {
    return null;
  }
  return {
    kind: 'record',
    sourceRow: value.sourceRow as number,
    sectionLabel: value.sectionLabel ?? null,
    bookingId,
    firstName: '',
    lastName: '',
    email: '',
    columnE: '',
    cell: '',
    location: '',
    time: '',
    resortName: '',
    callerName: '',
    team,
    bookingDate: '',
    confCxl,
    showCode,
    salesman,
    salePrice,
    popNqReason: tourReason.reason,
    tourReasonCaptured: tourReason.captured,
    ...(director !== undefined ? { director } : {}),
    notes: '',
  };
}

function readTourReason(value: Record<string, unknown>): { reason: string; captured: boolean } | null {
  if (!Object.prototype.hasOwnProperty.call(value, 'popNqReason') || value.popNqReason === null) {
    return { reason: '', captured: false };
  }
  if (typeof value.popNqReason !== 'string' || value.popNqReason.length > 500) {
    return null;
  }
  const reason = value.popNqReason.trim();
  if (reason.length > 500) {
    return null;
  }
  return { reason, captured: true };
}

function show(value: unknown): SavedReportShow | null {
  if (!isObject(value) || typeof value.spreadsheetId !== 'string' || !spreadsheetPattern.test(value.spreadsheetId)) {
    return null;
  }
  const sheetId = positive(value.sheetId);
  const tab = text(value.tab);
  const showStart = text(value.showStart);
  const showEnd = text(value.showEnd);
  const range = text(value.range);
  const parsedCounts = counts(value.counts);
  const parsedCoverage = coverage(value.coverage);
  if (
    sheetId === null ||
    !tab ||
    tab.trim() === '' ||
    !showStart ||
    !datePattern.test(showStart) ||
    !showEnd ||
    !datePattern.test(showEnd) ||
    !range ||
    !rangePattern.test(range) ||
    !parsedCounts ||
    parsedCoverage === undefined ||
    !Array.isArray(value.outsideColumnRows) ||
    !Array.isArray(value.records) ||
    !(value.teamLeadCell == null || typeof value.teamLeadCell === 'string')
  ) {
    return null;
  }
  const presenterName = optionalPerson(value.presenterName);
  const directorName = optionalPerson(value.directorName);
  const headerNote = optionalNote(value.headerNote);
  const headerInspected = optionalFlag(value.headerInspected);
  if (presenterName === undefined || directorName === undefined || headerNote === undefined || headerInspected === undefined) {
    return null;
  }
  const outsideColumnRows: number[] = [];
  for (const row of value.outsideColumnRows) {
    const parsed = positive(row);
    if (parsed === null) {
      return null;
    }
    outsideColumnRows.push(parsed);
  }
  const entries: ManifestRecord[] = [];
  const seen = new Set<number>();
  for (const item of value.records) {
    const parsed = record(item);
    if (!parsed || seen.has(parsed.sourceRow)) {
      return null;
    }
    seen.add(parsed.sourceRow);
    entries.push(parsed);
  }
  return {
    spreadsheetId: value.spreadsheetId,
    tab,
    sheetId,
    range,
    coverage: parsedCoverage,
    outsideColumnRows,
    teamLeadCell: value.teamLeadCell ?? null,
    presenterName,
    directorName,
    headerNote,
    headerInspected,
    counts: parsedCounts,
    entries,
    showStart,
    showEnd,
  };
}

function gap(value: unknown): SavedReportGap | null {
  if (!isObject(value) || typeof value.spreadsheetId !== 'string' || !spreadsheetPattern.test(value.spreadsheetId)) {
    return null;
  }
  const sheetId = positive(value.sheetId);
  if (sheetId === null || typeof value.tab !== 'string' || value.tab.trim() === '' || typeof value.reason !== 'string' || value.reason.trim() === '') {
    return null;
  }
  return { spreadsheetId: value.spreadsheetId, tab: value.tab, sheetId, reason: value.reason };
}

function failure(value: unknown): SavedReportFailure | null {
  if (value == null) {
    return null;
  }
  if (
    !isObject(value) ||
    typeof value.at !== 'string' ||
    typeof value.message !== 'string' ||
    value.message.trim() === '' ||
    typeof value.spreadsheetId !== 'string' ||
    !spreadsheetPattern.test(value.spreadsheetId)
  ) {
    return null;
  }
  return { at: value.at, spreadsheetId: value.spreadsheetId, message: value.message };
}

function meta(value: unknown): SavedReportMeta | null {
  if (!isObject(value) || typeof value.spreadsheetId !== 'string' || !spreadsheetPattern.test(value.spreadsheetId)) {
    return null;
  }
  const showCount = whole(value.showCount);
  const rowCount = whole(value.rowCount);
  if (typeof value.syncedAt !== 'string' || typeof value.incomplete !== 'boolean' || showCount === null || rowCount === null) {
    return null;
  }
  return {
    spreadsheetId: value.spreadsheetId,
    syncedAt: value.syncedAt,
    incomplete: value.incomplete,
    showCount,
    rowCount,
  };
}

/** Reads the admin snapshot. An empty result means sync has not published a report. */
export function readReportSnapshot(data: unknown): ReportSnapshotRead {
  if (!isObject(data) || !Array.isArray(data.snapshots) || !Array.isArray(data.shows) || !Array.isArray(data.missingShows)) {
    return { status: 'invalid' };
  }
  const lastFailure = failure(data.lastFailure);
  if (data.lastFailure != null && !lastFailure) {
    return { status: 'invalid' };
  }
  if (data.snapshots.length === 0) {
    return { status: 'empty', lastFailure };
  }
  if (typeof data.syncedAt !== 'string' || typeof data.incomplete !== 'boolean') {
    return { status: 'invalid' };
  }
  const access = data.access === undefined ? 'current' : data.access === 'current' || data.access === 'delayed' ? data.access : null;
  if (!access) {
    return { status: 'invalid' };
  }
  const releaseThrough = data.releaseThrough == null ? null : text(data.releaseThrough);
  if (data.releaseThrough != null && (releaseThrough === null || !datePattern.test(releaseThrough))) {
    return { status: 'invalid' };
  }
  if (access === 'delayed' && releaseThrough === null) {
    return { status: 'invalid' };
  }
  const snapshots: SavedReportMeta[] = [];
  for (const item of data.snapshots) {
    const parsed = meta(item);
    if (!parsed) {
      return { status: 'invalid' };
    }
    snapshots.push(parsed);
  }
  const shows: SavedReportShow[] = [];
  for (const item of data.shows) {
    const parsed = show(item);
    if (!parsed || shows.some((existing) => existing.spreadsheetId === parsed.spreadsheetId && existing.sheetId === parsed.sheetId)) {
      return { status: 'invalid' };
    }
    shows.push(parsed);
  }
  const missingShows: SavedReportGap[] = [];
  for (const item of data.missingShows) {
    const parsed = gap(item);
    if (!parsed || missingShows.some((existing) => existing.spreadsheetId === parsed.spreadsheetId && existing.sheetId === parsed.sheetId)) {
      return { status: 'invalid' };
    }
    if (shows.some((existing) => existing.spreadsheetId === parsed.spreadsheetId && existing.sheetId === parsed.sheetId)) {
      return { status: 'invalid' };
    }
    missingShows.push(parsed);
  }
  if (shows.length === 0 && access !== 'delayed') {
    return { status: 'invalid' };
  }
  return {
    status: 'ready',
    snapshot: {
      syncedAt: data.syncedAt,
      incomplete: data.incomplete,
      access,
      releaseThrough,
      lastFailure,
      snapshots,
      shows,
      missingShows,
    },
  };
}

export function reportRecords(snapshot: SavedReportSnapshot): ShowTaggedRecord[] {
  return snapshot.shows.flatMap((item) =>
    item.entries.map((entry) => ({
      ...entry,
      spreadsheetId: item.spreadsheetId,
      sheetId: item.sheetId,
      showName: item.tab,
      showStart: item.showStart,
      showEnd: item.showEnd,
    })),
  );
}

export function reportTeamLeads(snapshot: SavedReportSnapshot): Record<string, string | null> {
  return Object.fromEntries(snapshot.shows.map((item) => [reportShowKey(item.spreadsheetId, item.sheetId), item.teamLeadCell]));
}

export function reportHeaders(snapshot: SavedReportSnapshot): ShowHeaderAssignment[] {
  return snapshot.shows.map((item) => ({
    spreadsheetId: item.spreadsheetId,
    sheetId: item.sheetId,
    presenterName: item.presenterName,
    directorName: item.directorName,
    headerNote: item.headerNote,
    headerInspected: item.headerInspected,
  }));
}

/** The fields of an active office correction that change a report record. */
export type OfficeCorrectionOverlay = {
  spreadsheetId: string;
  sheetId: number;
  /** Corrected booking / client ID. Blank is allowed. */
  bookingId: string;
  /** Manifest booking ID used to find the snapshot row. */
  matchBookingId: string;
  showCode: string;
  popNqReason: string;
  salePrice: string;
  salesmanText: string;
};

/**
 * Replaces bookingId, showCode, salePrice, salesman, and popNqReason on records that match
 * an active office correction by spreadsheetId, sheetId, and the original manifest booking ID.
 * Other records are untouched. The input snapshot is not modified.
 */
export function applyOfficeCorrectionsToSnapshot(
  snapshot: SavedReportSnapshot,
  corrections: readonly OfficeCorrectionOverlay[],
): SavedReportSnapshot {
  if (corrections.length === 0) {
    return snapshot;
  }
  const byRecord = new Map<string, OfficeCorrectionOverlay>();
  for (const correction of corrections) {
    byRecord.set(`${reportShowKey(correction.spreadsheetId, correction.sheetId)}\n${correction.matchBookingId}`, correction);
  }
  return {
    ...snapshot,
    shows: snapshot.shows.map((item) => ({
      ...item,
      entries: item.entries.map((entry) => {
        const correction = byRecord.get(`${reportShowKey(item.spreadsheetId, item.sheetId)}\n${entry.bookingId}`);
        if (!correction) {
          return entry;
        }
        return {
          ...entry,
          bookingId: correction.bookingId,
          showCode: correction.showCode,
          salePrice: correction.salePrice,
          salesman: correction.salesmanText,
          popNqReason: correction.popNqReason,
          tourReasonCaptured: true,
        };
      }),
    })),
  };
}
