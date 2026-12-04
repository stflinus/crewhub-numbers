import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { contactsFromLegacy, mergePeople, SCHEDULE_PERSON_COLUMNS, type ContactRow, type SchedulePersonRow } from '../../../shared/profile';
import { useAuth } from './auth';
import { reportError } from './errors';
import { isMissingFoundationRpc } from './permissions';
import { supabase } from './supabase';
import { CalEvent, Flight, Person, TempAssignment, Team, TimeOff, Trip, TripMember } from './types';

interface Data {
  ready: boolean;
  teams: Team[];
  people: Person[];
  temps: TempAssignment[];
  trips: Trip[];
  tripMembers: TripMember[];
  flights: Flight[];
  events: CalEvent[];
  timeOff: TimeOff[];
  unread: number;
  reload: () => Promise<void>;
  personName: (id: string | null | undefined) => string;
  teamOf: (id: string | null | undefined) => Team | undefined;
}

const Ctx = createContext<Data | null>(null);

const TABLES = ['teams', 'people', 'temp_assignments', 'trips', 'trip_members', 'trip_flights', 'events', 'time_off', 'notifications'];

async function loadPeople(): Promise<{ data: Person[] | null; error: { message: string } | null }> {
  const schedule = await supabase.from('people').select(SCHEDULE_PERSON_COLUMNS).order('full_name');
  if (schedule.error) return { data: null, error: schedule.error };
  const contacts = await supabase.rpc('person_contacts');
  let rows: ContactRow[] | null = null;
  if (!contacts.error) {
    rows = (contacts.data ?? []) as ContactRow[];
  } else if (isMissingFoundationRpc(contacts.error)) {
    const legacy = await supabase.from('people').select('id, email, phone, user_id');
    if (!legacy.error && legacy.data) rows = contactsFromLegacy(legacy.data);
  }
  return { data: mergePeople((schedule.data ?? []) as SchedulePersonRow[], rows) as Person[], error: null };
}

/**
 * Loads the shared data everyone works from (access rules decide what each person
 * actually receives) and refreshes it live when anyone changes something.
 */
export function DataProvider({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  const [state, setState] = useState<Omit<Data, 'reload' | 'personName' | 'teamOf'>>({
    ready: false, teams: [], people: [], temps: [], trips: [], tripMembers: [], flights: [], events: [], timeOff: [], unread: 0,
  });

  const load = useCallback(async () => {
    if (!me) return;
    try {
      const [teams, people, temps, trips, tripMembers, flights, events, timeOff, unread] = await Promise.all([
        supabase.from('teams').select('*').order('name'),
        loadPeople(),
        supabase.from('temp_assignments').select('*').order('start_date'),
        supabase.from('trips').select('*').order('start_date'),
        supabase.from('trip_members').select('*'),
        supabase.from('trip_flights').select('*').order('depart_at'),
        supabase.from('events').select('*').order('starts_at'),
        supabase.from('time_off').select('*').order('start_date'),
        supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null),
      ]);
      const firstError = [teams, people, temps, trips, tripMembers, flights, events, timeOff, unread].find((r) => r.error)?.error;
      if (firstError) throw new Error(firstError.message);
      setState({
        ready: true,
        teams: teams.data as Team[],
        people: people.data as Person[],
        temps: temps.data as TempAssignment[],
        trips: trips.data as Trip[],
        tripMembers: tripMembers.data as TripMember[],
        flights: flights.data as Flight[],
        events: events.data as CalEvent[],
        timeOff: timeOff.data as TimeOff[],
        unread: unread.count ?? 0,
      });
    } catch (err) {
      setState((s) => ({ ...s, ready: true }));
      void reportError('data/load', err, 'Some information could not be loaded.');
    }
  }, [me]);

  const timer = useRef<number | undefined>(undefined);
  const scheduleReload = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void load(), 400);
  }, [load]);

  useEffect(() => {
    if (!me) return;
    void load();
    const channel = supabase.channel('live-updates');
    for (const table of TABLES) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, scheduleReload);
    }
    channel.subscribe();
    const onFocus = () => scheduleReload();
    window.addEventListener('focus', onFocus);
    return () => {
      void supabase.removeChannel(channel);
      window.removeEventListener('focus', onFocus);
    };
  }, [me, load, scheduleReload]);

  const value = useMemo<Data>(() => {
    const byId = new Map(state.people.map((p) => [p.id, p]));
    const teamById = new Map(state.teams.map((t) => [t.id, t]));
    return {
      ...state,
      reload: load,
      personName: (id) => (id ? byId.get(id)?.full_name ?? 'Unknown' : '—'),
      teamOf: (id) => (id ? teamById.get(id) : undefined),
    };
  }, [state, load]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useData() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useData outside DataProvider');
  return v;
}
