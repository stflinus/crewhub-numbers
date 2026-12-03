import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { C } from '../../components/theme';
import { Badge, Button, Card, Choice, Empty, Loading, Muted, Row, s, Screen } from '../../components/ui';
import { isAdmin, useAuth } from '../../lib/auth';
import { useData } from '../../lib/data';
import { formatDateTime } from '../../lib/dates';
import { byUrgency, PRIORITY_TONE, STATUS_TONE, useTickets } from '../../lib/helpDesk';
import { Ticket, TICKET_CATEGORIES, TICKET_PRIORITY_LABEL, TICKET_STATUS_LABEL, TicketStatus } from '../../lib/types';

export default function HelpDeskScreen() {
  const { me } = useAuth();
  const { reload } = useData();
  const { rows, load } = useTickets();
  const admin = isAdmin(me);
  const [mode, setMode] = useState<'mine' | 'queue'>(admin ? 'queue' : 'mine');
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  if (!rows || !me) return <Loading />;
  const mine = rows.filter((t) => t.person_id === me.id);

  return (
    <View style={{ flex: 1 }}>
      <Screen onRefresh={async () => { await Promise.all([load(), reload()]); }}>
        <Text style={s.body}>Questions, problems, or concerns? Send a ticket and we will get back to you.</Text>
        {admin && <Choice value={mode} onChange={setMode} options={[{ value: 'queue', label: 'All tickets' }, { value: 'mine', label: 'My tickets' }]} />}
        {admin && mode === 'queue' ? <Queue rows={rows} /> : (
          <Card title="My tickets">
            {mine.length === 0 ? <Empty>You have not sent any tickets.</Empty>
              : mine.map((t, i) => <TicketRow key={t.id} t={t} last={i === mine.length - 1} />)}
          </Card>
        )}
        <View style={{ height: 60 }} />
      </Screen>
      <View style={{ position: 'absolute', right: 16, bottom: 16, left: 16 }}>
        <Button title="New ticket" icon="add" onPress={() => router.push('/help-desk/new')} />
      </View>
    </View>
  );
}

function TicketRow({ t, last, who }: { t: Ticket; last?: boolean; who?: string }) {
  return (
    <Row last={last} onPress={() => router.push(`/help-desk/${t.id}`)}
      title={<Text style={s.rowTitle} numberOfLines={2}>#{t.number} · {t.subject}</Text>}
      sub={<View style={{ marginTop: 4, gap: 4 }}>
        <Muted>{t.category}{who ? ` · ${who}` : ''} · {formatDateTime(t.updated_at)}</Muted>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          <Badge tone={STATUS_TONE[t.status]}>{TICKET_STATUS_LABEL[t.status]}</Badge>
          {t.priority !== 'normal' && <Badge tone={PRIORITY_TONE[t.priority]}>{TICKET_PRIORITY_LABEL[t.priority]}</Badge>}
        </View>
      </View>} />
  );
}

function Queue({ rows }: { rows: Ticket[] }) {
  const { personName } = useData();
  const [status, setStatus] = useState<'active' | TicketStatus | 'all'>('active');
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const count = (st: TicketStatus) => rows.filter((t) => t.status === st).length;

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
    <>
      <Choice value={status} onChange={setStatus} options={[
        { value: 'active', label: `Active (${count('open') + count('in_progress')})` },
        { value: 'open', label: `Open (${count('open')})` },
        { value: 'in_progress', label: `In Progress (${count('in_progress')})` },
        { value: 'closed', label: `Closed (${count('closed')})` },
        { value: 'all', label: `All (${rows.length})` },
      ]} />
      <Choice value={cat} onChange={setCat} options={[{ value: '', label: 'All categories' }, ...TICKET_CATEGORIES.map((c) => ({ value: c.name, label: c.name }))]} />
      <View style={[s.input, { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 }]}>
        <Ionicons name="search" size={18} color={C.muted} />
        <TextInput value={q} onChangeText={setQ} placeholder="Search number, subject, name…" placeholderTextColor="#98a2b3"
          style={{ flex: 1, fontSize: 16, color: C.text, paddingVertical: 4 }} autoCapitalize="none" />
        {!!q && <Pressable onPress={() => setQ('')}><Ionicons name="close-circle" size={18} color={C.muted} /></Pressable>}
      </View>
      <Card>
        {list.length === 0 ? <Empty>No tickets here.</Empty>
          : list.map((t, i) => <TicketRow key={t.id} t={t} last={i === list.length - 1} who={personName(t.person_id)} />)}
      </Card>
    </>
  );
}
