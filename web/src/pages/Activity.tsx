import { useCallback, useEffect, useState } from 'react';
import { Card, Empty, PageHeader, Spinner } from '../components/ui';
import { useData } from '../lib/data';
import { formatDateTime } from '../lib/dates';
import { reportError } from '../lib/errors';
import { supabase } from '../lib/supabase';
import { ActivityRow } from '../lib/types';

const PAGE = 200;
const MODULES = ['Account', 'People', 'Teams', 'Travel', 'Calendar', 'Time Off', 'Pay', 'Help Desk'];

export default function Activity() {
  const { people } = useData();
  const [rows, setRows] = useState<ActivityRow[] | null>(null);
  const [actor, setActor] = useState('');
  const [module, setModule] = useState('');
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [limit, setLimit] = useState(PAGE);

  const load = useCallback(async () => {
    let query = supabase.from('activity_log').select('*').order('created_at', { ascending: false }).limit(limit);
    if (actor) query = query.eq('actor_id', actor);
    if (module) query = query.eq('module', module);
    if (q) query = query.or(`event.ilike.%${q.replace(/[%,()]/g, '')}%,description.ilike.%${q.replace(/[%,()]/g, '')}%`);
    if (from) query = query.gte('created_at', new Date(`${from}T00:00:00`).toISOString());
    if (to) query = query.lte('created_at', new Date(`${to}T23:59:59`).toISOString());
    const { data, error } = await query;
    if (error) return void reportError('activity/load', error, 'Activity could not be loaded.');
    setRows(data as ActivityRow[]);
  }, [actor, module, q, from, to, limit]);
  useEffect(() => { const t = setTimeout(() => void load(), 250); return () => clearTimeout(t); }, [load]);

  function exportCsv() {
    if (!rows) return;
    const esc = (s: unknown) => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const csv = ['Name,Date and time,Event,Module,Description,Outcome',
      ...rows.map((r) => [r.actor_name, formatDateTime(r.created_at), r.event, r.module, r.description, r.outcome].map(esc).join(','))].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `activity-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  }

  return (
    <>
      <PageHeader title="Activity" sub="Who did what, newest first. Changes are recorded by the database as they happen."
        actions={<button className="btn btn-ghost" onClick={exportCsv} disabled={!rows?.length}>Export CSV</button>} />
      <Card>
        <div className="toolbar wrap">
          <select value={actor} onChange={(e) => setActor(e.target.value)} aria-label="User">
            <option value="">Everyone</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
          <select value={module} onChange={(e) => setModule(e.target.value)} aria-label="Area">
            <option value="">All areas</option>
            {MODULES.map((m) => <option key={m}>{m}</option>)}
          </select>
          <input type="search" placeholder="Search events" value={q} onChange={(e) => setQ(e.target.value)} />
          <label className="inline-label">From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="inline-label">To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          {(actor || module || q || from || to) && <button className="btn btn-ghost btn-sm" onClick={() => { setActor(''); setModule(''); setQ(''); setFrom(''); setTo(''); }}>Clear filters</button>}
        </div>
        {!rows ? <Spinner /> : rows.length === 0 ? <Empty>No activity matches.</Empty> : (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Name</th><th>Date and time</th><th>Event</th><th>Area</th><th>Description</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td>{r.actor_name ?? '—'}</td>
                      <td className="nowrap">{formatDateTime(r.created_at)}</td>
                      <td>{r.event}</td>
                      <td>{r.module}</td>
                      <td>{r.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length >= limit && <button className="btn btn-ghost" onClick={() => setLimit(limit + PAGE)}>Load more</button>}
          </>
        )}
      </Card>
    </>
  );
}
