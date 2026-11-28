import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';

import { loadManifestPreview } from '../lib/load-manifest-preview';
import type { ManifestEntry, ManifestRecord } from '../supabase/functions/_shared/parse-manifest-sheet';

type PreviewState =
  | { status: 'loading' }
  | { status: 'ready'; entries: readonly ManifestEntry[] }
  | { status: 'error'; message: string };

function detail(label: string, value: string) {
  if (value === '') {
    return null;
  }
  return (
    <Text key={label} style={styles.detail}>
      {label}: {value}
    </Text>
  );
}

function RecordBlock({ record }: { record: ManifestRecord }) {
  const name = [record.firstName, record.lastName].filter((part) => part !== '').join(' ');
  return (
    <View style={styles.record}>
      <Text style={styles.meta}>Source row {record.sourceRow}</Text>
      <Text style={styles.booking}>Booking ID {record.bookingId}</Text>
      {name !== '' ? <Text style={styles.name}>{name}</Text> : null}
      <Text style={styles.detail}>SHOW: {record.showCode}</Text>
      <Text style={styles.detail}>AMOUNT (sale price): {record.salePrice}</Text>
      <Text style={styles.detail}>CONF/CXL (source): {record.confCxl}</Text>
      {detail('Email', record.email)}
      {detail('Column E', record.columnE)}
      {detail('Cell', record.cell)}
      {detail('Location', record.location)}
      {detail('Time', record.time)}
      {detail('Resort Name', record.resortName)}
      {detail('Caller Name', record.callerName)}
      {detail('Team', record.team)}
      {detail('Booking Date', record.bookingDate)}
      {detail('SALESMAN', record.salesman)}
      {detail('POP/NQ REASON', record.popNqReason)}
      {detail('NOTES', record.notes)}
    </View>
  );
}

function PreviewEntry({ entry }: { entry: ManifestEntry }) {
  if (entry.kind === 'session') {
    return (
      <View style={styles.session}>
        <Text style={styles.sessionLabel}>{entry.label}</Text>
        <Text style={styles.meta}>Source row {entry.sourceRow}</Text>
      </View>
    );
  }
  if (entry.kind === 'heading') {
    return (
      <View style={styles.heading}>
        <Text style={styles.headingText}>{entry.text}</Text>
        <Text style={styles.meta}>Source row {entry.sourceRow}</Text>
      </View>
    );
  }
  return <RecordBlock record={entry} />;
}

export function ManifestPreview() {
  const [state, setState] = useState<PreviewState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    void loadManifestPreview().then((result) => {
      if (cancelled) {
        return;
      }
      if (result.state === 'error') {
        const message =
          result.kind === 'network'
            ? 'Could not load the manifest preview. Check your connection and try again.'
            : result.kind === 'not-configured'
              ? 'The Google manifest credential is not configured on the server yet.'
              : 'The manifest preview could not be shown.';
        setState({ status: 'error', message });
        return;
      }
      setState({ status: 'ready', entries: result.preview.entries });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (state.status === 'loading') {
    return (
      <ScrollView contentContainerStyle={styles.centered}>
        <ActivityIndicator />
        <Text style={styles.message}>Loading the manifest preview…</Text>
      </ScrollView>
    );
  }
  if (state.status === 'error') {
    return (
      <ScrollView contentContainerStyle={styles.centered}>
        <Text accessibilityRole="alert" style={styles.message}>
          {state.message}
        </Text>
      </ScrollView>
    );
  }
  return (
    <ScrollView contentContainerStyle={styles.list}>
      <Text style={styles.intro}>
        Source preview of FL 11/18-11/19. AMOUNT is the sale price. CONF/CXL is the source manifest
        value and is separate from an office-managed cancellation. Office payment status is not part
        of this preview.
      </Text>
      {state.entries.length === 0 ? (
        <Text style={styles.message}>No manifest rows were returned.</Text>
      ) : (
        state.entries.map((entry) => (
          <PreviewEntry
            entry={entry}
            key={entry.kind === 'record' ? `record-${entry.sourceRow}` : `${entry.kind}-${entry.sourceRow}`}
          />
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  centered: {
    alignItems: 'center',
    flexGrow: 1,
    justifyContent: 'center',
    padding: 24,
  },
  list: {
    padding: 24,
  },
  intro: {
    fontSize: 16,
    marginBottom: 20,
  },
  message: {
    fontSize: 16,
    marginTop: 12,
    textAlign: 'center',
  },
  session: {
    marginBottom: 16,
    marginTop: 8,
  },
  sessionLabel: {
    fontSize: 20,
    fontWeight: '600',
  },
  heading: {
    marginBottom: 12,
  },
  headingText: {
    fontSize: 16,
    fontWeight: '600',
  },
  record: {
    borderTopWidth: 1,
    marginBottom: 16,
    paddingTop: 12,
  },
  meta: {
    fontSize: 13,
    marginBottom: 4,
  },
  booking: {
    fontSize: 16,
    fontWeight: '600',
  },
  name: {
    fontSize: 16,
    marginTop: 4,
  },
  detail: {
    fontSize: 15,
    marginTop: 4,
  },
});
