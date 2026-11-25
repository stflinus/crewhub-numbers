import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useAuth } from './auth';
import { reportError } from './errors';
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
  reload: () => Promise<void>;
  personName: (id: string | null | undefined) => string;
  teamOf: (id: string | null | undefined) => Team | undefined;
}

const Ctx = createContext<Data | null>(null);

const TABLES = ['teams', 'people', 'temp_assignments', 'trips', 'trip_members', 'trip_flights', 'events', 'time_off',
  'notifications', 'tickets'];

/**
 * Loads the shared data everyone works from (the database's access rules decide what each
 * person actually receives) and refreshes it live when anyone changes something.
 */
export function DataProvider({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  const [state, setState] = useState<Omit<Data, 'reload' | 'personName' | 'teamOf'>>({
    ready: false, teams: [], people: [], temps: [], trips: [], tripMembers: [], flights: [], events: [], timeOff: [], unread: 0, openTickets: 0,
  });

  const load = useCallback(async () => {
    if (!me) return;
    try {
      const ticketCount = supabase.from('tickets').select('id', { count: 'exact', head: true }).neq('status', 'closed');
      const [teams, people, temps, trips, tripMembers, flights, events, timeOff, unread, tickets] = await Promise.all([
        supabase.from('teams').select('*').order('name'),
        supabase.from('people').select('*').order('full_name'),
        supabase.from('temp_assignments').select('*').order('start_date'),
        supabase.from('trips').select('*').order('start_date'),
        supabase.from('trip_members').select('*'),
        supabase.from('trip_flights').select('*').order('depart_at'),
        supabase.from('events').select('*').order('starts_at'),
        supabase.from('time_off').select('*').order('start_date'),
        supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null),
        me.role === 'admin' ? ticketCount.eq('status', 'open') : ticketCount.eq('person_id', me.id),
      ]);
      const firstError = [teams, people, temps, trips, tripMembers, flights, events, timeOff, unread, tickets].find((r) => r.error)?.error;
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
        openTickets: tickets.count ?? 0,
      });
    } catch (err) {
      setState((s) => ({ ...s, ready: true }));
      void reportError('data/load', err, 'Some information could not be loaded.');
    }
  }, [me]);

  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scheduleReload = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void load(), 400);
  }, [load]);

  useEffect(() => {
    if (!me) return;
    void load();
    const channel = supabase.channel('live-updates');
    for (const table of TABLES) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, scheduleReload);
    }
    channel.subscribe();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') scheduleReload(); });
    return () => {
      void supabase.removeChannel(channel);
      sub.remove();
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
