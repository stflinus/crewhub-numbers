import { civilDateFromInstant, dateRangeIsActive, dayInDateRange, type DateRangeFilter } from './date-range';
import type { DealRow, RoadTeamRef } from './parse-deals';
import { isRepName, repDisplayName, repNameKey } from './show-report';

export type DealFilterChoice =
  | { kind: 'all' }
  | { kind: 'blank' }
  | { kind: 'value'; value: string };

export type DealFilters = {
  show: DealFilterChoice;
  roadTeamId: DealFilterChoice;
  rep: DealFilterChoice;
  dateRange?: DateRangeFilter;
};

export const clearedDealFilters: DealFilters = {
  show: { kind: 'all' },
  roadTeamId: { kind: 'all' },
  rep: { kind: 'all' },
  dateRange: { start: null, end: null },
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
  return filters.show.kind === 'all'
    && filters.roadTeamId.kind === 'all'
    && filters.rep.kind === 'all'
    && !dateRangeIsActive(filters.dateRange ?? { start: null, end: null });
}

/** Show civil start dates keyed by show id — used for deal date-range filtering. */
export type DealShowDates = ReadonlyMap<string, string | null>;

/** A written salesman name that can be filtered. Notes are left out and are not matched to an employee. */
function cleanedSourceKey(name: string): string | null {
  const trimmed = name.trim();
  if (!isRepName(trimmed)) return null;
  return repNameKey(trimmed);
}

/** Choices come from the loaded deals. Show names, road-team ids, and one cleaned rep per salesman. */
export function dealFilterChoices(rows: readonly DealRow[]): DealFilterChoices {
  const roadTeams = new Map<string, string>();
  const repSpellings = new Map<string, Set<string>>();
  const idOnly = new Map<string, string>();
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
      if (rep.sourceName !== null) {
        const key = cleanedSourceKey(rep.sourceName);
        if (key === null) continue;
        const known = repSpellings.get(key) ?? new Set<string>();
        known.add(rep.sourceName.trim());
        repSpellings.set(key, known);
        continue;
      }
      if (rep.employeeId !== '') idOnly.set(rep.employeeId, rep.employeeId);
    }
  }
  const namedReps = [...repSpellings.values()].map((spellings) => {
    const label = repDisplayName([...spellings]);
    return { value: label, label };
  });
  const idReps = [...idOnly.values()].map((value) => ({ value, label: value }));
  return {
    shows: sortedUnique(rows.map((deal) => deal.showName)),
    roadTeams: [...roadTeams.entries()]
      .map(([teamId, teamName]) => ({ teamId, teamName }))
      .sort(
        (left, right) =>
          left.teamName.localeCompare(right.teamName) || left.teamId.localeCompare(right.teamId),
      ),
    blankRoadTeam,
    reps: [...namedReps, ...idReps].sort(
      (left, right) => left.label.localeCompare(right.label) || left.value.localeCompare(right.value),
    ),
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
  const selectedKey = cleanedSourceKey(choice.value);
  return deal.assignees.some((rep) => {
    if (rep.sourceName !== null) {
      const key = cleanedSourceKey(rep.sourceName);
      return selectedKey !== null && key === selectedKey;
    }
    return rep.employeeId !== '' && rep.employeeId === choice.value;
  });
}

/** Narrows All deals. Road teams match by team id. Every active choice must match. */
export function matchingDeals(
  rows: readonly DealRow[],
  filters: DealFilters,
  showDates: DealShowDates = new Map(),
): DealRow[] {
  const range = filters.dateRange ?? { start: null, end: null };
  const rangeActive = dateRangeIsActive(range);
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
    if (!choiceMatches(filters.show, deal.showName, false) || !roadMatch || !repMatches(deal, filters.rep)) {
      return false;
    }
    if (!rangeActive) return true;
    const start = civilDateFromInstant(showDates.get(deal.showId) ?? null);
    return dayInDateRange(start, range);
  });
}
