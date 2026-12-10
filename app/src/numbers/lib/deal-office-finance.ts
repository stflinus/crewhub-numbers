import { salePriceCents } from './show-report';

export type OfficeFinanceRow = {
  dealId: string;
  spreadsheetId: string;
  sheetId: number;
  bookingId: string;
  amountCollectedCents: number | null;
  paymentMethod: string | null;
  paidOffCount: number;
  mortgagedCount: number;
  pacCents: number;
};

export type OfficeFinanceSummary = {
  collectedCents: number | null;
  paidOffCount: number | null;
  mortgagedCount: number | null;
  pacCents: number | null;
  paymentMethods: { method: string; count: number }[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEYS = [
  'deal_id',
  'spreadsheet_id',
  'sheet_id',
  'booking_id',
  'amount_collected',
  'payment_method',
  'paid_off_count',
  'mortgaged_count',
  'pac_cents',
] as const;

function sheetIdValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const parsed = Number(value);
    if (Number.isSafeInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return null;
}

function moneyCents(value: unknown): number | null | undefined {
  if (value === null) {
    return null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return salePriceCents(value.toFixed(2)) ?? (value === 0 ? 0 : null);
  }
  if (typeof value === 'string') {
    if (value.trim() === '0' || value.trim() === '0.00') {
      return 0;
    }
    return salePriceCents(value);
  }
  return undefined;
}

function wholeCount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
    return value;
  }
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const parsed = Number(value);
    if (Number.isSafeInteger(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  return null;
}

function row(value: unknown): OfficeFinanceRow | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (KEYS.some((key) => !Object.prototype.hasOwnProperty.call(record, key))) {
    return null;
  }
  const dealId = record.deal_id;
  const spreadsheetId = record.spreadsheet_id;
  const sheetId = sheetIdValue(record.sheet_id);
  const bookingId = record.booking_id;
  const amount = moneyCents(record.amount_collected);
  const method = record.payment_method;
  const paidOff = wholeCount(record.paid_off_count);
  const mortgaged = wholeCount(record.mortgaged_count);
  const pac = wholeCount(record.pac_cents);
  if (
    typeof dealId !== 'string' ||
    !UUID.test(dealId) ||
    typeof spreadsheetId !== 'string' ||
    spreadsheetId.length < 8 ||
    sheetId === null ||
    typeof bookingId !== 'string' ||
    bookingId.length > 200 ||
    amount === undefined ||
    !(method === null || (typeof method === 'string' && method.trim() === method && method.length > 0 && method.length <= 40)) ||
    paidOff === null ||
    mortgaged === null ||
    pac === null
  ) {
    return null;
  }
  return {
    dealId,
    spreadsheetId,
    sheetId,
    bookingId,
    amountCollectedCents: amount,
    paymentMethod: method,
    paidOffCount: paidOff,
    mortgagedCount: mortgaged,
    pacCents: pac,
  };
}

export function interpretDealOfficeFinance(
  data: unknown,
): { status: 'ready'; rows: OfficeFinanceRow[] } | { status: 'invalid' } {
  if (!Array.isArray(data)) {
    return { status: 'invalid' };
  }
  const rows: OfficeFinanceRow[] = [];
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

export function summarizeOfficeFinance(
  rows: readonly OfficeFinanceRow[],
  selection: { spreadsheetId: string; sheetId: number } | 'ytd',
): OfficeFinanceSummary {
  const scoped =
    selection === 'ytd'
      ? rows
      : rows.filter((row) => row.spreadsheetId === selection.spreadsheetId && row.sheetId === selection.sheetId);

  let collectedSum = 0;
  let collectedEntered = 0;
  let paidOff = 0;
  let mortgaged = 0;
  let pac = 0;
  let deedEntered = false;
  const methods = new Map<string, number>();

  for (const item of scoped) {
    if (item.amountCollectedCents !== null) {
      collectedSum += item.amountCollectedCents;
      collectedEntered += 1;
    }
    if (item.paidOffCount > 0 || item.mortgagedCount > 0 || item.pacCents > 0) {
      deedEntered = true;
      paidOff += item.paidOffCount;
      mortgaged += item.mortgagedCount;
      pac += item.pacCents;
    }
    if (item.paymentMethod) {
      methods.set(item.paymentMethod, (methods.get(item.paymentMethod) ?? 0) + 1);
    }
  }

  return {
    collectedCents: collectedEntered > 0 ? collectedSum : null,
    paidOffCount: deedEntered ? paidOff : null,
    mortgagedCount: deedEntered ? mortgaged : null,
    pacCents: deedEntered ? pac : null,
    paymentMethods: [...methods.entries()]
      .map(([method, count]) => ({ method, count }))
      .sort((left, right) => left.method.localeCompare(right.method)),
  };
}

/** PAC cents from paid-off ($1,200) and loan ($1,400) deed counts. */
export function pacCentsFromDeeds(paidOffCount: number, mortgagedCount: number): number {
  return paidOffCount * 120000 + mortgagedCount * 140000;
}
