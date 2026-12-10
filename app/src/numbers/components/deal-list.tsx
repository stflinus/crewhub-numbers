import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { dealAssigneeView, directoryView, type AppScreen } from '../lib/access';
import { useEmployeeSession } from '../lib/employee-session';
import { importManifestDeals } from '../lib/import-manifest-deals';
import { civilDateFromInstant, clearedDateRange, type DateRangeFilter } from '../lib/date-range';
import { clearedDealFilters, matchingDeals, type DealFilters } from '../lib/filter-deals';
import { loadDeals } from '../lib/load-deals';
import { loadPaymentConfirmations } from '../lib/load-payment-confirmations';
import { loadSalesProjects } from '../lib/load-projects';
import { paymentConfirmationText, type PaymentConfirmation } from '../lib/payment-confirmations';
import { dealStatusLabel, type DealRow, type DealStatus } from '../lib/parse-deals';
import { buildProjectDealReport, formatMoneyCents } from '../lib/financial-report';
import type { SalesProject } from '../lib/parse-projects';
import { DateRangeFilterControls } from './date-range-filter';
import { DealCorrectionEditor } from './deal-correction-editor';
import { DealFiltersBar } from './deal-filters';
import { DealNotes } from './deal-notes';
import { DealOfficeFinanceEditor } from './deal-office-finance';
import { DealStatusControl } from './deal-status';
import { TeamLeadCorrectionActions } from './team-lead-correction-actions';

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
  confirmation,
  deal,
  onStatus,
  correction,
  teamLeadReview,
  officeFinance,
}: {
  deal: DealRow;
  confirmation?: PaymentConfirmation;
  onStatus?: (dealId: string, status: DealStatus) => void;
  correction?: { view: 'ids' | 'names'; isFinalApprover: boolean; onChanged: () => void };
  teamLeadReview?: { onChanged: () => void };
  officeFinance?: boolean;
}) {
  const client = [deal.clientGivenName, deal.clientFamilyName].filter((part) => part !== '').join(' ');
  return (
    <View style={styles.deal}>
      <Text style={styles.show}>{deal.showName}</Text>
      <Text style={styles.booking}>{deal.bookingId === '' ? 'No booking ID' : `Booking ID ${deal.bookingId}`}</Text>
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
      {paymentConfirmationText(deal.confirmedStatus, confirmation)
        ? line('Payment confirmation', paymentConfirmationText(deal.confirmedStatus, confirmation) ?? '')
        : null}
      {onStatus ? (
        <DealStatusControl
          dealId={deal.dealId}
          onChanged={(status) => onStatus(deal.dealId, status)}
          status={deal.confirmedStatus}
        />
      ) : null}
      {correction ? (
        <DealCorrectionEditor
          deal={deal}
          isFinalApprover={correction.isFinalApprover}
          onChanged={correction.onChanged}
          view={correction.view}
        />
      ) : null}
      {teamLeadReview ? <TeamLeadCorrectionActions deal={deal} onChanged={teamLeadReview.onChanged} /> : null}
      {officeFinance ? <DealOfficeFinanceEditor dealId={deal.dealId} /> : null}
      {line('Appointment CONF/CXL', deal.appointmentConfCxl)}
      {line('Road team', deal.roadTeams)}
      {line('Reps', deal.assigneeNames ?? deal.assigneeIds)}
      <DealNotes dealId={deal.dealId} />
    </View>
  );
}

export function DealList({ source }: { source: DealSource }) {
  const session = useEmployeeSession();
  const view = dealAssigneeView(session.roles, source);
  const [loaded, setLoaded] = useState<{ key: string; state: DealState } | null>(null);
  const [filters, setFilters] = useState<DealFilters>(clearedDealFilters);
  const [dateRange, setDateRange] = useState<DateRangeFilter>(clearedDateRange);
  const [query, setQuery] = useState('');
  const [officeStatus, setOfficeStatus] = useState<'all' | DealStatus>('all');
  const [projectId, setProjectId] = useState('all');
  const [projects, setProjects] = useState<SalesProject[]>([]);
  const [reloadToken, setReloadToken] = useState(0);
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState('');
  const [confirmations, setConfirmations] = useState<PaymentConfirmation[]>([]);
  const isAdmin = session.roles.includes('admin');
  const isSupport = session.roles.includes('support');
  const canEditOfficeFinance = isAdmin || isSupport;
  const isFinalApprover = session.roles.includes('final_approver');
  const peopleView = directoryView(session.roles) ?? 'ids';
  const loadKey = `${session.accountId ?? ''}:${source}:${view}:${reloadToken}`;
  const state: DealState = loaded?.key === loadKey ? loaded.state : { status: 'loading' };

  useEffect(() => {
    if (source !== 'all-deals') return;
    let cancelled = false;
    void loadSalesProjects(true)
      .then((next) => {
        if (!cancelled) setProjects(next);
      })
      .catch(() => {
        if (!cancelled) setProjects([]);
      });
    return () => {
      cancelled = true;
    };
  }, [source]);

  useEffect(() => {
    if (!session.accountId) return;
    let cancelled = false;
    const key = `${session.accountId}:${source}:${view}:${reloadToken}`;
    void Promise.all([loadDeals(source, view), loadPaymentConfirmations()]).then(([result, payments]) => {
      if (cancelled) {
        return;
      }
      if (result.state === 'error') {
        const message =
          result.kind === 'network'
            ? 'Could not load deals. Check your connection and try again.'
            : 'The deal list could not be shown.';
        setLoaded({ key, state: { status: 'error', message } });
        return;
      }
      setLoaded({ key, state: { status: 'ready', rows: result.rows } });
      setConfirmations(payments.state === 'ready' ? payments.rows : []);
    });
    return () => {
      cancelled = true;
    };
  }, [source, view, reloadToken, session.accountId]);

  /** Reloads the list in place after an office correction so the open editor keeps its place. */
  function refreshDeals() {
    if (!session.accountId) return;
    const key = loadKey;
    void loadDeals(source, view).then((result) => {
      if (result.state === 'ready') {
        setLoaded({ key, state: { status: 'ready', rows: result.rows } });
      }
    });
  }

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

  const selectedProject = projects.find((project) => project.id === projectId) ?? null;
  const projectShowIds = selectedProject ? new Set(selectedProject.showIds) : null;
  const readyRows = state.status === 'ready' ? state.rows : [];
  const projectScopedRows = useMemo(
    () => (source === 'all-deals' && projectShowIds
      ? readyRows.filter((deal) => projectShowIds.has(deal.showId))
      : readyRows),
    [source, projectShowIds, readyRows],
  );
  const showDates = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const project of projects) {
      for (const showRow of project.shows) {
        map.set(showRow.id, civilDateFromInstant(showRow.startsAt));
      }
    }
    return map;
  }, [projects]);
  const dateScopedProjectRows = useMemo(
    () => matchingDeals(projectScopedRows, { ...clearedDealFilters, dateRange }, showDates),
    [projectScopedRows, dateRange, showDates],
  );
  const projectDealReport = selectedProject ? buildProjectDealReport(dateScopedProjectRows) : null;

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
  const needle = query.trim().toLocaleLowerCase('en-US');
  const matchedIds = new Set(
    (source === 'all-deals'
      ? matchingDeals(projectScopedRows, { ...filters, dateRange }, showDates)
      : state.rows)
      .filter((deal) => {
        if (source !== 'all-deals') return true;
        if (officeStatus !== 'all' && deal.confirmedStatus !== officeStatus) return false;
        if (needle === '') return true;
        const text = [
          deal.bookingId,
          deal.showName,
          deal.clientGivenName,
          deal.clientFamilyName,
          deal.clientEmail,
          deal.clientCell,
          deal.salePrice,
          dealStatusLabel(deal.confirmedStatus),
          deal.assigneeNames ?? '',
          ...deal.assignees.flatMap((rep) => (rep.sourceName ? [rep.sourceName] : [])),
        ].join(' ').toLocaleLowerCase('en-US');
        return text.includes(needle);
      })
      .map((deal) => deal.dealId),
  );
  return (
    <ScrollView
      contentContainerStyle={state.rows.length === 0 ? styles.container : styles.list}
      keyboardShouldPersistTaps="handled"
      removeClippedSubviews={false}
      style={styles.screen}
    >
      {source === 'all-deals' && isAdmin ? (
        <Pressable accessibilityRole="button" disabled={importing} onPress={() => void importWrittenDeals()} style={styles.choice}>
          <Text>{importing ? 'Importing…' : 'Import written deals'}</Text>
        </Pressable>
      ) : null}
      {importMessage !== '' ? <Text style={styles.detail}>{importMessage}</Text> : null}
      {source === 'all-deals' ? (
        <>
          <DateRangeFilterControls value={dateRange} onChange={setDateRange} />
          <TextInput
            accessibilityLabel="Search deals"
            autoCapitalize="none"
            onChangeText={setQuery}
            placeholder="Booking, client, or rep"
            style={styles.search}
            value={query}
          />
          <Text style={styles.detail}>Project</Text>
          <View style={styles.statusRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: projectId === 'all' }}
              onPress={() => setProjectId('all')}
              style={[styles.choice, projectId === 'all' && styles.statusOn]}
            >
              <Text>All projects</Text>
            </Pressable>
            {projects.map((project) => (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: projectId === project.id }}
                key={project.id}
                onPress={() => setProjectId(project.id)}
                style={[styles.choice, projectId === project.id && styles.statusOn]}
              >
                <Text>{project.name}</Text>
              </Pressable>
            ))}
          </View>
          {selectedProject && projectDealReport ? (
            <View style={styles.deal}>
              <Text style={styles.show}>Project deal report · {selectedProject.name}</Text>
              <Text style={styles.detail}>
                Paid in Full: {projectDealReport.paidCount} · {formatMoneyCents(projectDealReport.paidSaleCents)}
              </Text>
              <Text style={styles.detail}>
                Unpaid written: {projectDealReport.unpaidCount} · {formatMoneyCents(projectDealReport.unpaidSaleCents)}
              </Text>
            </View>
          ) : null}
          <Text style={styles.detail}>Office status</Text>
          <View style={styles.statusRow}>
            {(['all', 'paid_in_full', 'canceled'] as const).map((status) => (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: officeStatus === status }}
                key={status}
                onPress={() => setOfficeStatus(status)}
                style={[styles.choice, officeStatus === status && styles.statusOn]}
              >
                <Text>{status === 'all' ? 'All statuses' : dealStatusLabel(status)}</Text>
              </Pressable>
            ))}
          </View>
          <DealFiltersBar filters={filters} onChange={setFilters} rows={projectScopedRows} />
          <Text style={styles.detail}>{matchedIds.size} of {projectScopedRows.length} written deals. Rep names can be unmatched to an employee.</Text>
        </>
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
              confirmation={confirmations.find((row) => row.dealId === deal.dealId)}
              correction={
                source === 'all-deals'
                  ? { view: peopleView, isFinalApprover, onChanged: refreshDeals }
                  : undefined
              }
              teamLeadReview={
                source === 'team-deals' ? { onChanged: refreshDeals } : undefined
              }
              deal={deal}
              officeFinance={source === 'all-deals' && canEditOfficeFinance}
              onStatus={
                source === 'all-deals'
                  ? (dealId, status) => {
                      setLoaded((current) => {
                        if (!current || current.key !== loadKey || current.state.status !== 'ready') {
                          return current;
                        }
                        return {
                          key: current.key,
                          state: {
                            status: 'ready',
                            rows: current.state.rows.map((row) =>
                              row.dealId === dealId ? { ...row, confirmedStatus: status } : row,
                            ),
                          },
                        };
                      });
                      void loadPaymentConfirmations().then((payments) => {
                        if (payments.state === 'ready') {
                          setConfirmations(payments.rows);
                        }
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
  search: {
    borderWidth: 1,
    fontSize: 16,
    marginBottom: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  statusRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  statusOn: {
    borderColor: '#111',
  },
});
