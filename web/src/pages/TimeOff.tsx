import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Badge, Card, ConfirmButton, Empty, Field, PageHeader, Spinner } from '../components/ui';
import { hasRole, isAdmin, useAuth } from '../lib/auth';
import { useData } from '../lib/data';
import { formatDateTime, formatRange, overlaps, todayIso } from '../lib/dates';
import { reportError, toast } from '../lib/errors';
import { supabase } from '../lib/supabase';
import { TIME_OFF_LABEL, TimeOff, TimeOffStatus } from '../lib/types';

const TONE: Record<TimeOffStatus, 'green' | 'red' | 'amber' | 'grey'> = { approved: 'green', denied: 'red', pending: 'amber', cancelled: 'grey' };

export default function TimeOffPage() {
  const { me } = useAuth();
  const { ready, timeOff, people, trips, tripMembers, personName, reload } = useData();
  const admin = isAdmin(me);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [f, setF] = useState({ person_id: me!.id, start_date: '', end_date: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [showPast, setShowPast] = useState(false);
  const today = todayIso();

  const loadReasons = useCallback(async () => {
    const { data, error } = await supabase.from('time_off_reasons').select('*');
    if (error) {
      void reportError('time_off/reasons', error, 'Time off reasons could not be loaded.');
      return;
    }
    setReasons(Object.fromEntries((data ?? []).map((r: { time_off_id: string; reason: string }) => [r.time_off_id, r.reason])));
  }, []);
  useEffect(() => { void loadReasons(); }, [loadReasons, timeOff]);

  async function saveReason(id: string, reason: string) {
    if (reason.trim()) await supabase.from('time_off_reasons').upsert({ time_off_id: id, reason: reason.trim() });
    else await supabase.from('time_off_reasons').delete().eq('time_off_id', id);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const { data, error } = await supabase.from('time_off')
        .insert({ person_id: f.person_id, start_date: f.start_date, end_date: f.end_date || f.start_date })
        .select('id').single();
      if (error) throw error;
      await saveReason((data as { id: string }).id, f.reason);
      toast(f.person_id === me!.id ? 'Request sent' : 'Time off added');
      setF({ person_id: me!.id, start_date: '', end_date: '', reason: '' });
      await reload();
    } catch (err) {
      void reportError('time_off/request', err, 'The request could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(t: TimeOff, status: TimeOffStatus) {
    const { error } = await supabase.from('time_off').update({ status }).eq('id', t.id);
    if (error) return void reportError('time_off/status', error, 'The request could not be updated.');
    toast(`Marked ${status}`);
    await reload();
  }
  async function remove(t: TimeOff) {
    const { error } = await supabase.from('time_off').delete().eq('id', t.id);
    if (error) return void reportError('time_off/delete', error, 'The request could not be deleted.');
    await reload();
  }

  if (!ready) return <Spinner />;

  const mine = timeOff.filter((t) => t.person_id === me!.id && (showPast || t.end_date >= today)).reverse();
  const others = timeOff.filter((t) => t.person_id !== me!.id && (showPast || t.end_date >= today));
  const pending = others.filter((t) => t.status === 'pending');
  const rest = others.filter((t) => t.status !== 'pending');

  const tripClash = (t: TimeOff) => trips.filter((trip) =>
    tripMembers.some((m) => m.trip_id === trip.id && m.person_id === t.person_id) && overlaps(trip.start_date, trip.end_date, t.start_date, t.end_date));

  const Row = ({ t }: { t: TimeOff }) => {
    const clash = tripClash(t);
    const canEdit = admin || (t.person_id === me!.id && t.status === 'pending');
    return (
      <li>
        {editId === t.id ? <EditRow t={t} reason={reasons[t.id] ?? ''} onDone={async (changed) => {
          setEditId(null);
          if (changed) { await reload(); await loadReasons(); }
        }} saveReason={saveReason} /> : (
          <>
            <div>
              <strong>{personName(t.person_id)}</strong> — {formatRange(t.start_date, t.end_date)} <Badge tone={TONE[t.status]}>{TIME_OFF_LABEL[t.status]}</Badge>
              {reasons[t.id] && <div className="small">Reason: {reasons[t.id]}</div>}
              {clash.length > 0 && <div className="small warn-text">Overlaps trip: {clash.map((c) => `${c.city} (${formatRange(c.start_date, c.end_date)})`).join(', ')}</div>}
              <div className="small muted">Requested {formatDateTime(t.created_at)}{t.decided_by ? ` · ${TIME_OFF_LABEL[t.status]} by ${personName(t.decided_by)}` : ''}</div>
            </div>
            <div className="actions">
              {admin && t.status === 'pending' && <>
                <button className="btn btn-primary btn-sm" onClick={() => void setStatus(t, 'approved')}>Approve</button>
                <button className="btn btn-ghost btn-sm" onClick={() => void setStatus(t, 'denied')}>Deny</button>
              </>}
              {canEdit && <button className="btn btn-ghost btn-sm" onClick={() => setEditId(t.id)}>Edit</button>}
              {t.person_id === me!.id && (t.status === 'approved' || t.status === 'pending') &&
                <ConfirmButton label="Cancel request" confirmLabel="Cancel it" className="btn btn-danger-ghost btn-sm" onConfirm={() => setStatus(t, 'cancelled')} />}
              {admin && <ConfirmButton label="Delete" confirmLabel="Delete" className="btn btn-danger-ghost btn-sm" onConfirm={() => remove(t)} />}
            </div>
          </>
        )}
      </li>
    );
  };

  return (
    <>
      <PageHeader title="Time Off" sub="Request or correct time off. Approved time off appears on the Calendar."
        actions={<label className="check"><input type="checkbox" checked={showPast} onChange={(e) => setShowPast(e.target.checked)} /> Show past</label>} />
      <div className="grid-2">
        <Card title="Request time off">
          <form className="form-grid" onSubmit={submit}>
            {admin && (
              <Field label="Person" wide hint="As an admin you can add time off for anyone; it's saved as approved only when you approve it.">
                <select value={f.person_id} onChange={(e) => setF({ ...f, person_id: e.target.value })}>
                  {people.filter((p) => p.staff_status === 'active').map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
                </select>
              </Field>
            )}
            <Field label="Start date"><input type="date" required value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></Field>
            <Field label="End date" hint="Blank = one day"><input type="date" min={f.start_date} value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} /></Field>
            <Field label="Reason (optional — only you and admins see this)" wide><textarea rows={2} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
            <button className="btn btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Submit request'}</button>
          </form>
          <h3>My requests</h3>
          {mine.length === 0 ? <Empty>No time off requested.</Empty> : <ul className="doc-list">{mine.map((t) => <Row key={t.id} t={t} />)}</ul>}
        </Card>

        <div className="stack">
          {(admin || hasRole(me, 'team_lead')) && (
            <Card title={`Waiting for a decision (${pending.length})`} sub={admin ? undefined : 'Your team — an administrator approves or denies'}>
              {pending.length === 0 ? <Empty>Nothing waiting.</Empty> : <ul className="doc-list">{pending.map((t) => <Row key={t.id} t={t} />)}</ul>}
            </Card>
          )}
          <Card title="Everyone else" sub="Approved time off (and your team's, if you lead one)">
            {rest.length === 0 ? <Empty>None.</Empty> : <ul className="doc-list">{rest.map((t) => <Row key={t.id} t={t} />)}</ul>}
          </Card>
        </div>
      </div>
    </>
  );
}

function EditRow({ t, reason, onDone, saveReason }: {
  t: TimeOff; reason: string; onDone: (changed: boolean) => void; saveReason: (id: string, r: string) => Promise<void>;
}) {
  const [s, setS] = useState(t.start_date);
  const [e, setE] = useState(t.end_date);
  const [r, setR] = useState(reason);
  async function save(ev: FormEvent) {
    ev.preventDefault();
    const { error } = await supabase.from('time_off').update({ start_date: s, end_date: e < s ? s : e }).eq('id', t.id);
    if (error) return void reportError('time_off/edit', error, 'The request could not be updated.');
    await saveReason(t.id, r);
    onDone(true);
  }
  return (
    <form className="form-grid inline-edit" onSubmit={save}>
      <Field label="Start"><input type="date" value={s} onChange={(x) => setS(x.target.value)} /></Field>
      <Field label="End"><input type="date" value={e} min={s} onChange={(x) => setE(x.target.value)} /></Field>
      <Field label="Reason" wide><input value={r} onChange={(x) => setR(x.target.value)} /></Field>
      <div className="actions"><button className="btn btn-primary btn-sm">Save changes</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onDone(false)}>Cancel</button></div>
    </form>
  );
}
