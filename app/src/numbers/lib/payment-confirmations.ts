import { formatChicagoDateTime } from './commission-cutoff';
import type { DealStatus } from './parse-deals';
import { salePriceCents, type ReportPayment } from './show-report';

export type PaymentConfirmation = {
  dealId: string;
  spreadsheetId: string;
  sheetId: number;
  bookingId: string;
  status: DealStatus;
  saleCents: number;
  paidAt: string | null;
  confirmedByCode: string | null;
};

const KEYS = [
  'deal_id',
  'spreadsheet_id',
  'sheet_id',
  'booking_id',
  'confirmed_status',
  'sale_price',
  'paid_in_full_at',
  'confirmed_by_code',
] as const;

const STATUSES = new Set<DealStatus>(['paid_in_full', 'canceled']);

/** PostgREST returns numeric sale prices as JSON numbers. Strings stay the manifest form. */
function moneyCents(value: unknown): number | null {
  if (typeof value === 'string') return salePriceCents(value);
  if (typeof value === 'number' && Number.isFinite(value)) return salePriceCents(value.toFixed(2));
  return null;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SPREADSHEET = /^[A-Za-z0-9_-]{8,200}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

function sheetIdValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return value;
  }
  // PostgREST may return bigint sheet ids as strings.
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const parsed = Number(value);
    if (Number.isSafeInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return null;
}

function row(value: unknown): PaymentConfirmation | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== KEYS.length || KEYS.some((key) => !Object.prototype.hasOwnProperty.call(record, key))) {
    return null;
  }
  const dealId = record.deal_id;
  const spreadsheetId = record.spreadsheet_id;
  const sheetId = sheetIdValue(record.sheet_id);
  const bookingId = record.booking_id;
  const status = record.confirmed_status;
  const paidAt = record.paid_in_full_at;
  const confirmedByCode = record.confirmed_by_code;
  const saleCents = moneyCents(record.sale_price);
  // Blank booking IDs are allowed on Master written deals until office corrects them.
  if (
    typeof dealId !== 'string' ||
    !UUID.test(dealId) ||
    typeof spreadsheetId !== 'string' ||
    !SPREADSHEET.test(spreadsheetId) ||
    sheetId === null ||
    typeof bookingId !== 'string' ||
    bookingId.length > 200 ||
    typeof status !== 'string' ||
    !STATUSES.has(status as DealStatus) ||
    saleCents === null ||
    !(paidAt === null || (typeof paidAt === 'string' && INSTANT.test(paidAt))) ||
    !(confirmedByCode === null || (typeof confirmedByCode === 'string' && confirmedByCode.trim() === confirmedByCode && confirmedByCode.length > 0 && confirmedByCode.length <= 40))
  ) {
    return null;
  }
  const storedStatus = status as DealStatus;
  if (storedStatus !== 'paid_in_full' && (paidAt !== null || confirmedByCode !== null)) {
    return null;
  }
  if (paidAt === null && confirmedByCode !== null) {
    return null;
  }
  return {
    dealId,
    spreadsheetId,
    sheetId,
    bookingId,
    status: storedStatus,
    saleCents,
    paidAt,
    confirmedByCode,
  };
}

export function interpretPaymentConfirmations(
  data: unknown,
): { status: 'ready'; rows: PaymentConfirmation[] } | { status: 'invalid' } {
  if (!Array.isArray(data)) {
    return { status: 'invalid' };
  }
  const rows: PaymentConfirmation[] = [];
  const seen = new Set<string>();
  for (const item of data) {
    const parsed = row(item);
    if (!parsed || seen.has(parsed.dealId)) {
      return { status: 'invalid' };
    }
    seen.add(parsed.dealId);
    rows.push(parsed);
  }
  return { status: 'ready', rows };
}

export function reportPayments(rows: readonly PaymentConfirmation[]): ReportPayment[] {
  return rows.map((item) => ({
    spreadsheetId: item.spreadsheetId,
    sheetId: item.sheetId,
    bookingId: item.bookingId,
    status: item.status,
    saleCents: item.saleCents,
    paidAt: item.paidAt,
  }));
}

export function paymentConfirmationText(status: DealStatus, confirmation: PaymentConfirmation | undefined): string | null {
  if (status !== 'paid_in_full') {
    return null;
  }
  if (!confirmation || confirmation.paidAt === null) {
    return 'Paid in Full has no confirmation time. It still counts as confirmed paid. Its commission period is unconfirmed.';
  }
  const who = confirmation.confirmedByCode ? ` by ${confirmation.confirmedByCode}` : '';
  return `Paid in Full confirmed ${formatChicagoDateTime(confirmation.paidAt)}${who}.`;
}
