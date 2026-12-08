import { isNetworkFailure } from './auth-errors';
import { interpretPaymentConfirmations, type PaymentConfirmation } from './payment-confirmations';
import { supabase } from './supabase';

export type PaymentConfirmationLoad =
  | { state: 'ready'; rows: PaymentConfirmation[] }
  | { state: 'error'; kind: 'network' | 'unavailable' };

/** Loads deal payment confirmations. The database uses the signed-in account. */
export async function loadPaymentConfirmations(): Promise<PaymentConfirmationLoad> {
  try {
    const { data, error, status } = await supabase.rpc('deal_payment_confirmations');
    if (error) {
      return {
        state: 'error',
        kind: isNetworkFailure({ message: error.message, code: error.code, status }) ? 'network' : 'unavailable',
      };
    }
    const parsed = interpretPaymentConfirmations(data);
    if (parsed.status === 'invalid') {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready', rows: parsed.rows };
  } catch (error) {
    const like = error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
    return { state: 'error', kind: isNetworkFailure(like) ? 'network' : 'unavailable' };
  }
}
