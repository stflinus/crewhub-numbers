import { isNetworkFailure } from '../../../app/src/numbers/lib/auth-errors';
import { interpretDealOfficeFinance, type OfficeFinanceRow } from '../../../app/src/numbers/lib/deal-office-finance';
import { supabase } from './supabase';

export type LoadDealOfficeFinance =
  | { state: 'ready'; rows: OfficeFinanceRow[] }
  | { state: 'error'; kind: 'network' | 'unavailable' };

function failureKind(error: unknown): 'network' | 'unavailable' {
  const like = error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
  return isNetworkFailure(like) ? 'network' : 'unavailable';
}

export async function loadDealOfficeFinance(): Promise<LoadDealOfficeFinance> {
  try {
    const { data, error } = await supabase.rpc('deal_office_finance');
    if (error) {
      return { state: 'error', kind: failureKind(error) };
    }
    const parsed = interpretDealOfficeFinance(data);
    if (parsed.status !== 'ready') {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready', rows: parsed.rows };
  } catch (error) {
    return { state: 'error', kind: failureKind(error) };
  }
}
