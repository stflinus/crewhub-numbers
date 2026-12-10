import {
  MANIFEST_SPREADSHEET_ID,
  VERIFIED_MANIFEST_SHOWS,
  type TabCoverage,
  type VerifiedManifestShow,
} from './manifest-source';
import { DEVELOPMENT_MASTER_SPREADSHEET_ID } from './development-master-sheet';
import type { ManifestCounts, ManifestEntry, ManifestRecord } from './parse-manifest-sheet';

export type ManifestShowPreview = {
  spreadsheetId: string;
  tab: string;
  sheetId: number;
  range: string;
  coverage: TabCoverage | null;
  outsideColumnRows: number[];
  teamLeadCell: string | null;
  counts: ManifestCounts;
  entries: ManifestEntry[];
  showStart: string;
  showEnd: string;
};

export type MissingShowPreview = {
  tab: string;
  sheetId: number;
  reason: string;
};

export type ManifestPreviewPayload = {
  spreadsheetId: string;
  tab: string;
  sheetId: number;
  range: string;
  coverage: TabCoverage | null;
  outsideColumnRows: number[];
  teamLeadCell: string | null;
  counts: ManifestCounts;
  entries: ManifestEntry[];
  shows: ManifestShowPreview[];
  missingShows: MissingShowPreview[];
};

const forbiddenKeys = new Set([
  'paymentStatus',
  'officeStatus',
  'officeCancellation',
  'dealStatus',
  'deed',
  'employeeId',
]);

const recordKeys = [
  'kind',
  'sourceRow',
  'sectionLabel',
  'bookingId',
  'firstName',
  'lastName',
  'email',
  'columnE',
  'cell',
  'location',
  'time',
  'resortName',
  'callerName',
  'team',
  'bookingDate',
  'confCxl',
  'showCode',
  'salesman',
  'salePrice',
  'popNqReason',
  'notes',
] as const;

function isSourceRow(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

function isText(value: unknown): value is string {
  return typeof value === 'string';
}

function hasForbiddenKey(value: object): boolean {
  return Object.keys(value).some((key) => forbiddenKeys.has(key));
}

function parseRecord(value: Record<string, unknown>): ManifestRecord | null {
  if (value.kind !== 'record' || !isSourceRow(value.sourceRow)) {
    return null;
  }
  if (!(value.sectionLabel === null || isText(value.sectionLabel))) {
    return null;
  }
  if (!isText(value.bookingId)) {
    return null;
  }
  for (const key of recordKeys) {
    if (key === 'kind' || key === 'sourceRow' || key === 'sectionLabel' || key === 'bookingId') {
      continue;
    }
    if (!isText(value[key])) {
      return null;
    }
  }
  return {
    kind: 'record',
    sourceRow: value.sourceRow,
    sectionLabel: value.sectionLabel,
    bookingId: value.bookingId,
    firstName: value.firstName as string,
    lastName: value.lastName as string,
    email: value.email as string,
    columnE: value.columnE as string,
    cell: value.cell as string,
    location: value.location as string,
    time: value.time as string,
    resortName: value.resortName as string,
    callerName: value.callerName as string,
    team: value.team as string,
    bookingDate: value.bookingDate as string,
    confCxl: value.confCxl as string,
    showCode: value.showCode as string,
    salesman: value.salesman as string,
    salePrice: value.salePrice as string,
    popNqReason: value.popNqReason as string,
    notes: value.notes as string,
  };
}

function parseEntry(value: unknown): ManifestEntry | null {
  if (!value || typeof value !== 'object' || hasForbiddenKey(value)) {
    return null;
  }
  const entry = value as Record<string, unknown>;
  if (entry.kind === 'session') {
    if (!isSourceRow(entry.sourceRow) || !isText(entry.label) || entry.label.trim() === '') {
      return null;
    }
    return { kind: 'session', sourceRow: entry.sourceRow, label: entry.label };
  }
  if (entry.kind === 'heading') {
    if (!isSourceRow(entry.sourceRow) || !isText(entry.text) || entry.text.trim() === '') {
      return null;
    }
    return { kind: 'heading', sourceRow: entry.sourceRow, text: entry.text };
  }
  if (entry.kind === 'record') {
    return parseRecord(entry);
  }
  return null;
}

function isReadRange(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z]+1:[A-Z]+[1-9][0-9]*$/.test(value);
}

function parseCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    return null;
  }
  return value;
}

function parseCoverage(value: unknown): TabCoverage | null | undefined {
  if (value == null) {
    return null;
  }
  if (!value || typeof value !== 'object') {
    return undefined;
  }
  const coverage = value as Record<string, unknown>;
  const gridRows = coverage.gridRows === null ? null : parseCount(coverage.gridRows);
  const gridColumns = coverage.gridColumns === null ? null : parseCount(coverage.gridColumns);
  const requestedRows = parseCount(coverage.requestedRows);
  const requestedColumns = parseCount(coverage.requestedColumns);
  if (
    (coverage.gridRows !== null && gridRows === null) ||
    (coverage.gridColumns !== null && gridColumns === null) ||
    requestedRows === null ||
    requestedColumns === null ||
    !isReadRange(coverage.requestedRange) ||
    typeof coverage.complete !== 'boolean'
  ) {
    return undefined;
  }
  const complete =
    coverage.complete === true &&
    gridRows !== null &&
    gridColumns !== null &&
    requestedRows >= gridRows &&
    requestedColumns >= gridColumns;
  if (coverage.complete !== complete) {
    return undefined;
  }
  return {
    gridRows,
    gridColumns,
    requestedRows,
    requestedColumns,
    requestedRange: coverage.requestedRange,
    complete,
  };
}

function parseTeamLeadCell(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  return value.trim();
}

function parseOutsideRows(value: unknown): number[] | null {
  if (value == null) {
    return [];
  }
  if (!Array.isArray(value) || !value.every((row) => typeof row === 'number' && Number.isInteger(row) && row >= 1)) {
    return null;
  }
  return value;
}

function parseCounts(value: unknown): ManifestCounts | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const counts = value as Record<string, unknown>;
  const names = ['headerRows', 'blankRows', 'sessionRows', 'headingRows', 'records'] as const;
  const parsed = {} as ManifestCounts;
  for (const name of names) {
    const count = counts[name];
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) {
      return null;
    }
    parsed[name] = count;
  }
  return parsed;
}

function isKnownSpreadsheetId(value: unknown): value is string {
  return value === MANIFEST_SPREADSHEET_ID || value === DEVELOPMENT_MASTER_SPREADSHEET_ID;
}

export function interpretManifestPreview(data: unknown): { status: 'ready'; preview: ManifestPreviewPayload } | { status: 'invalid' } {
  if (!data || typeof data !== 'object' || hasForbiddenKey(data)) {
    return { status: 'invalid' };
  }
  const body = data as Record<string, unknown>;
  // Diagnostic Google Master preview is not a pay/admin booking list.
  if (body.readOnly === true) {
    return { status: 'invalid' };
  }
  if (!isKnownSpreadsheetId(body.spreadsheetId)) {
    return { status: 'invalid' };
  }
  if (Array.isArray(body.entries)) {
    for (const entry of body.entries) {
      if (!parseEntry(entry)) {
        return { status: 'invalid' };
      }
    }
  }
  const shows = Array.isArray(body.shows) ? parseShows(body.shows, body.spreadsheetId) : [];
  const legacy = shows.length === 0 ? parseLegacyShow(body) : null;
  const loaded = shows.length > 0 ? shows : legacy ? [legacy] : [];
  if (loaded.length === 0) {
    return { status: 'invalid' };
  }
  const first = loaded[0];
  if (!first) {
    return { status: 'invalid' };
  }
  return {
    status: 'ready',
    preview: {
      spreadsheetId: body.spreadsheetId,
      tab: first.tab,
      sheetId: first.sheetId,
      range: first.range,
      coverage: first.coverage,
      outsideColumnRows: first.outsideColumnRows,
      teamLeadCell: first.teamLeadCell,
      counts: first.counts,
      entries: first.entries,
      shows: loaded,
      missingShows: parseMissingShows(body.missingShows, loaded),
    },
  };
}

function verifiedShow(tab: unknown, sheetId: unknown): VerifiedManifestShow | null {
  if (typeof tab !== 'string' || typeof sheetId !== 'number' || !Number.isInteger(sheetId)) {
    return null;
  }
  return VERIFIED_MANIFEST_SHOWS.find((show) => show.title === tab && show.sheetId === sheetId) ?? null;
}

function parseLegacyShow(body: Record<string, unknown>): ManifestShowPreview | null {
  const verified = verifiedShow(body.tab, body.sheetId);
  if (!verified || !isReadRange(body.range) || !Array.isArray(body.entries)) {
    return null;
  }
  return parseShowBody(body, MANIFEST_SPREADSHEET_ID, verified.title, verified.sheetId, verified.showStart, verified.showEnd);
}

function parseShows(value: unknown[], spreadsheetId: string): ManifestShowPreview[] {
  const shows: ManifestShowPreview[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const body = item as Record<string, unknown>;
    const parsed =
      spreadsheetId === MANIFEST_SPREADSHEET_ID
        ? (() => {
            const verified = verifiedShow(body.tab, body.sheetId);
            return verified ? parseShowBody(body, spreadsheetId, verified.title, verified.sheetId, verified.showStart, verified.showEnd) : null;
          })()
        : parseMasterShowBody(body, spreadsheetId);
    if (parsed && !shows.some((show) => show.sheetId === parsed.sheetId)) {
      shows.push(parsed);
    }
  }
  return shows;
}

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function parseMasterShowBody(body: Record<string, unknown>, spreadsheetId: string): ManifestShowPreview | null {
  const tab = typeof body.tab === 'string' ? body.tab.trim() : '';
  const sheetId = body.sheetId;
  if (
    tab === '' ||
    typeof sheetId !== 'number' ||
    !Number.isInteger(sheetId) ||
    sheetId <= 0 ||
    !isIsoDate(body.showStart) ||
    !isIsoDate(body.showEnd)
  ) {
    return null;
  }
  return parseShowBody(body, spreadsheetId, tab, sheetId, body.showStart, body.showEnd);
}

function parseShowBody(
  body: Record<string, unknown>,
  spreadsheetId: string,
  tab: string,
  sheetId: number,
  showStart: string,
  showEnd: string,
): ManifestShowPreview | null {
  if (!isReadRange(body.range) || !Array.isArray(body.entries)) {
    return null;
  }
  const counts = parseCounts(body.counts);
  const coverage = parseCoverage(body.coverage);
  const outsideColumnRows = parseOutsideRows(body.outsideColumnRows);
  if (!counts || coverage === undefined || !outsideColumnRows) {
    return null;
  }
  const entries: ManifestEntry[] = [];
  for (const entry of body.entries) {
    const parsed = parseEntry(entry);
    if (!parsed) {
      return null;
    }
    entries.push(parsed);
  }
  return {
    spreadsheetId,
    tab,
    sheetId,
    range: body.range,
    coverage,
    outsideColumnRows,
    teamLeadCell: parseTeamLeadCell(body.teamLeadCell),
    counts,
    entries,
    showStart,
    showEnd,
  };
}

function parseMissingShows(value: unknown, loaded: readonly ManifestShowPreview[]): MissingShowPreview[] {
  const listed: MissingShowPreview[] = [];
  if (Array.isArray(value)) {
    for (const item of value) {
      if (!item || typeof item !== 'object') {
        continue;
      }
      const row = item as Record<string, unknown>;
      if (typeof row.tab !== 'string' || typeof row.sheetId !== 'number' || typeof row.reason !== 'string') {
        continue;
      }
      if (!listed.some((show) => show.sheetId === row.sheetId)) {
        listed.push({ tab: row.tab, sheetId: row.sheetId, reason: row.reason });
      }
    }
  }
  for (const verified of VERIFIED_MANIFEST_SHOWS) {
    if (loaded.some((show) => show.sheetId === verified.sheetId) || listed.some((show) => show.sheetId === verified.sheetId)) {
      continue;
    }
    listed.push({
      tab: verified.title,
      sheetId: verified.sheetId,
      reason: 'The verified show was not in the spreadsheet read.',
    });
  }
  return listed;
}
