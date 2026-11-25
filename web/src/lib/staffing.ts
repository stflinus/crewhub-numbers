import { covers, overlaps } from './dates';
import { Person, TempAssignment, Team, TimeOff, Trip, TripMember } from './types';

export interface TeamStaffing {
  team: Team;
  members: Person[]; // working with this team on the day (usual + temporary, minus people lent out)
  helpers: Person[]; // temporary helpers from other teams
  lentOut: Person[]; // usual members helping another team that day
  off: Person[]; // approved time off that day
  available: number;
  target: number;
  staffed: boolean;
}

export function staffingFor(day: string, teams: Team[], people: Person[], temps: TempAssignment[], timeOff: TimeOff[]): TeamStaffing[] {
  const active = people.filter((p) => p.staff_status === 'active');
  const tempToday = temps.filter((t) => covers(t.start_date, t.end_date, day));
  const offIds = new Set(
    timeOff.filter((t) => t.status === 'approved' && covers(t.start_date, t.end_date, day)).map((t) => t.person_id),
  );

  return teams
    .filter((t) => t.is_active)
    .map((team) => {
      const lentOut = active.filter((p) => p.team_id === team.id && tempToday.some((t) => t.person_id === p.id && t.team_id !== team.id));
      const helpers = active.filter((p) => tempToday.some((t) => t.person_id === p.id && t.team_id === team.id) && p.team_id !== team.id);
      const usual = active.filter((p) => p.team_id === team.id && !lentOut.includes(p));
      const members = [...usual, ...helpers];
      const off = members.filter((p) => offIds.has(p.id));
      const available = members.length - off.length;
      const target = team.target_size ?? active.filter((p) => p.team_id === team.id).length;
      return { team, members, helpers, lentOut, off, available, target, staffed: available >= target };
    });
}

export interface Conflict {
  person: Person;
  trip: Trip;
  timeOff: TimeOff;
}

/** Someone has approved or pending time off during a trip they're on. */
export function tripConflicts(trips: Trip[], members: TripMember[], timeOff: TimeOff[], people: Person[], fromDay: string): Conflict[] {
  const out: Conflict[] = [];
  for (const trip of trips) {
    if (trip.end_date < fromDay) continue;
    for (const m of members.filter((x) => x.trip_id === trip.id)) {
      for (const t of timeOff) {
        if (t.person_id !== m.person_id || (t.status !== 'approved' && t.status !== 'pending')) continue;
        if (!overlaps(trip.start_date, trip.end_date, t.start_date, t.end_date)) continue;
        const person = people.find((p) => p.id === m.person_id);
        if (person) out.push({ person, trip, timeOff: t });
      }
    }
  }
  return out;
}
