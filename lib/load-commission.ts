import { isNetworkFailure } from './auth-errors';
import {
  interpretCommissionReview,
  interpretPotentialCommission,
  type CommissionReview,
  type PotentialCommission,
} from './parse-commission';
import { supabase } from './supabase';

export type CommissionLoad<T> =
  | { state: 'ready'; rows: T[] }
  | { state: 'error'; kind: 'network' | 'unavailable' };

async function loadQuote<T>(
  fn: 'my_potential_commission' | 'deal_commission_review',
  interpret: (data: unknown) => { status: 'ready'; rows: T[] } | { status: 'invalid' },
): Promise<CommissionLoad<T>> {
  try {
    const { data, error, status } = await supabase.rpc(fn);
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
    const payload = interpret(data);
    if (payload.status === 'invalid') {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready', rows: payload.rows };
  } catch (error) {
    const like = error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
    return { state: 'error', kind: isNetworkFailure(like) ? 'network' : 'unavailable' };
  }
}

export function loadPotentialCommission(): Promise<CommissionLoad<PotentialCommission>> {
  return loadQuote('my_potential_commission', interpretPotentialCommission);
}

export function loadCommissionReview(): Promise<CommissionLoad<CommissionReview>> {
  return loadQuote('deal_commission_review', interpretCommissionReview);
}
