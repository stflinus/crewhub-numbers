/**
 * Booking / tour management on the shared tours + deals model.
 * Manual create/edit and convert-to-written-deal; Deals editor handles deal fields.
 */

import {
  isTourShowCode,
  normalizeBookingIdInput,
  salePriceInputCents,
  type TourShowCode,
} from './deal-corrections.ts';
import type { BookingRow } from './bookings.ts';
import type { DealStatus } from './parse-deals.ts';

export type ManagedBookingRow = BookingRow & {
  tourId: string | null;
  dealId: string | null;
  dealStatus: DealStatus | null;
  manualRecord: boolean;
  showId: string | null;
};

export type BookingSeminarChoice = {
  showId: string | null;
  spreadsheetId: string;
  sheetId: number;
  eventName: string;
};

export type ManualBookingDraft = {
  tourId: string | null;
  showId: string | null;
  spreadsheetId: string;
  sheetId: string;
  eventName: string;
  bookingId: string;
  firstName: string;
  lastName: string;
  email: string;
  cell: string;
  location: string;
  appointmentTime: string;
  resortName: string;
  callerName: string;
  team: string;
  bookingDate: string;
  confCxl: string;
  /** Blank = appointment only. YES/POP/NQ = attended without requiring a written deal. */
  showCode: TourShowCode | '';
  salesman: string;
  amount: string;
  notes: string;
  popNqReason: string;
  /** Required when showCode is YES/POP/NQ (attended without contract). */
  representativeIds: string[];
};

export type ConvertToDealDraft = {
  showCode: TourShowCode | '';
  salePrice: string;
  popNqReason: string;
  representativeIds: string[];
};

export const emptyManualBookingDraft = (): ManualBookingDraft => ({
  tourId: null,
  showId: null,
  spreadsheetId: '',
  sheetId: '',
  eventName: '',
  bookingId: '',
  firstName: '',
  lastName: '',
  email: '',
  cell: '',
  location: '',
  appointmentTime: '',
  resortName: '',
  callerName: '',
  team: '',
  bookingDate: '',
  confCxl: 'CONF',
  showCode: '',
  salesman: '',
  amount: '',
  notes: '',
  popNqReason: '',
  representativeIds: [],
});

export const emptyConvertDraft = (): ConvertToDealDraft => ({
  showCode: 'YES',
  salePrice: '',
  popNqReason: '',
  representativeIds: [],
});

export function draftFromManagedBooking(row: ManagedBookingRow): ManualBookingDraft {
  const showCode = isTourShowCode(row.showCode.toUpperCase())
    ? (row.showCode.toUpperCase() as TourShowCode)
    : '';
  return {
    tourId: row.tourId,
    showId: row.showId,
    spreadsheetId: row.spreadsheetId,
    sheetId: row.sheetId !== null ? String(row.sheetId) : '',
    eventName: row.eventName,
    bookingId: row.bookingId,
    firstName: row.firstName,
    lastName: row.lastName,
    email: row.email,
    cell: row.cell,
    location: row.location,
    appointmentTime: row.appointmentTime,
    resortName: row.resortName,
    callerName: row.callerName,
    team: row.team,
    bookingDate: row.bookingDate,
    confCxl: row.confCxl || 'CONF',
    showCode,
    salesman: row.salesman,
    amount: row.amount,
    notes: row.notes,
    popNqReason: row.popNqReason,
    representativeIds: [],
  };
}

export function validateManualBookingDraft(draft: ManualBookingDraft): string | null {
  if (draft.spreadsheetId.trim() === '' || !/^\d+$/.test(draft.sheetId.trim())) {
    return 'Choose a seminar.';
  }
  const bookingId = normalizeBookingIdInput(draft.bookingId);
  if (bookingId.length > 200) return 'Booking ID is too long.';
  if (draft.firstName.trim() === '' && draft.lastName.trim() === '') {
    return 'Enter a client name.';
  }
  if (draft.showCode !== '' && !isTourShowCode(draft.showCode)) {
    return 'Tour classification must be blank, YES, POP, or NQ.';
  }
  if (isTourShowCode(draft.showCode)) {
    const reps = draft.representativeIds.map((id) => id.trim()).filter((id) => id !== '');
    if (reps.length < 1 || reps.length > 4) {
      return 'Attended tours without a contract still need one to four sales representatives.';
    }
    if (new Set(reps).size !== reps.length) return 'A representative cannot be assigned twice.';
  }
  return null;
}

export function validateConvertToDealDraft(draft: ConvertToDealDraft): string | null {
  if (!isTourShowCode(draft.showCode)) return 'Choose YES, POP, or NQ.';
  if (salePriceInputCents(draft.salePrice) === null) {
    return 'Enter a sale price greater than zero with at most two decimals.';
  }
  const reps = draft.representativeIds.map((id) => id.trim()).filter((id) => id !== '');
  if (reps.length < 1 || reps.length > 4) return 'Assign one to four sales representatives.';
  if (new Set(reps).size !== reps.length) return 'A representative cannot be assigned twice.';
  return null;
}

export function bookingIdentityKey(row: Pick<BookingRow, 'spreadsheetId' | 'sheetId' | 'bookingId' | 'sourceRow'>): string {
  const sheet = row.sheetId ?? '';
  if (row.bookingId !== '') return `${row.spreadsheetId}:${sheet}:${row.bookingId}`;
  return `${row.spreadsheetId}:${sheet}:row:${row.sourceRow}`;
}

/**
 * Merge sheet appointments with managed tours. Tour-backed rows win on the same identity
 * so manual edits and written deals surface in Bookings.
 */
export function mergeBookingRows(
  sheetRows: readonly BookingRow[],
  managedRows: readonly ManagedBookingRow[],
): ManagedBookingRow[] {
  const byKey = new Map<string, ManagedBookingRow>();

  for (const row of sheetRows) {
    byKey.set(bookingIdentityKey(row), {
      ...row,
      tourId: null,
      dealId: null,
      dealStatus: null,
      manualRecord: false,
      showId: null,
    });
  }

  for (const row of managedRows) {
    const key = bookingIdentityKey(row);
    const prior = byKey.get(key);
    byKey.set(key, {
      ...(prior ?? row),
      ...row,
      // Prefer managed client/deal fields; keep sheet event geography when missing.
      city: row.city || prior?.city || '',
      state: row.state || prior?.state || '',
      venue: row.venue || prior?.venue || '',
      eventStart: row.eventStart ?? prior?.eventStart ?? null,
      eventEnd: row.eventEnd ?? prior?.eventEnd ?? null,
      session: row.session || prior?.session || '',
      rep: row.rep || prior?.rep || '',
      syncedAt: prior?.syncedAt || row.syncedAt,
    });
  }

  return [...byKey.values()];
}

export function parseManagedBookingRows(data: unknown): ManagedBookingRow[] | null {
  if (!Array.isArray(data)) return null;
  const rows: ManagedBookingRow[] = [];
  for (const item of data) {
    if (!item || typeof item !== 'object') return null;
    const raw = item as Record<string, unknown>;
    const rowId = typeof raw.rowId === 'string' ? raw.rowId : typeof raw.tourId === 'string' ? raw.tourId : '';
    if (rowId === '') return null;
    const sheetRaw = Number(raw.sheetId);
    const dealStatus = raw.dealStatus === 'paid_in_full' || raw.dealStatus === 'canceled'
      ? raw.dealStatus
      : null;
    rows.push({
      rowId,
      bookingId: text(raw.bookingId),
      rep: text(raw.rep),
      manifest: text(raw.manifest),
      spreadsheetId: text(raw.spreadsheetId),
      sheetId: Number.isSafeInteger(sheetRaw) ? sheetRaw : null,
      eventName: text(raw.eventName),
      state: text(raw.state),
      city: text(raw.city),
      venue: text(raw.venue),
      eventStart: date(raw.eventStart),
      eventEnd: date(raw.eventEnd),
      session: text(raw.session),
      sessionDate: date(raw.sessionDate),
      sourceRow: Number.isSafeInteger(Number(raw.sourceRow)) ? Number(raw.sourceRow) : 0,
      firstName: text(raw.firstName),
      lastName: text(raw.lastName),
      email: text(raw.email),
      mainPhone: text(raw.mainPhone),
      cell: text(raw.cell),
      location: text(raw.location),
      appointmentTime: text(raw.appointmentTime),
      resortName: text(raw.resortName),
      callerName: text(raw.callerName),
      team: text(raw.team),
      bookingDate: text(raw.bookingDate),
      confCxl: text(raw.confCxl),
      showCode: text(raw.showCode),
      salesman: text(raw.salesman),
      amount: text(raw.amount),
      popNqReason: text(raw.popNqReason),
      notes: text(raw.notes),
      syncedAt: text(raw.syncedAt),
      tourId: typeof raw.tourId === 'string' ? raw.tourId : null,
      dealId: typeof raw.dealId === 'string' ? raw.dealId : null,
      dealStatus,
      manualRecord: raw.manualRecord === true,
      showId: typeof raw.showId === 'string' ? raw.showId : null,
    });
  }
  return rows;
}

export function seminarChoicesFromBookings(rows: readonly ManagedBookingRow[]): BookingSeminarChoice[] {
  const map = new Map<string, BookingSeminarChoice>();
  for (const row of rows) {
    if (!row.spreadsheetId || row.sheetId === null) continue;
    const key = `${row.spreadsheetId}:${row.sheetId}`;
    if (map.has(key)) continue;
    map.set(key, {
      showId: row.showId,
      spreadsheetId: row.spreadsheetId,
      sheetId: row.sheetId,
      eventName: row.eventName || row.manifest || key,
    });
  }
  return [...map.values()].sort((a, b) => a.eventName.localeCompare(b.eventName));
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
}

function date(value: unknown): string | null {
  const shown = text(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(shown) ? shown : null;
}
