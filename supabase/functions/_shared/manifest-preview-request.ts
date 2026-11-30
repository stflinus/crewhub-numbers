import { fetchGoogleAccessToken, readServiceAccount } from './google-access-token.ts';
import {
  manifestMetadataUrl,
  manifestValuesUrl,
  MANIFEST_SPREADSHEET_ID,
  matchVerifiedShows,
  VERIFIED_MANIFEST_SHOWS,
  rowsFromValues,
  sheetsFromMetadata,
  tabCoverage,
  type TabCoverage,
  type VerifiedManifestShow,
} from './manifest-source.ts';
import { parseManifestGrid, type ManifestGridPreview } from './parse-manifest-sheet.ts';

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
  | 'failed'
  | 'ready';

export type ManifestShowRead = {
  tab: string;
  sheetId: number;
  range: string;
  coverage: TabCoverage;
  outsideColumnRows: number[];
  teamLeadCell: string | null;
  counts: ManifestGridPreview['counts'];
  entries: ManifestGridPreview['entries'];
  showStart: string;
  showEnd: string;
};

export type MissingManifestShow = {
  tab: string;
  sheetId: number;
  reason: string;
};

export type ManifestPreviewSuccess = {
  spreadsheetId: typeof MANIFEST_SPREADSHEET_ID;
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

export type ManifestImportSuccess = {
  dealCount: number;
  saleCents: number;
};

export type ManifestPreviewResult = {
  status: number;
  body: { error: string } | ManifestPreviewSuccess | ManifestPaySaveSuccess | ManifestImportSuccess;
};

export type ManifestPaySave = {
  spreadsheetId: typeof MANIFEST_SPREADSHEET_ID;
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
};

function failure(status: number, error: string): ManifestPreviewResult {
  return { status, body: { error } };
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

async function readOneShow(
  show: VerifiedManifestShow & { rowCount: number | null; columnCount: number | null },
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<{ ok: true; show: ManifestShowRead } | { ok: false }> {
  const coverage = tabCoverage(show.rowCount, show.columnCount);
  const valuesResponse = await fetchImpl(manifestValuesUrl(coverage.requestedRange, show.title), {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!valuesResponse.ok) {
    return { ok: false };
  }
  try {
    const rows = rowsFromValues(await valuesResponse.json());
    if (!rows) {
      return { ok: false };
    }
    const preview = parseManifestGrid(rows);
    return {
      ok: true,
      show: {
        tab: show.title,
        sheetId: show.sheetId,
        range: coverage.requestedRange,
        coverage,
        outsideColumnRows: preview.outsideColumnRows,
        teamLeadCell: preview.teamLeadCell,
        counts: preview.counts,
        entries: preview.entries,
        showStart: show.showStart,
        showEnd: show.showEnd,
      },
    };
  } catch {
    return { ok: false };
  }
}

async function readVerifiedShows(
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
  const { matched, missing } = matchVerifiedShows(sheetsFromMetadata(metadata));
  if (matched.length === 0) {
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
        reason: 'The show grid could not be read.',
      });
      continue;
    }
    shows.push(read.show);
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
  const sheetId = record.sheetId;
  const bookingId = typeof record.bookingId === 'string' ? record.bookingId.trim() : '';
  const showName = typeof record.showName === 'string' ? record.showName.trim() : '';
  const paidOffCount = wholeCount(record.paidOffCount);
  const mortgagedCount = wholeCount(record.mortgagedCount);
  const card = flag(record.creditCardPreauthorization);
  const overnight = flag(record.checkOvernightedBeforeFriday);
  const clearance = flag(record.rescissionCleared);
  const verified = VERIFIED_MANIFEST_SHOWS.find((show) => show.sheetId === sheetId && show.title === showName);
  if (
    record.spreadsheetId !== MANIFEST_SPREADSHEET_ID ||
    !verified ||
    bookingId === '' ||
    paidOffCount === null ||
    mortgagedCount === null ||
    card === undefined ||
    overnight === undefined ||
    clearance === undefined
  ) {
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

export function classifyManifestBody(
  bodyText: string,
): { status: 'preview' } | { status: 'save'; body: unknown } | { status: 'import' } | { status: 'invalid' } {
  const trimmed = bodyText.trim();
  if (trimmed === '' || trimmed === '{}') {
    return { status: 'preview' };
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Object.keys(parsed).length === 0) {
      return { status: 'preview' };
    }
    if (readManifestImportAction(parsed)) {
      return { status: 'import' };
    }
    return readManifestPaySave(parsed).ok ? { status: 'save', body: parsed } : { status: 'invalid' };
  } catch {
    return { status: 'invalid' };
  }
}

async function openVerifiedManifest(
  input: ManifestRead,
): Promise<{ ok: true; shows: ManifestShowRead[]; missingShows: MissingManifestShow[] } | { ok: false; result: ManifestPreviewResult }> {
  if (input.method !== 'POST') {
    input.log('method-not-allowed');
    return { ok: false, result: failure(405, 'method_not_allowed') };
  }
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
  if (!input.serviceAccountJson?.trim()) {
    input.log('missing-google-credentials');
    return { ok: false, result: failure(503, 'google_credentials_missing') };
  }
  const account = readServiceAccount(input.serviceAccountJson);
  if (!account) {
    input.log('google-token-failed');
    return { ok: false, result: failure(502, 'google_read_failed') };
  }
  const accessToken = await fetchGoogleAccessToken(account, input.fetchImpl, input.nowMs ?? Date.now());
  if (!accessToken) {
    input.log('google-token-failed');
    return { ok: false, result: failure(502, 'google_read_failed') };
  }
  const grid = await readVerifiedShows(accessToken, input.fetchImpl);
  if (!grid.ok) {
    input.log(grid.stage);
    return { ok: false, result: failure(502, 'google_read_failed') };
  }
  return { ok: true, shows: grid.shows, missingShows: grid.missingShows };
}

export async function runManifestPreview(input: ManifestRead): Promise<ManifestPreviewResult> {
  try {
    const opened = await openVerifiedManifest(input);
    if (!opened.ok) {
      return opened.result;
    }
    const first = opened.shows[0];
    if (!first) {
      input.log('sheet-mismatch');
      return failure(502, 'google_read_failed');
    }
    const recordCount = opened.shows.reduce((sum, show) => sum + show.counts.records, 0);
    input.log('ready', `records=${recordCount} shows=${opened.shows.length} missing=${opened.missingShows.length}`);
    return {
      status: 200,
      body: {
        spreadsheetId: MANIFEST_SPREADSHEET_ID,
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
    const opened = await openVerifiedManifest(input);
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

function writtenShowRecords(show: ManifestShowRead):
  | { status: 'ready'; records: Record<string, unknown>[]; saleCents: number }
  | { status: 'duplicate' | 'too-many' } {
  const records: Record<string, unknown>[] = [];
  const seen = new Map<string, number>();
  let saleCentsTotal = 0;
  for (const entry of show.entries) {
    if (entry.kind !== 'record') {
      continue;
    }
    const bookingId = entry.bookingId.trim();
    const showCode = entry.showCode.trim();
    const cents = saleCents(entry.salePrice);
    if (bookingId === '' || (showCode !== 'YES' && showCode !== 'POP' && showCode !== 'NQ') || cents === null) {
      continue;
    }
    seen.set(bookingId, (seen.get(bookingId) ?? 0) + 1);
    if (salesmanTokenCount(entry.salesman) > 4) {
      return { status: 'too-many' };
    }
    saleCentsTotal += cents;
    records.push({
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
    });
  }
  if ([...seen.values()].some((count) => count > 1)) {
    return { status: 'duplicate' };
  }
  return { status: 'ready', records, saleCents: saleCentsTotal };
}

export async function runManifestWrittenDealImport(
  input: ManifestRead & { serviceRoleKey: string | null },
): Promise<ManifestPreviewResult> {
  try {
    const opened = await openVerifiedManifest(input);
    if (!opened.ok) {
      return opened.result;
    }
    const sheets: { sheetId: number; tab: string; records: Record<string, unknown>[]; saleCents: number }[] = [];
    for (const verified of VERIFIED_MANIFEST_SHOWS) {
      const show = opened.shows.find((item) => item.tab === verified.title && item.sheetId === verified.sheetId);
      if (!show) {
        input.log('sheet-mismatch');
        return failure(502, 'google_read_failed');
      }
      const written = writtenShowRecords(show);
      if (written.status === 'duplicate') {
        input.log('booking-duplicate');
        return failure(422, 'booking_duplicate');
      }
      if (written.status === 'too-many') {
        input.log('too-many-names');
        return failure(422, 'too_many_names');
      }
      if (written.status !== 'ready') {
        input.log('failed');
        return failure(500, 'manifest_preview_failed');
      }
      sheets.push({
        sheetId: verified.sheetId,
        tab: verified.title,
        records: written.records,
        saleCents: written.saleCents,
      });
    }
    if (!input.supabaseUrl || !input.serviceRoleKey?.trim()) {
      input.log('failed');
      return failure(500, 'manifest_preview_failed');
    }
    const response = await input.fetchImpl(`${input.supabaseUrl}/rest/v1/rpc/import_verified_manifest_deals`, {
      method: 'POST',
      headers: {
        apikey: input.serviceRoleKey,
        Authorization: `Bearer ${input.serviceRoleKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        payload: {
          shows: sheets.map((sheet) => ({
            spreadsheetId: MANIFEST_SPREADSHEET_ID,
            sheetId: sheet.sheetId,
            tabTitle: sheet.tab,
            records: sheet.records,
          })),
        },
      }),
    });
    if (!response.ok) {
      input.log('manifest-import-failed');
      return failure(502, 'manifest_import_failed');
    }
    const stored = (await response.json()) as unknown;
    if (!Array.isArray(stored) || stored.length !== sheets.length) {
      input.log('manifest-import-failed');
      return failure(502, 'manifest_import_failed');
    }
    let dealCount = 0;
    let saleCentsTotal = 0;
    for (const sheet of sheets) {
      const row = stored.find((item) => {
        if (!item || typeof item !== 'object') {
          return false;
        }
        const sheetId = (item as { sheet_id?: unknown }).sheet_id;
        return sheetId === sheet.sheetId || sheetId === String(sheet.sheetId);
      }) as { deal_count?: unknown; sale_cents?: unknown } | undefined;
      const count = typeof row?.deal_count === 'number' ? row.deal_count : Number(row?.deal_count);
      const cents = typeof row?.sale_cents === 'number' ? row.sale_cents : Number(row?.sale_cents);
      if (!row || count !== sheet.records.length || cents !== sheet.saleCents) {
        input.log('manifest-import-failed');
        return failure(502, 'manifest_import_failed');
      }
      dealCount += count;
      saleCentsTotal += cents;
    }
    input.log('ready', `imported deals=${dealCount}`);
    return { status: 200, body: { dealCount, saleCents: saleCentsTotal } };
  } catch {
    input.log('failed');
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
  if (kind.status === 'preview') {
    return runManifestPreview(input);
  }
  if (kind.status === 'import') {
    return runManifestWrittenDealImport(input);
  }
  return runManifestPaySave({ ...input, body: kind.body });
}
