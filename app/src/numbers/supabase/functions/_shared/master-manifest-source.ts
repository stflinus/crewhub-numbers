/**
 * Reads the master manifest table that the CrewHub Master Manifest sheet fills.
 * Each dated show tab of every rep's manifest becomes one show, in the same shape
 * the Google read produced, so the report and deal import stay unchanged.
 */
import { tabCoverage } from './manifest-source.ts';
import type { ManifestRecord, ManifestSession } from './parse-manifest-sheet.ts';

export type MasterManifestRow = {
  row_id: string;
  booking_id: string;
  rep: string;
  manifest: string;
  spreadsheet_id: string;
  sheet_id: number;
  event_name: string;
  event_start: string | null;
  event_end: string | null;
  session: string;
  source_row: number;
  first_name: string;
  last_name: string;
  email: string;
  main_phone: string;
  cell: string;
  location: string;
  appointment_time: string;
  resort_name: string;
  caller_name: string;
  team: string;
  booking_date: string;
  conf_cxl: string;
  show_code: string;
  salesman: string;
  amount: string;
  pop_nq_reason: string;
  notes: string;
  synced_at: string;
};

export const MASTER_MANIFEST_COLUMNS: readonly (keyof MasterManifestRow)[] = [
  'row_id',
  'booking_id',
  'rep',
  'manifest',
  'spreadsheet_id',
  'sheet_id',
  'event_name',
  'event_start',
  'event_end',
  'session',
  'source_row',
  'first_name',
  'last_name',
  'email',
  'main_phone',
  'cell',
  'location',
  'appointment_time',
  'resort_name',
  'caller_name',
  'team',
  'booking_date',
  'conf_cxl',
  'show_code',
  'salesman',
  'amount',
  'pop_nq_reason',
  'notes',
  'synced_at',
];

const PAGE_SIZE = 1000;
const MAX_PAGES = 200;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const spreadsheetPattern = /^[A-Za-z0-9_-]{8,200}$/;

export type MasterShow = {
  spreadsheetId: string;
  manifest: string;
  tab: string;
  sheetId: number;
  showStart: string;
  showEnd: string;
  maxRow: number;
  sessions: number;
  /** Location-level director from Master column C when that location has one name. */
  directorName: string | null;
  headerNote: string | null;
  entries: (ManifestSession | ManifestRecord)[];
};

export type MasterGap = {
  spreadsheetId: string;
  manifest: string;
  tab: string;
  sheetId: number;
  reason: string;
};

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
}

function singleDirector(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed === '') {
    return false;
  }
  const tokens = trimmed.split(/[/\\&,]|\s+and\s+/i).map((token) => token.trim()).filter((token) => token !== '');
  return tokens.length === 1 && tokens[0] === trimmed;
}

/**
 * Show-level director is set only when every tour shares one person. Mixed column C
 * names are valid per tour and do not produce a missing-director note.
 */
function directorFromReps(reps: readonly string[]): { directorName: string | null; headerNote: string | null } {
  const directors = new Set(reps.map((rep) => rep.trim()));
  const only = directors.size === 1 ? ([...directors][0] ?? '') : '';
  if (directors.size === 1 && singleDirector(only)) {
    return { directorName: only, headerNote: null };
  }
  return { directorName: null, headerNote: null };
}

function wholeNumber(value: unknown): number | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isSafeInteger(number) && number >= 0 ? number : null;
}

/** Validates one REST row. A row that does not fit is dropped rather than guessed at. */
export function parseMasterRow(value: unknown): MasterManifestRow | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const raw = value as Record<string, unknown>;
  const sheetId = wholeNumber(raw.sheet_id);
  const sourceRow = wholeNumber(raw.source_row);
  const spreadsheetId = text(raw.spreadsheet_id);
  const rowId = text(raw.row_id);
  if (sheetId === null || sourceRow === null || sourceRow < 1 || !spreadsheetPattern.test(spreadsheetId) || rowId === '') {
    return null;
  }
  const start = text(raw.event_start).slice(0, 10);
  const end = text(raw.event_end).slice(0, 10);
  return {
    row_id: rowId,
    booking_id: text(raw.booking_id),
    rep: text(raw.rep),
    manifest: text(raw.manifest),
    spreadsheet_id: spreadsheetId,
    sheet_id: sheetId,
    event_name: text(raw.event_name),
    event_start: isoDate.test(start) ? start : null,
    event_end: isoDate.test(end) ? end : null,
    session: text(raw.session),
    source_row: sourceRow,
    first_name: text(raw.first_name),
    last_name: text(raw.last_name),
    email: text(raw.email),
    main_phone: text(raw.main_phone),
    cell: text(raw.cell),
    location: text(raw.location),
    appointment_time: text(raw.appointment_time),
    resort_name: text(raw.resort_name),
    caller_name: text(raw.caller_name),
    team: text(raw.team),
    booking_date: text(raw.booking_date),
    conf_cxl: text(raw.conf_cxl),
    show_code: text(raw.show_code),
    salesman: text(raw.salesman),
    amount: text(raw.amount),
    pop_nq_reason: text(raw.pop_nq_reason),
    notes: text(raw.notes),
    synced_at: text(raw.synced_at),
  };
}

/** Reads every master row with the service role, a page at a time. */
export async function readMasterManifestRows(
  supabaseUrl: string,
  serviceRoleKey: string,
  fetchImpl: typeof fetch,
): Promise<MasterManifestRow[] | null> {
  const rows: MasterManifestRow[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const url =
      `${supabaseUrl}/rest/v1/master_manifest?select=${MASTER_MANIFEST_COLUMNS.join(',')}` +
      `&order=spreadsheet_id.asc,sheet_id.asc,source_row.asc&limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}`;
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}` },
    });
    if (!response.ok) {
      return null;
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return null;
    }
    if (!Array.isArray(body)) {
      return null;
    }
    for (const item of body) {
      const parsed = parseMasterRow(item);
      if (parsed) {
        rows.push(parsed);
      }
    }
    if (body.length < PAGE_SIZE) {
      return rows;
    }
  }
  return null;
}

function record(row: MasterManifestRow): ManifestRecord {
  return {
    kind: 'record',
    sourceRow: row.source_row,
    sectionLabel: row.session === '' ? null : row.session,
    bookingId: row.booking_id,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    // Master row_id is the Client/Row ID from column A.
    columnE: row.row_id,
    cell: row.cell,
    location: row.location,
    time: row.appointment_time,
    resortName: row.resort_name,
    callerName: row.caller_name,
    team: row.team,
    bookingDate: row.booking_date,
    confCxl: row.conf_cxl,
    showCode: row.show_code,
    salesman: row.salesman,
    salePrice: row.amount,
    popNqReason: row.pop_nq_reason,
    // Column C director/podium presenter for this tour (stored as master_manifest.rep).
    director: row.rep,
    notes: row.notes,
  };
}

/**
 * Groups master rows into shows. Matches the database catalog: a show is a dated
 * tab with a sheet id above zero and at least one booking id. The title comes from
 * the most recently synced row, as in master_manifest_shows().
 */
export function showsFromMasterRows(rows: readonly MasterManifestRow[]): { shows: MasterShow[]; gaps: MasterGap[] } {
  const groups = new Map<string, MasterManifestRow[]>();
  for (const row of rows) {
    const key = `${row.spreadsheet_id}:${row.sheet_id}`;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  const shows: MasterShow[] = [];
  const gaps: MasterGap[] = [];
  for (const group of groups.values()) {
    const first = group[0];
    if (!first || first.sheet_id === 0) {
      continue;
    }
    const ordered = [...group].sort((left, right) => left.source_row - right.source_row);
    if (ordered.length === 0) {
      continue;
    }
    // Same choice as master_manifest_shows(): dated rows, newest sync first. Blank booking IDs stay.
    const latest = ordered
      .filter((row) => row.event_start !== null && row.event_end !== null && row.event_end >= row.event_start)
      .sort((left, right) => right.synced_at.localeCompare(left.synced_at) || left.event_name.localeCompare(right.event_name))[0];
    if (!latest || !latest.event_start || !latest.event_end) {
      const tab = first.event_name.trim();
      if (tab !== '') {
        gaps.push({
          spreadsheetId: first.spreadsheet_id,
          manifest: first.manifest,
          tab,
          sheetId: first.sheet_id,
          reason: 'The tab title does not contain a readable show date. Its rows were not imported.',
        });
      }
      continue;
    }
    const tab = latest.event_name.trim();
    if (tab === '') {
      continue;
    }
    const entries: (ManifestSession | ManifestRecord)[] = [];
    let section: string | null = null;
    const sessions = new Set<string>();
    for (const row of ordered) {
      if (row.session !== '' && row.session !== section) {
        section = row.session;
        sessions.add(row.session);
      }
      entries.push(record(row));
    }
    const director = directorFromReps(group.map((row) => row.rep));
    shows.push({
      spreadsheetId: latest.spreadsheet_id,
      manifest: latest.manifest,
      tab,
      sheetId: latest.sheet_id,
      showStart: latest.event_start,
      showEnd: latest.event_end,
      maxRow: Math.max(...group.map((row) => row.source_row)),
      sessions: sessions.size,
      directorName: director.directorName,
      headerNote: director.headerNote,
      entries,
    });
  }
  shows.sort(
    (left, right) =>
      left.spreadsheetId.localeCompare(right.spreadsheetId) ||
      right.showStart.localeCompare(left.showStart) ||
      left.sheetId - right.sheetId,
  );
  return { shows, gaps };
}

/** Coverage for a master show. The sheet sync reads each tab whole, so it is complete. */
export function masterCoverage(maxRow: number) {
  const coverage = tabCoverage(maxRow, 18);
  return { ...coverage, complete: true };
}
