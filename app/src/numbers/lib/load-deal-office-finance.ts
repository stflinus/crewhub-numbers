import { isNetworkFailure } from './auth-errors';
import { interpretDealOfficeFinance, type OfficeFinanceRow } from './deal-office-finance';
import { supabase } from './supabase';

export type LoadDealOfficeFinance =
  | { state: 'ready'; rows: OfficeFinanceRow[] }
  | { state: 'error'; kind: 'network' | 'unavailable' };

export async function loadDealOfficeFinance(): Promise<LoadDealOfficeFinance> {
  try {
    const { data, error, status } = await supabase.rpc('deal_office_finance');
    if (error) {
      const kind = isNetworkFailure({
        message: error.message,
        code: error.code,
        status,
      })
        ? 'network'
        : 'unavailable';
      return { state: 'error', kind };
    }
    const parsed = interpretDealOfficeFinance(data);
    if (parsed.status !== 'ready') {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready', rows: parsed.rows };
  } catch (error) {
    const like = error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
    return { state: 'error', kind: isNetworkFailure(like) ? 'network' : 'unavailable' };
  }
}
