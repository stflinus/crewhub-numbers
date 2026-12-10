import { isNetworkFailure } from '../../../app/src/numbers/lib/auth-errors';
import type {
  CommissionInvoice,
  IssuedInvoiceRecord,
} from '../../../app/src/numbers/lib/invoice-report';
import { invoiceIssuePayload } from '../../../app/src/numbers/lib/invoice-report';
import { supabase } from './supabase';

export type InvoiceIssueResult =
  | { state: 'ready'; record: IssuedInvoiceRecord }
  | { state: 'error'; kind: 'network' | 'duplicate' | 'unavailable'; message: string };

export type InvoiceHistoryLoad =
  | { state: 'ready'; rows: IssuedInvoiceRecord[] }
  | { state: 'error'; kind: 'network' | 'unavailable' };

export type ClaimedKeysLoad =
  | { state: 'ready'; keys: Set<string> }
  | { state: 'error'; kind: 'network' | 'unavailable' };

function failureKind(error: unknown): 'network' | 'unavailable' {
  const like = error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
  return isNetworkFailure(like) ? 'network' : 'unavailable';
}

function asInvoice(value: unknown): CommissionInvoice | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as CommissionInvoice;
  if (typeof row.invoiceKey !== 'string' || typeof row.kind !== 'string' || !Array.isArray(row.lines)) {
    return null;
  }
  return row;
}

function asHistoryRow(value: unknown): IssuedInvoiceRecord | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const invoice = asInvoice(row.invoice);
  if (!invoice || typeof row.invoiceId !== 'string' || typeof row.issuedAt !== 'string') return null;
  const claimedKeys = Array.isArray(row.claimedKeys)
    ? row.claimedKeys.filter((key): key is string => typeof key === 'string')
    : [];
  return {
    invoiceId: row.invoiceId,
    issuedAt: row.issuedAt,
    invoice,
    claimedKeys,
    claimsPayable: row.claimsPayable === true,
  };
}

/** Persist invoice snapshot. Server archives preview only until payable claims are verified. */
export async function issueCommissionInvoice(invoice: CommissionInvoice): Promise<InvoiceIssueResult> {
  try {
    const { data, error } = await supabase.rpc('issue_commission_invoice', {
      payload: invoiceIssuePayload(invoice),
    });
    if (error) {
      const message = error.message || 'The invoice could not be issued.';
      if (/duplicate payable earning/i.test(message) || error.code === '23505') {
        return { state: 'error', kind: 'duplicate', message };
      }
      return {
        state: 'error',
        kind: isNetworkFailure({ message: error.message, code: error.code }) ? 'network' : 'unavailable',
        message,
      };
    }
    const parsed = asHistoryRow(data);
    if (!parsed) return { state: 'error', kind: 'unavailable', message: 'The invoice response was invalid.' };
    return { state: 'ready', record: parsed };
  } catch (error) {
    return { state: 'error', kind: failureKind(error), message: 'The invoice could not be issued.' };
  }
}

export async function loadCommissionInvoiceHistory(): Promise<InvoiceHistoryLoad> {
  try {
    const { data, error } = await supabase.rpc('list_commission_invoices');
    if (error) {
      return {
        state: 'error',
        kind: isNetworkFailure({ message: error.message, code: error.code }) ? 'network' : 'unavailable',
      };
    }
    if (!Array.isArray(data)) return { state: 'error', kind: 'unavailable' };
    const rows: IssuedInvoiceRecord[] = [];
    for (const item of data) {
      const parsed = asHistoryRow(item);
      if (!parsed) return { state: 'error', kind: 'unavailable' };
      rows.push(parsed);
    }
    return { state: 'ready', rows };
  } catch (error) {
    return { state: 'error', kind: failureKind(error) };
  }
}

export async function loadClaimedInvoiceEarningKeys(): Promise<ClaimedKeysLoad> {
  try {
    const { data, error } = await supabase.rpc('claimed_invoice_earning_keys');
    if (error) {
      return {
        state: 'error',
        kind: isNetworkFailure({ message: error.message, code: error.code }) ? 'network' : 'unavailable',
      };
    }
    if (!Array.isArray(data) || data.some((item) => typeof item !== 'string')) {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready', keys: new Set(data as string[]) };
  } catch (error) {
    return { state: 'error', kind: failureKind(error) };
  }
}
