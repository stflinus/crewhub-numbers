import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Card, Empty, PageHeader, Spinner } from '../components/ui';
import { useData } from '../lib/data';
import { formatDateTime } from '../lib/dates';
import { reportError } from '../lib/errors';
import { supabase } from '../lib/supabase';
import { AppNotification } from '../lib/types';

export default function Notifications() {
  const { reload } = useData();
  const [rows, setRows] = useState<AppNotification[] | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(200);
    if (error) return void reportError('notifications/load', error, 'Notifications could not be loaded.');
    setRows(data as AppNotification[]);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function markRead(ids: string[]) {
    if (!ids.length) return;
    await supabase.from('notifications').update({ read_at: new Date().toISOString() }).in('id', ids);
    await Promise.all([load(), reload()]);
  }
  async function clearRead() {
    await supabase.from('notifications').delete().not('read_at', 'is', null);
    await load();
  }

  if (!rows) return <Spinner />;
  const unread = rows.filter((r) => !r.read_at);

  return (
    <>
      <PageHeader title="Notifications" actions={<>
        {unread.length > 0 && <button className="btn btn-ghost" onClick={() => void markRead(unread.map((r) => r.id))}>Mark all read</button>}
        {rows.length > unread.length && <button className="btn btn-ghost" onClick={() => void clearRead()}>Clear read</button>}
        <Link className="btn btn-ghost" to="/account">Notification settings</Link>
      </>} />
      <Card>
        {rows.length === 0 ? <Empty>You're all caught up.</Empty> : (
          <ul className="doc-list">
            {rows.map((n) => (
              <li key={n.id} className={n.read_at ? 'read' : 'unread'}>
                <div>
                  {n.link ? <Link to={n.link} onClick={() => void markRead([n.id])}><strong>{n.title}</strong></Link> : <strong>{n.title}</strong>}
                  {n.body && <div className="small">{n.body}</div>}
                  <div className="small muted">{formatDateTime(n.created_at)}</div>
                </div>
                {!n.read_at && <button className="btn btn-ghost btn-sm" onClick={() => void markRead([n.id])}>Mark read</button>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
