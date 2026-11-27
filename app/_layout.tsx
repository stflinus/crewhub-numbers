import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { EmployeeSessionProvider } from '../lib/employee-session';
import { registerSupabaseAuthRefresh } from '../lib/supabase';

export default function RootLayout() {
  useEffect(() => registerSupabaseAuthRefresh(), []);

  return (
    <EmployeeSessionProvider>
      <StatusBar style="auto" />
      <Stack>
        <Stack.Screen name="(app)" options={{ headerShown: false }} />
        <Stack.Screen name="login" options={{ headerBackVisible: false, title: 'Sign in' }} />
      </Stack>
    </EmployeeSessionProvider>
  );
}
