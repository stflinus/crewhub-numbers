import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { checkAppHealth } from '../../lib/app-health';
import { useEmployeeSession } from '../../lib/employee-session';
import type { EmployeeRole } from '../../lib/parse-current-employee';

type DatabaseCheckState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'success' }
  | { status: 'missing' }
  | { status: 'error'; message: string };

const roleLabels: Record<EmployeeRole, string> = {
  rep: 'Rep',
  team_lead: 'Team lead',
  support: 'Support',
  admin: 'Admin',
  final_approver: 'Final approver',
};

function formatRoles(roles: EmployeeRole[]): string {
  if (roles.length === 0) {
    return 'No roles assigned.';
  }
  return roles.map((role) => roleLabels[role]).join(', ');
}

export default function HomeScreen() {
  const session = useEmployeeSession();
  if (session.phase !== 'ready' || !session.employee) {
    return null;
  }
  const employee = session.employee;

  return (
    <View style={styles.container}>
      <Text style={styles.title}>CrewHub Numbers</Text>
      <Text style={styles.subtitle}>
        {employee.givenName} {employee.familyName}
      </Text>
      <Text style={styles.subtitle}>Employee ID {employee.employeeId}</Text>
      <Text style={styles.subtitle}>{formatRoles(employee.roles)}</Text>
      <Text style={styles.subtitle}>
        Sales tracking, reporting, commissions, expenses, and payroll approvals.
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={session.logout}
        style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
      >
        <Text style={styles.buttonLabel}>Log out</Text>
      </Pressable>
      {__DEV__ ? <DatabaseCheck /> : null}
    </View>
  );
}

function DatabaseCheck() {
  const [check, setCheck] = useState<DatabaseCheckState>({ status: 'idle' });

  async function onPress() {
    setCheck({ status: 'loading' });
    const result = await checkAppHealth();
    if (result.state === 'ok') {
      setCheck({ status: 'success' });
      return;
    }
    if (result.state === 'missing') {
      setCheck({ status: 'missing' });
      return;
    }
    setCheck({ status: 'error', message: result.message });
  }

  return (
    <View style={styles.check}>
      <Pressable
        accessibilityRole="button"
        disabled={check.status === 'loading'}
        onPress={() => {
          void onPress();
        }}
        style={({ pressed }) => [
          styles.button,
          check.status === 'loading' && styles.buttonDisabled,
          pressed && check.status !== 'loading' && styles.buttonPressed,
        ]}
      >
        <Text style={styles.buttonLabel}>Check database</Text>
      </Pressable>
      <DatabaseCheckMessage check={check} />
    </View>
  );
}

function DatabaseCheckMessage({ check }: { check: DatabaseCheckState }) {
  if (check.status === 'loading') {
    return (
      <View style={styles.messageRow}>
        <ActivityIndicator />
        <Text style={styles.message}>Checking the database…</Text>
      </View>
    );
  }
  if (check.status === 'success') {
    return <Text style={styles.success}>Database check passed. app_health returned id 1, status ok.</Text>;
  }
  if (check.status === 'missing') {
    return (
      <Text style={styles.warning}>
        The expected app_health row was not returned. Apply the migration, then try again.
      </Text>
    );
  }
  if (check.status === 'error') {
    return <Text style={styles.error}>Database check failed. {check.message}</Text>;
  }
  return <Text style={styles.message}>Development only. This does not change any data.</Text>;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  title: {
    fontSize: 28,
    fontWeight: '600',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 16,
    marginBottom: 4,
    textAlign: 'center',
  },
  check: {
    alignItems: 'center',
    marginTop: 28,
    maxWidth: 360,
  },
  button: {
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonPressed: {
    opacity: 0.8,
  },
  buttonLabel: {
    fontSize: 16,
    fontWeight: '600',
  },
  messageRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
  },
  message: {
    fontSize: 14,
    textAlign: 'center',
  },
  success: {
    fontSize: 14,
    marginTop: 12,
    textAlign: 'center',
  },
  warning: {
    fontSize: 14,
    marginTop: 12,
    textAlign: 'center',
  },
  error: {
    fontSize: 14,
    marginTop: 12,
    textAlign: 'center',
  },
});
