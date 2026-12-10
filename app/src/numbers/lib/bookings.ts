/**
 * Bookings from the master manifest: every rep's tour bookings, refreshed by the
 * CrewHub Master Manifest sheet. Shared by the phone app and the admin website.
 */

export type BookingRow = {
  rowId: string;
  bookingId: string;
  rep: string;
  manifest: string;
  spreadsheetId: string;
  sheetId: number | null;
  eventName: string;
  state: string;
  city: string;
  venue: string;
  eventStart: string | null;
  eventEnd: string | null;
  session: string;
  sessionDate: string | null;
  sourceRow: number;
  firstName: string;
  lastName: string;
  email: string;
  mainPhone: string;
  cell: string;
  location: string;
  appointmentTime: string;
  resortName: string;
  callerName: string;
  team: string;
  bookingDate: string;
  confCxl: string;
  showCode: string;
  salesman: string;
  amount: string;
  popNqReason: string;
  notes: string;
  syncedAt: string;
};

/** Columns read from public.master_manifest. */
export const BOOKING_COLUMNS = [
  'row_id',
  'booking_id',
  'rep',
  'manifest',
  'spreadsheet_id',
  'sheet_id',
  'event_name',
  'state',
  'city',
  'venue',
  'event_start',
  'event_end',
  'session',
  'session_date',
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
].join(',');

export const BOOKING_PAGE_SIZE = 1000;

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
}

function date(value: unknown): string | null {
  const shown = text(value).slice(0, 10);
  return isoDate.test(shown) ? shown : null;
}

/** Validates the rows the database returned. Returns null if the answer is not a list of rows. */
export function parseBookingRows(data: unknown): BookingRow[] | null {
  if (!Array.isArray(data)) {
    return null;
  }
  const rows: BookingRow[] = [];
  for (const item of data) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return null;
    }
    const raw = item as Record<string, unknown>;
    const rowId = text(raw.row_id);
    if (rowId === '') {
      return null;
    }
    const sourceRow = Number(raw.source_row);
    const sheetRaw = Number(raw.sheet_id);
    rows.push({
      rowId,
      bookingId: text(raw.booking_id),
      rep: text(raw.rep),
      manifest: text(raw.manifest),
      spreadsheetId: text(raw.spreadsheet_id),
      sheetId: Number.isSafeInteger(sheetRaw) ? sheetRaw : null,
      eventName: text(raw.event_name),
      state: text(raw.state),
      city: text(raw.city),
      venue: text(raw.venue),
      eventStart: date(raw.event_start),
      eventEnd: date(raw.event_end),
      session: text(raw.session),
      sessionDate: date(raw.session_date),
      sourceRow: Number.isSafeInteger(sourceRow) ? sourceRow : 0,
      firstName: text(raw.first_name),
      lastName: text(raw.last_name),
      email: text(raw.email),
      mainPhone: text(raw.main_phone),
      cell: text(raw.cell),
      location: text(raw.location),
      appointmentTime: text(raw.appointment_time),
      resortName: text(raw.resort_name),
      callerName: text(raw.caller_name),
      team: text(raw.team),
      bookingDate: text(raw.booking_date),
      confCxl: text(raw.conf_cxl),
      showCode: text(raw.show_code),
      salesman: text(raw.salesman),
      amount: text(raw.amount),
      popNqReason: text(raw.pop_nq_reason),
      notes: text(raw.notes),
      syncedAt: text(raw.synced_at),
    });
  }
  return rows;
}

export type BookingWindow = 'upcoming' | 'recent' | 'all';

export const BOOKING_WINDOWS: readonly { value: BookingWindow; label: string }[] = [
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'recent', label: 'Last 30 days + upcoming' },
  { value: 'all', label: 'All' },
];

/** Today in Central time, as YYYY-MM-DD. */
export function centralToday(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function addDays(day: string, days: number): string {
  const [year, month, dayOfMonth] = day.split('-').map(Number);
  const shifted = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (dayOfMonth ?? 1) + days));
  return shifted.toISOString().slice(0, 10);
}

/** The earliest event end date the window shows. Null shows every booking. */
export function windowStart(window: BookingWindow, today: string): string | null {
  if (window === 'upcoming') {
    return today;
  }
  if (window === 'recent') {
    return addDays(today, -30);
  }
  return null;
}

export type BookingStatus = 'all' | 'confirmed' | 'cancelled' | 'unconfirmed' | 'showed';

export const BOOKING_STATUSES: readonly { value: BookingStatus; label: string }[] = [
  { value: 'all', label: 'All statuses' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'unconfirmed', label: 'Not confirmed yet' },
  { value: 'showed', label: 'Showed (YES / POP / NQ)' },
];

export type BookingFilters = {
  window: BookingWindow;
  rep: string;
  event: string;
  status: BookingStatus;
  query: string;
  /** When set, overrides the window preset for event date matching. */
  dateRange?: { start: string | null; end: string | null };
};

export const clearedBookingFilters: BookingFilters = {
  window: 'upcoming',
  rep: 'all',
  event: 'all',
  status: 'all',
  query: '',
  dateRange: { start: null, end: null },
};

export function eventKey(row: Pick<BookingRow, 'spreadsheetId' | 'eventName'>): string {
  return `${row.spreadsheetId}:${row.eventName}`;
}

export function clientName(row: Pick<BookingRow, 'firstName' | 'lastName'>): string {
  return [row.firstName, row.lastName].filter((part) => part !== '').join(' ');
}

const SHOWED = new Set(['YES', 'POP', 'NQ']);

export function bookingStatus(row: Pick<BookingRow, 'confCxl' | 'showCode'>): Exclude<BookingStatus, 'all'> {
  if (SHOWED.has(row.showCode.toUpperCase())) {
    return 'showed';
  }
  const conf = row.confCxl.toUpperCase();
  if (conf.startsWith('CXL') || conf.startsWith('CANC')) {
    return 'cancelled';
  }
  if (conf.startsWith('CONF')) {
    return 'confirmed';
  }
  return 'unconfirmed';
}

export function bookingStatusLabel(status: Exclude<BookingStatus, 'all'>): string {
  return BOOKING_STATUSES.find((item) => item.value === status)?.label ?? status;
}

function searchText(row: BookingRow): string {
  return [
    row.bookingId,
    row.firstName,
    row.lastName,
    row.email,
    row.cell,
    row.mainPhone,
    row.rep,
    row.manifest,
    row.eventName,
    row.city,
    row.resortName,
    row.callerName,
    row.team,
    row.salesman,
    row.notes,
  ]
    .join(' ')
    .toLocaleLowerCase('en-US');
}

/** Applies every filter. Rows come back in event order, newest event first, then session and sheet row. */
export function matchingBookings(rows: readonly BookingRow[], filters: BookingFilters, today: string): BookingRow[] {
  const custom = filters.dateRange;
  const customActive = !!(custom && (custom.start || custom.end));
  const start = customActive ? null : windowStart(filters.window, today);
  const needle = filters.query.trim().toLocaleLowerCase('en-US');
  return rows
    .filter((row) => {
      if (customActive) {
        const rangeStart = custom!.start ?? '0001-01-01';
        const rangeEnd = custom!.end ?? '9999-12-31';
        const eventStart = row.eventStart ?? row.eventEnd;
        const eventEnd = row.eventEnd ?? row.eventStart;
        if (!eventStart || !eventEnd) return false;
        if (eventStart > rangeEnd || eventEnd < rangeStart) return false;
      } else if (start !== null && (row.eventEnd === null || row.eventEnd < start)) {
        return false;
      }
      if (filters.rep !== 'all' && row.rep !== filters.rep) return false;
      if (filters.event !== 'all' && eventKey(row) !== filters.event) return false;
      if (filters.status !== 'all' && bookingStatus(row) !== filters.status) return false;
      return needle === '' || searchText(row).includes(needle);
    })
    .sort(
      (left, right) =>
        (filters.window === 'upcoming'
          ? (left.eventStart ?? '').localeCompare(right.eventStart ?? '')
          : (right.eventStart ?? '').localeCompare(left.eventStart ?? '')) ||
        left.rep.localeCompare(right.rep) ||
        left.eventName.localeCompare(right.eventName) ||
        (left.sessionDate ?? '').localeCompare(right.sessionDate ?? '') ||
        left.sourceRow - right.sourceRow,
    );
}

export type BookingEventChoice = { key: string; label: string; start: string | null };

export function bookingChoices(rows: readonly BookingRow[]): { reps: string[]; events: BookingEventChoice[] } {
  const reps = new Set<string>();
  const events = new Map<string, BookingEventChoice>();
  for (const row of rows) {
    if (row.rep !== '') reps.add(row.rep);
    const key = eventKey(row);
    if (!events.has(key)) {
      events.set(key, { key, label: `${row.eventName} · ${row.manifest || row.rep}`, start: row.eventStart });
    }
  }
  return {
    reps: [...reps].sort((left, right) => left.localeCompare(right)),
    events: [...events.values()].sort(
      (left, right) => (right.start ?? '').localeCompare(left.start ?? '') || left.label.localeCompare(right.label),
    ),
  };
}

export type BookingSummary = {
  total: number;
  confirmed: number;
  cancelled: number;
  unconfirmed: number;
  showed: number;
  events: number;
  latestSync: string | null;
};

export function bookingSummary(rows: readonly BookingRow[]): BookingSummary {
  const summary: BookingSummary = {
    total: rows.length,
    confirmed: 0,
    cancelled: 0,
    unconfirmed: 0,
    showed: 0,
    events: new Set(rows.map(eventKey)).size,
    latestSync: null,
  };
  for (const row of rows) {
    summary[bookingStatus(row)] += 1;
    if (row.syncedAt !== '' && (summary.latestSync === null || row.syncedAt > summary.latestSync)) {
      summary.latestSync = row.syncedAt;
    }
  }
  return summary;
}

/** Groups bookings by event, keeping the order they were given in. */
export function groupByEvent(rows: readonly BookingRow[]): { key: string; first: BookingRow; rows: BookingRow[] }[] {
  const groups = new Map<string, { key: string; first: BookingRow; rows: BookingRow[] }>();
  for (const row of rows) {
    const key = eventKey(row);
    const group = groups.get(key);
    if (group) {
      group.rows.push(row);
    } else {
      groups.set(key, { key, first: row, rows: [row] });
    }
  }
  return [...groups.values()];
}

/** "2026-12-09" as "Dec 9, 2026". */
export function formatDay(value: string | null): string {
  if (!value) return '';
  const [year, month, day] = value.split('-').map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1)).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function eventDates(row: Pick<BookingRow, 'eventStart' | 'eventEnd'>): string {
  const format = formatDay;
  if (!row.eventStart) return '';
  if (!row.eventEnd || row.eventEnd === row.eventStart) return format(row.eventStart);
  return `${format(row.eventStart)} – ${format(row.eventEnd)}`;
}
