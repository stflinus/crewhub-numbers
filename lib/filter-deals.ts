import type { AssigneeRef, DealRow, RoadTeamRef } from './parse-deals';

export type DealFilterChoice =
  | { kind: 'all' }
  | { kind: 'blank' }
  | { kind: 'value'; value: string };

export type DealFilters = {
  show: DealFilterChoice;
  roadTeamId: DealFilterChoice;
  rep: DealFilterChoice;
};

export const clearedDealFilters: DealFilters = {
  show: { kind: 'all' },
  roadTeamId: { kind: 'all' },
  rep: { kind: 'all' },
};

export type DealFilterChoices = {
  shows: string[];
  roadTeams: RoadTeamRef[];
  blankRoadTeam: boolean;
  reps: { value: string; label: string }[];
};

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

export function filtersAreClear(filters: DealFilters): boolean {
  return filters.show.kind === 'all' && filters.roadTeamId.kind === 'all' && filters.rep.kind === 'all';
}

function repValue(rep: AssigneeRef): string | null {
  if (rep.sourceName !== null) {
    return rep.sourceName;
  }
  return rep.employeeId === '' ? null : rep.employeeId;
}

/** Choices come from the loaded deals. Show names, road-team ids, and one value per salesman. */
export function dealFilterChoices(rows: readonly DealRow[]): DealFilterChoices {
  const roadTeams = new Map<string, string>();
  const reps = new Map<string, string>();
  let blankRoadTeam = false;
  for (const deal of rows) {
    if (deal.roadTeamList === null) {
      continue;
    }
    if (deal.roadTeamList.length === 0) {
      blankRoadTeam = true;
    }
    for (const team of deal.roadTeamList) {
      if (!roadTeams.has(team.teamId)) {
        roadTeams.set(team.teamId, team.teamName);
      }
    }
    for (const rep of deal.assignees) {
      const value = repValue(rep);
      if (value !== null && !reps.has(value)) {
        reps.set(value, value);
      }
    }
  }
  return {
    shows: sortedUnique(rows.map((deal) => deal.showName)),
    roadTeams: [...roadTeams.entries()]
      .map(([teamId, teamName]) => ({ teamId, teamName }))
      .sort(
        (left, right) =>
          left.teamName.localeCompare(right.teamName) || left.teamId.localeCompare(right.teamId),
      ),
    blankRoadTeam,
    reps: [...reps.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((left, right) => left.label.localeCompare(right.label) || left.value.localeCompare(right.value)),
  };
}

function choiceMatches(choice: DealFilterChoice, value: string, blank: boolean): boolean {
  if (choice.kind === 'all') {
    return true;
  }
  if (choice.kind === 'blank') {
    return blank;
  }
  return value === choice.value;
}

function repMatches(deal: DealRow, choice: DealFilterChoice): boolean {
  if (choice.kind !== 'value') {
    return choice.kind === 'all';
  }
  const selected = choice.value;
  return deal.assignees.some((rep) => repValue(rep) === selected);
}

/** Narrows All deals. Road teams match by team id. Every active choice must match. */
export function matchingDeals(rows: readonly DealRow[], filters: DealFilters): DealRow[] {
  return rows.filter((deal) => {
    if (deal.roadTeamList === null) {
      return false;
    }
    const roadChoice = filters.roadTeamId;
    const roadMatch =
      roadChoice.kind === 'all' ||
      (roadChoice.kind === 'blank'
        ? deal.roadTeamList.length === 0
        : deal.roadTeamList.some((team) => team.teamId === roadChoice.value));
    return choiceMatches(filters.show, deal.showName, false) && roadMatch && repMatches(deal, filters.rep);
  });
}
