import { isMissingFoundationRpc } from '../../lib/permissions';
import { isNetworkFailure } from './auth-errors';
import {
  interpretCurrentEmployeePayload,
  type CurrentEmployee,
} from './parse-current-employee';
import { supabase } from './supabase';

export type { CurrentEmployee, EmployeeRole } from './parse-current-employee';

export type CurrentEmployeeLoad =
  | { state: 'missing' }
  | { state: 'ready'; employee: CurrentEmployee }
  | { state: 'error'; kind: 'network' | 'unavailable' | 'setup' };

/** Loads the signed-in employee. The database function accepts no employee or user id. */
export async function loadCurrentEmployee(): Promise<CurrentEmployeeLoad> {
  try {
    const { data, error, status } = await supabase.rpc('current_employee');
    if (error) {
      if (isMissingFoundationRpc(error)) return { state: 'error', kind: 'setup' };
      const kind = isNetworkFailure({
        message: error.message,
        code: error.code,
        status,
      })
        ? 'network'
        : 'unavailable';
      return { state: 'error', kind };
    }
    const payload = interpretCurrentEmployeePayload(data);
    if (payload.status === 'missing') {
      return { state: 'missing' };
    }
    if (payload.status === 'ready') {
      return { state: 'ready', employee: payload.employee };
    }
    return { state: 'error', kind: 'unavailable' };
  } catch (error) {
    const like =
      error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
    return { state: 'error', kind: isNetworkFailure(like) ? 'network' : 'unavailable' };
  }
}
