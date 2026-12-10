/**
 * Classifies manifest rows by their text.
 * Session labels match the verified weekday-and-time form, such as "Wednesday 3PM".
 * Header rows match the verified column labels. Neither check uses a fixed sheet row.
 */

const HEADER_COLUMNS: readonly (readonly [number, string])[] = [
  [0, 'booking id'],
  [1, 'first name'],
  [2, 'last name'],
  [3, 'email'],
  [5, 'cell'],
  [6, 'location'],
  [7, 'time'],
  [8, 'resort name'],
  [9, 'caller name'],
  [10, 'team'],
  [11, 'booking date'],
  [12, 'conf/cxl'],
  [13, 'show'],
  [14, 'salesman'],
  [15, 'amount'],
  [16, 'pop/nq reason'],
  [17, 'notes'],
];

const PREVIEW_COLUMN_COUNT = 18;

const sessionPattern = /^(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday) \d{1,2}(AM|PM)$/i;

export type ManifestSession = {
  kind: 'session';
  sourceRow: number;
  label: string;
};

export type ManifestHeading = {
  kind: 'heading';
  sourceRow: number;
  text: string;
};

export type ManifestRecord = {
  kind: 'record';
  sourceRow: number;
  sectionLabel: string | null;
  bookingId: string;
  firstName: string;
  lastName: string;
  email: string;
  columnE: string;
  cell: string;
  location: string;
  time: string;
  resortName: string;
  callerName: string;
  team: string;
  bookingDate: string;
  confCxl: string;
  showCode: string;
  salesman: string;
  salePrice: string;
  popNqReason: string;
  /**
   * Master Manifest column C for this tour. Presenter/podium is the same person for now.
   * Omitted on cloned-tab rows that still use the show header. Blank means unassigned.
   */
  director?: string;
  /** False when a saved report was stored before the POP/NQ reason cell was kept. Omitted means the cell was read. */
  tourReasonCaptured?: boolean;
  notes: string;
};

export type ManifestEntry = ManifestSession | ManifestHeading | ManifestRecord;

export type ManifestCounts = {
  headerRows: number;
  blankRows: number;
  sessionRows: number;
  headingRows: number;
  records: number;
};

export type ManifestGridPreview = {
  entries: ManifestEntry[];
  counts: ManifestCounts;
  outsideColumnRows: number[];
  teamLeadCell: string | null;
};

const TEAM_LEAD_ROW = 12;
const TEAM_LEAD_COLUMN = 4;

function cell(row: readonly unknown[], index: number): string {
  if (index >= PREVIEW_COLUMN_COUNT) {
    return '';
  }
  return textAt(row, index);
}

function textAt(row: readonly unknown[], index: number): string {
  const value = row[index];
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Object.is(value, -0) ? '0' : String(value);
  }
  if (typeof value === 'boolean') {
    return value ? 'TRUE' : 'FALSE';
  }
  return '';
}

function isBlank(row: readonly unknown[]): boolean {
  for (let index = 0; index < PREVIEW_COLUMN_COUNT; index += 1) {
    if (cell(row, index) !== '') {
      return false;
    }
  }
  return true;
}

type ManifestColumns = {
  firstName: number;
  lastName: number;
  email: number;
  cell: number;
  location: number;
  time: number;
  resortName: number;
  callerName: number;
  team: number;
  bookingDate: number;
  confCxl: number;
  showCode: number;
  salesman: number;
  salePrice: number;
  popNqReason: number;
  notes: number;
};

const FIXED_COLUMNS: ManifestColumns = {
  firstName: 1,
  lastName: 2,
  email: 3,
  cell: 5,
  location: 6,
  time: 7,
  resortName: 8,
  callerName: 9,
  team: 10,
  bookingDate: 11,
  confCxl: 12,
  showCode: 13,
  salesman: 14,
  salePrice: 15,
  popNqReason: 16,
  notes: 17,
};

function rowLabels(row: readonly unknown[]): string[] {
  const labels: string[] = [];
  const width = Math.max(row.length, PREVIEW_COLUMN_COUNT);
  for (let index = 0; index < width; index += 1) {
    labels.push(textAt(row, index).toLowerCase());
  }
  return labels;
}

function columnsFromHeader(row: readonly unknown[]): ManifestColumns | null {
  const labels = rowLabels(row);
  if (labels[1] !== 'first name' || (labels[0] !== '' && labels[0] !== 'booking id')) {
    return null;
  }
  const required = [
    'last name',
    'email',
    'cell',
    'location',
    'time',
    'resort name',
    'caller name',
    'team',
    'booking date',
    'conf/cxl',
    'show',
    'salesman',
    'amount',
    'notes',
  ];
  if (required.some((label) => !labels.includes(label))) {
    return null;
  }
  return {
    firstName: labels.indexOf('first name'),
    lastName: labels.indexOf('last name'),
    email: labels.indexOf('email'),
    cell: labels.indexOf('cell'),
    location: labels.indexOf('location'),
    time: labels.indexOf('time'),
    resortName: labels.indexOf('resort name'),
    callerName: labels.indexOf('caller name'),
    team: labels.indexOf('team'),
    bookingDate: labels.indexOf('booking date'),
    confCxl: labels.indexOf('conf/cxl'),
    showCode: labels.indexOf('show'),
    salesman: labels.indexOf('salesman'),
    salePrice: labels.indexOf('amount'),
    popNqReason: labels.indexOf('pop/nq reason'),
    notes: labels.indexOf('notes'),
  };
}

function missingBookingIdHeader(row: readonly unknown[]): boolean {
  const labels = rowLabels(row);
  return (
    labels[0] === 'first name' &&
    labels.includes('amount') &&
    labels.includes('salesman') &&
    labels.includes('show') &&
    !labels.includes('booking id')
  );
}

export type ManifestSheetInspection = {
  layout: 'standard' | 'missing-booking-id' | 'unrecognized';
  yearCell: string | null;
};

export function inspectManifestSheet(rows: readonly (readonly unknown[])[]): ManifestSheetInspection {
  const standard = rows.some((row) => columnsFromHeader(row) !== null);
  if (standard) {
    const year = textAt(rows[0] ?? [], 2);
    return { layout: 'standard', yearCell: year === '' ? null : year };
  }
  if (rows.some((row) => missingBookingIdHeader(row))) {
    const year = textAt(rows[0] ?? [], 1);
    return { layout: 'missing-booking-id', yearCell: year === '' ? null : year };
  }
  return { layout: 'unrecognized', yearCell: null };
}

function isHeader(row: readonly unknown[]): boolean {
  return columnsFromHeader(row) !== null || HEADER_COLUMNS.every(([index, label]) => cell(row, index).toLowerCase() === label);
}

function mappedCell(row: readonly unknown[], index: number): string {
  if (index < 0) {
    return '';
  }
  return textAt(row, index);
}

function isBookingIdLabel(value: string): boolean {
  return value.toLowerCase() === 'booking id';
}

function isSessionLabel(value: string): boolean {
  return sessionPattern.test(value);
}

function headingText(row: readonly unknown[]): string {
  const parts: string[] = [];
  for (let index = 0; index < PREVIEW_COLUMN_COUNT; index += 1) {
    const value = cell(row, index);
    if (value !== '') {
      parts.push(value);
    }
  }
  return parts.join(' · ');
}

export function previewLogSummary(counts: ManifestCounts): string {
  return `records=${counts.records} sessions=${counts.sessionRows} headings=${counts.headingRows} headers=${counts.headerRows} blanks=${counts.blankRows}`;
}

function hasTextBeyondPreview(row: readonly unknown[]): boolean {
  for (let index = PREVIEW_COLUMN_COUNT; index < row.length; index += 1) {
    if (textAt(row, index) !== '') {
      return true;
    }
  }
  return false;
}

export function parseManifestGrid(rows: readonly (readonly unknown[])[]): ManifestGridPreview {
  const entries: ManifestEntry[] = [];
  const outsideColumnRows: number[] = [];
  const counts: ManifestCounts = {
    headerRows: 0,
    blankRows: 0,
    sessionRows: 0,
    headingRows: 0,
    records: 0,
  };
  let sectionLabel: string | null = null;
  const inspection = inspectManifestSheet(rows);
  if (inspection.layout === 'missing-booking-id') {
    return { entries, counts, outsideColumnRows, teamLeadCell: teamLeadCell(rows) };
  }
  const columns = rows.map((row) => columnsFromHeader(row)).find((column) => column !== null) ?? FIXED_COLUMNS;

  rows.forEach((row, index) => {
    const sourceRow = index + 1;
    if (isBlank(row)) {
      counts.blankRows += 1;
      return;
    }
    if (isHeader(row)) {
      counts.headerRows += 1;
      return;
    }
    const bookingId = cell(row, 0);
    if (bookingId !== '' && !isBookingIdLabel(bookingId)) {
      counts.records += 1;
      if (hasTextBeyondPreview(row)) {
        outsideColumnRows.push(sourceRow);
      }
      entries.push({
        kind: 'record',
        sourceRow,
        sectionLabel,
        bookingId,
        firstName: mappedCell(row, columns.firstName),
        lastName: mappedCell(row, columns.lastName),
        email: mappedCell(row, columns.email),
        columnE: cell(row, 4),
        cell: mappedCell(row, columns.cell),
        location: mappedCell(row, columns.location),
        time: mappedCell(row, columns.time),
        resortName: mappedCell(row, columns.resortName),
        callerName: mappedCell(row, columns.callerName),
        team: mappedCell(row, columns.team),
        bookingDate: mappedCell(row, columns.bookingDate),
        confCxl: mappedCell(row, columns.confCxl),
        showCode: mappedCell(row, columns.showCode),
        salesman: mappedCell(row, columns.salesman),
        salePrice: mappedCell(row, columns.salePrice),
        popNqReason: mappedCell(row, columns.popNqReason),
        notes: mappedCell(row, columns.notes),
      });
      return;
    }
    const session = cell(row, 1);
    if (isSessionLabel(session)) {
      counts.sessionRows += 1;
      sectionLabel = session;
      entries.push({ kind: 'session', sourceRow, label: session });
      return;
    }
    const text = headingText(row);
    if (text === '') {
      counts.blankRows += 1;
      return;
    }
    counts.headingRows += 1;
    entries.push({ kind: 'heading', sourceRow, text });
  });

  return { entries, counts, outsideColumnRows, teamLeadCell: teamLeadCell(rows) };
}

function teamLeadCell(rows: readonly (readonly unknown[])[]): string | null {
  const row = rows[TEAM_LEAD_ROW - 1];
  if (!row) {
    return null;
  }
  return textAt(row, TEAM_LEAD_COLUMN);
}
