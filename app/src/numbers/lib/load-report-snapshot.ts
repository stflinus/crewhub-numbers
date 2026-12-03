import { isNetworkFailure } from './auth-errors';
import { readReportSnapshot, type SavedReportSnapshot } from './report-snapshot';
import { supabase } from './supabase';

export type ReportSnapshotLoad =
  | { state: 'ready'; snapshot: SavedReportSnapshot }
  | { state: 'empty'; lastFailure: SavedReportSnapshot['lastFailure'] }
  | { state: 'error'; kind: 'network' | 'unavailable' };

export type ReportSyncResult = { state: 'ready' } | { state: 'error'; message: string };

function failureKind(error: unknown): 'network' | 'unavailable' {
  const like = error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
  return isNetworkFailure(like) ? 'network' : 'unavailable';
}

/** Loads the published report. This does not read a spreadsheet. */
export async function loadReportSnapshot(): Promise<ReportSnapshotLoad> {
  try {
    const { data, error } = await supabase.rpc('current_report_snapshot');
    if (error) {
      return { state: 'error', kind: failureKind(error) };
    }
    const snapshot = readReportSnapshot(data);
    if (snapshot.status === 'invalid') {
      return { state: 'error', kind: 'unavailable' };
    }
    if (snapshot.status === 'empty') {
      return { state: 'empty', lastFailure: snapshot.lastFailure };
    }
    return { state: 'ready', snapshot: snapshot.snapshot };
  } catch (error) {
    return { state: 'error', kind: failureKind(error) };
  }
}

/** Admin sync. The report screen does not call this while opening or filtering. */
export async function syncReportSnapshot(): Promise<ReportSyncResult> {
  try {
    const { data, error } = await supabase.functions.invoke('manifest-preview', {
      body: { action: 'sync-report-snapshot' },
    });
    if (error || !data || typeof data !== 'object' || typeof (data as { syncedAt?: unknown }).syncedAt !== 'string') {
      return { state: 'error', message: 'The manifest sync did not finish. The last saved report is unchanged.' };
    }
    return { state: 'ready' };
  } catch {
    return { state: 'error', message: 'The manifest sync did not finish. The last saved report is unchanged.' };
  }
}
