import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import {
  BOOKING_STATUSES,
  BOOKING_WINDOWS,
  bookingChoices,
  bookingStatus,
  bookingStatusLabel,
  bookingSummary,
  centralToday,
  clearedBookingFilters,
  clientName,
  eventDates,
  groupByEvent,
  matchingBookings,
  windowStart,
  type BookingFilters,
  type BookingRow,
} from '../lib/bookings';
import { loadBookings } from '../lib/load-bookings';

type BookingState =
  | { status: 'loading' }
  | { status: 'ready'; rows: BookingRow[] }
  | { status: 'error'; message: string };

function Choice({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={({ pressed }) => [styles.choice, on && styles.choiceOn, pressed && styles.pressed]}
    >
      <Text style={[styles.choiceText, on && styles.choiceTextOn]}>{label}</Text>
    </Pressable>
  );
}

function line(label: string, value: string) {
  return (
    <Text key={label} style={styles.detail}>
      {label}: {value === '' ? '—' : value}
    </Text>
  );
}

function BookingBlock({ row, open, onToggle }: { row: BookingRow; open: boolean; onToggle: () => void }) {
  const status = bookingStatus(row);
  const statusText = status === 'showed' ? row.showCode.toUpperCase() : bookingStatusLabel(status);
  return (
    <Pressable accessibilityRole="button" onPress={onToggle} style={styles.booking}>
      <View style={styles.bookingHead}>
        <Text style={styles.client}>{clientName(row) || 'No name'}</Text>
        <Text style={[styles.status, status === 'cancelled' && styles.statusCancelled, status === 'confirmed' && styles.statusConfirmed]}>
          {statusText}
        </Text>
      </View>
      <Text style={styles.detail}>
        {[row.bookingId || 'No ID', row.session, row.appointmentTime].filter((part) => part !== '').join(' · ')}
      </Text>
      {open ? (
        <View>
          {line('Cell', row.cell || row.mainPhone)}
          {line('Email', row.email)}
          {line('Resort', row.resortName)}
          {line('Location', row.location)}
          {line('Caller', row.callerName)}
          {line('Team', row.team)}
          {line('Booking date', row.bookingDate)}
          {line('Conf/Cxl', row.confCxl)}
          {line('Show', row.showCode)}
          {line('Salesman', row.salesman)}
          {line('Amount', row.amount)}
          {line('POP/NQ reason', row.popNqReason)}
          {line('Notes', row.notes)}
        </View>
      ) : null}
    </Pressable>
  );
}

function stateFrom(result: Awaited<ReturnType<typeof loadBookings>>): BookingState {
  if (result.state === 'error') {
    return {
      status: 'error',
      message:
        result.kind === 'network'
          ? 'Could not load bookings. Check your connection and try again.'
          : 'The bookings could not be shown.',
    };
  }
  return { status: 'ready', rows: result.rows };
}

export function BookingList() {
  const [filters, setFilters] = useState<BookingFilters>(clearedBookingFilters);
  const [state, setState] = useState<BookingState>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const today = centralToday();

  useEffect(() => {
    let cancelled = false;
    void loadBookings(windowStart(filters.window, centralToday())).then((result) => {
      if (!cancelled) {
        setState(stateFrom(result));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [filters.window]);

  const rows = useMemo(() => (state.status === 'ready' ? state.rows : []), [state]);
  const choices = useMemo(() => bookingChoices(rows), [rows]);
  const matched = useMemo(() => matchingBookings(rows, filters, today), [rows, filters, today]);
  const summary = useMemo(() => bookingSummary(matched), [matched]);
  const groups = useMemo(() => groupByEvent(matched), [matched]);

  function update(next: Partial<BookingFilters>) {
    if (next.window !== undefined && next.window !== filters.window) {
      setState({ status: 'loading' });
    }
    setFilters((current) => ({ ...current, ...next }));
  }

  async function refresh() {
    setRefreshing(true);
    setState(stateFrom(await loadBookings(windowStart(filters.window, centralToday()))));
    setRefreshing(false);
  }

  return (
    <ScrollView
      contentContainerStyle={styles.list}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
    >
      <Text style={styles.note}>{"Every rep's tour bookings from the master manifest. Pull down to refresh."}</Text>
      <TextInput
        accessibilityLabel="Search bookings"
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={(query) => update({ query })}
        placeholder="Booking ID, client, phone, resort"
        style={styles.search}
        value={filters.query}
      />
      <View style={styles.row}>
        {BOOKING_WINDOWS.map((item) => (
          <Choice key={item.value} label={item.label} on={filters.window === item.value} onPress={() => update({ window: item.value, event: 'all' })} />
        ))}
      </View>
      <View style={styles.row}>
        {BOOKING_STATUSES.map((item) => (
          <Choice key={item.value} label={item.label} on={filters.status === item.value} onPress={() => update({ status: item.value })} />
        ))}
      </View>
      {choices.reps.length > 0 ? (
        <View style={styles.row}>
          <Choice label="All reps" on={filters.rep === 'all'} onPress={() => update({ rep: 'all' })} />
          {choices.reps.map((rep) => (
            <Choice key={rep} label={rep} on={filters.rep === rep} onPress={() => update({ rep })} />
          ))}
        </View>
      ) : null}

      {state.status === 'loading' ? <ActivityIndicator style={styles.spinner} /> : null}
      {state.status === 'error' ? (
        <Text accessibilityRole="alert" style={styles.message}>{state.message}</Text>
      ) : null}

      {state.status === 'ready' ? (
        <>
          <Text style={styles.summary}>
            {summary.total} bookings · {summary.events} events · {summary.confirmed} confirmed · {summary.unconfirmed} not
            confirmed · {summary.cancelled} cancelled · {summary.showed} showed
          </Text>
          {summary.latestSync ? (
            <Text style={styles.updated}>Updated {new Date(summary.latestSync).toLocaleString()}</Text>
          ) : null}
          {groups.length === 0 ? <Text style={styles.message}>No bookings match these filters.</Text> : null}
          {groups.map((group) => (
            <View key={group.key} style={styles.event}>
              <Text style={styles.eventTitle}>
                {group.first.eventName} · {group.first.manifest || group.first.rep}
              </Text>
              <Text style={styles.eventSub}>
                {[eventDates(group.first), group.first.city, `${group.rows.length} bookings`].filter((part) => part !== '').join(' · ')}
              </Text>
              {group.rows.map((row) => (
                <BookingBlock
                  key={row.rowId}
                  row={row}
                  open={openId === row.rowId}
                  onToggle={() => setOpenId((current) => (current === row.rowId ? null : row.rowId))}
                />
              ))}
            </View>
          ))}
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  list: {
    padding: 24,
  },
  note: {
    fontSize: 15,
    marginBottom: 12,
  },
  search: {
    borderWidth: 1,
    fontSize: 16,
    marginBottom: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  choice: {
    borderColor: '#999',
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  choiceOn: {
    backgroundColor: '#111',
    borderColor: '#111',
  },
  choiceText: {
    fontSize: 14,
  },
  choiceTextOn: {
    color: '#fff',
  },
  pressed: {
    opacity: 0.7,
  },
  spinner: {
    marginTop: 24,
  },
  message: {
    fontSize: 16,
    marginTop: 12,
    textAlign: 'center',
  },
  summary: {
    fontSize: 15,
    marginTop: 8,
  },
  updated: {
    color: '#555',
    fontSize: 13,
    marginTop: 4,
  },
  event: {
    borderTopWidth: 2,
    marginTop: 20,
    paddingTop: 10,
  },
  eventTitle: {
    fontSize: 18,
    fontWeight: '600',
  },
  eventSub: {
    color: '#555',
    fontSize: 14,
    marginTop: 2,
  },
  booking: {
    borderTopColor: '#ddd',
    borderTopWidth: 1,
    marginTop: 10,
    paddingTop: 8,
  },
  bookingHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  client: {
    flexShrink: 1,
    fontSize: 16,
    fontWeight: '600',
  },
  status: {
    color: '#8a5a00',
    fontSize: 14,
    marginLeft: 8,
  },
  statusConfirmed: {
    color: '#067647',
  },
  statusCancelled: {
    color: '#b42318',
  },
  detail: {
    fontSize: 15,
    marginTop: 3,
  },
});
