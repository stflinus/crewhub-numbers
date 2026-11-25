import { FormEvent, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Badge, Card, Empty, Field, Modal, PageHeader, Spinner, Tabs, TeamDot } from '../components/ui';
import { isTravel, useAuth } from '../lib/auth';
import { useData } from '../lib/data';
import { formatDateTime, formatRange, todayIso } from '../lib/dates';
import { reportError, toast } from '../lib/errors';
import { supabase } from '../lib/supabase';
import { tripIssues, tripPlace, tripTiles } from '../lib/trips';
import { HOTEL_LABEL, HotelStatus, ITEM_LABEL, ItemStatus, Trip } from '../lib/types';

type View = 'upcoming' | 'past' | 'flights' | 'needs';

export default function Travel() {
  const { me } = useAuth();
  const { ready, trips, tripMembers, flights, teams, teamOf, personName } = useData();
  const [view, setView] = useState<View>('upcoming');
  const [team, setTeam] = useState('');
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const today = todayIso();

  const rows = useMemo(() => trips
    .filter((t) => !team || t.team_id === team)
    .filter((t) => !q || `${t.city} ${t.state ?? ''} ${t.hotel_name ?? ''}`.toLowerCase().includes(q.toLowerCase()))
    .map((t) => {
      const tiles = tripTiles(t, tripMembers.filter((m) => m.trip_id === t.id).length, flights);
      return { trip: t, tiles, issues: tripIssues(tiles) };
    }), [trips, team, q, tripMembers, flights]);

  const shown = view === 'past'
    ? rows.filter((r) => r.trip.end_date < today).reverse()
    : view === 'needs'
      ? rows.filter((r) => r.trip.end_date >= today && r.issues.length > 0)
      : rows.filter((r) => r.trip.end_date >= today);

  const upcomingFlights = flights
    .filter((f) => f.status !== 'cancelled' && trips.some((t) => t.id === f.trip_id && t.end_date >= today))
    .filter((f) => !team || trips.find((t) => t.id === f.trip_id)?.team_id === team);

  if (!ready) return <Spinner />;

  return (
    <>
      <PageHeader title="Travel" sub="Trips, hotels, documents, and flights"
        actions={isTravel(me) && <button className="btn btn-primary" onClick={() => setCreating(true)}>New Trip</button>} />
      <Card>
        <div className="toolbar">
          <Tabs value={view} onChange={setView} options={[
            { value: 'upcoming', label: 'Upcoming' },
            { value: 'needs', label: `Needs info (${rows.filter((r) => r.trip.end_date >= today && r.issues.length).length})` },
            { value: 'flights', label: 'Flights' },
            { value: 'past', label: 'Past' },
          ]} />
          <select value={team} onChange={(e) => setTeam(e.target.value)} aria-label="Team">
            <option value="">All teams</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          {view !== 'flights' && <input type="search" placeholder="Search city or hotel" value={q} onChange={(e) => setQ(e.target.value)} />}
        </div>

        {view === 'flights' ? (
          upcomingFlights.length === 0 ? <Empty>No upcoming flights.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Traveler</th><th>Trip</th><th>Flight</th><th>Departs</th><th>Route</th><th>Status</th></tr></thead>
                <tbody>
                  {upcomingFlights.map((f) => {
                    const trip = trips.find((t) => t.id === f.trip_id)!;
                    return (
                      <tr key={f.id}>
                        <td>{personName(f.person_id)}</td>
                        <td><Link to={`/travel/${trip.id}`}>{tripPlace(trip)}</Link></td>
                        <td>{[f.airline, f.flight_number].filter(Boolean).join(' ') || '—'}</td>
                        <td>{f.depart_at ? formatDateTime(f.depart_at) : '—'}</td>
                        <td>{[f.depart_airport, f.arrive_airport].filter(Boolean).join(' → ') || '—'}</td>
                        <td><Badge tone={f.status === 'booked' ? 'green' : f.status === 'needed' ? 'red' : 'amber'}>{f.status}</Badge></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : shown.length === 0 ? <Empty>No trips here.</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Destination</th><th>Team</th><th>Dates</th><th>Hotel</th><th>Status</th></tr></thead>
              <tbody>
                {shown.map(({ trip, issues }) => {
                  const t = teamOf(trip.team_id);
                  return (
                    <tr key={trip.id}>
                      <td><Link to={`/travel/${trip.id}`}><strong>{tripPlace(trip)}</strong></Link></td>
                      <td>{t ? <><TeamDot color={t.color} /> {t.name}</> : '—'}</td>
                      <td>{formatRange(trip.start_date, trip.end_date)}</td>
                      <td>{trip.hotel_name ? `${trip.hotel_name} (${HOTEL_LABEL[trip.hotel_status]})` : HOTEL_LABEL[trip.hotel_status]}</td>
                      <td>{issues.length === 0
                        ? <Badge tone="green">Complete</Badge>
                        : <Badge tone="red">{issues.length} {issues.length === 1 ? 'issue' : 'issues'}</Badge>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {creating && <TripFormModal onClose={() => setCreating(false)} />}
    </>
  );
}

const ITEM_OPTIONS = Object.entries(ITEM_LABEL) as [ItemStatus, string][];
const HOTEL_OPTIONS = Object.entries(HOTEL_LABEL) as [HotelStatus, string][];

/** Create or edit a trip. */
export function TripFormModal({ trip, onClose }: { trip?: Trip; onClose: () => void }) {
  const { teams, reload } = useData();
  const nav = useNavigate();
  const [f, setF] = useState(() => ({
    team_id: trip?.team_id ?? '',
    city: trip?.city ?? '',
    state: trip?.state ?? '',
    start_date: trip?.start_date ?? '',
    end_date: trip?.end_date ?? '',
    venue_name: trip?.venue_name ?? '',
    venue_address: trip?.venue_address ?? '',
    venue_status: trip?.venue_status ?? ('missing' as ItemStatus),
    hotel_name: trip?.hotel_name ?? '',
    hotel_address: trip?.hotel_address ?? '',
    hotel_phone: trip?.hotel_phone ?? '',
    hotel_confirmation: trip?.hotel_confirmation ?? '',
    hotel_status: trip?.hotel_status ?? ('none' as HotelStatus),
    beo_status: trip?.beo_status ?? ('missing' as ItemStatus),
    cc_auth_status: trip?.cc_auth_status ?? ('missing' as ItemStatus),
    flights_required: trip?.flights_required ?? false,
    notes: trip?.notes ?? '',
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  async function save(e: FormEvent) {
    e.preventDefault();
    if (f.end_date && f.start_date && f.end_date < f.start_date) return setError('The end date is before the start date.');
    setBusy(true);
    setError('');
    const blank = (s: string) => (s.trim() ? s.trim() : null);
    const row = {
      ...f,
      team_id: f.team_id || null,
      city: f.city.trim(),
      state: blank(f.state)?.toUpperCase() ?? null,
      end_date: f.end_date || f.start_date,
      venue_name: blank(f.venue_name), venue_address: blank(f.venue_address),
      hotel_name: blank(f.hotel_name), hotel_address: blank(f.hotel_address),
      hotel_phone: blank(f.hotel_phone), hotel_confirmation: blank(f.hotel_confirmation),
      notes: blank(f.notes),
    };
    try {
      if (trip) {
        const { error } = await supabase.from('trips').update(row).eq('id', trip.id);
        if (error) throw error;
        toast('Trip saved');
      } else {
        const { data, error } = await supabase.from('trips').insert(row).select('id').single();
        if (error) throw error;
        toast('Trip added');
        nav(`/travel/${(data as { id: string }).id}`);
      }
      await reload();
      onClose();
    } catch (err) {
      setBusy(false);
      void reportError('travel/save_trip', err, 'The trip could not be saved.');
    }
  }

  return (
    <Modal title={trip ? 'Edit trip' : 'New trip'} onClose={onClose} wide
      footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" form="trip-form" disabled={busy}>{busy ? 'Saving…' : 'Save trip'}</button></>}>
      <form id="trip-form" className="form-grid" onSubmit={save}>
        <Field label="Team">
          <select value={f.team_id} onChange={(e) => set('team_id', e.target.value)}>
            <option value="">No team yet</option>
            {teams.filter((t) => t.is_active || t.id === f.team_id).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        <Field label="City"><input required value={f.city} onChange={(e) => set('city', e.target.value)} /></Field>
        <Field label="State"><input maxLength={2} placeholder="MO" value={f.state} onChange={(e) => set('state', e.target.value)} /></Field>
        <Field label="Start date"><input type="date" required value={f.start_date} onChange={(e) => set('start_date', e.target.value)} /></Field>
        <Field label="End date" hint="Leave blank for a one-day trip"><input type="date" value={f.end_date} min={f.start_date} onChange={(e) => set('end_date', e.target.value)} /></Field>

        <h3 className="wide">Venue</h3>
        <Field label="Venue name"><input value={f.venue_name} onChange={(e) => set('venue_name', e.target.value)} /></Field>
        <Field label="Venue address"><input value={f.venue_address} onChange={(e) => set('venue_address', e.target.value)} /></Field>
        <Field label="Venue status">
          <select value={f.venue_status} onChange={(e) => set('venue_status', e.target.value as ItemStatus)}>
            {ITEM_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>

        <h3 className="wide">Hotel</h3>
        <Field label="Hotel name"><input value={f.hotel_name} onChange={(e) => set('hotel_name', e.target.value)} /></Field>
        <Field label="Hotel address"><input value={f.hotel_address} onChange={(e) => set('hotel_address', e.target.value)} /></Field>
        <Field label="Hotel phone"><input value={f.hotel_phone} onChange={(e) => set('hotel_phone', e.target.value)} /></Field>
        <Field label="Confirmation #"><input value={f.hotel_confirmation} onChange={(e) => set('hotel_confirmation', e.target.value)} /></Field>
        <Field label="Hotel status" hint="Selected = picked but not confirmed">
          <select value={f.hotel_status} onChange={(e) => set('hotel_status', e.target.value as HotelStatus)}>
            {HOTEL_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>

        <h3 className="wide">Paperwork & flights</h3>
        <Field label="BEO">
          <select value={f.beo_status} onChange={(e) => set('beo_status', e.target.value as ItemStatus)}>
            {ITEM_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field label="CC authorization">
          <select value={f.cc_auth_status} onChange={(e) => set('cc_auth_status', e.target.value as ItemStatus)}>
            {ITEM_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <label className="check"><input type="checkbox" checked={f.flights_required} onChange={(e) => set('flights_required', e.target.checked)} /> Flights required</label>
        <Field label="Notes" wide><textarea rows={3} value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        {error && <p className="form-error wide">{error}</p>}
      </form>
    </Modal>
  );
}
