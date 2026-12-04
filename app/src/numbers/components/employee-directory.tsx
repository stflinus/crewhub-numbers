import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput } from 'react-native';

import { directoryView } from '../lib/access';
import { loadEmployeeDirectory } from '../lib/employee-directory';
import { useEmployeeSession } from '../lib/employee-session';
import { filterDirectoryRows, type DirectoryRow } from '../lib/parse-employee-directory';

type DirectoryState =
  | { status: 'loading' }
  | { status: 'ready'; rows: DirectoryRow[]; showNames: boolean }
  | { status: 'error'; message: string }
  | { status: 'hidden' };

export function EmployeeDirectory() {
  const session = useEmployeeSession();
  const roles = session.roles;
  const view = directoryView(roles);
  const [loaded, setLoaded] = useState<{ key: string; state: DirectoryState } | null>(null);
  const [query, setQuery] = useState('');
  const [queryView, setQueryView] = useState(view);
  if (queryView !== view) {
    setQueryView(view);
    setQuery('');
  }
  const loadKey = `${session.accountId ?? ''}:${view ?? 'none'}`;
  const state: DirectoryState = !session.accountId
    ? { status: 'loading' }
    : !view
      ? { status: 'hidden' }
      : loaded?.key === loadKey
        ? loaded.state
        : { status: 'loading' };

  useEffect(() => {
    if (!session.accountId || !view) return;
    let cancelled = false;
    const key = `${session.accountId}:${view}`;
    void loadEmployeeDirectory(view).then((result) => {
      if (cancelled) {
        return;
      }
      if (result.state === 'error') {
        const message =
          result.kind === 'network'
            ? 'Could not load employees. Check your connection and try again.'
            : 'The employee list could not be shown.';
        setLoaded({ key, state: { status: 'error', message } });
        return;
      }
      setLoaded({ key, state: { status: 'ready', rows: result.rows, showNames: view === 'names' } });
    });
    return () => {
      cancelled = true;
    };
  }, [view, session.accountId]);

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
  const visible = filterDirectoryRows(state.rows, query, state.showNames ? 'names' : 'ids');
  return (
    <ScrollView
      contentContainerStyle={visible.length === 0 ? styles.container : styles.list}
      keyboardShouldPersistTaps="handled"
    >
      <TextInput
        accessibilityLabel="Search employees"
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={setQuery}
        placeholder={state.showNames ? 'Name or employee ID' : 'Employee ID'}
        style={styles.search}
        value={query}
      />
      {visible.length === 0 ? (
        <Text style={styles.message}>No matching employees</Text>
      ) : (
        visible.map((row) => (
          <Text key={row.employeeId} style={styles.row}>
            {state.showNames && row.givenName && row.familyName
              ? `${row.employeeId}, ${row.givenName} ${row.familyName}`
              : row.employeeId}
          </Text>
        ))
      )}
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
  search: {
    alignSelf: 'stretch',
    borderRadius: 8,
    borderWidth: 1,
    fontSize: 16,
    marginBottom: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
});
