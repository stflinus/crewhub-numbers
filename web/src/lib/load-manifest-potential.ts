import { isNetworkFailure } from '../../../app/src/numbers/lib/auth-errors';
import {
  interpretManifestPotential,
  type ManifestPotential,
} from '../../../app/src/numbers/lib/parse-manifest-potential';
import { supabase } from './supabase';

export type ManifestPotentialLoad =
  | { state: 'ready'; rows: ManifestPotential[] }
  | { state: 'error'; kind: 'network' | 'unavailable' };

/** Admin Potential commission review rows from the verified Master Manifest path. */
export async function loadManifestPotential(): Promise<ManifestPotentialLoad> {
  try {
    const { data, error, status } = await supabase.rpc('manifest_potential_review');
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
    const payload = interpretManifestPotential(data);
    if (payload.status === 'invalid') {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready', rows: payload.rows };
  } catch (error) {
    const like = error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
    return { state: 'error', kind: isNetworkFailure(like) ? 'network' : 'unavailable' };
  }
}

export type { ManifestPotential };
