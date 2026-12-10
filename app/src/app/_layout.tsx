import * as Notifications from 'expo-notifications';
import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { C } from '../components/theme';
import { Loading, Toasts } from '../components/ui';
import { AuthProvider, useAuth } from '../lib/auth';
import { DataProvider } from '../lib/data';
import { ExpenseAccessProvider, ExpenseLockRedirect } from '../lib/expense-access';
import { registerPush } from '../lib/push';
import { configured } from '../lib/supabase';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <AuthProvider>
        <Gate />
      </AuthProvider>
    </SafeAreaProvider>
  );
}

const header = {
  headerStyle: { backgroundColor: C.card },
  headerTintColor: C.text,
  headerTitleStyle: { fontWeight: '700' as const, color: C.text },
  headerShadowVisible: true,
  headerBackTitle: 'Back',
  contentStyle: { backgroundColor: C.bg },
};

function Gate() {
  const { loading, session, me } = useAuth();
  if (loading && configured) return <Loading />;
  const signedIn = configured && !!session && !!me;

  const shell = (
    <>
      {signedIn && <ExpenseLockRedirect />}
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
          <Stack.Screen name="people" options={{ title: 'People' }} />
          <Stack.Screen name="teams" options={{ title: 'Teams' }} />
          <Stack.Screen name="activity" options={{ title: 'Activity' }} />
          <Stack.Screen name="errors" options={{ title: 'Errors' }} />
          <Stack.Screen name="numbers" options={{ headerShown: false }} />
        </Stack.Protected>
      </Stack>
      {signedIn && Platform.OS !== 'web' && <PushSetup personId={me.id} />}
      <Toasts />
    </>
  );

  return (
    <DataProvider>
      {signedIn ? <ExpenseAccessProvider>{shell}</ExpenseAccessProvider> : shell}
    </DataProvider>
  );
}

/** Saves this phone for push notifications and opens the right screen when one is tapped. */
function PushSetup({ personId }: { personId: string }) {
  const response = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);

  useEffect(() => {
    void registerPush(personId, true).catch((err) => {
      console.warn('push registration failed', err);
    });
  }, [personId]);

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
