import { isNetworkFailure } from './auth-errors';
import { supabase } from './supabase';

export type ManifestDealImport =
  | { state: 'ready'; dealCount: number; saleCents: number }
  | { state: 'error'; kind: 'network' | 'unavailable' };

export async function importManifestDeals(): Promise<ManifestDealImport> {
  try {
    const { data, error } = await supabase.functions.invoke('manifest-preview', {
      body: { action: 'import-written-deals' },
    });
    if (error) {
      const like = error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
      return { state: 'error', kind: isNetworkFailure(like) ? 'network' : 'unavailable' };
    }
    const dealCount = data && typeof data === 'object' ? (data as { dealCount?: unknown }).dealCount : undefined;
    const saleCents = data && typeof data === 'object' ? (data as { saleCents?: unknown }).saleCents : undefined;
    if (typeof dealCount !== 'number' || typeof saleCents !== 'number') {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready', dealCount, saleCents };
  } catch (error) {
    const like = error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
    return { state: 'error', kind: isNetworkFailure(like) ? 'network' : 'unavailable' };
  }
}
