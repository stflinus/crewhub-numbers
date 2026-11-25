import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { C } from '../../components/theme';
import { Button, Card, Choice, Field, Muted, s, Screen } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { useData } from '../../lib/data';
import { reportError, toast } from '../../lib/errors';
import { supabase } from '../../lib/supabase';
import { TICKET_CATEGORIES, TICKET_PRIORITY_LABEL, TicketPriority } from '../../lib/types';

export default function NewTicket() {
  const { me } = useAuth();
  const { reload } = useData();
  const [f, setF] = useState({ category: '', priority: 'normal' as TicketPriority, subject: '', description: '', department: '' });
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const problem = !f.category ? 'Choose a category.' : !f.subject.trim() ? 'Add a short subject.'
    : f.description.trim().length < 10 ? 'Describe the issue (at least a sentence).' : '';

  async function submit() {
    if (problem || !me) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.from('tickets').insert({
        person_id: me.id, category: f.category, priority: f.priority, subject: f.subject.trim(),
        description: f.description.trim(), department: f.department.trim() || null,
      }).select('id, number').single();
      if (error) throw error;
      const t = data as { id: string; number: number };
      toast(`Ticket #${t.number} sent`);
      void reload();
      router.replace(`/help-desk/${t.id}`);
    } catch (err) {
      void reportError('help_desk/submit', err, 'Your ticket could not be sent.', '/help-desk/new');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Card title="What's this about?">
        <View style={{ gap: 8 }}>
          {TICKET_CATEGORIES.map((c) => {
            const on = f.category === c.name;
            return (
              <Pressable key={c.name} onPress={() => set('category', c.name)} accessibilityRole="radio" accessibilityState={{ checked: on }}
                style={{ borderWidth: 1, borderRadius: 10, padding: 12, borderColor: on ? C.accent : C.line, backgroundColor: on ? C.blueBg : '#fff' }}>
                <Text style={[s.rowTitle, on && { color: C.accent }]}>{c.name}</Text>
                <Muted>{c.hint}</Muted>
              </Pressable>
            );
          })}
        </View>
      </Card>
      <Card title="Details">
        <Field label="Subject" value={f.subject} onChangeText={(v) => set('subject', v)} maxLength={150} placeholder={'e.g. "Can\'t log in to email"'} />
        <Choice label="Priority" value={f.priority} onChange={(v) => set('priority', v)}
          options={(['low', 'normal', 'urgent'] as TicketPriority[]).map((p) => ({ value: p, label: TICKET_PRIORITY_LABEL[p] }))} />
        <Field label="Department or location (optional)" value={f.department} onChangeText={(v) => set('department', v)} maxLength={100} />
        <Field label="Description" value={f.description} onChangeText={(v) => set('description', v)} multiline maxLength={5000}
          placeholder="Tell us what's going on. Include dates, times, or error messages if you have them." />
        {!!problem && (f.subject || f.description) ? <Muted style={{ marginBottom: 10 }}>{problem}</Muted> : null}
        <Button title="Submit ticket" onPress={() => void submit()} busy={busy} disabled={!!problem} />
      </Card>
    </Screen>
  );
}
