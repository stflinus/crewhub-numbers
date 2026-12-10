import { supabase } from './supabase';

type Listener = (msg: { text: string; kind: 'error' | 'ok' }) => void;
const listeners = new Set<Listener>();
export const onToast = (fn: Listener) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export const toast = (text: string, kind: 'error' | 'ok' = 'ok') => listeners.forEach((l) => l({ text, kind }));

const messageOf = (err: unknown) => (err instanceof Error ? err.message : typeof err === 'string' ? err : JSON.stringify(err));

async function writeErrorLog(area: string, err: unknown, details: Record<string, unknown> | null = null): Promise<string | null> {
  const message = messageOf(err);
  console.error(`[${area}]`, err);
  try {
    const stack = err instanceof Error && err.stack ? { stack: err.stack.slice(0, 2000) } : null;
    const { data } = await supabase.rpc('log_error', {
      p_area: area,
      p_message: message,
      p_details: details ?? stack,
      p_user_agent: navigator.userAgent,
      p_url: location.pathname,
    });
    return (data as string | null) ?? null;
  } catch {
    return null;
  }
}

/**
 * Records a problem on the Errors page (with the browser it happened in) and shows
 * the person a short message with a reference code.
 */
export async function reportError(area: string, err: unknown, friendly = 'Something went wrong.'): Promise<void> {
  const code = await writeErrorLog(area, err);
  toast(code ? `${friendly} (${code})` : `${friendly} ${messageOf(err)}`, 'error');
}

/** Log to Errors without interrupting the person. Recurring open rows are deduped server-side. */
export async function logQuietError(
  area: string,
  err: unknown,
  details: Record<string, unknown> | null = null,
): Promise<void> {
  await writeErrorLog(area, err, details);
}

let installed = false;
export function installGlobalErrorHandlers() {
  if (installed) return;
  installed = true;
  window.addEventListener('error', (e) => void reportError('app/uncaught', e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => void reportError('app/unhandled_promise', e.reason));
}
