import { isNetworkFailure } from './auth-errors';
import { interpretDealStatus, type DealStatus } from './parse-deals';
import { supabase } from './supabase';

export type DealStatusUpdate =
  | { state: 'ready'; status: DealStatus }
  | { state: 'error'; kind: 'network' | 'unavailable' };

/** Sets one deal status. The database uses the signed-in employee and stores it immediately. */
export async function setDealStatus(dealId: string, status: DealStatus): Promise<DealStatusUpdate> {
  try {
    const { data, error, status: httpStatus } = await supabase.rpc('set_deal_status', {
      target_deal: dealId,
      next_status: status,
    });
    if (error) {
      const kind = isNetworkFailure({
        message: error.message,
        code: error.code,
        status: httpStatus,
      })
        ? 'network'
        : 'unavailable';
      return { state: 'error', kind };
    }
    const stored = interpretDealStatus(data, dealId, status);
    if (stored === null) {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready', status: stored };
  } catch (error) {
    const like =
      error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
    return { state: 'error', kind: isNetworkFailure(like) ? 'network' : 'unavailable' };
  }
}
