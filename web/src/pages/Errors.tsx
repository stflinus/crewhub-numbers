import { useCallback, useEffect, useState } from 'react';
import { Badge, Card, Empty, PageHeader, Spinner } from '../components/ui';
import { useAuth } from '../lib/auth';
import { useData } from '../lib/data';
import { formatDateTime } from '../lib/dates';
import { reportError, toast } from '../lib/errors';
import { supabase } from '../lib/supabase';
import { ErrorRow } from '../lib/types';

export default function Errors() {
  const { me } = useAuth();
  const { personName } = useData();
  const [rows, setRows] = useState<ErrorRow[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('error_log').select('*').order('created_at', { ascending: false }).limit(500);
    if (error) return void reportError('errors/load', error, 'Errors could not be loaded.');
    setRows(data as ErrorRow[]);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function resolve(ids: string[]) {
    const { error } = await supabase.from('error_log')
      .update({ status: 'resolved', resolved_at: new Date().toISOString(), resolved_by: me!.id }).in('id', ids);
    if (error) return void reportError('errors/resolve', error, 'Could not mark resolved.');
    await load();
  }

  if (!rows) return <Spinner />;
  const openRows = rows.filter((r) => r.status === 'open');
  const today = new Date().toDateString();
  const todayCount = rows.filter((r) => new Date(r.created_at).toDateString() === today).length;
  const users = new Set(openRows.map((r) => r.person_id).filter(Boolean)).size;

  function copyLog() {
    const text = rows!.map((r) => [
      `${r.code} · ${formatDateTime(r.created_at)} · ${r.area} · ${r.status}`,
      `  ${r.message}`,
      `  user: ${personName(r.person_id)} · page: ${r.url ?? ''}`,
      `  browser: ${r.user_agent ?? ''}`,
      r.details ? `  details: ${JSON.stringify(r.details)}` : '',
    ].filter(Boolean).join('\n')).join('\n\n');
    void navigator.clipboard.writeText(text).then(() => toast('Diagnostic log copied'));
  }

  const Item = ({ r }: { r: ErrorRow }) => (
    <li className="error-item">
      <div>
        <button className="link" onClick={() => setOpen(open === r.id ? null : r.id)}>
          <strong>{r.code}</strong> · {formatDateTime(r.created_at)} · {r.area}
        </button>{' '}
        <Badge tone={r.status === 'open' ? 'red' : 'grey'}>{r.status}</Badge>
        {(r.occurrence_count ?? 1) > 1 ? <span className="small"> · {r.occurrence_count} times</span> : null}
        <div className="small">{r.message}</div>
        {open === r.id && (
          <pre className="diag">{`User: ${personName(r.person_id)}\nPage: ${r.url ?? ''}\nBrowser: ${r.user_agent ?? ''}${r.details ? `\n${JSON.stringify(r.details, null, 2)}` : ''}`}</pre>
        )}
      </div>
      {r.status === 'open' && <button className="btn btn-ghost btn-sm" onClick={() => void resolve([r.id])}>Mark resolved</button>}
    </li>
  );

  return (
    <>
      <PageHeader title="Errors" sub="Problems people ran into. Resolved errors are kept for 14 days."
        actions={<>
          {openRows.length > 1 && <button className="btn btn-ghost" onClick={() => void resolve(openRows.map((r) => r.id))}>Resolve all</button>}
          <button className="btn btn-ghost" onClick={copyLog} disabled={!rows.length}>Copy diagnostic log</button>
        </>} />
      <div className="stat-row">
        <div className={`stat ${openRows.length ? 'warn' : ''}`}><strong>{openRows.length}</strong> open</div>
        <div className="stat"><strong>{todayCount}</strong> today</div>
        <div className="stat"><strong>{users}</strong> affected users</div>
      </div>
      <div className="stack">
        <Card title="Open">{openRows.length === 0 ? <Empty>No unresolved errors.</Empty> : <ul className="doc-list">{openRows.map((r) => <Item key={r.id} r={r} />)}</ul>}</Card>
        <Card title="History">{rows.length === openRows.length ? <Empty>Nothing resolved recently.</Empty>
          : <ul className="doc-list">{rows.filter((r) => r.status === 'resolved').map((r) => <Item key={r.id} r={r} />)}</ul>}</Card>
      </div>
    </>
  );
}
