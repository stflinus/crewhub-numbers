import * as Notifications from 'expo-notifications';
import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef } from 'react';
import { Platform, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { C } from '../components/theme';
import { Button, Loading, s, Toasts } from '../components/ui';
import { APP_NAME } from '../lib/config';
import { AuthProvider, useAuth } from '../lib/auth';
import { DataProvider } from '../lib/data';
import { registerPush } from '../lib/push';
import { configured } from '../lib/supabase';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <AuthProvider>
        <Gate />
      </AuthProvider>
    </SafeAreaProvider>
  );
}

const header = {
  headerStyle: { backgroundColor: C.navy },
  headerTintColor: '#fff',
  headerTitleStyle: { fontWeight: '700' as const },
  headerBackTitle: 'Back',
  contentStyle: { backgroundColor: C.bg },
};

function Gate() {
  const { loading, session, me, signOut } = useAuth();

  if (!configured) {
    return (
      <View style={s.center}>
        <Text style={s.h1}>{APP_NAME} isn't connected yet</Text>
        <Text style={[s.body, { marginTop: 8, textAlign: 'center' }]}>Add the Supabase address and key to the app's .env file. See APP-SETUP.md.</Text>
      </View>
    );
  }
  if (loading) return <Loading />;
  if (session && !me) {
    return (
      <View style={[s.center, { gap: 14 }]}>
        <Text style={s.h1}>No access</Text>
        <Text style={[s.body, { textAlign: 'center' }]}>This login isn't linked to an active person in {APP_NAME}. Ask an administrator to check your account.</Text>
        <Button title="Sign out" kind="ghost" onPress={() => void signOut()} />
      </View>
    );
  }
  const signedIn = !!session && !!me;

  return (
    <DataProvider>
      <Stack screenOptions={header}>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="login" options={{ headerShown: false }} />
          <Stack.Screen name="forgot-password" options={{ title: 'Reset password' }} />
        </Stack.Protected>
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'Home' }} />
          <Stack.Screen name="travel/[id]" options={{ title: 'Trip' }} />
          <Stack.Screen name="help-desk/new" options={{ title: 'New ticket', presentation: 'modal' }} />
          <Stack.Screen name="help-desk/[id]" options={{ title: 'Ticket' }} />
          <Stack.Screen name="pay" options={{ title: 'Pay' }} />
          <Stack.Screen name="time-off" options={{ title: 'Time Off' }} />
          <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
          <Stack.Screen name="account" options={{ title: 'Account' }} />
        </Stack.Protected>
      </Stack>
      {signedIn && Platform.OS !== 'web' && <PushSetup personId={me.id} />}
      <Toasts />
    </DataProvider>
  );
}

/** Saves this phone for push notifications and opens the right screen when one is tapped. */
function PushSetup({ personId }: { personId: string }) {
  const response = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);

  useEffect(() => { void registerPush(personId, true); }, [personId]);

  useEffect(() => {
    const id = response?.notification.request.identifier;
    const link = response?.notification.request.content.data?.link;
    if (!id || handled.current === id || typeof link !== 'string' || !link.startsWith('/')) return;
    handled.current = id;
    // Small delay so the screens exist before navigating.
    setTimeout(() => router.push(link as never), 300);
  }, [response]);
  return null;
}
