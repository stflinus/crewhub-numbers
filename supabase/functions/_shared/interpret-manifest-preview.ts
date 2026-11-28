import {
  MANIFEST_RANGE,
  MANIFEST_SHEET_ID,
  MANIFEST_SPREADSHEET_ID,
  MANIFEST_TAB,
} from './manifest-source';
import type { ManifestCounts, ManifestEntry, ManifestRecord } from './parse-manifest-sheet';

export type ManifestPreviewPayload = {
  spreadsheetId: typeof MANIFEST_SPREADSHEET_ID;
  tab: typeof MANIFEST_TAB;
  sheetId: typeof MANIFEST_SHEET_ID;
  range: typeof MANIFEST_RANGE;
  counts: ManifestCounts;
  entries: ManifestEntry[];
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
  if (!isText(value.bookingId) || value.bookingId.trim() === '') {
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

export function interpretManifestPreview(data: unknown): { status: 'ready'; preview: ManifestPreviewPayload } | { status: 'invalid' } {
  if (!data || typeof data !== 'object' || hasForbiddenKey(data)) {
    return { status: 'invalid' };
  }
  const body = data as Record<string, unknown>;
  if (
    body.spreadsheetId !== MANIFEST_SPREADSHEET_ID ||
    body.tab !== MANIFEST_TAB ||
    body.sheetId !== MANIFEST_SHEET_ID ||
    body.range !== MANIFEST_RANGE ||
    !Array.isArray(body.entries)
  ) {
    return { status: 'invalid' };
  }
  const counts = parseCounts(body.counts);
  if (!counts) {
    return { status: 'invalid' };
  }
  const entries: ManifestEntry[] = [];
  for (const entry of body.entries) {
    const parsed = parseEntry(entry);
    if (!parsed) {
      return { status: 'invalid' };
    }
    entries.push(parsed);
  }
  return {
    status: 'ready',
    preview: {
      spreadsheetId: MANIFEST_SPREADSHEET_ID,
      tab: MANIFEST_TAB,
      sheetId: MANIFEST_SHEET_ID,
      range: MANIFEST_RANGE,
      counts,
      entries,
    },
  };
}
