import { isNetworkFailure } from '../../../app/src/numbers/lib/auth-errors';
import { readReportSnapshot, type SavedReportSnapshot } from '../../../app/src/numbers/lib/report-snapshot';
import type { ConfirmedRoadTeam } from '../../../app/src/numbers/lib/show-report';
import { supabase } from './supabase';

export type ReportSnapshotLoad =
  | { state: 'ready'; snapshot: SavedReportSnapshot }
  | { state: 'empty'; lastFailure: SavedReportSnapshot['lastFailure'] }
  | { state: 'error'; kind: 'network' | 'unavailable' };

export type ConfirmedTeamLoad =
  | { state: 'ready'; teams: ConfirmedRoadTeam[] }
  | { state: 'unavailable' };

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

/** Admin sync. Reports do not call this while opening or filtering. */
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

function teamRow(value: unknown): ConfirmedRoadTeam | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const row = value as Record<string, unknown>;
  if (Object.keys(row).some((key) => !['source_name', 'team_id', 'team_name'].includes(key))) {
    return null;
  }
  if (typeof row.source_name !== 'string' || row.source_name.trim() === '') {
    return null;
  }
  if (typeof row.team_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(row.team_id)) {
    return null;
  }
  if (typeof row.team_name !== 'string' || row.team_name.trim() === '') {
    return null;
  }
  return { sourceName: row.source_name, teamId: row.team_id, teamName: row.team_name };
}

/** Reads confirmed road teams. A missing function leaves the report without a team filter. */
export async function loadConfirmedRoadTeams(): Promise<ConfirmedTeamLoad> {
  try {
    const { data, error } = await supabase.rpc('confirmed_report_road_teams');
    if (error || !Array.isArray(data)) {
      return { state: 'unavailable' };
    }
    const parsedRows: ConfirmedRoadTeam[] = [];
    for (const row of data) {
      const parsed = teamRow(row);
      if (!parsed) {
        return { state: 'unavailable' };
      }
      parsedRows.push(parsed);
    }
    const counts = new Map<string, number>();
    for (const team of parsedRows) {
      counts.set(team.sourceName, (counts.get(team.sourceName) ?? 0) + 1);
    }
    return {
      state: 'ready',
      teams: parsedRows.filter((team) => counts.get(team.sourceName) === 1),
    };
  } catch {
    return { state: 'unavailable' };
  }
}
