import Constants from 'expo-constants';
import { Alert, Platform } from 'react-native';
import { supabase } from './supabase';

type Listener = (msg: { text: string; kind: 'error' | 'ok' }) => void;
const listeners = new Set<Listener>();
export const onToast = (fn: Listener) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};
/** Short message at the bottom of the screen. */
export const toast = (text: string, kind: 'error' | 'ok' = 'ok') => listeners.forEach((l) => l({ text, kind }));

const messageOf = (err: unknown) => {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message: unknown }).message);
  return JSON.stringify(err);
};

export const deviceLabel = () =>
  `${Constants.expoConfig?.name ?? 'CrewHub'} app ${Constants.expoConfig?.version ?? ''} · ${Platform.OS} ${String(Platform.Version)}`;

async function writeErrorLog(area: string, err: unknown, screen = '', details: Record<string, unknown> | null = null): Promise<string | null> {
  const message = messageOf(err);
  console.warn(`[${area}]`, err);
  try {
    const stack =
      err instanceof Error && err.stack
        ? { stack: err.stack.slice(0, 2000) }
        : null;
    const { data } = await supabase.rpc('log_error', {
      p_area: `app/${area}`,
      p_message: message,
      p_details: details ?? stack,
      p_user_agent: deviceLabel(),
      p_url: screen || null,
    });
    return (data as string | null) ?? null;
  } catch {
    return null;
  }
}

/**
 * Records a problem on the website's Errors page (with the phone it happened on) and
 * shows the person a short message with a reference code.
 */
export async function reportError(area: string, err: unknown, friendly = 'Something went wrong.', screen = ''): Promise<void> {
  const code = await writeErrorLog(area, err, screen);
  Alert.alert(friendly, code ? `Reference code: ${code}` : messageOf(err));
}

/** Log to Errors without interrupting the person. Recurring open rows are deduped server-side. */
export async function logQuietError(
  area: string,
  err: unknown,
  screen = '',
  details: Record<string, unknown> | null = null,
): Promise<void> {
  await writeErrorLog(area, err, screen, details);
}
