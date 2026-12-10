import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';

import { dealStatusLabel } from '../lib/parse-deals';
import { loadNoteDeals } from '../lib/load-deal-notes';
import type { NoteDeal } from '../lib/parse-deal-notes';
import { DealNotes } from './deal-notes';

type BoardState =
  | { status: 'loading' }
  | { status: 'ready'; rows: NoteDeal[] }
  | { status: 'error'; message: string };

export function DealNoteBoard() {
  const [state, setState] = useState<BoardState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    void loadNoteDeals().then((result) => {
      if (cancelled) {
        return;
      }
      if (result.state === 'error') {
        const message =
          result.kind === 'network'
            ? 'Could not load deals. Check your connection and try again.'
            : 'The deal notes could not be shown.';
        setState({ status: 'error', message });
        return;
      }
      setState({ status: 'ready', rows: result.rows });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (state.status === 'loading') {
    return (
      <ScrollView contentContainerStyle={styles.container} style={styles.screen}>
        <ActivityIndicator />
        <Text style={styles.message}>Loading deal notes…</Text>
      </ScrollView>
    );
  }
  if (state.status === 'error') {
    return (
      <ScrollView contentContainerStyle={styles.container} style={styles.screen}>
        <Text accessibilityRole="alert" style={styles.message}>
          {state.message}
        </Text>
      </ScrollView>
    );
  }
  return (
    <ScrollView
      contentContainerStyle={state.rows.length === 0 ? styles.container : styles.list}
      keyboardShouldPersistTaps="handled"
      removeClippedSubviews={false}
      style={styles.screen}
    >
      <Text style={styles.intro}>
        Notes are permanent. A correction is a new note. Client contact details are not shown on this
        screen.
      </Text>
      {state.rows.length === 0 ? (
        <Text style={styles.message}>No deals were returned.</Text>
      ) : (
        state.rows.map((deal) => (
          <View key={deal.dealId} style={styles.deal}>
            <Text style={styles.show}>{deal.showName}</Text>
            <Text style={styles.booking}>{deal.bookingId === '' ? 'No booking ID' : `Booking ID ${deal.bookingId}`}</Text>
            <Text style={styles.detail}>Deal status: {dealStatusLabel(deal.confirmedStatus)}</Text>
            <DealNotes dealId={deal.dealId} />
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  container: {
    flexGrow: 1,
    padding: 24,
  },
  list: {
    padding: 24,
  },
  intro: {
    fontSize: 15,
    marginBottom: 8,
  },
  message: {
    fontSize: 16,
    marginTop: 12,
    textAlign: 'center',
  },
  deal: {
    borderTopWidth: 1,
    marginTop: 16,
    paddingTop: 12,
  },
  show: {
    fontSize: 18,
    fontWeight: '600',
  },
  booking: {
    fontSize: 16,
    marginTop: 4,
  },
  detail: {
    fontSize: 16,
    marginTop: 4,
  },
});
