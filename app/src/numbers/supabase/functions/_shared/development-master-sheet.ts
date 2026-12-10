/**
 * Read-only parse of the development Master tab.
 * Columns are taken by letter. A blank required cell stays blank and the row is
 * reported; no other column is copied in to fill it.
 */
import { columnName, manifestReadRange, sheetsFromMetadata, tabCoverage, type SheetProperties, type TabCoverage } from './manifest-source.ts';
import type { ManifestRecord } from './parse-manifest-sheet.ts';

export const DEVELOPMENT_MASTER_SPREADSHEET_ID = '1DR0FulcnjbR05-yxhLGG_JHV1Ry328J8Aqzlwnk-BVI';
export const DEVELOPMENT_MASTER_TAB = 'Master';
export const DEVELOPMENT_MASTER_SHEET_ID = 1242702639;

/** Fields the cloned manifest stores and this tab does not have. */
export const DEVELOPMENT_MASTER_ABSENT_FIELDS: readonly { field: string; reason: string }[] = [
  { field: 'main phone', reason: 'Column O is labeled Main Phone. The manifest record has no main-phone field, so those cells were not copied.' },
  { field: 'event end', reason: 'Column I is labeled Event End. Location dates still come from column H.' },
];

/** Column A: Row ID / Client ID. Required for Master row identity. */
const CLIENT_ID = 0;
/** Column B: Booking ID. May be blank on a written deal. */
const BOOKING_ID = 1;
const DIRECTOR = 2;
const STATE = 4;
const CITY = 5;
const SHOW_DATE = 7;
const SESSION = 9;
const FIRST_NAME = 11;
const LAST_NAME = 12;
const EMAIL = 13;
const CELL = 15;
const TIME = 17;
const RESORT = 18;
const CALLER = 19;
const TEAM = 20;
const BOOKING_DATE = 21;
const BOOKING_STATUS = 22;
const TOUR_STATUS = 23;
const SALESMAN = 24;
const AMOUNT = 25;
const POP_NQ_REASON = 26;
const NOTES = 27;
const MAPPED_LAST = NOTES;

const HEADER_LABELS: ReadonlyMap<number, readonly string[]> = new Map([
  [CLIENT_ID, ['client id', 'row id']],
  [BOOKING_ID, ['booking id']],
  [DIRECTOR, ['director', 'rep']],
  [STATE, ['state']],
  [CITY, ['city']],
  [SHOW_DATE, ['show date', 'date', 'event start']],
  [SESSION, ['session']],
  [FIRST_NAME, ['client first name', 'first name']],
  [LAST_NAME, ['client last name', 'last name']],
  [EMAIL, ['email']],
  [CELL, ['cell']],
  [TIME, ['time']],
  [RESORT, ['resort ownership', 'resort name', 'resort']],
  [CALLER, ['call center representative', 'caller name', 'caller']],
  [TEAM, ['call center team', 'team']],
  [BOOKING_DATE, ['booking date']],
  [BOOKING_STATUS, ['conf/cxl', 'confirmed or canceled', 'confirmed/canceled', 'booking status']],
  [TOUR_STATUS, ['tour status', 'show', 'actual attendance']],
  [SALESMAN, ['salesman']],
  [AMOUNT, ['written sales amount', 'amount']],
  [POP_NQ_REASON, ['pop/nq reason', 'pop/nq']],
  [NOTES, ['notes']],
]);

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const MONTH_INDEX: ReadonlyMap<string, number> = new Map(
  MONTHS.flatMap((month, index) => [
    [month.toLowerCase(), index + 1],
    [month.slice(0, 3).toLowerCase(), index + 1],
  ]),
);

const STATE_PAIRS: readonly (readonly [string, string])[] = [
  ['AL', 'Alabama'],
  ['AK', 'Alaska'],
  ['AZ', 'Arizona'],
  ['AR', 'Arkansas'],
  ['CA', 'California'],
  ['CO', 'Colorado'],
  ['CT', 'Connecticut'],
  ['DE', 'Delaware'],
  ['DC', 'District of Columbia'],
  ['FL', 'Florida'],
  ['GA', 'Georgia'],
  ['HI', 'Hawaii'],
  ['ID', 'Idaho'],
  ['IL', 'Illinois'],
  ['IN', 'Indiana'],
  ['IA', 'Iowa'],
  ['KS', 'Kansas'],
  ['KY', 'Kentucky'],
  ['LA', 'Louisiana'],
  ['ME', 'Maine'],
  ['MD', 'Maryland'],
  ['MA', 'Massachusetts'],
  ['MI', 'Michigan'],
  ['MN', 'Minnesota'],
  ['MS', 'Mississippi'],
  ['MO', 'Missouri'],
  ['MT', 'Montana'],
  ['NE', 'Nebraska'],
  ['NV', 'Nevada'],
  ['NH', 'New Hampshire'],
  ['NJ', 'New Jersey'],
  ['NM', 'New Mexico'],
  ['NY', 'New York'],
  ['NC', 'North Carolina'],
  ['ND', 'North Dakota'],
  ['OH', 'Ohio'],
  ['OK', 'Oklahoma'],
  ['OR', 'Oregon'],
  ['PA', 'Pennsylvania'],
  ['RI', 'Rhode Island'],
  ['SC', 'South Carolina'],
  ['SD', 'South Dakota'],
  ['TN', 'Tennessee'],
  ['TX', 'Texas'],
  ['UT', 'Utah'],
  ['VT', 'Vermont'],
  ['VA', 'Virginia'],
  ['WA', 'Washington'],
  ['WV', 'West Virginia'],
  ['WI', 'Wisconsin'],
  ['WY', 'Wyoming'],
];

const STATE_NAMES: ReadonlyMap<string, string> = new Map(
  STATE_PAIRS.flatMap(([abbreviation, name]) => [
    [abbreviation, name],
    [name.toLowerCase(), name],
  ]),
);

const STATE_ABBREVIATIONS: ReadonlyMap<string, string> = new Map(
  STATE_PAIRS.map(([abbreviation, name]) => [name.toLowerCase(), abbreviation]),
);

export type DevelopmentMasterException = {
  sourceRow: number;
  bookingId: string;
  reason: string;
};

export type DevelopmentMasterShow = {
  tab: string;
  /** Stable location key so each City, State — Month Year filter stays distinct. Not the Google sheet id. */
  sheetId: number;
  googleSheetId: typeof DEVELOPMENT_MASTER_SHEET_ID;
  showStart: string;
  showEnd: string;
  directorName: string | null;
  headerNote: string;
  entries: ManifestRecord[];
  /** One per entry, in the same order. Director and show date stay on the row. */
  contexts: DevelopmentMasterContext[];
  maxRow: number;
  outsideColumnRows: number[];
};

export type DevelopmentMasterContext = {
  sourceRow: number;
  showDate: string;
  director: string;
  bookingStatus: string;
  attendance: string;
};

export type DevelopmentMasterColumnProfile = {
  column: string;
  nonEmpty: number;
  distinct: number;
  shape: string;
  values?: { value: string; count: number }[];
  note: string | null;
};

export type DevelopmentMasterParse = {
  shows: DevelopmentMasterShow[];
  exceptions: DevelopmentMasterException[];
  missingFields: readonly { field: string; reason: string }[];
  unmappedColumns: string[];
  columnProfiles: DevelopmentMasterColumnProfile[];
  headerMismatches: string[];
  duplicateClientIds: number;
  outsideColumnRows: number[];
  blankRows: number;
  headerRows: number;
};

type DatedRow = {
  sourceRow: number;
  clientId: string;
  bookingId: string;
  director: string;
  city: string;
  state: string;
  stateRecognized: boolean;
  iso: string;
  month: number;
  year: number;
  attendance: string;
  record: ManifestRecord;
  outside: boolean;
};

function cell(row: readonly unknown[], index: number): string {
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

function calendarDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** One calendar day. A time stuck on the formatted cell is ignored and is not stored as an appointment. */
export function parseShowDate(value: string): { iso: string; month: number; year: number } | null {
  let text = value.trim().replace(/\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AaPp][Mm])?$/, '');
  text = text.replace(/^(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday),?\s+/i, '');
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  const monthFirst = /^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/.exec(text);
  const dayFirst = /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/.exec(text);
  let year = 0;
  let month = 0;
  let day = 0;
  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else if (us) {
    month = Number(us[1]);
    day = Number(us[2]);
    year = Number(us[3]);
  } else if (monthFirst) {
    month = MONTH_INDEX.get(monthFirst[1]!.toLowerCase()) ?? 0;
    day = Number(monthFirst[2]);
    year = Number(monthFirst[3]);
  } else if (dayFirst) {
    day = Number(dayFirst[1]);
    month = MONTH_INDEX.get(dayFirst[2]!.toLowerCase()) ?? 0;
    year = Number(dayFirst[3]);
  } else {
    return null;
  }
  const formatted = calendarDate(year, month, day);
  if (!formatted) {
    return null;
  }
  return { iso: formatted, month, year };
}

export function stateDisplayName(value: string): { name: string; recognized: boolean } {
  const trimmed = value.trim().replace(/\s+/g, ' ');
  if (trimmed === '') {
    return { name: '', recognized: false };
  }
  const known = STATE_NAMES.get(trimmed.toLowerCase()) ?? STATE_NAMES.get(trimmed.toUpperCase());
  if (known) {
    return { name: known, recognized: true };
  }
  return { name: trimmed, recognized: false };
}

/**
 * City cell often already ends in ", TX" or ", Texas". The filter keeps the city
 * and uses the full state name once.
 */
export function locationPlace(city: string, state: string): { city: string; state: string } | null {
  const stateName = state.trim().replace(/\s+/g, ' ');
  let cityName = city.trim().replace(/\s+/g, ' ');
  if (cityName === '' || stateName === '') {
    return null;
  }
  const abbreviation = STATE_ABBREVIATIONS.get(stateName.toLowerCase());
  const suffixes = abbreviation ? [abbreviation, stateName] : [stateName];
  for (const suffix of suffixes) {
    const marker = `, ${suffix}`;
    if (cityName.length > marker.length && cityName.toLowerCase().endsWith(marker.toLowerCase())) {
      cityName = cityName.slice(0, -marker.length).trim();
      break;
    }
  }
  if (cityName === '') {
    return null;
  }
  return { city: cityName, state: stateName };
}

/** City, State — Month Year. The dash is the em dash used by the location filter. */
export function locationFilterLabel(city: string, state: string, month: number, year: number): string | null {
  const monthName = MONTHS[month - 1];
  const place = locationPlace(city, state);
  if (!monthName || !place || !Number.isInteger(year)) {
    return null;
  }
  return `${place.city}, ${place.state} — ${monthName} ${year}`;
}

export function locationSheetId(label: string): number {
  let hash = 2166136261;
  for (let index = 0; index < label.length; index += 1) {
    hash ^= label.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 1_000_000_000) + 3_000_000_000;
}

function tourStatus(value: string): string {
  const key = value.trim().toLowerCase();
  if (key === 'yes') {
    return 'YES';
  }
  if (key === 'pop') {
    return 'POP';
  }
  if (key === 'nq') {
    return 'NQ';
  }
  return value.trim();
}

function singlePerson(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed === '') {
    return false;
  }
  const tokens = trimmed.split(/[/\\&,]|\s+and\s+/i).map((token) => token.trim()).filter((token) => token !== '');
  return tokens.length === 1 && tokens[0] === trimmed;
}

function rowIsBlank(row: readonly unknown[]): boolean {
  const width = Math.max(row.length, MAPPED_LAST + 1);
  for (let index = 0; index < width; index += 1) {
    if (cell(row, index) !== '') {
      return false;
    }
  }
  return true;
}

function isHeaderRow(row: readonly unknown[]): boolean {
  const client = cell(row, CLIENT_ID).toLowerCase();
  if (client === 'client id' || client === 'booking id' || client === 'row id') {
    return true;
  }
  let matches = 0;
  for (const [index, labels] of HEADER_LABELS) {
    if (labels.includes(cell(row, index).toLowerCase())) {
      matches += 1;
    }
  }
  return matches >= 4;
}

function headerMismatches(row: readonly unknown[]): string[] {
  const mismatches: string[] = [];
  for (const [index, labels] of HEADER_LABELS) {
    const actual = cell(row, index).toLowerCase();
    if (actual !== '' && !labels.includes(actual)) {
      mismatches.push(`Column ${columnName(index + 1)} is "${cell(row, index)}" and was still read by letter.`);
    }
  }
  return mismatches;
}

export function developmentMasterMetadataUrl(): string {
  return `https://sheets.googleapis.com/v4/spreadsheets/${DEVELOPMENT_MASTER_SPREADSHEET_ID}?fields=sheets.properties(sheetId,title,hidden,sheetType,gridProperties(rowCount,columnCount))`;
}

export function developmentMasterValuesUrl(range: string): string {
  const target = `'${DEVELOPMENT_MASTER_TAB}'!${range}`;
  return `https://sheets.googleapis.com/v4/spreadsheets/${DEVELOPMENT_MASTER_SPREADSHEET_ID}/values/${encodeURIComponent(target)}?valueRenderOption=FORMATTED_VALUE&majorDimension=ROWS`;
}

export function findDevelopmentMasterSheet(sheets: readonly SheetProperties[]): SheetProperties | null {
  return sheets.find((sheet) => sheet.sheetId === DEVELOPMENT_MASTER_SHEET_ID && sheet.title === DEVELOPMENT_MASTER_TAB) ?? null;
}

export function developmentMasterCoverage(sheet: SheetProperties): TabCoverage {
  const coverage = tabCoverage(sheet.rowCount, sheet.columnCount);
  const columns = Math.max(coverage.requestedColumns, MAPPED_LAST + 1);
  return {
    ...coverage,
    requestedColumns: columns,
    requestedRange: manifestReadRange(coverage.requestedRows, columns),
    complete: sheet.rowCount !== null && sheet.columnCount !== null && sheet.columnCount >= MAPPED_LAST + 1,
  };
}

function columnShape(values: readonly string[]): string {
  if (values.length === 0) {
    return 'empty';
  }
  const share = (match: (value: string) => boolean) => values.filter(match).length / values.length;
  if (share((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) >= 0.8) {
    return 'email';
  }
  if (share((value) => /^\d{1,2}:\d{2}/.test(value)) >= 0.8) {
    return 'time';
  }
  if (share((value) => /^(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday) \d{1,2}(AM|PM)$/i.test(value)) >= 0.8) {
    return 'session';
  }
  if (share((value) => parseShowDate(value) !== null) >= 0.8) {
    return 'date';
  }
  if (share((value) => /^\$?([0-9]{1,3}(,[0-9]{3})+|[0-9]+)(\.[0-9]{1,2})?$/.test(value)) >= 0.8) {
    return 'money';
  }
  const digits = (value: string) => value.replace(/\D/g, '').length;
  if (share((value) => digits(value) >= 7 && digits(value) <= 15 && /^[+()\d][\d\s().-]+$/.test(value)) >= 0.8) {
    return 'phone';
  }
  if (values.length <= 12) {
    return 'status';
  }
  return 'text';
}

function columnNote(column: number, shape: string, nonEmpty: number): string | null {
  if (HEADER_LABELS.has(column) || nonEmpty === 0) {
    return null;
  }
  const letter = columnName(column + 1);
  if (shape === 'email') {
    return `Column ${letter} has email-shaped values. They were not copied into email.`;
  }
  if (shape === 'phone') {
    return `Column ${letter} has phone-shaped values. They were not copied into the phone field.`;
  }
  if (shape === 'time') {
    return `Column ${letter} has time-shaped values. They were not copied into the appointment time.`;
  }
  if (shape === 'session') {
    return `Column ${letter} has session-shaped values. They were not copied into a session.`;
  }
  if (shape === 'date') {
    return `Column ${letter} has date-shaped values. They were not copied into the booking date or the show date.`;
  }
  if (shape === 'money') {
    return `Column ${letter} has amount-shaped values. Written sales stay in column Z.`;
  }
  return `Column ${letter} has values and is not used by the current reports.`;
}

function columnProfiles(columnValues: ReadonlyMap<number, ReadonlyMap<string, number>>): DevelopmentMasterColumnProfile[] {
  const profiles: DevelopmentMasterColumnProfile[] = [];
  for (const [column, counts] of columnValues) {
    if (HEADER_LABELS.has(column)) {
      continue;
    }
    const entries = [...counts.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
    const nonEmpty = entries.reduce((sum, [, count]) => sum + count, 0);
    const long = entries.find(([value]) => value === '\u0000long');
    const listed = entries.filter(([value]) => value !== '\u0000long');
    const shape = columnShape(listed.map(([value]) => value));
    const reveal = listed.length > 0 && listed.length <= 8 && !long && listed.every(([value]) => value.length <= 24);
    profiles.push({
      column: columnName(column + 1),
      nonEmpty,
      distinct: listed.length + (long ? 1 : 0),
      shape: long && listed.length === 0 ? 'text' : shape,
      ...(reveal ? { values: listed.map(([value, count]) => ({ value, count })) } : {}),
      note: columnNote(column, long && listed.length === 0 ? 'text' : shape, nonEmpty),
    });
  }
  return profiles.sort((left, right) => left.column.length - right.column.length || left.column.localeCompare(right.column));
}

export function parseDevelopmentMasterSheet(rows: readonly (readonly unknown[])[]): DevelopmentMasterParse {
  const exceptions: DevelopmentMasterException[] = [];
  const dated: DatedRow[] = [];
  const unmapped = new Set<string>();
  const columnValues = new Map<number, Map<string, number>>();
  const outsideColumnRows: number[] = [];
  let blankRows = 0;
  let headerRows = 0;
  let headerMismatch: string[] = [];
  const seenIds = new Map<string, number>();

  rows.forEach((row, index) => {
    const sourceRow = index + 1;
    if (rowIsBlank(row)) {
      blankRows += 1;
      return;
    }
    if (isHeaderRow(row)) {
      headerRows += 1;
      if (headerRows === 1) {
        headerMismatch = headerMismatches(row);
      }
      return;
    }
    for (let column = 0; column < row.length; column += 1) {
      const value = cell(row, column);
      if (value !== '') {
        const counts = columnValues.get(column) ?? new Map<string, number>();
        const key = value.length > 24 ? '\u0000long' : value;
        counts.set(key, (counts.get(key) ?? 0) + 1);
        columnValues.set(column, counts);
      }
      if (HEADER_LABELS.has(column) || value === '') {
        continue;
      }
      unmapped.add(columnName(column + 1));
    }
    const outside = row.slice(MAPPED_LAST + 1).some((_, offset) => cell(row, MAPPED_LAST + 1 + offset) !== '');
    if (outside) {
      outsideColumnRows.push(sourceRow);
    }
    const clientId = cell(row, CLIENT_ID);
    const bookingId = cell(row, BOOKING_ID);
    if (clientId === '') {
      exceptions.push({ sourceRow, bookingId, reason: 'Client ID is blank. The row was not imported.' });
      return;
    }
    seenIds.set(clientId, (seenIds.get(clientId) ?? 0) + 1);
    if (bookingId !== '') {
      seenIds.set(`booking:${bookingId}`, (seenIds.get(`booking:${bookingId}`) ?? 0) + 1);
    }
    const city = cell(row, CITY).replace(/\s+/g, ' ');
    const state = stateDisplayName(cell(row, STATE));
    const showDate = parseShowDate(cell(row, SHOW_DATE));
    const missing: string[] = [];
    if (city === '') {
      missing.push('city');
    }
    if (state.name === '') {
      missing.push('state');
    }
    if (!showDate && cell(row, SHOW_DATE) === '') {
      missing.push('show date');
    }
    if (missing.length > 0) {
      const verb = missing.length === 1 ? 'is' : 'are';
      exceptions.push({
        sourceRow,
        bookingId,
        reason: `Required ${missing.join(', ')} ${verb} missing. The row was not placed in a location.`,
      });
      return;
    }
    if (!showDate) {
      exceptions.push({
        sourceRow,
        bookingId,
        reason: 'Show date is not a single calendar date. The row was not placed in a location.',
      });
      return;
    }
    const place = locationPlace(city, state.name);
    const label = locationFilterLabel(city, state.name, showDate.month, showDate.year);
    if (!place || !label) {
      exceptions.push({
        sourceRow,
        bookingId,
        reason: 'Location filter could not be formed. The row was not placed in a location.',
      });
      return;
    }
    dated.push({
      sourceRow,
      clientId,
      bookingId,
      director: cell(row, DIRECTOR),
      city: place.city,
      state: state.name,
      stateRecognized: state.recognized,
      iso: showDate.iso,
      month: showDate.month,
      year: showDate.year,
      attendance: cell(row, TOUR_STATUS),
      outside,
      record: {
        kind: 'record',
        sourceRow,
        sectionLabel: cell(row, SESSION) === '' ? null : cell(row, SESSION),
        bookingId,
        firstName: cell(row, FIRST_NAME),
        lastName: cell(row, LAST_NAME),
        email: cell(row, EMAIL),
        columnE: clientId,
        cell: cell(row, CELL),
        location: `${place.city}, ${place.state}`,
        time: cell(row, TIME),
        resortName: cell(row, RESORT),
        callerName: cell(row, CALLER),
        team: cell(row, TEAM),
        bookingDate: cell(row, BOOKING_DATE),
        confCxl: cell(row, BOOKING_STATUS),
        showCode: tourStatus(cell(row, TOUR_STATUS)),
        salesman: cell(row, SALESMAN),
        salePrice: cell(row, AMOUNT),
        popNqReason: cell(row, POP_NQ_REASON),
        // Column C is the director/podium presenter for this tour, not the location.
        director: cell(row, DIRECTOR),
        notes: cell(row, NOTES),
      },
    });
  });

  const duplicateClientIds = new Set(
    [...seenIds.entries()].filter(([id, count]) => !id.startsWith('booking:') && count > 1).map(([id]) => id),
  );
  const duplicateBookingIds = new Set(
    [...seenIds.entries()]
      .filter(([id, count]) => id.startsWith('booking:') && count > 1)
      .map(([id]) => id.slice('booking:'.length)),
  );
  const kept: DatedRow[] = [];
  const reportedDuplicates = new Set<string>();
  for (const row of dated) {
    const clientDup = duplicateClientIds.has(row.clientId);
    const bookingDup = row.bookingId !== '' && duplicateBookingIds.has(row.bookingId);
    if (!clientDup && !bookingDup) {
      kept.push(row);
      continue;
    }
    if (clientDup && !reportedDuplicates.has(`client:${row.clientId}`)) {
      reportedDuplicates.add(`client:${row.clientId}`);
      exceptions.push({
        sourceRow: row.sourceRow,
        bookingId: row.bookingId,
        reason: 'Client ID is duplicated. None of its rows were imported.',
      });
    }
    if (bookingDup && !reportedDuplicates.has(`booking:${row.bookingId}`)) {
      reportedDuplicates.add(`booking:${row.bookingId}`);
      exceptions.push({
        sourceRow: row.sourceRow,
        bookingId: row.bookingId,
        reason: 'Booking ID is duplicated. None of its rows were imported.',
      });
    }
  }
  exceptions.sort((left, right) => left.sourceRow - right.sourceRow || left.bookingId.localeCompare(right.bookingId));

  const groups = new Map<string, { label: string; rows: DatedRow[] }>();
  for (const row of kept) {
    const label = locationFilterLabel(row.city, row.state, row.month, row.year);
    if (!label) {
      continue;
    }
    const key = `${row.city.toLowerCase()}|${row.state.toLowerCase()}|${row.year}|${row.month}`;
    const existing = groups.get(key);
    if (existing) {
      existing.rows.push(row);
    } else {
      groups.set(key, { label, rows: [row] });
    }
  }

  const usedSheetIds = new Map<number, string>();
  const shows: DevelopmentMasterShow[] = [];
  for (const { label, rows: group } of groups.values()) {
    const sheetId = locationSheetId(label);
    const prior = usedSheetIds.get(sheetId);
    if (prior && prior !== label) {
      for (const row of group) {
        exceptions.push({
          sourceRow: row.sourceRow,
          bookingId: row.bookingId,
          reason: 'Location filter identity collided with another location. The rows were not imported.',
        });
      }
      continue;
    }
    usedSheetIds.set(sheetId, label);
    const directors = new Set(group.map((row) => row.director.trim()));
    const onlyDirector = directors.size === 1 ? ([...directors][0] ?? '') : '';
    // Show-level label only when every tour shares one person. Mixed locations stay valid per tour.
    const directorName = directors.size === 1 && singlePerson(onlyDirector) ? onlyDirector : null;
    const unrecognized = [...new Set(group.filter((row) => !row.stateRecognized).map((row) => row.state))];
    const stateNote = unrecognized.length > 0 ? `State ${unrecognized.map((state) => `"${state}"`).join(', ')} was kept as entered.` : '';
    const dates = group.map((row) => row.iso).sort();
    shows.push({
      tab: label,
      sheetId,
      googleSheetId: DEVELOPMENT_MASTER_SHEET_ID,
      showStart: dates[0] ?? '',
      showEnd: dates[dates.length - 1] ?? '',
      directorName,
      headerNote: stateNote,
      entries: group.map((row) => row.record),
      contexts: group.map((row) => ({
        sourceRow: row.sourceRow,
        showDate: row.iso,
        director: row.director.trim(),
        bookingStatus: row.record.confCxl,
        attendance: row.attendance,
      })),
      maxRow: Math.max(...group.map((row) => row.sourceRow)),
      outsideColumnRows: group.filter((row) => row.outside).map((row) => row.sourceRow),
    });
  }
  shows.sort((left, right) => right.showStart.localeCompare(left.showStart) || left.tab.localeCompare(right.tab));
  exceptions.sort((left, right) => left.sourceRow - right.sourceRow || left.bookingId.localeCompare(right.bookingId));

  return {
    shows,
    exceptions,
    missingFields: DEVELOPMENT_MASTER_ABSENT_FIELDS,
    unmappedColumns: [...unmapped].sort((left, right) => left.length - right.length || left.localeCompare(right)),
    columnProfiles: columnProfiles(columnValues),
    headerMismatches: headerMismatch,
    duplicateClientIds: duplicateClientIds.size,
    outsideColumnRows,
    blankRows,
    headerRows,
  };
}

export function developmentMasterSheetFromMetadata(data: unknown): SheetProperties | null {
  return findDevelopmentMasterSheet(sheetsFromMetadata(data));
}
