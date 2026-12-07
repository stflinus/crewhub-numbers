import { useCallback, useEffect, useState } from 'react';
import { Alert, Switch, Text, View } from 'react-native';
import { C } from '../components/theme';
import { Badge, Button, Card, DateField, Empty, Field, Loading, Muted, s, Screen } from '../components/ui';
import { hasRole, isAdmin, useAuth } from '../lib/auth';
import { useData } from '../lib/data';
import { formatDateTime, formatRange, overlaps, todayIso } from '../lib/dates';
import { reportError, toast } from '../lib/errors';
import { supabase } from '../lib/supabase';
import { TIME_OFF_LABEL, TimeOff, TimeOffStatus } from '../lib/types';

const TONE: Record<TimeOffStatus, 'green' | 'red' | 'amber' | 'grey'> = { approved: 'green', denied: 'red', pending: 'amber', cancelled: 'grey' };

export default function TimeOffScreen() {
  const { me } = useAuth();
  const { ready, timeOff, trips, tripMembers, personName, reload } = useData();
  const admin = isAdmin(me);
  const today = todayIso();
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [f, setF] = useState({ start: '', end: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const [showPast, setShowPast] = useState(false);

  const loadReasons = useCallback(async () => {
    const { data, error } = await supabase.from('time_off_reasons').select('*');
    if (error) {
      void reportError('time_off/reasons', error, 'Time off reasons could not be loaded.', '/time-off');
      return;
    }
    setReasons(Object.fromEntries((data ?? []).map((r: { time_off_id: string; reason: string }) => [r.time_off_id, r.reason])));
  }, []);
  useEffect(() => {
    let cancelled = false;
    void supabase.from('time_off_reasons').select('*').then(({ data, error }) => {
      if (cancelled) return;
      if (error) {
        void reportError('time_off/reasons', error, 'Time off reasons could not be loaded.', '/time-off');
        return;
      }
      setReasons(Object.fromEntries((data ?? []).map((r: { time_off_id: string; reason: string }) => [r.time_off_id, r.reason])));
    });
    return () => { cancelled = true; };
  }, [timeOff]);

  async function submit() {
    if (!me || !f.start) return;
    const end = f.end && f.end >= f.start ? f.end : f.start;
    setBusy(true);
    try {
      const { data, error } = await supabase.from('time_off').insert({ person_id: me.id, start_date: f.start, end_date: end }).select('id').single();
      if (error) throw error;
      if (f.reason.trim()) await supabase.from('time_off_reasons').upsert({ time_off_id: (data as { id: string }).id, reason: f.reason.trim() });
      toast(admin ? 'Time off added' : 'Request sent');
      setF({ start: '', end: '', reason: '' });
      await reload();
    } catch (err) {
      void reportError('time_off/request', err, 'The request could not be saved.', '/time-off');
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(t: TimeOff, status: TimeOffStatus) {
    const { error } = await supabase.from('time_off').update({ status }).eq('id', t.id);
    if (error) return void reportError('time_off/status', error, 'The request could not be updated.', '/time-off');
    toast(`Marked ${TIME_OFF_LABEL[status].toLowerCase()}`);
    await reload();
  }
  function cancel(t: TimeOff) {
    Alert.alert('Cancel this time off?', formatRange(t.start_date, t.end_date), [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Cancel it', style: 'destructive', onPress: async () => {
          const { error } = t.status === 'pending'
            ? await supabase.from('time_off').delete().eq('id', t.id)
            : await supabase.from('time_off').update({ status: 'cancelled' }).eq('id', t.id);
          if (error) return void reportError('time_off/cancel', error, 'The request could not be canceled.', '/time-off');
          await reload();
        },
      },
    ]);
  }

  if (!ready || !me) return <Loading />;
  const clash = (t: TimeOff) => trips.filter((trip) =>
    tripMembers.some((m) => m.trip_id === trip.id && m.person_id === t.person_id) && overlaps(trip.start_date, trip.end_date, t.start_date, t.end_date));
  const mine = timeOff.filter((t) => t.person_id === me.id && (showPast || t.end_date >= today)).reverse();
  const others = timeOff.filter((t) => t.person_id !== me.id && (showPast || t.end_date >= today));
  const pending = others.filter((t) => t.status === 'pending');
  const rest = others.filter((t) => t.status !== 'pending' && (admin || t.status !== 'approved' || hasRole(me, 'team_lead')));
  const myClash = f.start ? trips.filter((trip) => tripMembers.some((m) => m.trip_id === trip.id && m.person_id === me.id)
    && overlaps(trip.start_date, trip.end_date, f.start, f.end || f.start)) : [];

  const Item = ({ t, mineRow }: { t: TimeOff; mineRow?: boolean }) => {
    const c = clash(t);
    return (
      <View style={{ paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line, gap: 4 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <Text style={[s.rowTitle, { flex: 1 }]}>{mineRow ? formatRange(t.start_date, t.end_date) : personName(t.person_id)}</Text>
          <Badge tone={TONE[t.status]}>{TIME_OFF_LABEL[t.status]}</Badge>
        </View>
        {!mineRow && <Muted>{formatRange(t.start_date, t.end_date)}</Muted>}
        {reasons[t.id] ? <Muted>Reason: {reasons[t.id]}</Muted> : null}
        {c.length > 0 && <Text style={{ color: C.amber, fontSize: 13 }}>Overlaps trip: {c.map((x) => x.city).join(', ')}</Text>}
        {t.decided_at && <Muted>Decided {formatDateTime(t.decided_at)}</Muted>}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
          {admin && t.status === 'pending' && <Button small kind="success" title="Approve" onPress={() => void setStatus(t, 'approved')} />}
          {admin && t.status === 'pending' && <Button small kind="danger" title="Deny" onPress={() => void setStatus(t, 'denied')} />}
          {mineRow && (t.status === 'pending' || t.status === 'approved') && t.end_date >= today &&
            <Button small kind="ghost" title="Cancel" onPress={() => cancel(t)} />}
        </View>
      </View>
    );
  };

  return (
    <Screen onRefresh={async () => { await Promise.all([reload(), loadReasons()]); }}>
      <Card title="Request time off">
        <DateField label="First day off" value={f.start} minimum={admin ? undefined : today} onChange={(v) => setF((x) => ({ ...x, start: v, end: x.end && x.end >= v ? x.end : v }))} />
        <DateField label="Last day off" value={f.end || f.start} minimum={f.start || today} onChange={(v) => setF((x) => ({ ...x, end: v }))} />
        <Field label="Reason (optional — only you and administrators see it)" value={f.reason} onChangeText={(v) => setF((x) => ({ ...x, reason: v }))} multiline />
        {myClash.length > 0 && <Text style={{ color: C.amber, marginBottom: 10 }}>Heads up: you are on a trip then ({myClash.map((x) => x.city).join(', ')}).</Text>}
        <Button title={admin ? 'Add time off' : 'Send request'} onPress={() => void submit()} busy={busy} disabled={!f.start} />
      </Card>

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
        <Text style={s.body}>Show past</Text>
        <Switch value={showPast} onValueChange={setShowPast} />
      </View>

      {admin && (
        <Card title={`Waiting for approval (${pending.length})`}>
          {pending.length === 0 ? <Empty>Nothing to review.</Empty> : pending.map((t) => <Item key={t.id} t={t} />)}
        </Card>
      )}

      <Card title="My requests">
        {mine.length === 0 ? <Empty>No time off requests.</Empty> : mine.map((t) => <Item key={t.id} t={t} mineRow />)}
      </Card>

      {(admin || hasRole(me, 'team_lead')) && (
        <Card title={admin ? 'Everyone else' : 'Your team'}>
          {(admin ? rest : others).length === 0 ? <Empty>Nothing here.</Empty> : (admin ? rest : others).map((t) => <Item key={t.id} t={t} />)}
        </Card>
      )}
    </Screen>
  );
}
