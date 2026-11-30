import type { AppScreen } from './access';
import { isNetworkFailure } from './auth-errors';
import { interpretDeals, type DealRow } from './parse-deals';
import { supabase } from './supabase';

export type DealLoad =
  | { state: 'ready'; rows: DealRow[] }
  | { state: 'error'; kind: 'network' | 'unavailable' };

type DealSource = Extract<AppScreen, 'my-deals' | 'team-deals' | 'all-deals'>;

const dealReads = {
  'my-deals': 'my_deals',
  'team-deals': 'team_deals',
  'all-deals': 'all_deals',
} as const;

/** Loads one deal list. The database function accepts no employee or user id. */
export async function loadDeals(
  source: DealSource,
  view: 'ids' | 'names',
): Promise<DealLoad> {
  try {
    const { data, error, status } = await supabase.rpc(dealReads[source]);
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
    const payload = interpretDeals(data, view, source === 'all-deals' ? 'full' : 'basic');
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
