import type { AppScreen } from './access';
import { isNetworkFailure } from './auth-errors';
import { interpretDeals, type DealRow } from './parse-deals';
import { supabase } from './supabase';

export type DealLoad =
  | { state: 'ready'; rows: DealRow[] }
  | { state: 'error'; kind: 'network' | 'unavailable' };

type DealSource = Extract<AppScreen, 'my-deals' | 'team-deals' | 'all-deals'>;

const dealReads = {
  'my-deals': { fn: 'my_deals', view: 'ids' },
  'team-deals': { fn: 'team_deals', view: 'ids' },
  'all-deals': { fn: 'all_deals', view: 'names' },
} as const;

/** Loads one deal list. The database function accepts no employee or user id. */
export async function loadDeals(source: DealSource): Promise<DealLoad> {
  const read = dealReads[source];
  try {
    const { data, error, status } = await supabase.rpc(read.fn);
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
    const payload = interpretDeals(data, read.view);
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
