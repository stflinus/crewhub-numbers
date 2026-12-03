import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { mergePeople, SCHEDULE_PERSON_COLUMNS, type ContactRow, type SchedulePersonRow } from '../../../shared/profile';
import { isAdmin, useAuth } from './auth';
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
  /** Admins: tickets waiting in the queue. Everyone else: their own open tickets. */
  openTickets: number;
  /** Milliseconds when this snapshot was loaded. Screens use it instead of reading the clock during render. */
  loadedAt: number;
  reload: () => Promise<void>;
  personName: (id: string | null | undefined) => string;
  teamOf: (id: string | null | undefined) => Team | undefined;
}

const Ctx = createContext<Data | null>(null);

const EMPTY = {
  ready: false, teams: [], people: [], temps: [], trips: [], tripMembers: [], flights: [], events: [], timeOff: [], unread: 0, openTickets: 0, loadedAt: 0,
};

const TABLES = ['teams', 'people', 'temp_assignments', 'trips', 'trip_members', 'trip_flights', 'events', 'time_off',
  'notifications', 'tickets'];

async function loadPeople(): Promise<{ data: Person[] | null; error: { message: string } | null }> {
  const schedule = await supabase.from('people').select(SCHEDULE_PERSON_COLUMNS).order('full_name');
  if (schedule.error) return { data: null, error: schedule.error };
  const contacts = await supabase.rpc('person_contacts');
  let rows: ContactRow[] | null = null;
  if (!contacts.error) {
    rows = (contacts.data ?? []) as ContactRow[];
  } else if (isMissingFoundationRpc(contacts.error)) {
    // A missing contact function is a setup problem. Do not read email through another query.
    rows = null;
  }
  return { data: mergePeople((schedule.data ?? []) as SchedulePersonRow[], rows) as Person[], error: null };
}

/**
 * Loads the shared data everyone works from (the database's access rules decide what each
 * person actually receives) and refreshes it live when anyone changes something.
 */
export function DataProvider({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  const [state, setState] = useState<Omit<Data, 'reload' | 'personName' | 'teamOf'>>(EMPTY);
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const loadedFor = useRef<string | null>(null);

  const loadSnapshot = useCallback(async () => {
    if (!me) return null;
    const personId = me.id;
    try {
      const ticketCount = supabase.from('tickets').select('id', { count: 'exact', head: true }).neq('status', 'closed');
      const [teams, people, temps, trips, tripMembers, flights, events, timeOff, unread, tickets] = await Promise.all([
        supabase.from('teams').select('*').order('name'),
        loadPeople(),
        supabase.from('temp_assignments').select('*').order('start_date'),
        supabase.from('trips').select('*').order('start_date'),
        supabase.from('trip_members').select('*'),
        supabase.from('trip_flights').select('*').order('depart_at'),
        supabase.from('events').select('*').order('starts_at'),
        supabase.from('time_off').select('*').order('start_date'),
        supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null),
        isAdmin(me) ? ticketCount.eq('status', 'open') : ticketCount.eq('person_id', me.id),
      ]);
      const firstError = [teams, people, temps, trips, tripMembers, flights, events, timeOff, unread, tickets].find((r) => r.error)?.error;
      if (firstError) throw new Error(firstError.message);
      return {
        personId,
        next: {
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
          openTickets: tickets.count ?? 0,
          loadedAt: Date.now(),
        },
      };
    } catch (err) {
      return { personId, error: err };
    }
  }, [me]);

  const applySnapshot = useCallback((result: Awaited<ReturnType<typeof loadSnapshot>>) => {
    if (!result || loadedFor.current !== result.personId) return;
    setOwnerId(result.personId);
    if ('error' in result) {
      setState((current) => ({ ...current, ready: true }));
      void reportError('data/load', result.error, 'Some information could not be loaded.');
      return;
    }
    setState(result.next);
  }, []);

  const load = useCallback(async () => {
    applySnapshot(await loadSnapshot());
  }, [applySnapshot, loadSnapshot]);

  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scheduleReload = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void load(), 400);
  }, [load]);

  useEffect(() => {
    if (!me) {
      loadedFor.current = null;
      return;
    }
    const personId = me.id;
    loadedFor.current = personId;
    let cancelled = false;
    void loadSnapshot().then((result) => {
      if (!cancelled) applySnapshot(result);
    });
    const channel = supabase.channel('live-updates');
    for (const table of TABLES) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, scheduleReload);
    }
    channel.subscribe();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') scheduleReload(); });
    return () => {
      clearTimeout(timer.current);
      void supabase.removeChannel(channel);
      sub.remove();
    };
  }, [me, loadSnapshot, applySnapshot, scheduleReload]);

  const shown = !me || ownerId !== me.id ? EMPTY : state;
  const value = useMemo<Data>(() => {
    const byId = new Map(shown.people.map((p) => [p.id, p]));
    const teamById = new Map(shown.teams.map((t) => [t.id, t]));
    return {
      ...shown,
      reload: load,
      personName: (id) => (id ? byId.get(id)?.full_name ?? 'Unknown' : '—'),
      teamOf: (id) => (id ? teamById.get(id) : undefined),
    };
  }, [shown, load]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useData() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useData outside DataProvider');
  return v;
}
