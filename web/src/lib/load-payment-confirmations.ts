import { isNetworkFailure } from '../../../app/src/numbers/lib/auth-errors';
import {
  interpretPaymentConfirmations,
  type PaymentConfirmation,
} from '../../../app/src/numbers/lib/payment-confirmations';
import { supabase } from './supabase';

export type PaymentConfirmationLoad =
  | { state: 'ready'; rows: PaymentConfirmation[] }
  | { state: 'error'; kind: 'network' | 'unavailable' };

function failureKind(error: unknown): 'network' | 'unavailable' {
  const like = error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
  return isNetworkFailure(like) ? 'network' : 'unavailable';
}

/** Loads deal payment confirmations for the signed-in admin. */
export async function loadPaymentConfirmations(): Promise<PaymentConfirmationLoad> {
  try {
    const { data, error } = await supabase.rpc('deal_payment_confirmations');
    if (error) {
      return { state: 'error', kind: failureKind(error) };
    }
    const parsed = interpretPaymentConfirmations(data);
    if (parsed.status === 'invalid') {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready', rows: parsed.rows };
  } catch (error) {
    return { state: 'error', kind: failureKind(error) };
  }
}
