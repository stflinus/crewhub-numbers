import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';

import { screenMessages } from '../lib/access';
import { useEmployeeSession } from '../lib/employee-session';
import { loadPotentialCommission } from '../lib/load-commission';
import { loadPaymentConfirmations } from '../lib/load-payment-confirmations';
import { formatCommissionCents, type PotentialCommission } from '../lib/parse-commission';
import { potentialWeekGroups, type WeekPayment } from '../lib/potential-weeks';

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; rows: PotentialCommission[]; payments: Map<string, WeekPayment>; paymentMessage: string | null }
  | { status: 'error'; message: string };

function eligibilityLabel(value: PotentialCommission['approvalEligibility']): string {
  return value === 'eligible' ? 'Eligible for approval' : 'Not eligible for approval';
}

export function PotentialCommissionList() {
  const session = useEmployeeSession();
  const [loaded, setLoaded] = useState<{ key: string; state: LoadState } | null>(null);
  const loadKey = session.accountId ?? '';
  const state: LoadState = loaded?.key === loadKey && loadKey !== '' ? loaded.state : { status: 'loading' };

  useEffect(() => {
    if (!session.accountId) return;
    let cancelled = false;
    const key = session.accountId;
    void Promise.all([loadPotentialCommission(), loadPaymentConfirmations()]).then(([result, confirmations]) => {
      if (cancelled) {
        return;
      }
      if (result.state === 'error') {
        setLoaded({
          key,
          state: {
            status: 'error',
            message:
              result.kind === 'network'
                ? 'Could not load commission. Check your connection and try again.'
                : 'Potential commission could not be shown.',
          },
        });
        return;
      }
      const payments = new Map<string, WeekPayment>();
      if (confirmations.state === 'ready') {
        for (const row of confirmations.rows) {
          payments.set(row.dealId, { status: row.status, paidAt: row.paidAt });
        }
      }
      setLoaded({
        key,
        state: {
          status: 'ready',
          rows: result.rows,
          payments,
          paymentMessage:
            confirmations.state === 'ready'
              ? null
              : 'Payment confirmations are unavailable. Commission period totals leave out every contract until they load.',
        },
      });
    });
    return () => {
      cancelled = true;
    };
  }, [session.accountId]);

  if (state.status === 'loading') {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <ActivityIndicator />
        <Text style={styles.message}>Loading commission…</Text>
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

  const note = screenMessages('pay', session.roles)[0] ?? '';
  const weeks = potentialWeekGroups(state.rows, state.payments);
  return (
    <ScrollView contentContainerStyle={weeks.length === 0 ? styles.container : styles.list}>
      <Text style={styles.note}>{note}</Text>
      <Text style={styles.detail}>
        A contract counts in this period only when it is marked Paid in Full by Friday 5:00 PM Central. A later mark stays out of that period and is not assigned to a later period.
      </Text>
      {state.paymentMessage ? <Text style={styles.detail}>{state.paymentMessage}</Text> : null}
      {weeks.length === 0 ? (
        <Text style={styles.message}>No commission was returned.</Text>
      ) : (
        weeks.map((week) => (
          <View key={week.key} style={styles.week}>
            <Text style={styles.weekLabel}>{week.label}</Text>
            <Text style={styles.detail}>
              Potential total:{' '}
              {week.assigned && week.potentialTotalCents !== null
                ? formatCommissionCents(week.potentialTotalCents)
                : week.assigned
                  ? 'unavailable'
                  : 'excluded from weekly totals'}
            </Text>
            <Text style={styles.detail}>Approved pay: no</Text>
            {week.excluded.length > 0 ? (
              <View>
                <Text style={styles.detail}>Excluded from this total</Text>
                {week.excluded.map((item) => (
                  <Text key={item.dealId} style={styles.detail}>
                    Booking ID {item.bookingId}: {item.explanation}
                  </Text>
                ))}
              </View>
            ) : null}
            {week.rows.map((row) => (
              <View key={row.dealId} style={styles.deal}>
                <Text style={styles.show}>{row.showName}</Text>
                <Text style={styles.booking}>Booking ID {row.bookingId}</Text>
                <Text style={styles.detail}>Sale price: ${row.salePrice}</Text>
                <Text style={styles.detail}>
                  Potential commission:{' '}
                  {row.ownShareCents === null ? row.explanation : formatCommissionCents(row.ownShareCents)}
                </Text>
                <Text style={styles.detail}>{eligibilityLabel(row.approvalEligibility)}</Text>
                <Text style={styles.detail}>Approved pay: no</Text>
              </View>
            ))}
          </View>
        ))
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
  week: {
    marginTop: 8,
  },
  weekLabel: {
    fontSize: 18,
    fontWeight: '600',
    marginTop: 16,
  },
  deal: {
    borderTopWidth: 1,
    marginTop: 12,
    paddingTop: 12,
  },
  show: {
    fontSize: 17,
    fontWeight: '600',
  },
  booking: {
    fontSize: 16,
    marginTop: 4,
  },
  detail: {
    fontSize: 15,
    marginTop: 4,
  },
});
