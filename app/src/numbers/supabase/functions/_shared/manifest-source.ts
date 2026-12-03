export const MANIFEST_SPREADSHEET_ID = '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk';
export const MANIFEST_RANGE = 'A1:R1000';

export type VerifiedManifestShow = {
  title: string;
  sheetId: number;
  year: number;
  showStart: string;
  showEnd: string;
};

function isoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Month and day come from the tab title. The verified catalog supplies the show year. */
export function showDatesFromTitle(title: string, year: number): { showStart: string; showEnd: string } | null {
  const match = /^[A-Za-z]{2} (\d{1,2})\/(\d{1,2})-\s*(\d{1,2})\/(\d{1,2})$/.exec(title);
  if (!match || !Number.isInteger(year)) {
    return null;
  }
  const startMonth = Number(match[1]);
  const startDay = Number(match[2]);
  const endMonth = Number(match[3]);
  const endDay = Number(match[4]);
  const showStart = isoDate(year, startMonth, startDay);
  const endYear = endMonth < startMonth || (endMonth === startMonth && endDay < startDay) ? year + 1 : year;
  const showEnd = isoDate(endYear, endMonth, endDay);
  if (!showStart || !showEnd) {
    return null;
  }
  return { showStart, showEnd };
}

function verifiedShow(title: string, sheetId: number, year: number): VerifiedManifestShow {
  const dates = showDatesFromTitle(title, year);
  if (!dates) {
    throw new Error(`Unreadable show title ${title}`);
  }
  return { title, sheetId, year, showStart: dates.showStart, showEnd: dates.showEnd };
}

export const VERIFIED_MANIFEST_SHOWS: readonly VerifiedManifestShow[] = [
  verifiedShow('UT 12/4-12/5', 886497211, 2026),
  verifiedShow('FL 11/18-11/19', 388144267, 2026),
  verifiedShow('TX 11/11-11/12', 545821852, 2026),
  verifiedShow('NY 11/4-11/5', 1206001426, 2026),
  verifiedShow('OK 10/28-10/29', 377392573, 2026),
  verifiedShow('GA 10/21-10/22', 1099901162, 2026),
  verifiedShow('SC 10/14-10/15', 557826745, 2026),
  verifiedShow('LA 10/7-10/8', 1100540235, 2026),
  verifiedShow('AZ 9/30-10/1', 300499055, 2026),
  verifiedShow('IN 9/16-9/17', 1131270580, 2026),
  verifiedShow('VA 9/9-9/10', 718948763, 2026),
  verifiedShow('NY 9/2-9/3', 759034191, 2026),
  verifiedShow('PA 8/26-8/27', 1341231400, 2026),
  verifiedShow('TX 8/19-8/20', 1471101471, 2026),
  verifiedShow('TX 8/12-8/13', 806077330, 2026),
  verifiedShow('MI 8/5-8/6', 488344831, 2026),
  verifiedShow('KS 7/29- 7/30', 541015673, 2026),
  verifiedShow('SC 7/22-7/23', 1475214739, 2026),
  verifiedShow('WI 7/15-7/16', 113732119, 2026),
  verifiedShow('IL 7/8-7/9', 1402926986, 2026),
  verifiedShow('MO 7/1-7/2', 548723916, 2026),
  verifiedShow('NM 6/24-6/25', 299187914, 2026),
  verifiedShow('NE 6/17-6/18', 2022502329, 2026),
  verifiedShow('FL 6/10-6/11', 2002772226, 2026),
];

export const MANIFEST_TAB = VERIFIED_MANIFEST_SHOWS[0]?.title ?? 'FL 11/18-11/19';
export const MANIFEST_SHEET_ID = VERIFIED_MANIFEST_SHOWS[0]?.sheetId ?? 388144267;

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_READONLY_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';

export type SheetProperties = {
  sheetId: number;
  title: string;
  rowCount: number | null;
  columnCount: number | null;
  hidden: boolean;
  sheetType: string;
};

export type TabCoverage = {
  gridRows: number | null;
  gridColumns: number | null;
  requestedRows: number;
  requestedColumns: number;
  requestedRange: string;
  complete: boolean;
};

export function manifestMetadataUrl(): string {
  return `https://sheets.googleapis.com/v4/spreadsheets/${MANIFEST_SPREADSHEET_ID}?fields=sheets.properties(sheetId,title,hidden,sheetType,gridProperties(rowCount,columnCount))`;
}

export function columnName(columnCount: number): string {
  let remaining = columnCount;
  let name = '';
  while (remaining > 0) {
    const index = (remaining - 1) % 26;
    name = String.fromCharCode(65 + index) + name;
    remaining = Math.floor((remaining - 1) / 26);
  }
  return name;
}

export function manifestReadRange(rowCount: number, columnCount: number): string {
  return `A1:${columnName(columnCount)}${rowCount}`;
}

export function tabCoverage(gridRows: number | null, gridColumns: number | null): TabCoverage {
  const requestedRows = gridRows ?? 1000;
  const requestedColumns = gridColumns ?? 18;
  return {
    gridRows,
    gridColumns,
    requestedRows,
    requestedColumns,
    requestedRange: manifestReadRange(requestedRows, requestedColumns),
    complete: gridRows !== null && gridColumns !== null,
  };
}

export function manifestValuesUrl(range: string, tab: string = MANIFEST_TAB): string {
  const target = `'${tab}'!${range}`;
  return `https://sheets.googleapis.com/v4/spreadsheets/${MANIFEST_SPREADSHEET_ID}/values/${encodeURIComponent(target)}?valueRenderOption=FORMATTED_VALUE&majorDimension=ROWS`;
}

export function matchVerifiedShows(sheets: readonly SheetProperties[]): {
  matched: (VerifiedManifestShow & SheetProperties)[];
  missing: VerifiedManifestShow[];
} {
  const matched: (VerifiedManifestShow & SheetProperties)[] = [];
  const missing: VerifiedManifestShow[] = [];
  for (const verified of VERIFIED_MANIFEST_SHOWS) {
    const sheet = sheets.find((item) => item.sheetId === verified.sheetId && item.title === verified.title);
    if (!sheet) {
      missing.push(verified);
      continue;
    }
    matched.push({ ...verified, ...sheet });
  }
  return { matched, missing };
}

function gridCount(grid: unknown, key: 'rowCount' | 'columnCount'): number | null {
  if (!grid || typeof grid !== 'object') {
    return null;
  }
  const value = (grid as { rowCount?: unknown; columnCount?: unknown })[key];
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    return null;
  }
  return value;
}

export function sheetsFromMetadata(data: unknown): SheetProperties[] {
  if (!data || typeof data !== 'object') {
    return [];
  }
  const sheets = (data as { sheets?: unknown }).sheets;
  if (!Array.isArray(sheets)) {
    return [];
  }
  const result: SheetProperties[] = [];
  for (const sheet of sheets) {
    if (!sheet || typeof sheet !== 'object') {
      continue;
    }
    const properties = (sheet as { properties?: unknown }).properties;
    if (!properties || typeof properties !== 'object') {
      continue;
    }
    const sheetId = (properties as { sheetId?: unknown }).sheetId;
    const title = (properties as { title?: unknown }).title;
    const grid = (properties as { gridProperties?: unknown }).gridProperties;
    const rowCount = gridCount(grid, 'rowCount');
    const columnCount = gridCount(grid, 'columnCount');
    if (typeof sheetId === 'number' && Number.isInteger(sheetId) && typeof title === 'string') {
      const hidden = (properties as { hidden?: unknown }).hidden === true;
      const sheetTypeValue = (properties as { sheetType?: unknown }).sheetType;
      const sheetType = typeof sheetTypeValue === 'string' && sheetTypeValue !== '' ? sheetTypeValue : 'GRID';
      result.push({ sheetId, title, rowCount, columnCount, hidden, sheetType });
    }
  }
  return result;
}

/** The first verified show tab. A matching id with a different title is refused. */
export function findVerifiedManifestSheet(sheets: readonly SheetProperties[]): SheetProperties | null {
  return (
    sheets.find((sheet) => sheet.sheetId === MANIFEST_SHEET_ID && sheet.title === MANIFEST_TAB) ??
    null
  );
}

export function rowsFromValues(data: unknown): unknown[][] | null {
  if (!data || typeof data !== 'object') {
    return null;
  }
  const values = (data as { values?: unknown }).values;
  if (values == null) {
    return [];
  }
  if (!Array.isArray(values) || !values.every((row) => Array.isArray(row))) {
    return null;
  }
  return values as unknown[][];
}
