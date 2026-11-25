import { addMonths, endOfMonth, endOfWeek, format, startOfMonth, startOfWeek, subMonths } from 'date-fns';
import { FormEvent, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Card, ConfirmButton, Field, Modal, PageHeader, Spinner } from '../components/ui';
import { isTravel, useAuth } from '../lib/auth';
import { useData } from '../lib/data';
import { daysBetween, formatDateTime, fromLocalInput, iso, toLocalInput, todayIso } from '../lib/dates';
import { reportError, toast } from '../lib/errors';
import { supabase } from '../lib/supabase';
import { tripPlace } from '../lib/trips';
import { CalEvent, EVENT_TYPE_LABEL, EventType } from '../lib/types';

interface Item { key: string; label: string; color: string; kind: 'trip' | 'event' | 'off'; onClick?: () => void; title?: string }

export default function CalendarPage() {
  const { me } = useAuth();
  const { ready, trips, events, timeOff, teams, teamOf, personName, people } = useData();
  const nav = useNavigate();
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [team, setTeam] = useState('');
  const [showOff, setShowOff] = useState(true);
  const [editing, setEditing] = useState<CalEvent | 'new' | null>(null);
  const [viewing, setViewing] = useState<CalEvent | null>(null);

  const days = useMemo(() => daysBetween(iso(startOfWeek(startOfMonth(month))), iso(endOfWeek(endOfMonth(month)))), [month]);
  const today = todayIso();

  const itemsByDay = useMemo(() => {
    const map = new Map<string, Item[]>();
    const push = (day: string, item: Item) => map.set(day, [...(map.get(day) ?? []), item]);
    const first = days[0];
    const last = days[days.length - 1];
    for (const t of trips) {
      if (team && t.team_id !== team) continue;
      if (t.end_date < first || t.start_date > last) continue;
      const tm = teamOf(t.team_id);
      for (const day of daysBetween(t.start_date, t.end_date)) {
        push(day, { key: `t${t.id}${day}`, kind: 'trip', color: tm?.color ?? '#888', label: `${tm?.name ?? 'Trip'} · ${tripPlace(t)}`, onClick: () => nav(`/travel/${t.id}`) });
      }
    }
    for (const e of events) {
      if (team && e.team_id && e.team_id !== team) continue;
      const start = iso(new Date(e.starts_at));
      const end = e.ends_at ? iso(new Date(e.ends_at)) : start;
      if (end < first || start > last) continue;
      const tm = teamOf(e.team_id);
      for (const day of daysBetween(start, end)) {
        push(day, {
          key: `e${e.id}${day}`, kind: 'event', color: tm?.color ?? '#10243e',
          label: `${e.all_day || day !== start ? '' : format(new Date(e.starts_at), 'h:mma').toLowerCase() + ' '}${e.title}`,
          title: e.cancelled ? 'Cancelled' : EVENT_TYPE_LABEL[e.event_type], onClick: () => setViewing(e),
        });
      }
    }
    if (showOff) {
      for (const t of timeOff) {
        if (t.status !== 'approved' || t.end_date < first || t.start_date > last) continue;
        const p = people.find((x) => x.id === t.person_id);
        if (team && p?.team_id !== team) continue;
        for (const day of daysBetween(t.start_date, t.end_date)) {
          push(day, { key: `o${t.id}${day}`, kind: 'off', color: '#98a2b3', label: `${personName(t.person_id)} off` });
        }
      }
    }
    return map;
  }, [days, trips, events, timeOff, team, showOff, teamOf, personName, people, nav]);

  if (!ready) return <Spinner />;

  return (
    <>
      <PageHeader title="Calendar" sub="Trips, events, and approved time off"
        actions={isTravel(me) && <button className="btn btn-primary" onClick={() => setEditing('new')}>Add event</button>} />
      <Card>
        <div className="toolbar">
          <div className="month-nav">
            <button className="btn btn-ghost btn-sm" onClick={() => setMonth(subMonths(month, 1))} aria-label="Previous month">‹</button>
            <strong>{format(month, 'MMMM yyyy')}</strong>
            <button className="btn btn-ghost btn-sm" onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month">›</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setMonth(startOfMonth(new Date()))}>Today</button>
          </div>
          <select value={team} onChange={(e) => setTeam(e.target.value)} aria-label="Team">
            <option value="">All teams</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <label className="check"><input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Time off</label>
        </div>
        <div className="cal">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div key={d} className="cal-head">{d}</div>)}
          {days.map((day) => {
            const items = itemsByDay.get(day) ?? [];
            const inMonth = day.slice(0, 7) === iso(month).slice(0, 7);
            return (
              <div key={day} className={`cal-day ${inMonth ? '' : 'out'} ${day === today ? 'today' : ''}`}>
                <div className="cal-num">{Number(day.slice(8))}</div>
                {items.slice(0, 4).map((it) => (
                  <button key={it.key} className={`cal-item cal-${it.kind}`} title={it.title ?? it.label} onClick={it.onClick}
                    style={it.kind === 'trip' ? { background: it.color } : { borderColor: it.color }} disabled={!it.onClick}>
                    {it.label}
                  </button>
                ))}
                {items.length > 4 && <div className="small muted">+{items.length - 4} more</div>}
              </div>
            );
          })}
        </div>
        <p className="small muted legend">
          <span className="cal-item cal-trip legend-swatch" style={{ background: '#1E6FD9' }}>Trip</span>
          <span className="cal-item cal-event legend-swatch">Event (outlined)</span>
          <span className="cal-item cal-off legend-swatch">Time off</span>
        </p>
      </Card>

      {viewing && (
        <Modal title={viewing.title} onClose={() => setViewing(null)}
          footer={<>{isTravel(me) && <button className="btn btn-primary" onClick={() => { setEditing(viewing); setViewing(null); }}>Edit</button>}
            <button className="btn btn-ghost" onClick={() => setViewing(null)}>Close</button></>}>
          <dl className="details">
            <dt>Type</dt><dd>{EVENT_TYPE_LABEL[viewing.event_type]}{viewing.cancelled && ' (cancelled)'}</dd>
            <dt>When</dt><dd>{viewing.all_day ? viewing.starts_at.slice(0, 10) : formatDateTime(viewing.starts_at)}{viewing.ends_at && ` – ${viewing.all_day ? viewing.ends_at.slice(0, 10) : formatDateTime(viewing.ends_at)}`}</dd>
            <dt>For</dt><dd>{viewing.team_id ? teamOf(viewing.team_id)?.name : 'Everyone'}</dd>
            {viewing.location && <><dt>Where</dt><dd>{viewing.location}</dd></>}
            {viewing.description && <><dt>Details</dt><dd className="pre">{viewing.description}</dd></>}
            {viewing.reminder_minutes != null && <><dt>Reminder</dt><dd>{viewing.reminder_minutes} minutes before · <Link to="/account">notification settings</Link></dd></>}
          </dl>
        </Modal>
      )}
      {editing && <EventModal event={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

const TITLES = ['Directors Meeting', 'Expense Reports Due', 'Level 7 Training', 'Team Day'];

function EventModal({ event, onClose }: { event?: CalEvent; onClose: () => void }) {
  const { teams, reload } = useData();
  const [f, setF] = useState({
    title: event?.title ?? '',
    event_type: event?.event_type ?? ('meeting' as EventType),
    all_day: event?.all_day ?? false,
    start: event ? (event.all_day ? event.starts_at.slice(0, 10) : toLocalInput(event.starts_at)) : '',
    end: event?.ends_at ? (event.all_day ? event.ends_at.slice(0, 10) : toLocalInput(event.ends_at)) : '',
    team_id: event?.team_id ?? '',
    location: event?.location ?? '',
    description: event?.description ?? '',
    reminder: event?.reminder_minutes?.toString() ?? '60',
  });
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const toTs = (v: string) => (f.all_day ? (v ? `${v}T12:00:00Z` : null) : fromLocalInput(v));

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const row = {
      title: f.title.trim(),
      event_type: f.event_type,
      all_day: f.all_day,
      starts_at: toTs(f.start),
      ends_at: toTs(f.end),
      team_id: f.team_id || null,
      location: f.location.trim() || null,
      description: f.description.trim() || null,
      reminder_minutes: f.reminder === '' ? null : Number(f.reminder),
      reminder_sent_at: null,
    };
    const { error } = event ? await supabase.from('events').update(row).eq('id', event.id) : await supabase.from('events').insert(row);
    setBusy(false);
    if (error) return void reportError('calendar/save_event', error, 'The event could not be saved.');
    toast('Event saved');
    await reload();
    onClose();
  }

  async function setCancelled(cancelled: boolean) {
    const { error } = await supabase.from('events').update({ cancelled }).eq('id', event!.id);
    if (error) return void reportError('calendar/cancel_event', error, 'The event could not be updated.');
    await reload();
    onClose();
  }
  async function remove() {
    const { error } = await supabase.from('events').delete().eq('id', event!.id);
    if (error) return void reportError('calendar/delete_event', error, 'The event could not be deleted.');
    await reload();
    onClose();
  }

  return (
    <Modal title={event ? 'Edit event' : 'Add event'} onClose={onClose} wide
      footer={<>
        {event && <ConfirmButton label="Delete" confirmLabel="Delete event" onConfirm={remove} />}
        {event && <button className="btn btn-ghost" onClick={() => void setCancelled(!event.cancelled)}>{event.cancelled ? 'Restore' : 'Mark cancelled'}</button>}
        <span className="spacer" />
        <button className="btn btn-ghost" onClick={onClose}>Close</button>
        <button className="btn btn-primary" form="event-form" disabled={busy}>Save</button>
      </>}>
      <form id="event-form" className="form-grid" onSubmit={save}>
        <Field label="Title" wide hint="Pick a standard name so the calendar stays consistent">
          <input required list="event-titles" value={f.title} onChange={(e) => set('title', e.target.value)} />
          <datalist id="event-titles">{TITLES.map((t) => <option key={t} value={t} />)}</datalist>
        </Field>
        <Field label="Type">
          <select value={f.event_type} onChange={(e) => set('event_type', e.target.value as EventType)}>
            {Object.entries(EVENT_TYPE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field label="Who it's for">
          <select value={f.team_id} onChange={(e) => set('team_id', e.target.value)}>
            <option value="">Everyone</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        <label className="check"><input type="checkbox" checked={f.all_day} onChange={(e) => { set('all_day', e.target.checked); set('start', ''); set('end', ''); }} /> All day</label>
        <Field label="Starts"><input required type={f.all_day ? 'date' : 'datetime-local'} value={f.start} onChange={(e) => set('start', e.target.value)} /></Field>
        <Field label="Ends (optional)"><input type={f.all_day ? 'date' : 'datetime-local'} value={f.end} min={f.start} onChange={(e) => set('end', e.target.value)} /></Field>
        <Field label="Reminder">
          <select value={f.reminder} onChange={(e) => set('reminder', e.target.value)}>
            <option value="">No reminder</option>
            <option value="15">15 minutes before</option>
            <option value="60">1 hour before</option>
            <option value="1440">1 day before</option>
            <option value="10080">1 week before</option>
          </select>
        </Field>
        <Field label="Location" wide><input value={f.location} onChange={(e) => set('location', e.target.value)} /></Field>
        <Field label="Details" wide><textarea rows={3} value={f.description} onChange={(e) => set('description', e.target.value)} /></Field>
      </form>
    </Modal>
  );
}

