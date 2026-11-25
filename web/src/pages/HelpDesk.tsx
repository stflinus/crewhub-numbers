import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Badge, Card, Empty, Field, PageHeader, Spinner, Tabs } from '../components/ui';
import { isAdmin, useAuth } from '../lib/auth';
import { useData } from '../lib/data';
import { formatDateTime } from '../lib/dates';
import { reportError, toast } from '../lib/errors';
import { supabase } from '../lib/supabase';
import {
  Ticket, TICKET_CATEGORIES, TICKET_PRIORITY_LABEL, TICKET_STATUS_LABEL, TicketMessage, TicketPriority, TicketStatus,
} from '../lib/types';

const STATUS_TONE: Record<TicketStatus, 'blue' | 'amber' | 'grey'> = { open: 'blue', in_progress: 'amber', closed: 'grey' };
const PRIORITY_TONE: Record<TicketPriority, 'grey' | 'blue' | 'red'> = { low: 'grey', normal: 'blue', urgent: 'red' };

export const StatusBadge = ({ s }: { s: TicketStatus }) => <Badge tone={STATUS_TONE[s]}>{TICKET_STATUS_LABEL[s]}</Badge>;
export const PriorityBadge = ({ p }: { p: TicketPriority }) => <Badge tone={PRIORITY_TONE[p]}>{TICKET_PRIORITY_LABEL[p]}</Badge>;

/** Urgent first, then newest. */
const byUrgency = (a: Ticket, b: Ticket) =>
  Number(b.priority === 'urgent') - Number(a.priority === 'urgent') || b.number - a.number;

function useTickets() {
  const [rows, setRows] = useState<Ticket[] | null>(null);
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('tickets').select('*').order('number', { ascending: false }).limit(1000);
    if (error) return void reportError('help_desk/load', error, 'Tickets could not be loaded.');
    setRows(data as Ticket[]);
  }, []);
  useEffect(() => {
    void load();
    const ch = supabase.channel('tickets-list')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tickets' }, () => void load())
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [load]);
  return { rows, load };
}

export default function HelpDesk() {
  const { me } = useAuth();
  const admin = isAdmin(me);
  const { rows, load } = useTickets();
  const [showForm, setShowForm] = useState(false);
  const [lastSubmitted, setLastSubmitted] = useState<number | null>(null);

  if (!rows) return <Spinner />;
  const mine = rows.filter((t) => t.person_id === me!.id);

  return (
    <>
      <PageHeader title="Help Desk" sub="Questions, problems, or concerns? Send a ticket and we'll get back to you."
        actions={!showForm && <button className="btn btn-primary" onClick={() => { setShowForm(true); setLastSubmitted(null); }}>New ticket</button>} />
      <div className="stack">
        {lastSubmitted && (
          <Card><p><strong>Ticket #{lastSubmitted} submitted.</strong> You'll get a notification when someone replies.</p></Card>
        )}
        {showForm && (
          <NewTicket onCancel={() => setShowForm(false)} onDone={async (n) => { setShowForm(false); setLastSubmitted(n); await load(); }} />
        )}
        {admin && <AdminQueue rows={rows} />}
        <Card title="My tickets">
          {mine.length === 0 ? <Empty>You haven't sent any tickets.</Empty> : (
            <ul className="doc-list">
              {mine.map((t) => <TicketRow key={t.id} t={t} />)}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

function TicketRow({ t, showWho }: { t: Ticket; showWho?: boolean }) {
  const { personName } = useData();
  return (
    <li>
      <div>
        <Link to={`/help-desk/${t.id}`}><strong>#{t.number} · {t.subject}</strong></Link>
        <div className="small muted">
          {t.category}{showWho ? ` · ${personName(t.person_id)}` : ''} · Sent {formatDateTime(t.created_at)} · Updated {formatDateTime(t.updated_at)}
        </div>
      </div>
      <div className="actions">
        {t.priority !== 'normal' && <PriorityBadge p={t.priority} />}
        <StatusBadge s={t.status} />
      </div>
    </li>
  );
}

function AdminQueue({ rows }: { rows: Ticket[] }) {
  const { personName } = useData();
  const [status, setStatus] = useState<'active' | TicketStatus | 'all'>('active');
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const count = (s: TicketStatus) => rows.filter((t) => t.status === s).length;

  const list = useMemo(() => rows.filter((t) => {
    if (status === 'active' && t.status === 'closed') return false;
    if (status !== 'active' && status !== 'all' && t.status !== status) return false;
    if (cat && t.category !== cat) return false;
    if (q) {
      const hay = `#${t.number} ${t.subject} ${t.description} ${t.department ?? ''} ${personName(t.person_id)}`.toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    return true;
  }).sort(byUrgency), [rows, status, cat, q, personName]);

  return (
    <Card title="All tickets" sub="Only administrators see this list">
      <div className="toolbar">
        <Tabs value={status} onChange={setStatus} options={[
          { value: 'active', label: `Active (${count('open') + count('in_progress')})` },
          { value: 'open', label: `Open (${count('open')})` },
          { value: 'in_progress', label: `In Progress (${count('in_progress')})` },
          { value: 'closed', label: `Closed (${count('closed')})` },
          { value: 'all', label: `All (${rows.length})` },
        ]} />
        <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category">
          <option value="">All categories</option>
          {TICKET_CATEGORIES.map((c) => <option key={c.name}>{c.name}</option>)}
        </select>
        <input type="search" placeholder="Search number, subject, name…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {list.length === 0 ? <Empty>No tickets here.</Empty> : (
        <ul className="doc-list">{list.map((t) => <TicketRow key={t.id} t={t} showWho />)}</ul>
      )}
    </Card>
  );
}

function NewTicket({ onCancel, onDone }: { onCancel: () => void; onDone: (n: number) => Promise<void> }) {
  const { me } = useAuth();
  const [f, setF] = useState({ category: '', priority: 'normal' as TicketPriority, subject: '', description: '', department: '' });
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.category) return toast('Please choose a category.', 'error');
    if (f.description.trim().length < 10) return toast('Please describe the issue (at least a sentence).', 'error');
    setBusy(true);
    try {
      const { data, error } = await supabase.from('tickets').insert({
        person_id: me!.id, category: f.category, priority: f.priority, subject: f.subject.trim(),
        description: f.description.trim(), department: f.department.trim() || null,
      }).select('number').single();
      if (error) throw error;
      await onDone((data as { number: number }).number);
    } catch (err) {
      void reportError('help_desk/submit', err, 'Your ticket could not be sent.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="New ticket">
      <form onSubmit={submit} className="stack">
        <div className="cat-grid">
          {TICKET_CATEGORIES.map((c) => (
            <label key={c.name} className={`cat-option ${f.category === c.name ? 'on' : ''}`}>
              <input type="radio" name="category" value={c.name} checked={f.category === c.name} onChange={() => set('category', c.name)} />
              <span><strong>{c.name}</strong><small className="muted">{c.hint}</small></span>
            </label>
          ))}
        </div>
        <div className="form-grid">
          <Field label="Subject" wide>
            <input required maxLength={150} value={f.subject} onChange={(e) => set('subject', e.target.value)} placeholder={'Short summary, e.g. "Can\'t log in to email"'} />
          </Field>
          <Field label="Priority">
            <select value={f.priority} onChange={(e) => set('priority', e.target.value as TicketPriority)}>
              {(['low', 'normal', 'urgent'] as TicketPriority[]).map((p) => <option key={p} value={p}>{TICKET_PRIORITY_LABEL[p]}</option>)}
            </select>
          </Field>
          <Field label="Department or location (optional)">
            <input maxLength={100} value={f.department} onChange={(e) => set('department', e.target.value)} />
          </Field>
          <Field label="Description" wide>
            <textarea required rows={6} maxLength={5000} value={f.description} onChange={(e) => set('description', e.target.value)}
              placeholder="Tell us what's going on. Include dates, times, or error messages if you have them." />
          </Field>
        </div>
        <div className="actions">
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Submit ticket'}</button>
          <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </Card>
  );
}

export function TicketDetail() {
  const { id = '' } = useParams();
  const { me } = useAuth();
  const { people, personName } = useData();
  const admin = isAdmin(me);
  const [t, setT] = useState<Ticket | null | undefined>(undefined);
  const [msgs, setMsgs] = useState<TicketMessage[]>([]);
  const [reply, setReply] = useState('');
  const [internal, setInternal] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.from('tickets').select('*').eq('id', id).maybeSingle(),
      supabase.from('ticket_messages').select('*').eq('ticket_id', id).order('created_at'),
    ]);
    if (a.error || b.error) return void reportError('help_desk/detail', a.error ?? b.error, 'The ticket could not be loaded.');
    setT((a.data as Ticket | null) ?? null);
    setMsgs(b.data as TicketMessage[]);
  }, [id]);

  useEffect(() => {
    void load();
    const ch = supabase.channel(`ticket-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ticket_messages', filter: `ticket_id=eq.${id}` }, () => void load())
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'tickets', filter: `id=eq.${id}` }, () => void load())
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [id, load]);

  async function update(change: Partial<Ticket>) {
    const { error } = await supabase.from('tickets').update(change).eq('id', id);
    if (error) return void reportError('help_desk/update', error, 'The ticket could not be updated.');
    toast('Saved');
    await load();
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!reply.trim()) return;
    setBusy(true);
    const { error } = await supabase.from('ticket_messages').insert({ ticket_id: id, body: reply.trim(), internal: admin && internal });
    setBusy(false);
    if (error) return void reportError('help_desk/reply', error, 'Your message could not be sent.');
    setReply('');
    setInternal(false);
    await load();
  }

  if (t === undefined) return <Spinner />;
  if (t === null) return <Card><Empty>This ticket doesn't exist or you don't have access to it. <Link to="/help-desk">Back to Help Desk</Link></Empty></Card>;

  const admins = people.filter((p) => p.role === 'admin' && p.staff_status === 'active');
  const canReply = admin || t.status !== 'closed';

  return (
    <>
      <Link to="/help-desk" className="small">← Help Desk</Link>
      <PageHeader title={`#${t.number} · ${t.subject}`} sub={`${t.category} · Sent ${formatDateTime(t.created_at)}`}
        actions={<><PriorityBadge p={t.priority} /><StatusBadge s={t.status} /></>} />
      <div className="grid-2">
        <div className="stack">
          <Card title="Description">
            <p className="pre-wrap">{t.description}</p>
          </Card>
          <Card title="Conversation">
            {msgs.length === 0 ? <Empty>No replies yet.</Empty> : (
              <ul className="ticket-thread">
                {msgs.map((m) => (
                  <li key={m.id} className={m.is_system ? 'sys' : m.internal ? 'internal' : m.author_id === t.person_id ? 'theirs' : 'staff'}>
                    <div className="small muted">
                      {m.is_system ? 'Update' : personName(m.author_id)}{m.internal && !m.is_system ? ' · Internal note' : ''} · {formatDateTime(m.created_at)}
                    </div>
                    <div className="pre-wrap">{m.body}</div>
                  </li>
                ))}
              </ul>
            )}
            {canReply ? (
              <form onSubmit={send} className="stack" style={{ marginTop: 12 }}>
                <textarea rows={3} maxLength={5000} value={reply} onChange={(e) => setReply(e.target.value)}
                  placeholder={admin && internal ? 'Internal note (only administrators see this)' : 'Write a reply'} />
                <div className="actions">
                  <button className="btn btn-primary" disabled={busy || !reply.trim()}>{busy ? 'Sending…' : admin && internal ? 'Add note' : 'Send reply'}</button>
                  {admin && <label className="check"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal note</label>}
                </div>
              </form>
            ) : <p className="muted small" style={{ marginTop: 12 }}>This ticket is closed. Send a new ticket if you need more help.</p>}
          </Card>
        </div>
        <Card title="Details">
          <dl className="kv">
            <dt>From</dt>
            <dd>{personName(t.person_id)}{admin && <><br /><a href={`mailto:${people.find((p) => p.id === t.person_id)?.email ?? ''}?subject=${encodeURIComponent(`Re: Ticket #${t.number} – ${t.subject}`)}`} className="small">{people.find((p) => p.id === t.person_id)?.email}</a></>}</dd>
            {t.department && <><dt>Department / location</dt><dd>{t.department}</dd></>}
            <dt>Last updated</dt><dd>{formatDateTime(t.updated_at)}</dd>
            {t.closed_at && <><dt>Closed</dt><dd>{formatDateTime(t.closed_at)}</dd></>}
          </dl>
          {admin && (
            <div className="stack" style={{ marginTop: 12 }}>
              <Field label="Status">
                <select value={t.status} onChange={(e) => void update({ status: e.target.value as TicketStatus })}>
                  {(Object.keys(TICKET_STATUS_LABEL) as TicketStatus[]).map((s) => <option key={s} value={s}>{TICKET_STATUS_LABEL[s]}</option>)}
                </select>
              </Field>
              <Field label="Priority">
                <select value={t.priority} onChange={(e) => void update({ priority: e.target.value as TicketPriority })}>
                  {(Object.keys(TICKET_PRIORITY_LABEL) as TicketPriority[]).map((p) => <option key={p} value={p}>{TICKET_PRIORITY_LABEL[p]}</option>)}
                </select>
              </Field>
              <Field label="Assigned to">
                <select value={t.assigned_to ?? ''} onChange={(e) => void update({ assigned_to: e.target.value || null })}>
                  <option value="">Nobody</option>
                  {admins.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
                </select>
              </Field>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
