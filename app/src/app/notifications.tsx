import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { C } from '../components/theme';
import { Button, Card, Empty, Loading, Muted, s, Screen } from '../components/ui';
import { useData } from '../lib/data';
import { formatDateTime } from '../lib/dates';
import { reportError } from '../lib/errors';
import { supabase } from '../lib/supabase';
import { AppNotification } from '../lib/types';

// Links in notifications are website addresses; these are the ones the app has screens for.
const APP_ROUTES = [/^\/$/, /^\/calendar$/, /^\/travel(\/[\w-]+)?$/, /^\/pay$/, /^\/time-off$/, /^\/help-desk(\/[\w-]+)?$/, /^\/notifications$/];

export default function Notifications() {
  const { reload } = useData();
  const [rows, setRows] = useState<AppNotification[] | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(200);
    if (error) return void reportError('notifications/load', error, 'Notifications could not be loaded.', '/notifications');
    setRows(data as AppNotification[]);
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  async function markRead(ids: string[]) {
    if (!ids.length) return;
    await supabase.from('notifications').update({ read_at: new Date().toISOString() }).in('id', ids);
    await Promise.all([load(), reload()]);
  }
  async function clearRead() {
    await supabase.from('notifications').delete().not('read_at', 'is', null);
    await load();
  }
  function open(n: AppNotification) {
    void markRead([n.id]);
    if (n.link && APP_ROUTES.some((r) => r.test(n.link!))) router.push(n.link as never);
  }

  if (!rows) return <Loading />;
  const unread = rows.filter((r) => !r.read_at);
  return (
    <Screen onRefresh={load}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {unread.length > 0 && <View style={{ flex: 1 }}><Button small kind="ghost" title="Mark all read" onPress={() => void markRead(unread.map((r) => r.id))} /></View>}
        {rows.length > unread.length && <View style={{ flex: 1 }}><Button small kind="ghost" title="Clear read" onPress={() => void clearRead()} /></View>}
      </View>
      <Card>
        {rows.length === 0 ? <Empty>You are all caught up.</Empty> : rows.map((n, i) => (
          <Pressable key={n.id} onPress={() => open(n)}
            style={({ pressed }) => ({ paddingVertical: 12, borderBottomWidth: i === rows.length - 1 ? 0 : 1, borderBottomColor: C.line, opacity: pressed ? 0.6 : n.read_at ? 0.65 : 1, flexDirection: 'row', gap: 10 })}>
            <View style={{ width: 8, height: 8, borderRadius: 4, marginTop: 7, backgroundColor: n.read_at ? 'transparent' : C.accent }} />
            <View style={{ flex: 1 }}>
              <Text style={[s.rowTitle, !n.read_at && { fontWeight: '800' }]}>{n.title}</Text>
              {n.body ? <Text style={s.body}>{n.body}</Text> : null}
              <Muted>{formatDateTime(n.created_at)}</Muted>
            </View>
          </Pressable>
        ))}
      </Card>
    </Screen>
  );
}
