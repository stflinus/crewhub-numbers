import { isNetworkFailure } from './auth-errors';
import { interpretManifestPreview, type ManifestPreviewPayload } from '../supabase/functions/_shared/interpret-manifest-preview';
import { supabase } from './supabase';

export type ManifestPreviewLoad =
  | { state: 'ready'; preview: ManifestPreviewPayload }
  | { state: 'error'; kind: 'network' | 'unavailable' | 'not-configured' };

function responseStatus(error: unknown): number | null {
  if (!error || typeof error !== 'object') {
    return null;
  }
  const context = (error as { context?: unknown }).context;
  if (context instanceof Response) {
    return context.status;
  }
  if (context && typeof context === 'object') {
    const status = (context as { status?: unknown }).status;
    if (typeof status === 'number') {
      return status;
    }
  }
  return null;
}

/** Loads the admin manifest preview. The request does not send a spreadsheet id or a user id. */
export async function loadManifestPreview(): Promise<ManifestPreviewLoad> {
  try {
    const { data, error } = await supabase.functions.invoke('manifest-preview', { body: {} });
    if (error) {
      if (responseStatus(error) === 503) {
        return { state: 'error', kind: 'not-configured' };
      }
      const like =
        error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
      return { state: 'error', kind: isNetworkFailure(like) ? 'network' : 'unavailable' };
    }
    const preview = interpretManifestPreview(data);
    if (preview.status === 'invalid') {
      return { state: 'error', kind: 'unavailable' };
    }
    return { state: 'ready', preview: preview.preview };
  } catch (error) {
    const like =
      error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
    return { state: 'error', kind: isNetworkFailure(like) ? 'network' : 'unavailable' };
  }
}
