import { isNetworkFailure } from '../../../app/src/numbers/lib/auth-errors';
import { supabase } from './supabase';

export type SetDealOfficeFinance = { state: 'ready' } | { state: 'error'; kind: 'network' | 'unavailable' };

function failureKind(error: unknown): 'network' | 'unavailable' {
  const like = error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
  return isNetworkFailure(like) ? 'network' : 'unavailable';
}

export async function setDealOfficeFinance(
  dealId: string,
  amountCollected: number | null,
  paymentMethod: string | null,
  paidOffCount: number,
  mortgagedCount: number,
): Promise<SetDealOfficeFinance> {
  try {
    const { data, error } = await supabase.rpc('set_deal_office_finance', {
      target_deal: dealId,
      amount_collected: amountCollected,
      payment_method: paymentMethod,
      paid_off_count: paidOffCount,
      mortgaged_count: mortgagedCount,
    });
    if (error) {
      return { state: 'error', kind: failureKind(error) };
    }
    if (!Array.isArray(data) || data.length !== 1) {
      return { state: 'error', kind: 'unavailable' };
    }
    const row = data[0];
    if (!row || typeof row !== 'object' || (row as { deal_id?: unknown }).deal_id !== dealId) {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready' };
  } catch (error) {
    return { state: 'error', kind: failureKind(error) };
  }
}
