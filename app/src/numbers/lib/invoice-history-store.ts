import type { IssuedInvoiceRecord } from './invoice-report.ts';

export const INVOICE_HISTORY_STORAGE_KEY = 'crewhub.invoice.history.v1';

export function readInvoiceHistory(storage: Pick<Storage, 'getItem'> | null = defaultStorage()): IssuedInvoiceRecord[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(INVOICE_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isIssuedRecord);
  } catch {
    return [];
  }
}

export function writeInvoiceHistory(
  history: readonly IssuedInvoiceRecord[],
  storage: Pick<Storage, 'setItem'> | null = defaultStorage(),
): void {
  if (!storage) return;
  storage.setItem(INVOICE_HISTORY_STORAGE_KEY, JSON.stringify(history));
}

function defaultStorage(): Storage | null {
  if (typeof localStorage === 'undefined') return null;
  return localStorage;
}

function isIssuedRecord(value: unknown): value is IssuedInvoiceRecord {
  if (!value || typeof value !== 'object') return false;
  const row = value as IssuedInvoiceRecord;
  return typeof row.invoiceId === 'string'
    && typeof row.issuedAt === 'string'
    && !!row.invoice
    && Array.isArray(row.claimedKeys);
}
