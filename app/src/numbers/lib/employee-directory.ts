import { isNetworkFailure } from './auth-errors';
import {
  interpretEmployeeDirectory,
  type DirectoryRow,
} from './parse-employee-directory';
import type { DirectoryView } from './access';
import { supabase } from './supabase';

export type DirectoryLoad =
  | { state: 'ready'; rows: DirectoryRow[] }
  | { state: 'error'; kind: 'network' | 'unavailable' };

/** Loads the employee directory. The database function accepts no employee or user id. */
export async function loadEmployeeDirectory(view: DirectoryView): Promise<DirectoryLoad> {
  try {
    const { data, error, status } = await supabase.rpc('employee_directory');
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
    const payload = interpretEmployeeDirectory(data, view);
    if (payload.status === 'invalid') {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready', rows: payload.rows };
  } catch (error) {
    const like =
      error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
    return { state: 'error', kind: isNetworkFailure(like) ? 'network' : 'unavailable' };
  }
}
