import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Badge, Card, ConfirmButton, Empty, Field, Modal, Spinner, TeamDot } from '../components/ui';
import { isTravel, useAuth } from '../lib/auth';
import { useData } from '../lib/data';
import { formatDateTime, formatRange, fromLocalInput, toLocalInput } from '../lib/dates';
import { reportError, toast } from '../lib/errors';
import { downloadFile, uploadFile, viewFile } from '../lib/files';
import { supabase } from '../lib/supabase';
import { tripIssues, tripPlace, tripTiles } from '../lib/trips';
import { FLIGHT_DIRECTION_LABEL, FLIGHT_STATUS_LABEL, Flight, TripDocument } from '../lib/types';
import { TripFormModal } from './Travel';

const DOC_TYPES: Record<TripDocument['doc_type'], string> = {
  beo: 'BEO', cc_auth: 'CC authorization', hotel: 'Hotel', contract: 'Contract', other: 'Other',
};

export default function TripDetail() {
  const { id = '' } = useParams();
  const { me } = useAuth();
  const { ready, trips, tripMembers, flights, people, teamOf, personName, reload } = useData();
  const nav = useNavigate();
  const [editing, setEditing] = useState(false);
  const [flightEdit, setFlightEdit] = useState<Flight | 'new' | null>(null);
  const [docs, setDocs] = useState<TripDocument[]>([]);
  const [docType, setDocType] = useState<TripDocument['doc_type']>('other');
  const [uploading, setUploading] = useState(false);
  const canEdit = isTravel(me);
  const [pendingMembers, setPendingMembers] = useState<Record<string, boolean>>({});

  const loadDocs = useCallback(async () => {
    const { data, error } = await supabase.from('trip_documents').select('*').eq('trip_id', id).order('uploaded_at', { ascending: false });
    if (!error) setDocs(data as TripDocument[]);
  }, [id]);
  useEffect(() => { void loadDocs(); }, [loadDocs]);

  if (!ready) return <Spinner />;
  const trip = trips.find((t) => t.id === id);
  if (!trip) return <Card><Empty>This trip doesn't exist or you don't have access to it. <Link to="/travel">Back to Travel</Link></Empty></Card>;

  const team = teamOf(trip.team_id);
  const saved = tripMembers.filter((m) => m.trip_id === trip.id).map((m) => m.person_id);
  const memberIds = [...saved.filter((pid) => pendingMembers[pid] !== false),
    ...Object.keys(pendingMembers).filter((pid) => pendingMembers[pid] && !saved.includes(pid))];
  const tripFlights = flights.filter((f) => f.trip_id === trip.id);
  const tiles = tripTiles(trip, memberIds.length, flights);
  const issues = tripIssues(tiles);

  async function toggleMember(personId: string, on: boolean) {
    setPendingMembers((x) => ({ ...x, [personId]: on }));
    const res = on
      ? await supabase.from('trip_members').insert({ trip_id: id, person_id: personId })
      : await supabase.from('trip_members').delete().eq('trip_id', id).eq('person_id', personId);
    if (res.error) void reportError('travel/staffing', res.error, 'Staffing could not be changed.');
    await reload();
    setPendingMembers((x) => { const y = { ...x }; delete y[personId]; return y; });
  }

  async function onUpload(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        const path = await uploadFile('trip-docs', `trips/${id}`, file);
        const { error } = await supabase.from('trip_documents').insert({ trip_id: id, storage_path: path, file_name: file.name, doc_type: docType });
        if (error) {
          await supabase.storage.from('trip-docs').remove([path]);
          throw error;
        }
      }
      toast('Uploaded');
      await loadDocs();
    } catch (err) {
      void reportError('travel/upload_document', err, 'The document could not be uploaded.');
    } finally {
      setUploading(false);
    }
  }

  async function deleteDoc(doc: TripDocument) {
    const { error } = await supabase.from('trip_documents').delete().eq('id', doc.id);
    if (error) return void reportError('travel/delete_document', error, 'The document could not be deleted.');
    await supabase.storage.from('trip-docs').remove([doc.storage_path]);
    await loadDocs();
  }

  async function deleteTrip() {
    const paths = docs.map((d) => d.storage_path);
    const { error } = await supabase.from('trips').delete().eq('id', id);
    if (error) return void reportError('travel/delete_trip', error, 'The trip could not be deleted.');
    if (paths.length) await supabase.storage.from('trip-docs').remove(paths);
    toast('Trip deleted');
    await reload();
    nav('/travel');
  }

  const logOpen = (name: string) => void supabase.rpc('log_client_activity', { p_event: 'Trip document opened', p_description: name });

  return (
    <>
      <div className="page-header">
        <div>
          <Link to="/travel" className="small">← Travel</Link>
          <h1>{tripPlace(trip)}</h1>
          <p className="muted">{team ? <><TeamDot color={team.color} /> {team.name}</> : 'No team'} · {formatRange(trip.start_date, trip.end_date)}
            {' '}· {issues.length === 0 ? <Badge tone="green">Complete</Badge> : <Badge tone="red">{issues.length} {issues.length === 1 ? 'issue' : 'issues'}</Badge>}</p>
        </div>
        {canEdit && <div className="actions">
          <button className="btn btn-primary" onClick={() => setEditing(true)}>Edit trip</button>
          <ConfirmButton label="Delete trip" confirmLabel="Delete this trip" onConfirm={deleteTrip} />
        </div>}
      </div>

      <div className="tiles">
        {tiles.map((t) => (
          <div key={t.key} className={`tile tile-${t.state}`}>
            <span>{t.label}</span>
            <strong>{t.value}</strong>
          </div>
        ))}
      </div>
      <p className="small muted">Last updated {formatDateTime(trip.updated_at)}{trip.updated_by ? ` by ${personName(trip.updated_by)}` : ''}</p>

      <div className="grid-2">
        <div className="stack">
          <Card title="Venue & hotel">
            <dl className="details">
              <dt>Venue</dt><dd>{trip.venue_name || '—'}{trip.venue_address && <div className="small muted">{trip.venue_address}</div>}</dd>
              <dt>Hotel</dt><dd>{trip.hotel_name || '—'}{trip.hotel_address && <div className="small muted">{trip.hotel_address}</div>}</dd>
              <dt>Hotel phone</dt><dd>{trip.hotel_phone ? <a href={`tel:${trip.hotel_phone}`}>{trip.hotel_phone}</a> : '—'}</dd>
              <dt>Confirmation</dt><dd>{trip.hotel_confirmation || '—'}</dd>
              <dt>Notes</dt><dd className="pre">{trip.notes || '—'}</dd>
            </dl>
          </Card>

          <Card title="Documents" sub="BEOs, card authorizations, contracts and hotel paperwork"
            actions={canEdit && (
              <span className="upload-inline">
                <select value={docType} onChange={(e) => setDocType(e.target.value as TripDocument['doc_type'])} aria-label="Document type">
                  {Object.entries(DOC_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
                <label className="btn btn-ghost btn-sm">
                  {uploading ? 'Uploading…' : 'Upload'}
                  <input type="file" multiple hidden disabled={uploading} onChange={(e) => { void onUpload(e.target.files); e.target.value = ''; }} />
                </label>
              </span>
            )}>
            {docs.length === 0 ? <Empty>No documents yet.</Empty> : (
              <ul className="doc-list">
                {docs.map((doc) => (
                  <li key={doc.id}>
                    <div><strong>{doc.file_name}</strong><div className="small muted">{DOC_TYPES[doc.doc_type]} · {formatDateTime(doc.uploaded_at)}</div></div>
                    <div className="actions">
                      <button className="btn btn-ghost btn-sm" onClick={() => viewFile('trip-docs', doc.storage_path, doc.file_name, 'travel/view_document', () => logOpen(doc.file_name))}>View</button>
                      <button className="btn btn-ghost btn-sm" onClick={() => void downloadFile('trip-docs', doc.storage_path, doc.file_name, 'travel/download_document', () => logOpen(doc.file_name))}>Download</button>
                      {canEdit && <ConfirmButton label="Delete" confirmLabel="Delete" onConfirm={() => deleteDoc(doc)} className="btn btn-danger-ghost btn-sm" />}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="stack">
          <Card title={`Staffing (${memberIds.length})`} sub={canEdit ? 'Check who is going on this trip' : undefined}>
            {canEdit ? (
              <div className="check-grid">
                {people.filter((p) => p.staff_status === 'active' && (p.team_id === trip.team_id || memberIds.includes(p.id)))
                  .concat(people.filter((p) => p.staff_status === 'active' && p.team_id !== trip.team_id && !memberIds.includes(p.id)))
                  .map((p) => (
                    <label key={p.id} className={`check ${p.team_id !== trip.team_id && !memberIds.includes(p.id) ? 'dim' : ''}`}>
                      <input type="checkbox" checked={memberIds.includes(p.id)} onChange={(e) => void toggleMember(p.id, e.target.checked)} />
                      {p.full_name}{p.team_id !== trip.team_id && <span className="small muted"> · {teamOf(p.team_id)?.name ?? 'no team'}</span>}
                    </label>
                  ))}
              </div>
            ) : memberIds.length === 0 ? <Empty>No one assigned.</Empty> : (
              <ul className="plain">{memberIds.map((pid) => <li key={pid}>{personName(pid)}</li>)}</ul>
            )}
          </Card>

          <Card title="Flights" actions={canEdit && <button className="btn btn-ghost btn-sm" onClick={() => setFlightEdit('new')}>Add flight</button>}>
            {!trip.flights_required && tripFlights.length === 0 ? <Empty>Flights not required for this trip.</Empty>
              : tripFlights.length === 0 ? <Empty>No flights added yet.</Empty> : (
                <ul className="doc-list">
                  {tripFlights.map((f) => (
                    <li key={f.id}>
                      <div>
                        <strong>{personName(f.person_id)}</strong> · {FLIGHT_DIRECTION_LABEL[f.direction]}
                        <div className="small">{[f.airline, f.flight_number].filter(Boolean).join(' ')} {[f.depart_airport, f.arrive_airport].filter(Boolean).join(' → ')}</div>
                        <div className="small muted">{f.depart_at ? formatDateTime(f.depart_at) : 'Time not set'}{f.confirmation ? ` · Conf ${f.confirmation}` : ''}</div>
                      </div>
                      <div className="actions">
                        <Badge tone={f.status === 'booked' ? 'green' : f.status === 'needed' ? 'red' : f.status === 'cancelled' ? 'grey' : 'amber'}>{FLIGHT_STATUS_LABEL[f.status]}</Badge>
                        {canEdit && <button className="btn btn-ghost btn-sm" onClick={() => setFlightEdit(f)}>Edit</button>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
          </Card>
        </div>
      </div>

      {editing && <TripFormModal trip={trip} onClose={() => setEditing(false)} />}
      {flightEdit && <FlightModal tripId={trip.id} flight={flightEdit === 'new' ? undefined : flightEdit}
        travelerIds={memberIds} onClose={() => setFlightEdit(null)} />}
    </>
  );
}

function FlightModal({ tripId, flight, travelerIds, onClose }: { tripId: string; flight?: Flight; travelerIds: string[]; onClose: () => void }) {
  const { people, reload } = useData();
  const [f, setF] = useState({
    person_id: flight?.person_id ?? travelerIds[0] ?? '',
    direction: flight?.direction ?? 'outbound',
    airline: flight?.airline ?? '',
    flight_number: flight?.flight_number ?? '',
    depart_airport: flight?.depart_airport ?? '',
    arrive_airport: flight?.arrive_airport ?? '',
    depart_at: toLocalInput(flight?.depart_at ?? null),
    arrive_at: toLocalInput(flight?.arrive_at ?? null),
    confirmation: flight?.confirmation ?? '',
    status: flight?.status ?? 'booked',
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const row = {
      trip_id: tripId,
      person_id: f.person_id || null,
      direction: f.direction,
      airline: f.airline.trim() || null,
      flight_number: f.flight_number.trim() || null,
      depart_airport: f.depart_airport.trim().toUpperCase() || null,
      arrive_airport: f.arrive_airport.trim().toUpperCase() || null,
      depart_at: fromLocalInput(f.depart_at),
      arrive_at: fromLocalInput(f.arrive_at),
      confirmation: f.confirmation.trim() || null,
      status: f.status,
    };
    const { error } = flight
      ? await supabase.from('trip_flights').update(row).eq('id', flight.id)
      : await supabase.from('trip_flights').insert(row);
    setBusy(false);
    if (error) return void reportError('travel/save_flight', error, 'The flight could not be saved.');
    await reload();
    onClose();
  }

  async function remove() {
    const { error } = await supabase.from('trip_flights').delete().eq('id', flight!.id);
    if (error) return void reportError('travel/delete_flight', error, 'The flight could not be deleted.');
    await reload();
    onClose();
  }

  const travelers = people.filter((p) => travelerIds.includes(p.id) || p.id === f.person_id);
  return (
    <Modal title={flight ? 'Edit flight' : 'Add flight'} onClose={onClose}
      footer={<>
        {flight && <ConfirmButton label="Delete" confirmLabel="Delete flight" onConfirm={remove} />}
        <span className="spacer" />
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" form="flight-form" disabled={busy}>Save</button>
      </>}>
      <form id="flight-form" className="form-grid" onSubmit={save}>
        <Field label="Traveler">
          <select value={f.person_id} onChange={(e) => set('person_id', e.target.value)}>
            <option value="">Not assigned</option>
            {travelers.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        </Field>
        <Field label="Direction">
          <select value={f.direction} onChange={(e) => set('direction', e.target.value)}>
            <option value="outbound">Outbound</option><option value="return">Return</option><option value="other">Other</option>
          </select>
        </Field>
        <Field label="Airline"><input value={f.airline} onChange={(e) => set('airline', e.target.value)} /></Field>
        <Field label="Flight #"><input value={f.flight_number} onChange={(e) => set('flight_number', e.target.value)} /></Field>
        <Field label="From (airport)"><input maxLength={4} placeholder="SGF" value={f.depart_airport} onChange={(e) => set('depart_airport', e.target.value)} /></Field>
        <Field label="To (airport)"><input maxLength={4} placeholder="DFW" value={f.arrive_airport} onChange={(e) => set('arrive_airport', e.target.value)} /></Field>
        <Field label="Departs"><input type="datetime-local" value={f.depart_at} onChange={(e) => set('depart_at', e.target.value)} /></Field>
        <Field label="Arrives"><input type="datetime-local" value={f.arrive_at} onChange={(e) => set('arrive_at', e.target.value)} /></Field>
        <Field label="Confirmation #"><input value={f.confirmation} onChange={(e) => set('confirmation', e.target.value)} /></Field>
        <Field label="Status">
          <select value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="needed">Needed</option><option value="booked">Booked</option>
            <option value="changed">Changed</option><option value="cancelled">Canceled</option>
          </select>
        </Field>
      </form>
    </Modal>
  );
}
