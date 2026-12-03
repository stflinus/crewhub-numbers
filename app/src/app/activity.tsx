import { Redirect } from 'expo-router';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { useCallback, useEffect, useState } from 'react';
import { Platform, Text } from 'react-native';
import { Button, Card, Choice, DateField, Empty, Field, Loading, Muted, s, Screen } from '../components/ui';
import { isAdmin, useAuth } from '../lib/auth';
import { useData } from '../lib/data';
import { formatDateTime } from '../lib/dates';
import { reportError } from '../lib/errors';
import { supabase } from '../lib/supabase';
import { ActivityRow } from '../lib/types';

const PAGE = 200;
const MODULES = ['Account', 'People', 'Teams', 'Travel', 'Calendar', 'Time Off', 'Pay', 'Help Desk'];

export default function ActivityScreen() {
  const { me } = useAuth();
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

  useEffect(() => {
    const timer = setTimeout(() => void load(), 250);
    return () => clearTimeout(timer);
  }, [load]);

  if (!isAdmin(me)) return <Redirect href="/" />;

  async function exportCsv() {
    if (!rows) return;
    const esc = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const csv = ['Name,Date and time,Event,Module,Description,Outcome',
      ...rows.map((row) => [row.actor_name, formatDateTime(row.created_at), row.event, row.module, row.description, row.outcome].map(esc).join(','))].join('\n');
    if (Platform.OS === 'web') {
      const blob = new Blob([csv], { type: 'text/csv' });
      window.open(URL.createObjectURL(blob), '_blank');
      return;
    }
    const dir = new Directory(Paths.cache, 'activity');
    if (dir.exists) dir.delete();
    dir.create();
    const file = new File(dir, `activity-${new Date().toISOString().slice(0, 10)}.csv`);
    file.create();
    await file.write(csv);
    await Sharing.shareAsync(file.uri, { mimeType: 'text/csv', dialogTitle: 'Activity' });
  }

  return (
    <Screen onRefresh={load}>
      <Text style={s.h1}>Activity</Text>
      <Muted>Who did what, newest first. Changes are recorded by the database as they happen.</Muted>
      <Card>
        <Choice label="User" value={actor} options={[{ value: '', label: 'Everyone' }, ...people.map((person) => ({ value: person.id, label: person.full_name }))]} onChange={setActor} />
        <Choice label="Area" value={module} options={[{ value: '', label: 'All areas' }, ...MODULES.map((name) => ({ value: name, label: name }))]} onChange={setModule} />
        <Field label="Search" value={q} onChangeText={setQ} placeholder="Search events" autoCapitalize="none" />
        <DateField label="From" value={from} onChange={setFrom} />
        <DateField label="To" value={to} onChange={setTo} />
        {(actor || module || q || from || to) && <Button title="Clear filters" kind="ghost" small onPress={() => { setActor(''); setModule(''); setQ(''); setFrom(''); setTo(''); }} />}
        <Button title="Export CSV" kind="ghost" disabled={!rows?.length} onPress={() => void exportCsv()} />
        {!rows ? <Loading /> : rows.length === 0 ? <Empty>No activity matches.</Empty> : rows.map((row) => (
          <Card key={row.id}>
            <Text style={s.rowTitle}>{row.actor_name ?? '—'}</Text>
            <Muted>{formatDateTime(row.created_at)} · {row.module}</Muted>
            <Text style={s.body}>{row.event}</Text>
            {row.description ? <Muted>{row.description}</Muted> : null}
          </Card>
        ))}
        {rows && rows.length >= limit && <Button title="Show more" kind="ghost" onPress={() => setLimit((value) => value + PAGE)} />}
      </Card>
    </Screen>
  );
}
