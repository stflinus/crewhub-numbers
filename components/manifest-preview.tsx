import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text } from 'react-native';

import { attendedSalesmanTokens } from '../lib/manifest-preview-summary';
import { loadManifestPreview } from '../lib/load-manifest-preview';
import type { ManifestCounts } from '../supabase/functions/_shared/parse-manifest-sheet';

type PreviewState =
  | { status: 'loading' }
  | { status: 'ready'; counts: ManifestCounts; tokens: readonly string[] }
  | { status: 'error'; message: string };

const countLines: readonly (readonly [keyof ManifestCounts, string])[] = [
  ['headerRows', 'Header rows'],
  ['blankRows', 'Blank rows'],
  ['sessionRows', 'Session rows'],
  ['headingRows', 'Heading rows'],
  ['records', 'Record rows'],
];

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
      setState({
        status: 'ready',
        counts: result.preview.counts,
        tokens: attendedSalesmanTokens(result.preview.entries),
      });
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
        Development summary of FL 11/18-11/19. This read does not import rows or change deals.
      </Text>
      <Text style={styles.heading}>Row counts</Text>
      {countLines.map(([key, label]) => (
        <Text key={key} style={styles.line}>
          {label}: {state.counts[key]}
        </Text>
      ))}
      <Text style={styles.heading}>Salesman tokens</Text>
      <Text style={styles.note}>YES, POP, and NQ rows.</Text>
      {state.tokens.length === 0 ? (
        <Text style={styles.line}>No salesman tokens were found.</Text>
      ) : (
        state.tokens.map((token) => (
          <Text key={token} style={styles.line}>
            {token}
          </Text>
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
  heading: {
    fontSize: 20,
    fontWeight: '600',
    marginTop: 8,
  },
  note: {
    fontSize: 15,
    marginBottom: 8,
    marginTop: 4,
  },
  message: {
    fontSize: 16,
    marginTop: 12,
    textAlign: 'center',
  },
  line: {
    fontSize: 16,
    marginTop: 4,
  },
});
