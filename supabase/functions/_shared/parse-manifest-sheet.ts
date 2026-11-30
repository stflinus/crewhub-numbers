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

function isHeader(row: readonly unknown[]): boolean {
  return HEADER_COLUMNS.every(([index, label]) => cell(row, index).toLowerCase() === label);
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
        firstName: cell(row, 1),
        lastName: cell(row, 2),
        email: cell(row, 3),
        columnE: cell(row, 4),
        cell: cell(row, 5),
        location: cell(row, 6),
        time: cell(row, 7),
        resortName: cell(row, 8),
        callerName: cell(row, 9),
        team: cell(row, 10),
        bookingDate: cell(row, 11),
        confCxl: cell(row, 12),
        showCode: cell(row, 13),
        salesman: cell(row, 14),
        salePrice: cell(row, 15),
        popNqReason: cell(row, 16),
        notes: cell(row, 17),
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
