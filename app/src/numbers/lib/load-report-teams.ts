import type { ConfirmedRoadTeam } from './show-report';
import { supabase } from './supabase';

export type ConfirmedTeamLoad =
  | { state: 'ready'; teams: ConfirmedRoadTeam[] }
  | { state: 'unavailable' };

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
