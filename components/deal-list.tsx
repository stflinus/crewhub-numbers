import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { AppScreen } from '../lib/access';
import { loadDeals } from '../lib/load-deals';
import { dealStatusLabel, type DealRow } from '../lib/parse-deals';

type DealSource = Extract<AppScreen, 'my-deals' | 'team-deals' | 'all-deals'>;

type DealState =
  | { status: 'loading' }
  | { status: 'ready'; rows: DealRow[] }
  | { status: 'error'; message: string };

function line(label: string, value: string) {
  const shown = value === '' ? '—' : value;
  return (
    <Text key={label} style={styles.detail}>
      {label}: {shown}
    </Text>
  );
}

function DealBlock({ deal }: { deal: DealRow }) {
  const client = [deal.clientGivenName, deal.clientFamilyName].filter((part) => part !== '').join(' ');
  return (
    <View style={styles.deal}>
      <Text style={styles.show}>{deal.showName}</Text>
      <Text style={styles.booking}>Booking ID {deal.bookingId}</Text>
      {line('Client', client)}
      {line('Email', deal.clientEmail)}
      {line('Cell', deal.clientCell)}
      {line('Category', deal.showCode)}
      {line('Sale price', `$${deal.salePrice}`)}
      {line('Deal status', dealStatusLabel(deal.confirmedStatus))}
      {line('Appointment CONF/CXL', deal.appointmentConfCxl)}
      {line('Call center', deal.callCenterTeam)}
      {line('Road team', deal.roadTeams)}
      {line('Reps', deal.assigneeNames ?? deal.assigneeIds)}
    </View>
  );
}

export function DealList({ source }: { source: DealSource }) {
  const [state, setState] = useState<DealState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    void loadDeals(source).then((result) => {
      if (cancelled) {
        return;
      }
      if (result.state === 'error') {
        const message =
          result.kind === 'network'
            ? 'Could not load deals. Check your connection and try again.'
            : 'The deal list could not be shown.';
        setState({ status: 'error', message });
        return;
      }
      setState({ status: 'ready', rows: result.rows });
    });
    return () => {
      cancelled = true;
    };
  }, [source]);

  if (state.status === 'loading') {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <ActivityIndicator />
        <Text style={styles.message}>Loading deals…</Text>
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
  return (
    <ScrollView contentContainerStyle={state.rows.length === 0 ? styles.container : styles.list}>
      <Text style={styles.note}>
        Deal status is shown here. Payment and cancellation changes are not available on this screen.
      </Text>
      {state.rows.length === 0 ? (
        <Text style={styles.message}>No deals were returned.</Text>
      ) : (
        state.rows.map((deal) => <DealBlock deal={deal} key={deal.dealId} />)
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    padding: 24,
  },
  list: {
    padding: 24,
  },
  note: {
    fontSize: 15,
    marginBottom: 16,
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
