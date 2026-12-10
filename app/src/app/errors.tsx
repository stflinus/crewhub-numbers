import { Redirect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Text } from 'react-native';
import { Badge, Button, Card, Empty, Loading, Muted, s, Screen } from '../components/ui';
import { isAdmin, useAuth } from '../lib/auth';
import { useData } from '../lib/data';
import { formatDateTime } from '../lib/dates';
import { reportError, toast } from '../lib/errors';
import { supabase } from '../lib/supabase';
import { ErrorRow } from '../lib/types';

export default function ErrorsScreen() {
  const { me } = useAuth();
  const { personName } = useData();
  const [rows, setRows] = useState<ErrorRow[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('error_log').select('*').order('created_at', { ascending: false }).limit(500);
    if (error) return void reportError('errors/load', error, 'Errors could not be loaded.');
    setRows(data as ErrorRow[]);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void supabase.from('error_log').select('*').order('created_at', { ascending: false }).limit(500).then(({ data, error }) => {
      if (cancelled) return;
      if (error) return void reportError('errors/load', error, 'Errors could not be loaded.');
      setRows(data as ErrorRow[]);
    });
    return () => { cancelled = true; };
  }, []);

  if (!isAdmin(me)) return <Redirect href="/" />;

  async function resolve(ids: string[]) {
    if (!me) return;
    const { error } = await supabase.from('error_log')
      .update({ status: 'resolved', resolved_at: new Date().toISOString(), resolved_by: me.id }).in('id', ids);
    if (error) return void reportError('errors/resolve', error, 'Could not mark resolved.');
    toast('Marked resolved');
    await load();
  }

  if (!rows) return <Loading />;
  const openRows = rows.filter((row) => row.status === 'open');
  const today = new Date().toDateString();
  const todayCount = rows.filter((row) => new Date(row.created_at).toDateString() === today).length;

  return (
    <Screen onRefresh={load}>
      <Text style={s.h1}>Errors</Text>
      <Muted>Problems people ran into. Resolved errors are kept for 14 days.</Muted>
      <Muted>{openRows.length} open · {todayCount} today</Muted>
      {openRows.length > 1 && <Button title="Resolve all" kind="ghost" onPress={() => void resolve(openRows.map((row) => row.id))} />}
      <Card title="Open">
        {openRows.length === 0 ? <Empty>No unresolved errors.</Empty> : openRows.map((row) => (
          <ErrorItem key={row.id} row={row} open={openId === row.id} personName={personName} onToggle={() => setOpenId(openId === row.id ? null : row.id)} onResolve={() => void resolve([row.id])} />
        ))}
      </Card>
      <Card title="History">
        {rows.length === openRows.length ? <Empty>Nothing resolved recently.</Empty> : rows.filter((row) => row.status === 'resolved').map((row) => (
          <ErrorItem key={row.id} row={row} open={openId === row.id} personName={personName} onToggle={() => setOpenId(openId === row.id ? null : row.id)} />
        ))}
      </Card>
    </Screen>
  );
}

function ErrorItem({
  row, open, personName, onToggle, onResolve,
}: {
  row: ErrorRow;
  open: boolean;
  personName: (id: string | null | undefined) => string;
  onToggle: () => void;
  onResolve?: () => void;
}) {
  return (
    <Card>
      <Text style={s.rowTitle}>{row.code} · {row.area}</Text>
      <Muted>{formatDateTime(row.created_at)}</Muted>
      <Badge tone={row.status === 'open' ? 'red' : 'grey'}>{row.status}</Badge>
      {(row.occurrence_count ?? 1) > 1 ? <Muted>{row.occurrence_count} times</Muted> : null}
      <Text style={s.body}>{row.message}</Text>
      <Button title={open ? 'Hide details' : 'Details'} kind="ghost" small onPress={onToggle} />
      {open && (
        <Muted>
          {`User: ${personName(row.person_id)}\nPage: ${row.url ?? ''}\nBrowser: ${row.user_agent ?? ''}${row.details ? `\n${JSON.stringify(row.details, null, 2)}` : ''}`}
        </Muted>
      )}
      {onResolve && <Button title="Mark resolved" kind="ghost" small onPress={onResolve} />}
    </Card>
  );
}
