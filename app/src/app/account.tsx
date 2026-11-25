import { useEffect, useState } from 'react';
import { Linking, Platform, Switch, Text, View } from 'react-native';
import { Button, Card, Field, Muted, Row, s, Screen } from '../components/ui';
import { useAuth } from '../lib/auth';
import { useData } from '../lib/data';
import { reportError, toast } from '../lib/errors';
import { pushIsOn, registerPush, unregisterPush } from '../lib/push';
import { supabase } from '../lib/supabase';
import { ROLE_LABEL } from '../lib/types';

export default function Account() {
  const { me, signOut } = useAuth();
  const { teamOf } = useData();
  const [pw, setPw] = useState({ a: '', b: '' });
  const [busy, setBusy] = useState(false);
  const [push, setPush] = useState<boolean | null>(null);

  useEffect(() => { if (me) void pushIsOn(me.id).then(setPush); }, [me]);
  if (!me) return null;

  async function changePassword() {
    if (pw.a.length < 8) return toast('Use at least 8 characters.', 'error');
    if (pw.a !== pw.b) return toast("The passwords don't match.", 'error');
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw.a });
    setBusy(false);
    if (error) return void reportError('account/password', error, 'Your password could not be changed.', '/account');
    void supabase.rpc('log_client_activity', { p_event: 'Password changed' });
    setPw({ a: '', b: '' });
    toast('Password changed');
  }

  async function togglePush(on: boolean) {
    if (!on) { await unregisterPush(); setPush(false); return; }
    const r = await registerPush(me!.id, true);
    setPush(r === 'on');
    if (r === 'denied') toast('Notifications are turned off for CrewHub in your phone settings.', 'error');
    if (r === 'unsupported') toast("This phone or test app can't receive push notifications.", 'error');
    if (r === 'not_configured') toast('Push notifications are not set up for this build yet.', 'error');
  }

  return (
    <Screen>
      <Card title="Your details" sub="An administrator can change these">
        <Row title="Name" right={<Text style={s.body}>{me.full_name}</Text>} />
        <Row title="Email" right={<Text style={s.body}>{me.email}</Text>} />
        <Row title="Role" right={<Text style={s.body}>{ROLE_LABEL[me.role]}</Text>} />
        <Row title="Team" right={<Text style={s.body}>{teamOf(me.team_id)?.name ?? '—'}</Text>} last />
      </Card>

      {Platform.OS !== 'web' && (
        <Card title="Notifications">
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}>
              <Text style={s.rowTitle}>Push notifications on this phone</Text>
              <Muted>Ticket replies, time off decisions, new paystubs, trip changes and reminders</Muted>
            </View>
            <Switch value={!!push} onValueChange={(v) => void togglePush(v)} disabled={push === null} />
          </View>
          <Text onPress={() => void Linking.openSettings()} style={{ color: '#1e6fd9', marginTop: 10 }}>Open phone settings</Text>
        </Card>
      )}

      <Card title="Change password">
        <Field label="New password" value={pw.a} onChangeText={(a) => setPw((x) => ({ ...x, a }))} secureTextEntry autoComplete="new-password" textContentType="newPassword" />
        <Field label="Type it again" value={pw.b} onChangeText={(b) => setPw((x) => ({ ...x, b }))} secureTextEntry textContentType="newPassword" />
        <Button title="Change password" onPress={() => void changePassword()} busy={busy} disabled={!pw.a || !pw.b} />
      </Card>

      <Button title="Sign out" kind="ghost" icon="log-out-outline" onPress={() => void signOut()} />
    </Screen>
  );
}
