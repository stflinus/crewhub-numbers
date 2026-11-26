import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { registerSupabaseAuthRefresh } from '../lib/supabase';

export default function RootLayout() {
  useEffect(() => registerSupabaseAuthRefresh(), []);

  return (
    <>
      <StatusBar style="auto" />
      <Stack>
        <Stack.Screen name="index" options={{ title: 'CrewHub Numbers' }} />
      </Stack>
    </>
  );
}
