export const SHOW_EXPENSE_CATEGORIES = [
  ['commissions', 'Commissions'],
  ['hotels', 'Hotels'],
  ['flights', 'Flights'],
  ['venues', 'Venues'],
  ['marketing', 'Marketing'],
  ['dialer', 'Dialer'],
  ['supplies', 'Supplies'],
] as const;

export type ShowExpenseCategory = (typeof SHOW_EXPENSE_CATEGORIES)[number][0];

export const SHOW_PL_DEMO_ASSUMPTION =
  'Demo assumption: We Got Paid is the full sale price of each booking whose office status is Paid in Full. Each booking is counted once. Rep splits do not divide this amount. Pending and Canceled bookings are not included. A paid contract stays on the original seminar even when payment is confirmed later. Written sales are not added to this amount. Changing a deal’s office status updates this page immediately and does not require another manifest sync. This is not money collected from the manifest, and it does not approve pay.';

export const SHOW_PL_NO_DOUBLE_COUNT =
  'These show expenses are entered here. Weekly expense submissions, travel records, and calculated commissions are not added to this total.';

export interface ShowProfitLoss {
  showId: string;
  showName: string;
  paidBookingCount: number;
  weGotPaid: string;
  expenses: Record<ShowExpenseCategory, string | null>;
}

const AMOUNT = /^\d+\.\d{2}$/;

function objectValue(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} is not a record`);
  return value as Record<string, unknown>;
}

function textValue(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${label} is missing`);
  return value;
}

function amountValue(value: unknown, label: string): string {
  const text = textValue(value, label);
  if (!AMOUNT.test(text)) throw new Error(`${label} is not valid`);
  return text;
}

export function moneyCents(amount: string): number {
  const match = AMOUNT.exec(amount);
  if (!match) throw new Error('amount is not valid');
  return Number(amount.replace('.', ''));
}

export function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const absolute = Math.abs(cents);
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, '0')}`;
}

export function interpretShowProfitLoss(value: unknown): ShowProfitLoss[] {
  if (!Array.isArray(value)) throw new Error('show profit and loss is not a list');
  return value.map((item) => {
    const row = objectValue(item, 'show profit and loss');
    const expenses = objectValue(row.expenses, 'show expenses');
    const parsed = {} as Record<ShowExpenseCategory, string | null>;
    for (const [category] of SHOW_EXPENSE_CATEGORIES) {
      const amount = expenses[category];
      parsed[category] = amount === null ? null : amountValue(amount, category);
    }
    const paidBookingCount = row.paidBookingCount;
    if (typeof paidBookingCount !== 'number' || !Number.isInteger(paidBookingCount) || paidBookingCount < 0) {
      throw new Error('paid booking count is not valid');
    }
    return {
      showId: textValue(row.showId, 'show id'),
      showName: textValue(row.showName, 'show name'),
      paidBookingCount,
      weGotPaid: amountValue(row.weGotPaid, 'We Got Paid'),
      expenses: parsed,
    };
  });
}

export function missingExpenseCategories(expenses: Record<ShowExpenseCategory, string | null>): ShowExpenseCategory[] {
  return SHOW_EXPENSE_CATEGORIES.map(([category]) => category).filter((category) => expenses[category] === null);
}

export function enteredExpenseTotal(expenses: Record<ShowExpenseCategory, string | null>): string | null {
  if (missingExpenseCategories(expenses).length > 0) return null;
  const total = SHOW_EXPENSE_CATEGORIES.reduce((sum, [category]) => sum + moneyCents(expenses[category] as string), 0);
  return formatCents(total);
}

export function showProfitLoss(weGotPaid: string, expenses: Record<ShowExpenseCategory, string | null>): string | null {
  const total = enteredExpenseTotal(expenses);
  if (total === null) return null;
  return formatCents(moneyCents(weGotPaid) - moneyCents(total));
}

const DRAFT_AMOUNT = /^(\d+)(?:\.(\d{1,2}))?$/;

export function draftExpenseAmount(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const match = DRAFT_AMOUNT.exec(trimmed);
  if (!match) return null;
  return `${match[1]}.${(match[2] ?? '').padEnd(2, '0')}`;
}

export interface ShowProfitLossTotals {
  paidBookingCount: number;
  weGotPaid: string;
  expenses: Record<ShowExpenseCategory, string | null>;
}

export function combineShowProfitLoss(shows: ShowProfitLoss[]): ShowProfitLossTotals {
  const expenses = {} as Record<ShowExpenseCategory, string | null>;
  for (const [category] of SHOW_EXPENSE_CATEGORIES) {
    expenses[category] = shows.length === 0 || shows.some((show) => show.expenses[category] === null)
      ? null
      : formatCents(shows.reduce((sum, show) => sum + moneyCents(show.expenses[category] as string), 0));
  }
  return {
    paidBookingCount: shows.reduce((sum, show) => sum + show.paidBookingCount, 0),
    weGotPaid: formatCents(shows.reduce((sum, show) => sum + moneyCents(show.weGotPaid), 0)),
    expenses,
  };
}
