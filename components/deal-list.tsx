import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { dealAssigneeView, type AppScreen } from '../lib/access';
import { useEmployeeSession } from '../lib/employee-session';
import { importManifestDeals } from '../lib/import-manifest-deals';
import { clearedDealFilters, matchingDeals, type DealFilters } from '../lib/filter-deals';
import { loadDeals } from '../lib/load-deals';
import { dealStatusLabel, type DealRow, type DealStatus } from '../lib/parse-deals';
import { DealFiltersBar } from './deal-filters';
import { DealNotes } from './deal-notes';
import { DealStatusControl } from './deal-status';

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

function optionalLine(label: string, value: string | null) {
  if (value === null) {
    return null;
  }
  return line(label, value);
}

function DealBlock({
  deal,
  onStatus,
}: {
  deal: DealRow;
  onStatus?: (dealId: string, status: DealStatus) => void;
}) {
  const client = [deal.clientGivenName, deal.clientFamilyName].filter((part) => part !== '').join(' ');
  return (
    <View style={styles.deal}>
      <Text style={styles.show}>{deal.showName}</Text>
      <Text style={styles.booking}>Booking ID {deal.bookingId}</Text>
      {line('Client', client)}
      {line('Email', deal.clientEmail)}
      {line('Cell', deal.clientCell)}
      {optionalLine('Location', deal.location)}
      {optionalLine('Appointment time', deal.appointmentTime)}
      {optionalLine('Resort', deal.resortName)}
      {optionalLine('Caller', deal.callerName)}
      {optionalLine('Booking date', deal.bookingDate)}
      {optionalLine('Source notes', deal.sourceNotes)}
      {line('Category', deal.showCode)}
      {line('Sale price', `$${deal.salePrice}`)}
      {line('Deal status', dealStatusLabel(deal.confirmedStatus))}
      {onStatus ? (
        <DealStatusControl
          dealId={deal.dealId}
          onChanged={(status) => onStatus(deal.dealId, status)}
          status={deal.confirmedStatus}
        />
      ) : null}
      {line('Appointment CONF/CXL', deal.appointmentConfCxl)}
      {line('Road team', deal.roadTeams)}
      {line('Reps', deal.assigneeNames ?? deal.assigneeIds)}
      <DealNotes dealId={deal.dealId} />
    </View>
  );
}

export function DealList({ source }: { source: DealSource }) {
  const session = useEmployeeSession();
  const view = dealAssigneeView(session.employee?.roles ?? [], source);
  const [state, setState] = useState<DealState>({ status: 'loading' });
  const [filters, setFilters] = useState<DealFilters>(clearedDealFilters);
  const [reloadToken, setReloadToken] = useState(0);
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState('');
  const isAdmin = (session.employee?.roles ?? []).includes('admin');

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    void loadDeals(source, view).then((result) => {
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
  }, [source, view, reloadToken]);

  async function importWrittenDeals() {
    if (!isAdmin || importing) {
      return;
    }
    setImporting(true);
    setImportMessage('');
    const result = await importManifestDeals();
    setImporting(false);
    if (result.state === 'error') {
      setImportMessage(
        result.kind === 'network'
          ? 'Could not import the manifest deals. Check your connection and try again.'
          : 'The manifest deals could not be imported.',
      );
      return;
    }
    setImportMessage(`Imported ${result.dealCount} written deals.`);
    setReloadToken((current) => current + 1);
  }

  if (state.status === 'loading') {
    return (
      <ScrollView contentContainerStyle={styles.container} style={styles.screen}>
        <ActivityIndicator />
        <Text style={styles.message}>Loading deals…</Text>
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
  const matchedIds = new Set(
    (source === 'all-deals' ? matchingDeals(state.rows, filters) : state.rows).map((deal) => deal.dealId),
  );
  return (
    <ScrollView
      contentContainerStyle={state.rows.length === 0 ? styles.container : styles.list}
      keyboardShouldPersistTaps="handled"
      removeClippedSubviews={false}
      style={styles.screen}
    >
      <Text style={styles.note}>
        {source === 'all-deals'
          ? 'Support and admin can set Pending, Paid in Full, or Canceled. The change is stored immediately and does not need approval.'
          : 'Deal status is shown here. Only support and admin can change a deal.'}
      </Text>
      {source === 'all-deals' && isAdmin ? (
        <Pressable accessibilityRole="button" disabled={importing} onPress={() => void importWrittenDeals()} style={styles.choice}>
          <Text>{importing ? 'Importing…' : 'Import written deals'}</Text>
        </Pressable>
      ) : null}
      {importMessage !== '' ? <Text style={styles.detail}>{importMessage}</Text> : null}
      {source === 'all-deals' ? (
        <DealFiltersBar filters={filters} onChange={setFilters} rows={state.rows} />
      ) : null}
      {state.rows.length === 0 ? (
        <Text style={styles.message}>No deals were returned.</Text>
      ) : source === 'all-deals' && matchedIds.size === 0 ? (
        <Text style={styles.message}>No deals match these filters.</Text>
      ) : null}
      {state.rows.map((deal) => {
        const shown = matchedIds.has(deal.dealId);
        return (
          <View key={deal.dealId} style={shown ? undefined : styles.hidden}>
            <DealBlock
              deal={deal}
              onStatus={
                source === 'all-deals'
                  ? (dealId, status) => {
                      setState((current) => {
                        if (current.status !== 'ready') {
                          return current;
                        }
                        return {
                          status: 'ready',
                          rows: current.rows.map((row) =>
                            row.dealId === dealId ? { ...row, confirmedStatus: status } : row,
                          ),
                        };
                      });
                    }
                  : undefined
              }
            />
          </View>
        );
      })}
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
  note: {
    fontSize: 15,
    marginBottom: 16,
  },
  message: {
    fontSize: 16,
    marginTop: 12,
    textAlign: 'center',
  },
  hidden: {
    display: 'none',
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
  choice: {
    borderWidth: 1,
    marginBottom: 12,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
});
