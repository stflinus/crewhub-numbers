import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text } from 'react-native';

import { directoryView } from '../lib/access';
import { loadEmployeeDirectory } from '../lib/employee-directory';
import { useEmployeeSession } from '../lib/employee-session';
import type { DirectoryRow } from '../lib/parse-employee-directory';

type DirectoryState =
  | { status: 'loading' }
  | { status: 'ready'; rows: DirectoryRow[]; showNames: boolean }
  | { status: 'error'; message: string }
  | { status: 'hidden' };

export function EmployeeDirectory() {
  const session = useEmployeeSession();
  const roles = session.employee?.roles ?? [];
  const view = directoryView(roles);
  const [state, setState] = useState<DirectoryState>({ status: 'loading' });

  useEffect(() => {
    if (!view) {
      setState({ status: 'hidden' });
      return;
    }
    let cancelled = false;
    setState({ status: 'loading' });
    void loadEmployeeDirectory(view).then((result) => {
      if (cancelled) {
        return;
      }
      if (result.state === 'error') {
        const message =
          result.kind === 'network'
            ? 'Could not load employees. Check your connection and try again.'
            : 'The employee list could not be shown.';
        setState({ status: 'error', message });
        return;
      }
      setState({ status: 'ready', rows: result.rows, showNames: view === 'names' });
    });
    return () => {
      cancelled = true;
    };
  }, [view]);

  if (state.status === 'hidden') {
    return null;
  }
  if (state.status === 'loading') {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <ActivityIndicator />
        <Text style={styles.message}>Loading employees…</Text>
      </ScrollView>
    );
  }
  if (state.status === 'error') {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <Text accessibilityRole="alert" style={styles.message}>
          {state.message}
        </Text>
      </ScrollView>
    );
  }
  if (state.rows.length === 0) {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.message}>No employees were returned.</Text>
      </ScrollView>
    );
  }
  return (
    <ScrollView contentContainerStyle={styles.list}>
      {state.rows.map((row) => (
        <Text key={row.employeeId} style={styles.row}>
          {state.showNames && row.givenName && row.familyName
            ? `${row.employeeId}, ${row.givenName} ${row.familyName}`
            : row.employeeId}
        </Text>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    flexGrow: 1,
    justifyContent: 'center',
    padding: 24,
  },
  list: {
    padding: 24,
  },
  message: {
    fontSize: 16,
    marginTop: 12,
    textAlign: 'center',
  },
  row: {
    fontSize: 16,
    marginBottom: 12,
  },
});
