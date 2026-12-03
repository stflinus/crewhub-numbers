import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { KeyboardAvoidingView, Linking, Platform, Pressable, Switch, Text, View } from 'react-native';
import { C } from '../../components/theme';
import { Badge, Button, Card, Choice, Empty, Field, Loading, Muted, s, Screen } from '../../components/ui';
import { isAdmin, useAuth } from '../../lib/auth';
import { useData } from '../../lib/data';
import { formatDateTime } from '../../lib/dates';
import { reportError, toast } from '../../lib/errors';
import { PRIORITY_TONE, STATUS_TONE } from '../../lib/helpDesk';
import { supabase } from '../../lib/supabase';
import { Ticket, TICKET_PRIORITY_LABEL, TICKET_STATUS_LABEL, TicketMessage, TicketPriority, TicketStatus } from '../../lib/types';

export default function TicketScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useAuth();
  const { people, personName, reload } = useData();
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
    if (a.error || b.error) return void reportError('help_desk/detail', a.error ?? b.error, 'The ticket could not be loaded.', `/help-desk/${id}`);
    setT((a.data as Ticket | null) ?? null);
    setMsgs(b.data as TicketMessage[]);
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      supabase.from('tickets').select('*').eq('id', id).maybeSingle(),
      supabase.from('ticket_messages').select('*').eq('ticket_id', id).order('created_at'),
    ]).then(([a, b]) => {
      if (cancelled) return;
      if (a.error || b.error) return void reportError('help_desk/detail', a.error ?? b.error, 'The ticket could not be loaded.', `/help-desk/${id}`);
      setT((a.data as Ticket | null) ?? null);
      setMsgs(b.data as TicketMessage[]);
    });
    const ch = supabase.channel(`ticket-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ticket_messages', filter: `ticket_id=eq.${id}` }, () => void load())
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'tickets', filter: `id=eq.${id}` }, () => void load())
      .subscribe();
    return () => { cancelled = true; void supabase.removeChannel(ch); };
  }, [id, load]);

  // Opening a ticket marks its notifications as read.
  useEffect(() => {
    void supabase.from('notifications').update({ read_at: new Date().toISOString() })
      .is('read_at', null).eq('link', `/help-desk/${id}`).then(() => reload());
  }, [id, reload]);

  async function update(change: Partial<Ticket>) {
    const { error } = await supabase.from('tickets').update(change).eq('id', id);
    if (error) return void reportError('help_desk/update', error, 'The ticket could not be updated.', `/help-desk/${id}`);
    toast('Saved');
    await load();
  }

  async function send() {
    if (!reply.trim()) return;
    setBusy(true);
    const { error } = await supabase.from('ticket_messages').insert({ ticket_id: id, body: reply.trim(), internal: admin && internal });
    setBusy(false);
    if (error) return void reportError('help_desk/reply', error, 'Your message could not be sent.', `/help-desk/${id}`);
    setReply('');
    setInternal(false);
    await load();
  }

  if (t === undefined) return <Loading />;
  if (t === null) return <Screen><Card><Empty>This ticket does not exist, or you do not have access to it.</Empty></Card></Screen>;

  const from = people.find((p) => p.id === t.person_id);
  const admins = people.filter((p) => p.role === 'admin' && p.staff_status === 'active');
  const canReply = admin || t.status !== 'closed';

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <Stack.Screen options={{ title: `Ticket #${t.number}` }} />
      <Screen onRefresh={load}>
        <View style={{ gap: 6 }}>
          <Text style={[s.h1, { fontSize: 21 }]}>{t.subject}</Text>
          <Muted>{t.category} · Sent {formatDateTime(t.created_at)}{admin ? ` by ${personName(t.person_id)}` : ''}</Muted>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <Badge tone={STATUS_TONE[t.status]}>{TICKET_STATUS_LABEL[t.status]}</Badge>
            <Badge tone={PRIORITY_TONE[t.priority]}>{TICKET_PRIORITY_LABEL[t.priority]}</Badge>
          </View>
        </View>

        <Card title="Description">
          <Text style={s.body} selectable>{t.description}</Text>
          {t.department ? <Muted style={{ marginTop: 8 }}>Department / location: {t.department}</Muted> : null}
          {admin && from ? (
            <Pressable onPress={() => void Linking.openURL(`mailto:${from.email}?subject=${encodeURIComponent(`Re: Ticket #${t.number} – ${t.subject}`)}`)}>
              <Text style={{ color: C.accent, marginTop: 8 }}>Email {from.full_name} ({from.email})</Text>
            </Pressable>
          ) : null}
        </Card>

        {admin && (
          <Card title="Manage">
            <Choice label="Status" value={t.status} onChange={(v) => void update({ status: v })}
              options={(Object.keys(TICKET_STATUS_LABEL) as TicketStatus[]).map((x) => ({ value: x, label: TICKET_STATUS_LABEL[x] }))} />
            <Choice label="Priority" value={t.priority} onChange={(v) => void update({ priority: v })}
              options={(Object.keys(TICKET_PRIORITY_LABEL) as TicketPriority[]).map((x) => ({ value: x, label: TICKET_PRIORITY_LABEL[x] }))} />
            <Choice label="Assigned to" value={t.assigned_to ?? ''} onChange={(v) => void update({ assigned_to: v || null })}
              options={[{ value: '', label: 'Nobody' }, ...admins.map((p) => ({ value: p.id, label: p.full_name }))]} />
          </Card>
        )}

        <Card title="Conversation">
          {msgs.length === 0 ? <Empty>No replies yet.</Empty> : msgs.map((m) => {
            const staff = m.author_id !== t.person_id;
            const bg = m.is_system ? 'transparent' : m.internal ? C.amberBg : staff ? C.blueBg : '#fff';
            return (
              <View key={m.id} style={{ borderWidth: 1, borderStyle: m.is_system ? 'dashed' : 'solid', borderColor: C.line, backgroundColor: bg, borderRadius: 10, padding: 10, marginBottom: 8 }}>
                <Muted>{m.is_system ? 'Update' : m.author_id === me?.id ? 'You' : personName(m.author_id)}{m.internal && !m.is_system ? ' · Internal note' : ''} · {formatDateTime(m.created_at)}</Muted>
                <Text style={[s.body, m.is_system && { color: C.muted }]} selectable>{m.body}</Text>
              </View>
            );
          })}
          {canReply ? (
            <View style={{ marginTop: 6 }}>
              <Field label={admin && internal ? 'Internal note (only administrators see this)' : 'Reply'} value={reply} onChangeText={setReply}
                multiline maxLength={5000} placeholder="Write a message" />
              {admin && (
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                  <Text style={s.body}>Internal note</Text>
                  <Switch value={internal} onValueChange={setInternal} />
                </View>
              )}
              <Button title={admin && internal ? 'Add note' : 'Send reply'} icon="send" onPress={() => void send()} busy={busy} disabled={!reply.trim()} />
            </View>
          ) : <Muted style={{ marginTop: 6 }}>This ticket is closed. Send a new ticket if you need more help.</Muted>}
        </Card>
      </Screen>
    </KeyboardAvoidingView>
  );
}
