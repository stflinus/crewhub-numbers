import { isNetworkFailure } from './auth-errors';
import { supabase } from './supabase';

export type PayInputSave = { state: 'ready' } | { state: 'error'; kind: 'network' | 'unavailable' };

export async function setDealPayInputs(
  dealId: string,
  paidOffCount: number,
  mortgagedCount: number,
  creditCardPreauthorization: boolean | null,
  checkOvernightedBeforeFriday: boolean | null,
  rescissionCleared: boolean | null,
): Promise<PayInputSave> {
  try {
    const { data, error, status } = await supabase.rpc('set_deal_pay_inputs', {
      target_deal: dealId,
      paid_off_count: paidOffCount,
      mortgaged_count: mortgagedCount,
      credit_card_preauthorization: creditCardPreauthorization,
      check_overnighted_before_friday: checkOvernightedBeforeFriday,
      rescission_cleared: rescissionCleared,
    });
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
    if (!Array.isArray(data) || data.length !== 1) {
      return { state: 'error', kind: 'unavailable' };
    }
    const row = data[0];
    if (!row || typeof row !== 'object' || (row as { deal_id?: unknown }).deal_id !== dealId) {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready' };
  } catch (error) {
    const like = error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
    return { state: 'error', kind: isNetworkFailure(like) ? 'network' : 'unavailable' };
  }
}
