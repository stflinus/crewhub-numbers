import { subDays } from 'date-fns';
import { useCallback, useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { Card, Empty, Field, Loading, Muted, Row, s, Screen } from '../components/ui';
import { isAdmin, useAuth } from '../lib/auth';
import { PAY_RECENT_DAYS } from '../lib/config';
import { useData } from '../lib/data';
import { formatDate, formatDateTime } from '../lib/dates';
import { reportError } from '../lib/errors';
import { openFile } from '../lib/files';
import { supabase } from '../lib/supabase';
import { PayDocument } from '../lib/types';

export default function Pay() {
  const { me } = useAuth();
  const { personName, teamOf, teams } = useData();
  const admin = isAdmin(me);
  const [docs, setDocs] = useState<PayDocument[] | null>(null);
  const [showOlder, setShowOlder] = useState(false);
  const [q, setQ] = useState('');

  const load = useCallback(async () => {
    let query = supabase.from('pay_documents').select('*').order('uploaded_at', { ascending: false }).limit(2000);
    if (!showOlder) query = query.gte('uploaded_at', subDays(new Date(), PAY_RECENT_DAYS).toISOString());
    const { data, error } = await query;
    if (error) return void reportError('pay/load', error, 'Pay documents could not be loaded.', '/pay');
    setDocs(data as PayDocument[]);
  }, [showOlder]);
  useEffect(() => {
    let cancelled = false;
    let query = supabase.from('pay_documents').select('*').order('uploaded_at', { ascending: false }).limit(2000);
    if (!showOlder) query = query.gte('uploaded_at', subDays(new Date(), PAY_RECENT_DAYS).toISOString());
    void query.then(({ data, error }) => {
      if (cancelled) return;
      if (error) return void reportError('pay/load', error, 'Pay documents could not be loaded.', '/pay');
      setDocs(data as PayDocument[]);
    });
    return () => { cancelled = true; };
  }, [showOlder]);

  async function open(doc: PayDocument) {
    const ok = await openFile('pay-docs', doc.storage_path, doc.file_name, `pay/view_${doc.kind}`);
    if (ok) void supabase.rpc('log_client_activity', { p_event: 'Pay document opened', p_description: doc.file_name });
  }

  if (!docs || !me) return <Loading />;
  const mine = docs.filter((d) => d.kind === 'paystub' && d.person_id === me.id);
  const deals = docs.filter((d) => d.kind === 'deals_paid');
  const leads = teams.some((t) => t.lead_id === me.id);
  const matches = (d: PayDocument) => !q || `${personName(d.person_id)} ${teamOf(d.team_id)?.name ?? ''} ${d.file_name} ${d.title ?? ''}`.toLowerCase().includes(q.toLowerCase());
  const allStubs = docs.filter((d) => d.kind === 'paystub' && matches(d));
  const sub = (d: PayDocument) => [d.title, d.file_name, `Uploaded ${formatDateTime(d.uploaded_at)}`].filter(Boolean).join(' · ');

  return (
    <Screen onRefresh={load}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Muted>{showOlder ? 'Showing everything' : `Last ${PAY_RECENT_DAYS} days`}</Muted>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={s.body}>Show older</Text>
          <Switch value={showOlder} onValueChange={setShowOlder} />
        </View>
      </View>

      <Card title="My paystubs">
        {mine.length === 0 ? <Empty>No paystubs available.</Empty> : mine.map((d, i) => (
          <Row key={d.id} last={i === mine.length - 1} icon="document-text-outline" onPress={() => void open(d)}
            title={d.pay_period ? `Pay period ${formatDate(d.pay_period)}` : d.file_name} sub={sub(d)} />
        ))}
      </Card>

      {(admin || leads || deals.length > 0) && (
        <Card title="Deals Paid" sub={admin ? 'All teams' : 'For the team you lead'}>
          {deals.filter(matches).length === 0 ? <Empty>No Deals Paid sheets.</Empty> : deals.filter(matches).map((d, i, arr) => (
            <Row key={d.id} last={i === arr.length - 1} icon="document-text-outline" onPress={() => void open(d)}
              title={teamOf(d.team_id)?.name ?? 'Team'} sub={sub(d)} />
          ))}
        </Card>
      )}

      {admin && (
        <Card title={`All paystubs (${allStubs.length})`} sub="Upload new paystubs on the website">
          <Field label="Search" value={q} onChangeText={setQ} placeholder="Name or file" autoCapitalize="none" />
          {allStubs.length === 0 ? <Empty>No paystubs.</Empty> : allStubs.slice(0, 300).map((d, i, arr) => (
            <Row key={d.id} last={i === arr.length - 1} icon="document-text-outline" onPress={() => void open(d)}
              title={personName(d.person_id)} sub={`${d.pay_period ? `Pay period ${formatDate(d.pay_period)} · ` : ''}${d.file_name}`} />
          ))}
        </Card>
      )}
    </Screen>
  );
}
