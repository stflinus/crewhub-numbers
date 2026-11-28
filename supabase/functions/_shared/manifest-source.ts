export const MANIFEST_SPREADSHEET_ID = '1dUCBZ-B7Jl2XLBqFkPz5JjPdteKahqmRzXepjA6rTBk';
export const MANIFEST_TAB = 'FL 11/18-11/19';
export const MANIFEST_SHEET_ID = 388144267;
export const MANIFEST_RANGE = 'A1:R1000';

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_READONLY_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';

export type SheetProperties = {
  sheetId: number;
  title: string;
};

export function manifestMetadataUrl(): string {
  return `https://sheets.googleapis.com/v4/spreadsheets/${MANIFEST_SPREADSHEET_ID}?fields=sheets.properties(sheetId,title)`;
}

export function manifestValuesUrl(): string {
  const range = `'${MANIFEST_TAB}'!${MANIFEST_RANGE}`;
  return `https://sheets.googleapis.com/v4/spreadsheets/${MANIFEST_SPREADSHEET_ID}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE&majorDimension=ROWS`;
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
    if (typeof sheetId === 'number' && Number.isInteger(sheetId) && typeof title === 'string') {
      result.push({ sheetId, title });
    }
  }
  return result;
}

/** The verified show tab only. A matching id with a different title is refused. */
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
