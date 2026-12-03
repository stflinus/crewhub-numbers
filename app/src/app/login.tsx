import { Link } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { C } from '../components/theme';
import { Button, Field, Loading, s } from '../components/ui';
import { APP_NAME, APP_TAGLINE } from '../lib/config';
import { useAuth } from '../lib/auth';
import { configured, supabase } from '../lib/supabase';

export default function Login() {
  const { loading, session, me, setupError, signOut } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!configured) {
    return (
      <View style={[s.center, { gap: 14 }]}>
        <Text style={s.h1}>{APP_NAME}{" isn't connected yet"}</Text>
        <Text style={[s.body, { textAlign: 'center' }]}>{"Add the shared Supabase address and key to the app's .env file. See APP-SETUP.md. Numbers uses that same login."}</Text>
      </View>
    );
  }
  if (loading) return <Loading />;
  if (session && !me) {
    return (
      <View style={[s.center, { gap: 14 }]}>
        <Text style={s.h1}>{setupError ? 'Setup needed' : 'No access'}</Text>
        <Text style={[s.body, { textAlign: 'center' }]}>
          {setupError ?? `This login isn't linked to an active person in ${APP_NAME}. Ask an administrator to check your account.`}
        </Text>
        <Button title="Sign out" kind="ghost" onPress={() => void signOut()} />
      </View>
    );
  }

  async function signIn() {
    setBusy(true);
    setError('');
    const { error: e } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (e) {
      setError(/invalid/i.test(e.message) ? 'Wrong email or password.' : e.message);
      return;
    }
    void supabase.rpc('log_client_activity', { p_event: 'Signed in', p_description: `Phone app (${Platform.OS})` });
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.navy }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 22 }} keyboardShouldPersistTaps="handled">
          <View style={{ alignItems: 'center', marginBottom: 24 }}>
            <View style={{ width: 64, height: 64, borderRadius: 16, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: '#fff', fontSize: 26, fontWeight: '800' }}>{APP_NAME.slice(0, 2).toUpperCase()}</Text>
            </View>
            <Text style={{ color: '#fff', fontSize: 28, fontWeight: '800', marginTop: 12 }}>{APP_NAME}</Text>
            <Text style={{ color: '#c7d3e3', fontSize: 15, marginTop: 4 }}>{APP_TAGLINE}</Text>
          </View>
          <View style={[s.card, { padding: 18 }]}>
            <Field label="Email" accessibilityLabel="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email"
              keyboardType="email-address" textContentType="username" />
            <Field label="Password" accessibilityLabel="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password"
              textContentType="password" onSubmitEditing={() => void signIn()} />
            {!!error && <Text style={{ color: C.red, marginBottom: 10, fontSize: 15 }}>{error}</Text>}
            <Button title="Sign in" onPress={() => void signIn()} busy={busy} disabled={!email || !password} />
            <Link href="/forgot-password" style={{ color: C.accent, textAlign: 'center', marginTop: 16, fontSize: 15, fontWeight: '600' }}>
              Forgot password?
            </Link>
          </View>
          <Text style={{ color: '#c7d3e3', textAlign: 'center', marginTop: 18, fontSize: 13 }}>
            New here? An administrator adds you and emails you a link to set your password.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
