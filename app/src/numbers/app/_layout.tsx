import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Text, View } from 'react-native';
import { Button, s } from '../../components/ui';

import { EmployeeSessionProvider } from '../lib/employee-session';
import { configured } from '../lib/supabase';

export default function RootLayout() {
  if (!configured) {
    return (
      <View style={[s.center, { gap: 14 }]}>
        <Text style={s.h1}>{"CrewHub isn't connected yet"}</Text>
        <Text style={[s.body, { textAlign: 'center' }]}>Add the shared Supabase address and key. Numbers uses that same login.</Text>
        <Button title="Back to CrewHub" onPress={() => router.replace('/')} />
      </View>
    );
  }

  return (
    <EmployeeSessionProvider>
      <StatusBar style="auto" />
      <Stack>
        <Stack.Screen name="(app)" options={{ headerShown: false }} />
        <Stack.Screen name="login" options={{ headerShown: false }} />
      </Stack>
    </EmployeeSessionProvider>
  );
}
