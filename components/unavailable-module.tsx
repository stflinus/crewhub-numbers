import { ScrollView, StyleSheet, Text } from 'react-native';

import { screenMessages, type AppScreen } from '../lib/access';
import { useEmployeeSession } from '../lib/employee-session';
import { RoleScreen } from './role-screen';

export function UnavailableModule({ messages }: { messages: readonly string[] }) {
  return (
    <ScrollView contentContainerStyle={styles.container}>
      {messages.map((message) => (
        <Text key={message} style={styles.message}>
          {message}
        </Text>
      ))}
    </ScrollView>
  );
}

export function GuardedUnavailable({ screen }: { screen: AppScreen }) {
  const session = useEmployeeSession();
  const roles = session.employee?.roles ?? [];
  return (
    <RoleScreen screen={screen}>
      <UnavailableModule messages={screenMessages(screen, roles)} />
    </RoleScreen>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 24,
  },
  message: {
    fontSize: 16,
    marginBottom: 12,
    textAlign: 'center',
  },
});
