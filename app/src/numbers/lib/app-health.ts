import { SUPABASE_ANON_KEY, SUPABASE_URL } from '../../lib/config';
import { supabase } from './supabase';

const expectedHealthRow = {
  id: 1,
  status: 'ok',
} as const;

export type AppHealthCheckResult =
  | { state: 'ok' }
  | { state: 'missing' }
  | { state: 'error'; message: string };

function safeErrorMessage(message: string): string {
  const secretValues = [SUPABASE_URL, SUPABASE_ANON_KEY];
  let safeMessage = message;
  for (const value of secretValues) {
    const secret = value?.trim();
    if (secret) {
      safeMessage = safeMessage.replaceAll(secret, '[redacted]');
    }
  }
  const trimmed = safeMessage.trim();
  return trimmed || 'The database check failed.';
}

function isExpectedHealthRow(value: unknown): boolean {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const row = value as { id?: unknown; status?: unknown };
  return row.id === expectedHealthRow.id && row.status === expectedHealthRow.status;
}

export async function checkAppHealth(): Promise<AppHealthCheckResult> {
  try {
    const { data, error } = await supabase
      .from('app_health')
      .select('id, status')
      .eq('id', expectedHealthRow.id)
      .maybeSingle();

    if (error) {
      return { state: 'error', message: safeErrorMessage(error.message) };
    }
    if (!data) {
      return { state: 'missing' };
    }
    if (!isExpectedHealthRow(data)) {
      return { state: 'missing' };
    }
    return { state: 'ok' };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The database check failed.';
    return { state: 'error', message: safeErrorMessage(message) };
  }
}
