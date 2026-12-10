import { chicagoCivilDate } from '@crewhub/lib/expense-week.ts';
import { fetchGoogleAccessToken, readServiceAccount } from './google-access-token.ts';
import { summarizeDevelopmentMaster, type DevelopmentMasterPerformance } from './development-master-report.ts';
import {
  manifestMetadataUrl,
  manifestValuesUrl,
  MANIFEST_SPREADSHEET_ID,
  matchVerifiedShows,
  showDatesFromTitle,
  VERIFIED_MANIFEST_SHOWS,
  rowsFromValues,
  sheetsFromMetadata,
  tabCoverage,
  type SheetProperties,
  type TabCoverage,
  type VerifiedManifestShow,
} from './manifest-source.ts';
import { readShowHeaderRoles } from './show-header-roles.ts';
import { masterCoverage, readMasterManifestRows, showsFromMasterRows } from './master-manifest-source.ts';
import {
  inspectManifestSheet,
  parseManifestGrid,
  type ManifestGridPreview,
  type ManifestSheetInspection,
} from './parse-manifest-sheet.ts';
import {
  DEVELOPMENT_MASTER_SHEET_ID,
  DEVELOPMENT_MASTER_SPREADSHEET_ID,
  DEVELOPMENT_MASTER_TAB,
  developmentMasterCoverage,
  developmentMasterMetadataUrl,
  developmentMasterSheetFromMetadata,
  developmentMasterValuesUrl,
  parseDevelopmentMasterSheet,
  type DevelopmentMasterShow,
} from './development-master-sheet.ts';

export type PreviewLogStage =
  | 'method-not-allowed'
  | 'unauthorized'
  | 'forbidden'
  | 'missing-google-credentials'
  | 'google-token-failed'
  | 'google-metadata-failed'
  | 'sheet-mismatch'
  | 'google-values-failed'
  | 'invalid-pay-inputs'
  | 'booking-not-found'
  | 'booking-duplicate'
  | 'booking-not-written'
  | 'too-many-names'
  | 'manifest-write-failed'
  | 'manifest-import-failed'
  | 'sync-in-progress'
  | 'master-read-failed'
  | 'development-read-only'
  | 'failed'
  | 'ready';

export type ManifestShowRead = {
  /** Set for shows read from the master manifest. A Google read is always the single cloned spreadsheet. */
  spreadsheetId?: string;
  tab: string;
  sheetId: number;
  range: string;
  coverage: TabCoverage;
  outsideColumnRows: number[];
  teamLeadCell: string | null;
  presenterName: string | null;
  directorName: string | null;
  headerNote: string | null;
  counts: ManifestGridPreview['counts'];
  entries: ManifestGridPreview['entries'];
  showStart: string;
  showEnd: string;
};

export type MissingManifestShow = {
  spreadsheetId?: string;
  tab: string;
  sheetId: number;
  reason: string;
};

export type ManifestPreviewSuccess = {
  spreadsheetId: string;
  tab: string;
  sheetId: number;
  range: string;
  coverage: TabCoverage;
  outsideColumnRows: number[];
  teamLeadCell: string | null;
  counts: ManifestGridPreview['counts'];
  entries: ManifestGridPreview['entries'];
  shows: ManifestShowRead[];
  missingShows: MissingManifestShow[];
};

export type ManifestPaySaveSuccess = {
  manifestId: string;
};

export type ManifestRowException = {
  tab: string;
  sheetId: number;
  sourceRow: number;
  bookingId: string;
  reason: string;
};

export type ManifestImportSuccess = {
  dealCount: number;
  saleCents: number;
  excludedTabs: MissingManifestShow[];
  rowExceptions: ManifestRowException[];
  blankShowCodes: { tab: string; sheetId: number; count: number }[];
};

export type ManifestSyncSuccess = {
  syncedAt: string;
  spreadsheetId: string;
  showCount: number;
  rowCount: number;
  dealCount: number;
  saleCents: number;
  incomplete: boolean;
};

/** Read-only development Master tab. It does not import deals or replace a report snapshot. */
export type DevelopmentMasterPreviewSuccess = {
  readOnly: true;
  spreadsheetId: typeof DEVELOPMENT_MASTER_SPREADSHEET_ID;
  tab: typeof DEVELOPMENT_MASTER_TAB;
  sheetId: typeof DEVELOPMENT_MASTER_SHEET_ID;
  range: string;
  coverage: TabCoverage;
  shows: ManifestShowRead[];
  missingShows: MissingManifestShow[];
  rowExceptions: ManifestRowException[];
  missingFields: readonly { field: string; reason: string }[];
  unmappedColumns: string[];
  headerMismatches: string[];
  duplicateClientIds: number;
  writtenDealCount: number;
  writtenSaleCents: number;
  blankShowCodes: { tab: string; sheetId: number; count: number }[];
  performance: DevelopmentMasterPerformance;
};

export type ManifestPreviewResult = {
  status: number;
  body:
    | { error: string; missingShows?: MissingManifestShow[] }
    | ManifestPreviewSuccess
    | ManifestPaySaveSuccess
    | ManifestImportSuccess
    | ManifestSyncSuccess
    | DevelopmentMasterPreviewSuccess;
};

export type ManifestPaySave = {
  spreadsheetId: string;
  sheetId: number;
  showName: string;
  bookingId: string;
  paidOffCount: number;
  mortgagedCount: number;
  creditCardPreauthorization: boolean | null;
  checkOvernightedBeforeFriday: boolean | null;
  rescissionCleared: boolean | null;
};

const manifestPaySaveKeys = [
  'spreadsheetId',
  'sheetId',
  'showName',
  'bookingId',
  'paidOffCount',
  'mortgagedCount',
  'creditCardPreauthorization',
  'checkOvernightedBeforeFriday',
  'rescissionCleared',
] as const;

type ManifestRead = {
  method: string;
  authorization: string | null;
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
  serviceAccountJson: string | null;
  fetchImpl: typeof fetch;
  log: (stage: PreviewLogStage, summary?: string) => void;
  nowMs?: number;
  scheduler?: boolean;
  /**
   * Where sync, import, preview, and pay inputs read bookings. 'master' reads the
   * master_manifest table. 'google' reads the cloned spreadsheet. 'development-master'
   * fills master_manifest from the Google Master tab on sync/import, then uses master.
   */
  manifestSource?: 'google' | 'master' | 'development-master';
};

export type ManifestSource = 'google' | 'master' | 'development-master';

/**
 * Sync, import, preview, and pay inputs read master_manifest by default. Set
 * MANIFEST_SOURCE=google only to fall back to the cloned spreadsheet. Set
 * MANIFEST_SOURCE=development-master so sync/import refill master_manifest from
 * the Google Master tab, then continue on the master path.
 */
export function manifestSourceFromEnv(value: string | undefined): ManifestSource {
  const normalized = value?.trim().toLowerCase() ?? '';
  if (normalized === 'google') {
    return 'google';
  }
  if (normalized === 'development-master' || normalized === 'development_master') {
    return 'development-master';
  }
  return 'master';
}

export function cronSecretMatches(provided: string | null, expected: string | null): boolean {
  if (!provided || !expected || expected.length < 32 || provided.length !== expected.length) {
    return false;
  }
  let mismatch = 0;
  for (let index = 0; index < expected.length; index += 1) {
    mismatch |= provided.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return mismatch === 0;
}

function failure(
  status: number,
  error: string,
  extra?: Record<string, unknown>,
): ManifestPreviewResult {
  return { status, body: extra ? { error, ...extra } : { error } };
}

export function manifestPreviewCorsHeaders(): Headers {
  return new Headers({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  });
}

/** Browser preflight. It does not check the caller or read the spreadsheet. */
export function manifestPreviewPreflightResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: manifestPreviewCorsHeaders(),
  });
}

export function manifestPreviewResultResponse(result: ManifestPreviewResult): Response {
  const headers = manifestPreviewCorsHeaders();
  headers.set('Content-Type', 'application/json');
  headers.set('Cache-Control', 'no-store');
  return new Response(JSON.stringify(result.body), {
    status: result.status,
    headers,
  });
}

export async function serveManifestPreview(
  method: string,
  run: () => Promise<ManifestPreviewResult>,
): Promise<Response> {
  if (method === 'OPTIONS') {
    return manifestPreviewPreflightResponse();
  }
  return manifestPreviewResultResponse(await run());
}

export function rolesFromCurrentEmployee(data: unknown): readonly string[] | null {
  if (!Array.isArray(data) || data.length !== 1) {
    return null;
  }
  const row = data[0];
  if (!row || typeof row !== 'object') {
    return null;
  }
  const roles = (row as { roles?: unknown }).roles;
  if (!Array.isArray(roles) || !roles.every((role) => typeof role === 'string')) {
    return null;
  }
  return roles;
}

export function canPreviewManifest(roles: readonly string[] | null): boolean {
  return roles?.includes('admin') ?? false;
}

async function readSheetRows(
  sheet: SheetProperties,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<unknown[][] | null> {
  const coverage = tabCoverage(sheet.rowCount, sheet.columnCount);
  const valuesResponse = await fetchImpl(manifestValuesUrl(coverage.requestedRange, sheet.title), {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!valuesResponse.ok) {
    return null;
  }
  try {
    return rowsFromValues(await valuesResponse.json());
  } catch {
    return null;
  }
}

function exclusionReason(sheet: SheetProperties, inspection: ManifestSheetInspection): string {
  const hidden = sheet.hidden ? 'Hidden tab. ' : '';
  if (sheet.sheetType !== 'GRID') {
    return `${hidden}This tab is not a grid. Its rows were not imported.`;
  }
  const showTitle = /^[A-Za-z]{2} \d/.test(sheet.title);
  if (!showTitle) {
    return `${hidden}Template or summary tab. Its rows were not imported as deals.`;
  }
  if (!/^\d{4}$/.test(inspection.yearCell ?? '')) {
    return `${hidden}The show year is not an explicit four-digit year cell. The tab was not imported.`;
  }
  const dates = showDatesFromTitle(sheet.title, Number(inspection.yearCell));
  if (!dates) {
    return `${hidden}The tab title does not contain a readable show date. The tab was not imported.`;
  }
  if (inspection.layout === 'missing-booking-id') {
    return `${hidden}The year cell is ${inspection.yearCell} and the title dates are ${dates.showStart} through ${dates.showEnd}, but the Booking ID column is missing. Rows were not imported.`;
  }
  return `${hidden}This tab is not in the verified show catalog. It was not imported.`;
}

async function readOneShow(
  show: VerifiedManifestShow & SheetProperties,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<{ ok: true; show: ManifestShowRead } | { ok: false; reason: string }> {
  const coverage = tabCoverage(show.rowCount, show.columnCount);
  const rows = await readSheetRows(show, accessToken, fetchImpl);
  if (!rows) {
    return { ok: false, reason: 'The show grid could not be read.' };
  }
  try {
    const inspection = inspectManifestSheet(rows);
    if (inspection.layout !== 'standard') {
      return { ok: false, reason: 'The Booking ID column is missing. Rows were not imported.' };
    }
    if (inspection.yearCell !== String(show.year)) {
      return {
        ok: false,
        reason: `The year cell is ${inspection.yearCell ?? 'blank'}. It does not match the verified show year, so the tab was not imported.`,
      };
    }
    const preview = parseManifestGrid(rows);
    const header = readShowHeaderRoles(rows);
    return {
      ok: true,
      show: {
        tab: show.title,
        sheetId: show.sheetId,
        range: coverage.requestedRange,
        coverage,
        outsideColumnRows: preview.outsideColumnRows,
        teamLeadCell: preview.teamLeadCell,
        presenterName: header.presenterName,
        directorName: header.directorName,
        headerNote: header.headerNote === '' ? null : header.headerNote,
        counts: preview.counts,
        entries: preview.entries,
        showStart: show.showStart,
        showEnd: show.showEnd,
      },
    };
  } catch {
    return { ok: false, reason: 'The show grid could not be read.' };
  }
}

export async function readVerifiedShows(
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<
  { ok: true; shows: ManifestShowRead[]; missingShows: MissingManifestShow[] } | { ok: false; stage: PreviewLogStage }
> {
  const metadataResponse = await fetchImpl(manifestMetadataUrl(), {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!metadataResponse.ok) {
    return { ok: false, stage: 'google-metadata-failed' };
  }
  let metadata: unknown;
  try {
    metadata = await metadataResponse.json();
  } catch {
    return { ok: false, stage: 'google-metadata-failed' };
  }
  const sheets = sheetsFromMetadata(metadata);
  const { matched, missing } = matchVerifiedShows(sheets);
  if (matched.length === 0 && missing.length === VERIFIED_MANIFEST_SHOWS.length) {
    return { ok: false, stage: 'sheet-mismatch' };
  }
  const shows: ManifestShowRead[] = [];
  const missingShows: MissingManifestShow[] = missing.map((show) => ({
    tab: show.title,
    sheetId: show.sheetId,
    reason: 'The verified show was not in the spreadsheet read.',
  }));
  for (const show of matched) {
    const read = await readOneShow(show, accessToken, fetchImpl);
    if (!read.ok) {
      missingShows.push({
        tab: show.title,
        sheetId: show.sheetId,
        reason: read.reason,
      });
      continue;
    }
    shows.push(read.show);
  }
  for (const sheet of sheets) {
    if (VERIFIED_MANIFEST_SHOWS.some((show) => show.sheetId === sheet.sheetId)) {
      continue;
    }
    const rows = await readSheetRows(sheet, accessToken, fetchImpl);
    if (!rows) {
      missingShows.push({
        tab: sheet.title,
        sheetId: sheet.sheetId,
        reason: `${sheet.hidden ? 'Hidden tab. ' : ''}The tab could not be read.`,
      });
      continue;
    }
    missingShows.push({
      tab: sheet.title,
      sheetId: sheet.sheetId,
      reason: exclusionReason(sheet, inspectManifestSheet(rows)),
    });
  }
  if (shows.length === 0) {
    return { ok: false, stage: 'google-values-failed' };
  }
  return { ok: true, shows, missingShows };
}

async function callerRoles(
  authorization: string,
  supabaseUrl: string,
  supabaseAnonKey: string,
  fetchImpl: typeof fetch,
): Promise<readonly string[] | null> {
  const response = await fetchImpl(`${supabaseUrl}/rest/v1/rpc/current_employee`, {
    method: 'POST',
    headers: {
      apikey: supabaseAnonKey,
      Authorization: authorization,
      'Content-Type': 'application/json',
    },
    body: '{}',
  });
  if (!response.ok) {
    return null;
  }
  try {
    return rolesFromCurrentEmployee(await response.json());
  } catch {
    return null;
  }
}

function wholeCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    return null;
  }
  return value;
}

function flag(value: unknown): boolean | null | undefined {
  if (value === null || typeof value === 'boolean') {
    return value;
  }
  return undefined;
}

function isManifestSpreadsheetId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{8,200}$/.test(value);
}

/** The browser may send only the source identity, booking ID, deed counts, and payment flags. */
export function readManifestPaySave(
  body: unknown,
): { ok: true; save: ManifestPaySave } | { ok: false } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false };
  }
  const record = body as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== manifestPaySaveKeys.length || manifestPaySaveKeys.some((key) => !keys.includes(key))) {
    return { ok: false };
  }
  const spreadsheetId = record.spreadsheetId;
  const sheetId = record.sheetId;
  const bookingId = typeof record.bookingId === 'string' ? record.bookingId.trim() : null;
  const showName = typeof record.showName === 'string' ? record.showName.trim() : '';
  const paidOffCount = wholeCount(record.paidOffCount);
  const mortgagedCount = wholeCount(record.mortgagedCount);
  const card = flag(record.creditCardPreauthorization);
  const overnight = flag(record.checkOvernightedBeforeFriday);
  const clearance = flag(record.rescissionCleared);
  if (
    !isManifestSpreadsheetId(spreadsheetId) ||
    typeof sheetId !== 'number' ||
    !Number.isInteger(sheetId) ||
    sheetId < 0 ||
    showName === '' ||
    bookingId === null ||
    paidOffCount === null ||
    mortgagedCount === null ||
    card === undefined ||
    overnight === undefined ||
    clearance === undefined
  ) {
    return { ok: false };
  }
  // Cloned catalog stays tightly checked. Master uses sheet id + show name from the filled table.
  if (spreadsheetId === MANIFEST_SPREADSHEET_ID) {
    const verified = VERIFIED_MANIFEST_SHOWS.find((show) => show.sheetId === sheetId && show.title === showName);
    if (!verified || bookingId === '') {
      return { ok: false };
    }
    return {
      ok: true,
      save: {
        spreadsheetId: MANIFEST_SPREADSHEET_ID,
        sheetId: verified.sheetId,
        showName: verified.title,
        bookingId,
        paidOffCount,
        mortgagedCount,
        creditCardPreauthorization: card,
        checkOvernightedBeforeFriday: overnight,
        rescissionCleared: clearance,
      },
    };
  }
  if (spreadsheetId !== DEVELOPMENT_MASTER_SPREADSHEET_ID) {
    return { ok: false };
  }
  return {
    ok: true,
    save: {
      spreadsheetId,
      sheetId,
      showName,
      bookingId,
      paidOffCount,
      mortgagedCount,
      creditCardPreauthorization: card,
      checkOvernightedBeforeFriday: overnight,
      rescissionCleared: clearance,
    },
  };
}

function saleCents(source: string): number | null {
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

function moneyText(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

export function resolveWrittenBooking(
  entries: readonly { kind: string; bookingId?: string; showCode?: string; salesman?: string; salePrice?: string }[],
  bookingId: string,
):
  | { status: 'ready'; showCode: 'YES' | 'POP' | 'NQ'; salesman: string; salePrice: string }
  | { status: 'missing' | 'duplicate' | 'not_written' } {
  const matches = entries.filter(
    (entry) => entry.kind === 'record' && (entry.bookingId ?? '').trim() === bookingId,
  );
  if (matches.length === 0) {
    return { status: 'missing' };
  }
  if (matches.length > 1) {
    return { status: 'duplicate' };
  }
  const row = matches[0];
  const showCode = row?.showCode?.trim();
  const cents = saleCents(row?.salePrice ?? '');
  if ((showCode !== 'YES' && showCode !== 'POP' && showCode !== 'NQ') || cents === null || !row) {
    return { status: 'not_written' };
  }
  return {
    status: 'ready',
    showCode,
    salesman: (row.salesman ?? '').trim(),
    salePrice: moneyText(cents),
  };
}

export function readManifestImportAction(body: unknown): boolean {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return false;
  }
  const record = body as Record<string, unknown>;
  return Object.keys(record).length === 1 && record.action === 'import-written-deals';
}

export function readManifestSyncAction(body: unknown): boolean {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return false;
  }
  const record = body as Record<string, unknown>;
  return Object.keys(record).length === 1 && record.action === 'sync-report-snapshot';
}

export function readDevelopmentMasterPreviewAction(body: unknown): boolean {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return false;
  }
  const record = body as Record<string, unknown>;
  return Object.keys(record).length === 1 && record.action === 'preview-development-master';
}

export function classifyManifestBody(
  bodyText: string,
): { status: 'preview' } | { status: 'save'; body: unknown } | { status: 'import' } | { status: 'sync' } | { status: 'development-preview' } | { status: 'invalid' } {
  const trimmed = bodyText.trim();
  if (trimmed === '' || trimmed === '{}') {
    return { status: 'preview' };
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Object.keys(parsed).length === 0) {
      return { status: 'preview' };
    }
    if (readDevelopmentMasterPreviewAction(parsed)) {
      return { status: 'development-preview' };
    }
    if (readManifestImportAction(parsed)) {
      return { status: 'import' };
    }
    if (readManifestSyncAction(parsed)) {
      return { status: 'sync' };
    }
    return readManifestPaySave(parsed).ok ? { status: 'save', body: parsed } : { status: 'invalid' };
  } catch {
    return { status: 'invalid' };
  }
}

async function openVerifiedManifest(
  input: ManifestRead,
): Promise<
  | { ok: true; shows: ManifestShowRead[]; missingShows: MissingManifestShow[] }
  | { ok: false; result: ManifestPreviewResult; stage?: PreviewLogStage }
> {
  if (input.method !== 'POST') {
    input.log('method-not-allowed');
    return { ok: false, result: failure(405, 'method_not_allowed') };
  }
  if (!input.scheduler) {
    if (!input.authorization?.startsWith('Bearer ') || input.authorization.trim() === 'Bearer') {
      input.log('unauthorized');
      return { ok: false, result: failure(401, 'sign_in_required') };
    }
    if (!input.supabaseUrl || !input.supabaseAnonKey) {
      input.log('failed');
      return { ok: false, result: failure(500, 'manifest_preview_failed') };
    }

    const roles = await callerRoles(
      input.authorization,
      input.supabaseUrl,
      input.supabaseAnonKey,
      input.fetchImpl,
    );
    if (!canPreviewManifest(roles)) {
      input.log('forbidden');
      return { ok: false, result: failure(403, 'admin_required') };
    }
  } else if (!input.supabaseUrl) {
    input.log('failed');
    return { ok: false, result: failure(500, 'manifest_preview_failed') };
  }
  if (!input.serviceAccountJson?.trim()) {
    input.log('missing-google-credentials');
    return { ok: false, result: failure(503, 'google_credentials_missing') };
  }
  const account = readServiceAccount(input.serviceAccountJson);
  if (!account) {
    input.log('google-token-failed');
    return { ok: false, result: failure(502, 'google_read_failed'), stage: 'google-token-failed' };
  }
  const accessToken = await fetchGoogleAccessToken(account, input.fetchImpl, input.nowMs ?? Date.now());
  if (!accessToken) {
    input.log('google-token-failed');
    return { ok: false, result: failure(502, 'google_read_failed'), stage: 'google-token-failed' };
  }
  const grid = await readVerifiedShows(accessToken, input.fetchImpl);
  if (!grid.ok) {
    input.log(grid.stage);
    return { ok: false, result: failure(502, 'google_read_failed'), stage: grid.stage };
  }
  return { ok: true, shows: grid.shows, missingShows: grid.missingShows };
}

/** Reads every rep's shows from master_manifest. Same caller checks as the Google read. */
async function openMasterManifest(
  input: ManifestRead & { serviceRoleKey: string | null },
): Promise<
  | { ok: true; shows: ManifestShowRead[]; missingShows: MissingManifestShow[] }
  | { ok: false; result: ManifestPreviewResult; stage?: PreviewLogStage }
> {
  if (input.method !== 'POST') {
    input.log('method-not-allowed');
    return { ok: false, result: failure(405, 'method_not_allowed') };
  }
  if (!input.scheduler) {
    if (!input.authorization?.startsWith('Bearer ') || input.authorization.trim() === 'Bearer') {
      input.log('unauthorized');
      return { ok: false, result: failure(401, 'sign_in_required') };
    }
    if (!input.supabaseUrl || !input.supabaseAnonKey) {
      input.log('failed');
      return { ok: false, result: failure(500, 'manifest_preview_failed') };
    }
    const roles = await callerRoles(input.authorization, input.supabaseUrl, input.supabaseAnonKey, input.fetchImpl);
    if (!canPreviewManifest(roles)) {
      input.log('forbidden');
      return { ok: false, result: failure(403, 'admin_required') };
    }
  }
  if (!input.supabaseUrl || !input.serviceRoleKey?.trim()) {
    input.log('failed');
    return { ok: false, result: failure(500, 'manifest_preview_failed') };
  }
  const rows = await readMasterManifestRows(input.supabaseUrl, input.serviceRoleKey, input.fetchImpl);
  if (!rows) {
    input.log('master-read-failed');
    return { ok: false, result: failure(502, 'master_manifest_read_failed'), stage: 'master-read-failed' };
  }
  const grouped = showsFromMasterRows(rows);
  if (grouped.shows.length === 0) {
    input.log('master-read-failed');
    return { ok: false, result: failure(502, 'master_manifest_empty'), stage: 'master-read-failed' };
  }
  const shows: ManifestShowRead[] = grouped.shows.map((show) => {
    const coverage = masterCoverage(show.maxRow);
    const records = show.entries.filter((entry) => entry.kind === 'record').length;
    return {
      spreadsheetId: show.spreadsheetId,
      tab: show.tab,
      sheetId: show.sheetId,
      range: coverage.requestedRange,
      coverage,
      outsideColumnRows: [],
      teamLeadCell: null,
      // Provisional: presenter and director are the same person from Master column C.
      presenterName: show.directorName,
      directorName: show.directorName,
      headerNote: show.headerNote,
      counts: { headerRows: 0, blankRows: 0, sessionRows: show.sessions, headingRows: 0, records },
      entries: show.entries,
      showStart: show.showStart,
      showEnd: show.showEnd,
    };
  });
  const missingShows: MissingManifestShow[] = grouped.gaps.map((gap) => ({
    spreadsheetId: gap.spreadsheetId,
    tab: gap.tab,
    sheetId: gap.sheetId,
    reason: gap.reason,
  }));
  return { ok: true, shows, missingShows };
}

async function readDevelopmentMasterOpened(
  input: ManifestRead,
): Promise<
  | { ok: true; parsed: ReturnType<typeof parseDevelopmentMasterSheet>; coverage: TabCoverage; shows: ManifestShowRead[] }
  | { ok: false; result: ManifestPreviewResult; stage?: PreviewLogStage }
> {
  if (!input.serviceAccountJson?.trim()) {
    input.log('missing-google-credentials');
    return { ok: false, result: failure(503, 'google_credentials_missing') };
  }
  const account = readServiceAccount(input.serviceAccountJson);
  if (!account) {
    input.log('google-token-failed');
    return { ok: false, result: failure(502, 'google_read_failed'), stage: 'google-token-failed' };
  }
  const accessToken = await fetchGoogleAccessToken(account, input.fetchImpl, input.nowMs ?? Date.now());
  if (!accessToken) {
    input.log('google-token-failed');
    return { ok: false, result: failure(502, 'google_read_failed'), stage: 'google-token-failed' };
  }
  const metadataResponse = await input.fetchImpl(developmentMasterMetadataUrl(), {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!metadataResponse.ok) {
    input.log('google-metadata-failed');
    return { ok: false, result: failure(502, 'google_read_failed'), stage: 'google-metadata-failed' };
  }
  let metadata: unknown;
  try {
    metadata = await metadataResponse.json();
  } catch {
    input.log('google-metadata-failed');
    return { ok: false, result: failure(502, 'google_read_failed'), stage: 'google-metadata-failed' };
  }
  const sheet = developmentMasterSheetFromMetadata(metadata);
  if (!sheet || sheet.sheetType !== 'GRID') {
    input.log('sheet-mismatch');
    return { ok: false, result: failure(502, 'google_read_failed'), stage: 'sheet-mismatch' };
  }
  const coverage = developmentMasterCoverage(sheet);
  const valuesResponse = await input.fetchImpl(developmentMasterValuesUrl(coverage.requestedRange), {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!valuesResponse.ok) {
    input.log('google-values-failed');
    return { ok: false, result: failure(502, 'google_read_failed'), stage: 'google-values-failed' };
  }
  let rows: unknown[][] | null;
  try {
    rows = rowsFromValues(await valuesResponse.json());
  } catch {
    rows = null;
  }
  if (!rows) {
    input.log('google-values-failed');
    return { ok: false, result: failure(502, 'google_read_failed'), stage: 'google-values-failed' };
  }
  const parsed = parseDevelopmentMasterSheet(rows);
  const shows: ManifestShowRead[] = parsed.shows.map((show) => ({
    spreadsheetId: DEVELOPMENT_MASTER_SPREADSHEET_ID,
    tab: show.tab,
    sheetId: show.sheetId,
    range: coverage.requestedRange,
    coverage,
    outsideColumnRows: show.outsideColumnRows,
    teamLeadCell: null,
    // Provisional: presenter and director are the same person from Master column C.
    presenterName: show.directorName,
    directorName: show.directorName,
    headerNote: show.headerNote,
    counts: {
      headerRows: 0,
      blankRows: 0,
      sessionRows: 0,
      headingRows: 0,
      records: show.entries.length,
    },
    entries: show.entries,
    showStart: show.showStart,
    showEnd: show.showEnd,
  }));
  return { ok: true, parsed, coverage, shows };
}

async function replaceMasterManifestFromDevelopment(
  input: ManifestRead & { serviceRoleKey: string | null },
  shows: readonly DevelopmentMasterShow[],
): Promise<{ ok: true; rowCount: number } | { ok: false; result: ManifestPreviewResult }> {
  if (!input.supabaseUrl || !input.serviceRoleKey?.trim()) {
    input.log('failed');
    return { ok: false, result: failure(500, 'manifest_preview_failed') };
  }
  const syncedAt = new Date(input.nowMs ?? Date.now()).toISOString();
  const rows: Record<string, unknown>[] = [];
  for (const show of shows) {
    show.entries.forEach((entry, index) => {
      if (entry.kind !== 'record') return;
      const clientId = (entry.columnE ?? '').trim();
      const bookingId = entry.bookingId.trim();
      const rowId =
        clientId !== ''
          ? clientId
          : bookingId !== ''
            ? bookingId
            : `blank:${show.sheetId}:${entry.sourceRow}`;
      const rowDirector = show.contexts[index]?.director ?? '';
      rows.push({
        rowId,
        bookingId,
        // Column C director/podium for this tour. Locations may name more than one director.
        rep: rowDirector,
        manifest: 'Master',
        spreadsheetId: DEVELOPMENT_MASTER_SPREADSHEET_ID,
        sheetId: show.sheetId,
        eventName: show.tab,
        state: '',
        city: '',
        venue: '',
        eventStart: show.showStart,
        eventEnd: show.showEnd,
        session: entry.sectionLabel ?? '',
        sessionDate: null,
        sourceRow: entry.sourceRow,
        firstName: entry.firstName,
        lastName: entry.lastName,
        email: entry.email,
        mainPhone: '',
        cell: entry.cell,
        location: entry.location,
        appointmentTime: entry.time,
        resortName: entry.resortName,
        callerName: entry.callerName,
        team: entry.team,
        bookingDate: entry.bookingDate,
        confCxl: entry.confCxl,
        showCode: entry.showCode,
        salesman: entry.salesman,
        amount: entry.salePrice,
        popNqReason: entry.popNqReason,
        notes: entry.notes,
      });
    });
  }
  // Chunk large Master payloads so PostgREST/edge body and statement limits stay healthy.
  const chunkSize = 400;
  let replaced = 0;
  for (let offset = 0; offset < rows.length; offset += chunkSize) {
    const chunk = rows.slice(offset, offset + chunkSize);
    const clearFirst = offset === 0;
    const response = await serviceRpc(input, 'replace_master_manifest_rows', {
      p_synced_at: syncedAt,
      p_rows: chunk,
      p_replace_all: clearFirst,
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 800);
      input.log('master-read-failed', `replace status=${response.status} detail=${detail}`);
      return {
        ok: false,
        result: failure(502, 'master_manifest_replace_failed', {
          status: response.status,
          detail,
          offset,
          chunkSize: chunk.length,
        }),
      };
    }
    const count = Number(await response.json());
    if (!Number.isFinite(count) || count !== chunk.length) {
      input.log('master-read-failed', `replace count=${count} expected=${chunk.length}`);
      return {
        ok: false,
        result: failure(502, 'master_manifest_replace_failed', {
          count,
          expected: chunk.length,
          offset,
        }),
      };
    }
    replaced += count;
  }
  if (replaced !== rows.length) {
    input.log('master-read-failed', `replace total=${replaced} expected=${rows.length}`);
    return { ok: false, result: failure(502, 'master_manifest_replace_failed') };
  }
  return { ok: true, rowCount: replaced };
}

/**
 * Sync and deal import: development-master reads the Google Master tab, replaces
 * master_manifest, then continues as a master sync. master reads the table.
 * google reads the cloned spreadsheet catalog.
 */
async function openSyncManifest(input: ManifestRead & { serviceRoleKey: string | null }): Promise<
  | { ok: true; shows: ManifestShowRead[]; missingShows: MissingManifestShow[] }
  | { ok: false; result: ManifestPreviewResult; stage?: PreviewLogStage }
> {
  if (input.manifestSource === 'development-master') {
    const caller = input.scheduler
      ? { ok: true as const }
      : await authorizeManifestCaller(input);
    if (!caller.ok) {
      return caller;
    }
    const opened = await readDevelopmentMasterOpened(input);
    if (!opened.ok) {
      return opened;
    }
    const replaced = await replaceMasterManifestFromDevelopment(input, opened.parsed.shows);
    if (!replaced.ok) {
      return replaced;
    }
    input.log('ready', `development-master rows=${replaced.rowCount} shows=${opened.parsed.shows.length}`);
    return openMasterManifest({ ...input, manifestSource: 'master' });
  }
  if (input.manifestSource === 'master') {
    return openMasterManifest(input);
  }
  return openVerifiedManifest(input);
}

async function authorizeManifestCaller(
  input: ManifestRead,
): Promise<{ ok: true } | { ok: false; result: ManifestPreviewResult }> {
  if (input.method !== 'POST') {
    input.log('method-not-allowed');
    return { ok: false, result: failure(405, 'method_not_allowed') };
  }
  if (!input.scheduler) {
    if (!input.authorization?.startsWith('Bearer ') || input.authorization.trim() === 'Bearer') {
      input.log('unauthorized');
      return { ok: false, result: failure(401, 'sign_in_required') };
    }
    if (!input.supabaseUrl || !input.supabaseAnonKey) {
      input.log('failed');
      return { ok: false, result: failure(500, 'manifest_preview_failed') };
    }
    const roles = await callerRoles(input.authorization, input.supabaseUrl, input.supabaseAnonKey, input.fetchImpl);
    if (!canPreviewManifest(roles)) {
      input.log('forbidden');
      return { ok: false, result: failure(403, 'admin_required') };
    }
  } else if (!input.supabaseUrl) {
    input.log('failed');
    return { ok: false, result: failure(500, 'manifest_preview_failed') };
  }
  return { ok: true };
}

/**
 * Reads the development Master tab with the same service-account token as the cloned manifest.
 * The request is a spreadsheet values GET. It does not import, publish, lock, or edit the sheet.
 */
export async function runDevelopmentMasterPreview(input: ManifestRead): Promise<ManifestPreviewResult> {
  try {
    const caller = await authorizeManifestCaller(input);
    if (!caller.ok) {
      return caller.result;
    }
    if (!input.serviceAccountJson?.trim()) {
      input.log('missing-google-credentials');
      return failure(503, 'google_credentials_missing');
    }
    const account = readServiceAccount(input.serviceAccountJson);
    if (!account) {
      input.log('google-token-failed');
      return failure(502, 'google_read_failed');
    }
    const accessToken = await fetchGoogleAccessToken(account, input.fetchImpl, input.nowMs ?? Date.now());
    if (!accessToken) {
      input.log('google-token-failed');
      return failure(502, 'google_read_failed');
    }
    const metadataResponse = await input.fetchImpl(developmentMasterMetadataUrl(), {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!metadataResponse.ok) {
      input.log('google-metadata-failed');
      return failure(502, 'google_read_failed');
    }
    let metadata: unknown;
    try {
      metadata = await metadataResponse.json();
    } catch {
      input.log('google-metadata-failed');
      return failure(502, 'google_read_failed');
    }
    const sheet = developmentMasterSheetFromMetadata(metadata);
    if (!sheet || sheet.sheetType !== 'GRID') {
      input.log('sheet-mismatch');
      return failure(502, 'google_read_failed');
    }
    const coverage = developmentMasterCoverage(sheet);
    const valuesResponse = await input.fetchImpl(developmentMasterValuesUrl(coverage.requestedRange), {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!valuesResponse.ok) {
      input.log('google-values-failed');
      return failure(502, 'google_read_failed');
    }
    let rows: unknown[][] | null;
    try {
      rows = rowsFromValues(await valuesResponse.json());
    } catch {
      rows = null;
    }
    if (!rows) {
      input.log('google-values-failed');
      return failure(502, 'google_read_failed');
    }
    const parsed = parseDevelopmentMasterSheet(rows);
    const shows: ManifestShowRead[] = parsed.shows.map((show) => ({
      spreadsheetId: DEVELOPMENT_MASTER_SPREADSHEET_ID,
      tab: show.tab,
      sheetId: show.sheetId,
      range: coverage.requestedRange,
      coverage,
      outsideColumnRows: show.outsideColumnRows,
      teamLeadCell: null,
      // Provisional: presenter and director are the same person from Master column C.
      presenterName: show.directorName,
      directorName: show.directorName,
      headerNote: show.headerNote,
      counts: {
        headerRows: 0,
        blankRows: 0,
        sessionRows: 0,
        headingRows: 0,
        records: show.entries.length,
      },
      entries: show.entries,
      showStart: show.showStart,
      showEnd: show.showEnd,
    }));
    const rowExceptions: ManifestRowException[] = parsed.exceptions.map((item) => ({
      tab: DEVELOPMENT_MASTER_TAB,
      sheetId: DEVELOPMENT_MASTER_SHEET_ID,
      sourceRow: item.sourceRow,
      bookingId: item.bookingId,
      reason: item.reason,
    }));
    const blankShowCodes: { tab: string; sheetId: number; count: number }[] = [];
    let writtenDealCount = 0;
    let writtenSaleCents = 0;
    for (const show of shows) {
      const written = writtenShowRecords(show);
      rowExceptions.push(...written.exceptions);
      if (written.blankShowCodes > 0) {
        blankShowCodes.push({ tab: show.tab, sheetId: show.sheetId, count: written.blankShowCodes });
      }
      writtenDealCount += written.records.length;
      writtenSaleCents += written.saleCents;
    }
    const recordCount = shows.reduce((sum, show) => sum + show.counts.records, 0);
    input.log('ready', `development-master records=${recordCount} shows=${shows.length} duplicates=${parsed.duplicateClientIds}`);
    return {
      status: 200,
      body: {
        readOnly: true,
        spreadsheetId: DEVELOPMENT_MASTER_SPREADSHEET_ID,
        tab: DEVELOPMENT_MASTER_TAB,
        sheetId: DEVELOPMENT_MASTER_SHEET_ID,
        range: coverage.requestedRange,
        coverage,
        shows,
        missingShows: [],
        rowExceptions,
        missingFields: parsed.missingFields,
        unmappedColumns: parsed.unmappedColumns,
        headerMismatches: parsed.headerMismatches,
        duplicateClientIds: parsed.duplicateClientIds,
        writtenDealCount,
        writtenSaleCents,
        blankShowCodes,
        performance: summarizeDevelopmentMaster(parsed, chicagoCivilDate(new Date(input.nowMs ?? Date.now()))),
      },
    };
  } catch {
    input.log('failed');
    return failure(500, 'manifest_preview_failed');
  }
}

async function openPayManifest(
  input: ManifestRead & { serviceRoleKey: string | null },
): Promise<
  | { ok: true; shows: ManifestShowRead[]; missingShows: MissingManifestShow[] }
  | { ok: false; result: ManifestPreviewResult; stage?: PreviewLogStage }
> {
  if (input.manifestSource === 'google') {
    return openVerifiedManifest(input);
  }
  return openMasterManifest(input);
}

export async function runManifestPreview(
  input: ManifestRead & { serviceRoleKey: string | null },
): Promise<ManifestPreviewResult> {
  try {
    const opened = await openPayManifest(input);
    if (!opened.ok) {
      return opened.result;
    }
    const first = opened.shows[0];
    if (!first) {
      input.log('sheet-mismatch');
      return failure(502, input.manifestSource === 'google' ? 'google_read_failed' : 'master_manifest_read_failed');
    }
    const recordCount = opened.shows.reduce((sum, show) => sum + show.counts.records, 0);
    input.log('ready', `records=${recordCount} shows=${opened.shows.length} missing=${opened.missingShows.length}`);
    return {
      status: 200,
      body: {
        spreadsheetId: first.spreadsheetId ?? MANIFEST_SPREADSHEET_ID,
        tab: first.tab,
        sheetId: first.sheetId,
        range: first.range,
        coverage: first.coverage,
        outsideColumnRows: first.outsideColumnRows,
        teamLeadCell: first.teamLeadCell,
        counts: first.counts,
        entries: first.entries,
        shows: opened.shows,
        missingShows: opened.missingShows,
      },
    };
  } catch {
    input.log('failed');
    return failure(500, 'manifest_preview_failed');
  }
}

export async function runManifestPaySave(
  input: ManifestRead & { body: unknown; serviceRoleKey: string | null },
): Promise<ManifestPreviewResult> {
  try {
    const parsed = readManifestPaySave(input.body);
    if (!parsed.ok) {
      input.log('invalid-pay-inputs');
      return failure(400, 'invalid_pay_inputs');
    }
    const opened = await openPayManifest(input);
    if (!opened.ok) {
      return opened.result;
    }
    const show = opened.shows.find(
      (item) => item.tab === parsed.save.showName && item.sheetId === parsed.save.sheetId,
    );
    if (!show) {
      input.log('sheet-mismatch');
      return failure(502, 'google_read_failed');
    }
    const booking = resolveWrittenBooking(show.entries, parsed.save.bookingId);
    if (booking.status === 'missing') {
      input.log('booking-not-found');
      return failure(422, 'booking_not_found');
    }
    if (booking.status === 'duplicate') {
      input.log('booking-duplicate');
      return failure(422, 'booking_duplicate');
    }
    if (booking.status !== 'ready') {
      input.log('booking-not-written');
      return failure(422, 'booking_not_written');
    }
    if (!input.supabaseUrl || !input.serviceRoleKey?.trim()) {
      input.log('failed');
      return failure(500, 'manifest_preview_failed');
    }
    const response = await input.fetchImpl(`${input.supabaseUrl}/rest/v1/rpc/set_manifest_pay_inputs`, {
      method: 'POST',
      headers: {
        apikey: input.serviceRoleKey,
        Authorization: `Bearer ${input.serviceRoleKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        spreadsheet_id: parsed.save.spreadsheetId,
        sheet_id: parsed.save.sheetId,
        show_name: parsed.save.showName,
        booking_id: parsed.save.bookingId,
        salesman_text: booking.salesman,
        show_code: booking.showCode,
        sale_price: booking.salePrice,
        paid_off_count: parsed.save.paidOffCount,
        mortgaged_count: parsed.save.mortgagedCount,
        credit_card_preauthorization: parsed.save.creditCardPreauthorization,
        check_overnighted_before_friday: parsed.save.checkOvernightedBeforeFriday,
        rescission_cleared: parsed.save.rescissionCleared,
      }),
    });
    if (!response.ok) {
      input.log('manifest-write-failed');
      return failure(502, 'manifest_write_failed');
    }
    const stored = (await response.json()) as unknown;
    const row = Array.isArray(stored) ? stored[0] : null;
    const manifestId = row && typeof row === 'object' ? (row as { manifest_id?: unknown }).manifest_id : undefined;
    if (typeof manifestId !== 'string') {
      input.log('manifest-write-failed');
      return failure(502, 'manifest_write_failed');
    }
    input.log('ready', 'pay-inputs-saved');
    return { status: 200, body: { manifestId } };
  } catch {
    input.log('failed');
    return failure(500, 'manifest_preview_failed');
  }
}

function salesmanTokenCount(source: string): number {
  const trimmed = source.trim();
  if (trimmed === '') {
    return 0;
  }
  return trimmed.split(/[/\\&]/).length;
}

function writtenShowRecords(show: ManifestShowRead): {
  records: Record<string, unknown>[];
  saleCents: number;
  exceptions: ManifestRowException[];
  blankShowCodes: number;
} {
  const candidates: { bookingId: string; record: Record<string, unknown>; cents: number }[] = [];
  const exceptions: ManifestRowException[] = [];
  let blankShowCodes = 0;
  for (const entry of show.entries) {
    if (entry.kind !== 'record') {
      continue;
    }
    const bookingId = entry.bookingId.trim();
    const showCode = entry.showCode.trim();
    const cents = saleCents(entry.salePrice);
    // Blank booking IDs are kept and imported so office staff can correct them later.
    if (showCode === '') {
      blankShowCodes += 1;
      continue;
    }
    if (showCode !== 'YES' && showCode !== 'POP' && showCode !== 'NQ') {
      exceptions.push({
        tab: show.tab,
        sheetId: show.sheetId,
        sourceRow: entry.sourceRow,
        bookingId,
        reason: `Show code ${showCode} is not a written deal.`,
      });
      continue;
    }
    if (cents === null) {
      exceptions.push({
        tab: show.tab,
        sheetId: show.sheetId,
        sourceRow: entry.sourceRow,
        bookingId,
        reason:
          entry.salePrice.trim() === ''
            ? 'Sale amount is missing. The row was not imported.'
            : 'Sale amount is not a positive amount. The row was not imported.',
      });
      continue;
    }
    if (salesmanTokenCount(entry.salesman) > 4) {
      exceptions.push({
        tab: show.tab,
        sheetId: show.sheetId,
        sourceRow: entry.sourceRow,
        bookingId,
        reason: 'More than four salesman names. The row was not imported.',
      });
      continue;
    }
    candidates.push({
      bookingId,
      cents,
      record: {
        bookingId,
        sourceRow: entry.sourceRow,
        showCode,
        salesman: entry.salesman.trim(),
        salePrice: moneyText(cents),
        firstName: entry.firstName.trim(),
        lastName: entry.lastName.trim(),
        email: entry.email.trim(),
        cell: entry.cell.trim(),
        location: entry.location.trim(),
        time: entry.time.trim(),
        resortName: entry.resortName.trim(),
        callerName: entry.callerName.trim(),
        callCenterTeam: entry.team.trim(),
        bookingDate: entry.bookingDate.trim(),
        confCxl: entry.confCxl.trim(),
        popNqReason: entry.popNqReason.trim(),
        notes: entry.notes.trim(),
        columnE: entry.columnE.trim(),
      },
    });
  }
  const seen = new Map<string, number>();
  for (const candidate of candidates) {
    if (candidate.bookingId === '') continue;
    seen.set(candidate.bookingId, (seen.get(candidate.bookingId) ?? 0) + 1);
  }
  const records: Record<string, unknown>[] = [];
  let saleCentsTotal = 0;
  const reported = new Set<string>();
  for (const candidate of candidates) {
    if (candidate.bookingId !== '' && (seen.get(candidate.bookingId) ?? 0) > 1) {
      if (!reported.has(candidate.bookingId)) {
        reported.add(candidate.bookingId);
        exceptions.push({
          tab: show.tab,
          sheetId: show.sheetId,
          sourceRow: Number(candidate.record.sourceRow),
          bookingId: candidate.bookingId,
          reason: 'Booking ID is duplicated. None of its rows were imported.',
        });
      }
      continue;
    }
    records.push(candidate.record);
    saleCentsTotal += candidate.cents;
  }
  return { records, saleCents: saleCentsTotal, exceptions, blankShowCodes };
}

type OpenedManifest = { shows: ManifestShowRead[]; missingShows: MissingManifestShow[] };

function unresolvedVerifiedShows(opened: OpenedManifest): MissingManifestShow[] {
  return opened.missingShows.filter((item) => VERIFIED_MANIFEST_SHOWS.some((show) => show.sheetId === item.sheetId));
}

type LockedRecord = { bookingId?: string | null; popNqReason?: string | null };
type LockedShow = { spreadsheetId?: string; sheetId: number; counts: unknown; records: LockedRecord[] };

function lockedKey(spreadsheetId: string | undefined, sheetId: number): string {
  return `${spreadsheetId ?? MANIFEST_SPREADSHEET_ID}:${sheetId}`;
}

function tourReasonMissing(record: { popNqReason?: string | null }): boolean {
  return record.popNqReason == null || (typeof record.popNqReason === 'string' && record.popNqReason.trim() === '');
}

function withFreshTourReason<T extends LockedRecord>(locked: T, fresh: LockedRecord | undefined): T {
  if (!tourReasonMissing(locked) || !fresh || tourReasonMissing(fresh)) {
    return locked;
  }
  return { ...locked, popNqReason: fresh.popNqReason ?? null };
}

export function mergeLockedManifestShows<
  T extends { spreadsheetId?: string; sheetId: number; counts: unknown; records: LockedRecord[] },
>(shows: readonly T[], lockedShows: readonly LockedShow[]): T[] {
  const lockedBySheet = new Map(lockedShows.map((show) => [lockedKey(show.spreadsheetId, show.sheetId), show]));
  return shows.map((show) => {
    const locked = lockedBySheet.get(lockedKey(show.spreadsheetId, show.sheetId));
    if (!locked) {
      return show;
    }
    const freshByBooking = new Map<string, LockedRecord>();
    for (const record of show.records) {
      const bookingId = (record.bookingId ?? '').trim();
      if (bookingId !== '') {
        freshByBooking.set(bookingId, record);
      }
    }
    const kept = new Set(
      locked.records.map((record) => (record.bookingId ?? '').trim()).filter((bookingId) => bookingId !== ''),
    );
    const mergedLocked = locked.records.map((record) => {
      const bookingId = (record.bookingId ?? '').trim();
      return withFreshTourReason(record, bookingId === '' ? undefined : freshByBooking.get(bookingId));
    });
    const added = show.records.filter((record) => {
      const bookingId = (record.bookingId ?? '').trim();
      return bookingId !== '' && !kept.has(bookingId);
    });
    return {
      ...show,
      records: [...mergedLocked, ...added],
      counts: added.length === 0 ? locked.counts : show.counts,
    };
  });
}

export function reportSnapshotPayload(opened: OpenedManifest, spreadsheetId: string = MANIFEST_SPREADSHEET_ID) {
  // Master reads hold several header-less spreadsheets; a Google read inspected the header above the rows.
  const headerInspected = opened.shows.every((show) => show.spreadsheetId === undefined);
  return {
    spreadsheetId,
    shows: opened.shows.map((show) => ({
      spreadsheetId,
      sheetId: show.sheetId,
      tab: show.tab,
      showStart: show.showStart,
      showEnd: show.showEnd,
      range: show.range,
      teamLeadCell: show.teamLeadCell,
      presenterName: show.presenterName,
      directorName: show.directorName,
      headerNote: show.headerNote,
      headerInspected,
      coverage: show.coverage,
      outsideColumnRows: show.outsideColumnRows,
      counts: show.counts,
      records: show.entries.flatMap((entry) =>
        entry.kind === 'record'
          ? [
              {
                sourceRow: entry.sourceRow,
                sectionLabel: entry.sectionLabel,
                bookingId: entry.bookingId,
                team: entry.team,
                confCxl: entry.confCxl,
                showCode: entry.showCode,
                salesman: entry.salesman,
                salePrice: entry.salePrice,
                popNqReason: entry.popNqReason.trim(),
                // Master column C director/podium for this tour. Omitted when unset on cloned tabs.
                ...(typeof entry.director === 'string' ? { director: entry.director } : {}),
              },
            ]
          : [],
      ),
    })),
    missingShows: opened.missingShows.map((item) => ({
      spreadsheetId,
      tab: item.tab,
      sheetId: item.sheetId,
      reason: item.reason,
    })),
  };
}

async function serviceRpc(
  input: ManifestRead & { serviceRoleKey: string | null },
  name: string,
  body: unknown,
): Promise<Response> {
  return input.fetchImpl(`${input.supabaseUrl}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: input.serviceRoleKey ?? '',
      Authorization: `Bearer ${input.serviceRoleKey ?? ''}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

async function publishedLockedShows(
  input: ManifestRead & { serviceRoleKey: string | null },
): Promise<LockedShow[] | null> {
  if (!input.supabaseUrl || !input.serviceRoleKey?.trim()) {
    return null;
  }
  try {
    const response = await serviceRpc(input, 'published_locked_manifest_shows', {});
    if (!response.ok) {
      return null;
    }
    const body = (await response.json()) as unknown;
    if (!Array.isArray(body)) {
      return null;
    }
    const shows: LockedShow[] = [];
    for (const item of body) {
      if (!item || typeof item !== 'object') {
        return null;
      }
      const record = item as { spreadsheetId?: unknown; sheetId?: unknown; counts?: unknown; records?: unknown };
      if (typeof record.sheetId !== 'number' || !Array.isArray(record.records)) {
        return null;
      }
      shows.push({
        ...(typeof record.spreadsheetId === 'string' ? { spreadsheetId: record.spreadsheetId } : {}),
        sheetId: record.sheetId,
        counts: record.counts,
        records: record.records,
      });
    }
    return shows;
  } catch {
    return null;
  }
}

async function recordSyncFailure(
  input: ManifestRead & { serviceRoleKey: string | null },
  message: string,
  spreadsheetIds: readonly string[] = [MANIFEST_SPREADSHEET_ID],
): Promise<void> {
  if (!input.supabaseUrl || !input.serviceRoleKey?.trim()) {
    return;
  }
  for (const spreadsheetId of spreadsheetIds.length > 0 ? spreadsheetIds : [MANIFEST_SPREADSHEET_ID]) {
    try {
      await serviceRpc(input, 'record_report_sync_failure', {
        p_spreadsheet_id: spreadsheetId,
        p_message: message,
      });
    } catch {
      input.log('failed');
    }
  }
}

function spreadsheetsOf(opened: OpenedManifest): string[] {
  return [...new Set(opened.shows.map((show) => show.spreadsheetId ?? MANIFEST_SPREADSHEET_ID))];
}

async function storeWrittenDeals(
  opened: OpenedManifest,
  input: ManifestRead & { serviceRoleKey: string | null },
): Promise<
  | {
      ok: true;
      dealCount: number;
      saleCents: number;
      rowExceptions: ManifestRowException[];
      blankShowCodes: { tab: string; sheetId: number; count: number }[];
    }
  | { ok: false; result: ManifestPreviewResult }
> {
  const sheets: { spreadsheetId: string; sheetId: number; tab: string; records: Record<string, unknown>[]; saleCents: number }[] = [];
  const rowExceptions: ManifestRowException[] = [];
  const blankShowCodes: { tab: string; sheetId: number; count: number }[] = [];
  // A master read sends every show it holds. A Google read sends exactly the verified catalog.
  const targets =
    input.manifestSource === 'master' || input.manifestSource === 'development-master'
      ? opened.shows.map((show) => ({ title: show.tab, sheetId: show.sheetId, spreadsheetId: show.spreadsheetId }))
      : VERIFIED_MANIFEST_SHOWS.map((show) => ({ title: show.title, sheetId: show.sheetId, spreadsheetId: undefined }));
  for (const verified of targets) {
    const show = opened.shows.find(
      (item) =>
        item.tab === verified.title &&
        item.sheetId === verified.sheetId &&
        item.spreadsheetId === verified.spreadsheetId,
    );
    if (!show) {
      input.log('sheet-mismatch');
      return {
        ok: false,
        result: {
          status: 422,
          body: { error: 'manifest_show_unresolved', missingShows: opened.missingShows },
        },
      };
    }
    const written = writtenShowRecords(show);
    rowExceptions.push(...written.exceptions);
    if (written.blankShowCodes > 0) {
      blankShowCodes.push({ tab: show.tab, sheetId: show.sheetId, count: written.blankShowCodes });
    }
    sheets.push({
      spreadsheetId: show.spreadsheetId ?? MANIFEST_SPREADSHEET_ID,
      sheetId: verified.sheetId,
      tab: verified.title,
      records: written.records,
      saleCents: written.saleCents,
    });
  }
  if (!input.supabaseUrl || !input.serviceRoleKey?.trim()) {
    input.log('failed');
    return { ok: false, result: failure(500, 'manifest_preview_failed') };
  }
  const response = await serviceRpc(input, 'import_verified_manifest_deals', {
    payload: {
      shows: sheets.map((sheet) => ({
        spreadsheetId: sheet.spreadsheetId,
        sheetId: sheet.sheetId,
        tabTitle: sheet.tab,
        records: sheet.records,
      })),
    },
  });
  if (!response.ok) {
    input.log('manifest-import-failed');
    return { ok: false, result: failure(502, 'manifest_import_failed') };
  }
  const stored = (await response.json()) as unknown;
  if (!Array.isArray(stored) || stored.length !== sheets.length) {
    input.log('manifest-import-failed');
    return { ok: false, result: failure(502, 'manifest_import_failed') };
  }
  let dealCount = 0;
  let saleCentsTotal = 0;
  // The database answers one row per show, in payload order. Two spreadsheets can share a sheet id,
  // so each answer is matched to its position and its sheet id is checked.
  for (const [index, sheet] of sheets.entries()) {
    const candidate = stored[index] as unknown;
    const candidateSheet =
      candidate && typeof candidate === 'object' ? (candidate as { sheet_id?: unknown }).sheet_id : undefined;
    const row = (
      candidateSheet === sheet.sheetId || candidateSheet === String(sheet.sheetId) ? candidate : undefined
    ) as { deal_count?: unknown; sale_cents?: unknown } | undefined;
    const count = typeof row?.deal_count === 'number' ? row.deal_count : Number(row?.deal_count);
    const cents = typeof row?.sale_cents === 'number' ? row.sale_cents : Number(row?.sale_cents);
    if (!row || count !== sheet.records.length || cents !== sheet.saleCents) {
      input.log('manifest-import-failed');
      return { ok: false, result: failure(502, 'manifest_import_failed') };
    }
    dealCount += count;
    saleCentsTotal += cents;
  }
  return { ok: true, dealCount, saleCents: saleCentsTotal, rowExceptions, blankShowCodes };
}

export async function runManifestWrittenDealImport(
  input: ManifestRead & { serviceRoleKey: string | null },
): Promise<ManifestPreviewResult> {
  try {
    const opened = await openSyncManifest(input);
    if (!opened.ok) {
      return opened.result;
    }
    if (input.manifestSource === 'google' && unresolvedVerifiedShows(opened).length > 0) {
      input.log('sheet-mismatch');
      return {
        status: 422,
        body: { error: 'manifest_show_unresolved', missingShows: opened.missingShows },
      };
    }
    const dealSource: ManifestRead & { serviceRoleKey: string | null } =
      input.manifestSource === 'development-master' ? { ...input, manifestSource: 'master' } : input;
    const stored = await storeWrittenDeals(opened, dealSource);
    if (!stored.ok) {
      return stored.result;
    }
    input.log('ready', `imported deals=${stored.dealCount}`);
    return {
      status: 200,
      body: {
        dealCount: stored.dealCount,
        saleCents: stored.saleCents,
        excludedTabs: opened.missingShows,
        rowExceptions: stored.rowExceptions,
        blankShowCodes: stored.blankShowCodes,
      },
    };
  } catch {
    input.log('failed');
    return failure(500, 'manifest_preview_failed');
  }
}

async function beginManifestSyncJob(
  input: ManifestRead & { serviceRoleKey: string | null },
  source: 'manual' | 'schedule',
): Promise<{ ok: true; jobId: string } | { ok: false; result: ManifestPreviewResult }> {
  if (!input.supabaseUrl || !input.serviceRoleKey?.trim()) {
    input.log('failed');
    return { ok: false, result: failure(500, 'manifest_preview_failed') };
  }
  const response = await serviceRpc(input, 'begin_manifest_sync', { p_source: source });
  const text = await response.text();
  if (!response.ok) {
    if (text.includes('manifest_sync_in_progress')) {
      input.log('sync-in-progress');
      return { ok: false, result: failure(409, 'manifest_sync_in_progress') };
    }
    input.log('failed');
    return { ok: false, result: failure(500, 'manifest_preview_failed') };
  }
  try {
    const jobId = JSON.parse(text) as unknown;
    if (typeof jobId === 'string' && jobId.length > 0) {
      return { ok: true, jobId };
    }
  } catch {
    input.log('failed');
  }
  input.log('failed');
  return { ok: false, result: failure(500, 'manifest_preview_failed') };
}

async function finishManifestSyncJob(
  input: ManifestRead & { serviceRoleKey: string | null },
  jobId: string,
  result: ManifestPreviewResult,
): Promise<void> {
  const succeeded = result.status === 200;
  const message = !succeeded && result.body && 'error' in result.body ? result.body.error : null;
  try {
    const response = await serviceRpc(input, 'finish_manifest_sync', {
      p_job: jobId,
      p_status: succeeded ? 'succeeded' : 'failed',
      p_message: message,
    });
    if (!response.ok) {
      input.log('failed');
    }
  } catch {
    input.log('failed');
  }
}

export async function runManifestReportSync(
  input: ManifestRead & { serviceRoleKey: string | null },
  source: 'manual' | 'schedule' = 'manual',
): Promise<ManifestPreviewResult> {
  if (source === 'manual') {
    if (!input.authorization?.startsWith('Bearer ') || input.authorization.trim() === 'Bearer') {
      input.log('unauthorized');
      return failure(401, 'sign_in_required');
    }
    if (!input.supabaseUrl || !input.supabaseAnonKey) {
      input.log('failed');
      return failure(500, 'manifest_preview_failed');
    }
    const roles = await callerRoles(input.authorization, input.supabaseUrl, input.supabaseAnonKey, input.fetchImpl);
    if (!canPreviewManifest(roles)) {
      input.log('forbidden');
      return failure(403, 'admin_required');
    }
  }
  const job = await beginManifestSyncJob(input, source);
  if (!job.ok) {
    return job.result;
  }
  const result = await performManifestReportSync({ ...input, scheduler: source === 'schedule' });
  await finishManifestSyncJob(input, job.jobId, result);
  return result;
}

async function performManifestReportSync(
  input: ManifestRead & { serviceRoleKey: string | null },
): Promise<ManifestPreviewResult> {
  let knownSpreadsheets: string[] = [MANIFEST_SPREADSHEET_ID];
  try {
    const opened = await openSyncManifest(input);
    if (!opened.ok) {
      if (opened.result.status !== 401 && opened.result.status !== 403) {
        const detail =
          opened.stage === 'google-metadata-failed'
            ? 'The spreadsheet tabs could not be listed.'
            : opened.stage === 'google-values-failed'
              ? 'The show grids could not be read.'
              : opened.stage === 'sheet-mismatch'
                ? 'The verified shows were not found.'
                : opened.stage === 'google-token-failed'
                  ? 'The manifest credential could not be used.'
                  : opened.stage === 'master-read-failed'
                    ? 'The master manifest could not be read.'
                    : 'The manifest could not be read.';
        await recordSyncFailure(input, `${detail} The saved report was not replaced.`);
      }
      return opened.result;
    }
    knownSpreadsheets = spreadsheetsOf(opened);
    if (input.manifestSource === 'google' && unresolvedVerifiedShows(opened).length > 0) {
      input.log('sheet-mismatch');
      await recordSyncFailure(input, 'A verified show was missing. The saved report was not replaced.');
      return {
        status: 422,
        body: { error: 'manifest_show_unresolved', missingShows: opened.missingShows },
      };
    }
    // After a development-master refresh, deals import from the master_manifest table shape.
    const dealSource: ManifestRead & { serviceRoleKey: string | null } =
      input.manifestSource === 'development-master' ? { ...input, manifestSource: 'master' } : input;
    const stored = await storeWrittenDeals(opened, dealSource);
    if (!stored.ok) {
      await recordSyncFailure(input, 'Written deals were not stored. The saved report was not replaced.', knownSpreadsheets);
      return stored.result;
    }
    const lockedShows = await publishedLockedShows(input);
    if (!lockedShows) {
      input.log('failed');
      await recordSyncFailure(input, 'Locked weekly rows could not be read. The saved report was not replaced.', knownSpreadsheets);
      return failure(502, 'report_snapshot_failed');
    }

    // One saved report per spreadsheet. Reports reads every published spreadsheet together.
    let syncedAt = null as string | null;
    let showCount = 0;
    let rowCount = 0;
    let incomplete = false;
    let publishFailed = false;
    for (const spreadsheetId of knownSpreadsheets) {
      const part: OpenedManifest = {
        shows: opened.shows.filter((show) => (show.spreadsheetId ?? MANIFEST_SPREADSHEET_ID) === spreadsheetId),
        missingShows: opened.missingShows.filter(
          (show) => (show.spreadsheetId ?? MANIFEST_SPREADSHEET_ID) === spreadsheetId,
        ),
      };
      const payload = reportSnapshotPayload(part, spreadsheetId);
      const lockedHere = lockedShows.filter((show) => (show.spreadsheetId ?? MANIFEST_SPREADSHEET_ID) === spreadsheetId);
      const published = await serviceRpc(input, 'publish_report_snapshot', {
        payload: { ...payload, shows: mergeLockedManifestShows(payload.shows, lockedHere) },
      });
      const body = published.ok ? ((await published.json()) as unknown) : null;
      const row = body && typeof body === 'object' ? (body as { syncedAt?: unknown; showCount?: unknown; rowCount?: unknown; incomplete?: unknown }) : null;
      if (!published.ok || typeof row?.syncedAt !== 'string' || typeof row.showCount !== 'number' || typeof row.rowCount !== 'number' || typeof row.incomplete !== 'boolean') {
        input.log('failed');
        publishFailed = true;
        await recordSyncFailure(input, 'The saved report could not be published. The previous report was kept.', [spreadsheetId]);
        continue;
      }
      syncedAt = syncedAt === null || row.syncedAt > syncedAt ? row.syncedAt : syncedAt;
      showCount += row.showCount;
      rowCount += row.rowCount;
      incomplete = incomplete || row.incomplete;
    }
    if (publishFailed || syncedAt === null) {
      return failure(502, 'report_snapshot_failed');
    }
    input.log('ready', `snapshot spreadsheets=${knownSpreadsheets.length} shows=${showCount} rows=${rowCount}`);
    return {
      status: 200,
      body: {
        syncedAt,
        spreadsheetId: knownSpreadsheets.length === 1 ? (knownSpreadsheets[0] ?? MANIFEST_SPREADSHEET_ID) : 'master',
        showCount,
        rowCount,
        dealCount: stored.dealCount,
        saleCents: stored.saleCents,
        incomplete,
      },
    };
  } catch {
    input.log('failed');
    await recordSyncFailure(input, 'The manifest sync failed. The saved report was not replaced.', knownSpreadsheets);
    return failure(500, 'manifest_preview_failed');
  }
}

export async function dispatchManifestRequest(
  input: ManifestRead & { bodyText: string; serviceRoleKey: string | null },
): Promise<ManifestPreviewResult> {
  const kind = classifyManifestBody(input.bodyText);
  if (kind.status === 'invalid') {
    input.log('invalid-pay-inputs');
    return failure(400, 'invalid_pay_inputs');
  }
  if (kind.status === 'development-preview') {
    return runDevelopmentMasterPreview(input);
  }
  if (kind.status === 'preview') {
    return runManifestPreview(input);
  }
  if (kind.status === 'import') {
    return runManifestWrittenDealImport(input);
  }
  if (kind.status === 'sync') {
    return runManifestReportSync(input);
  }
  return runManifestPaySave({ ...input, body: kind.body });
}
