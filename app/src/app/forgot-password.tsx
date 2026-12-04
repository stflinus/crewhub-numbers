import { useState } from 'react';
import { Text } from 'react-native';
import { Button, Card, Field, s, Screen } from '../components/ui';
import { WEB_URL } from '../lib/config';
import { supabase } from '../lib/supabase';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function send() {
    setBusy(true);
    // The link opens the CrewHub website, where the new password is chosen. Then sign in here.
    await supabase.auth.resetPasswordForEmail(email.trim(), WEB_URL ? { redirectTo: `${WEB_URL}/set-password` } : undefined);
    setBusy(false);
    setSent(true);
  }

  return (
    <Screen>
      <Card>
        {sent ? (
          <Text style={s.body}>If that email belongs to a CrewHub account, a reset link is on its way. Open it, choose a new password, then come back and sign in.</Text>
        ) : (
          <>
            <Text style={[s.body, { marginBottom: 12 }]}>Enter your work email and we will send you a link to choose a new password.</Text>
            <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
            <Button title="Send reset link" onPress={() => void send()} busy={busy} disabled={!email.includes('@')} />
          </>
        )}
      </Card>
    </Screen>
  );
}
