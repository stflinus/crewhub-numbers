import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { loadActiveDealOfficeCorrections } from '../lib/load-deal-corrections';
import { loadPaymentConfirmations } from '../lib/load-payment-confirmations';
import { loadConfirmedRoadTeams } from '../lib/load-report-teams';
import { loadReportSnapshot, syncReportSnapshot } from '../lib/load-report-snapshot';
import { reportPayments } from '../lib/payment-confirmations';
import {
  applyOfficeCorrectionsToSnapshot,
  parseReportShowKey,
  reportHeaders,
  reportRecords,
  reportShowKey,
  reportTeamLeads,
  type SavedReportShow,
  type SavedReportSnapshot,
} from '../lib/report-snapshot';
import {
  averageConfirmedPaidSale,
  averageWrittenSale,
  buildCallCenterReport,
  buildShowReport,
  callCenterShare,
  callCenterShowRate,
  cancellationPercentage,
  type CallCenterMetrics as CallCenterMetricCounts,
  CONFIRMED_PAID_NOTE,
  formatCents,
  formatPercent,
  formatRational,
  formatRationalCents,
  officeMetric,
  reduceRational,
  reportAsOf,
  selectionTitle,
  tourReasonEntries,
  unavailableReportMetrics,
  type ConfirmedRoadTeam,
  type MetricGroup,
  type ReportPayment,
  type ShowSelection,
  type TourReasonCategory,
} from '../lib/show-report';
function labeledNames(shows: readonly SavedReportShow[], field: 'presenterName' | 'directorName'): string[] {
  return [...new Set(shows.flatMap((show) => (show[field] ? [show[field]] : [])))].sort((left, right) => left.localeCompare(right));
}

type ReportState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'empty'; message: string }
  | { status: 'ready'; snapshot: SavedReportSnapshot; teams: ConfirmedRoadTeam[]; teamsUnavailable: boolean };

export function ShowReportPanel({ canSync = false }: { canSync?: boolean }) {
  const [state, setState] = useState<ReportState>({ status: 'loading' });
  const [mode, setMode] = useState<'road' | 'call-center'>('road');
  const [rep, setRep] = useState<string | null>(null);
  const [teamId, setTeamId] = useState<string | null>(null);
  const [callTeam, setCallTeam] = useState<string | null>(null);
  const [showKey, setShowKey] = useState('ytd');
  const [presenter, setPresenter] = useState<string | null>(null);
  const [director, setDirector] = useState<string | null>(null);
  const [payments, setPayments] = useState<ReportPayment[]>([]);
  const [officeStatus, setOfficeStatus] = useState<'ready' | 'unavailable'>('unavailable');
  const [paymentMessage, setPaymentMessage] = useState<string | null>(null);
  const [correctionMessage, setCorrectionMessage] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  function applyLoad(
    snapshot: Awaited<ReturnType<typeof loadReportSnapshot>>,
    teams: Awaited<ReturnType<typeof loadConfirmedRoadTeams>>,
    corrections: Awaited<ReturnType<typeof loadActiveDealOfficeCorrections>>,
  ) {
    if (snapshot.state === 'error') {
      setState({
        status: 'error',
        message:
          snapshot.kind === 'network'
            ? 'Could not load the saved report. Check your connection and try again.'
            : 'The saved report could not be shown.',
      });
      return;
    }
    if (snapshot.state === 'empty') {
      setState({
        status: 'empty',
        message: snapshot.lastFailure
          ? `No saved report is published. The latest sync failed: ${snapshot.lastFailure.message}`
          : 'No saved report yet. Sync the manifest to publish one.',
      });
      return;
    }
    setState({
      status: 'ready',
      snapshot: corrections.state === 'ready' ? applyOfficeCorrectionsToSnapshot(snapshot.snapshot, corrections.rows) : snapshot.snapshot,
      teams: teams.state === 'ready' ? teams.teams : [],
      teamsUnavailable: teams.state === 'unavailable',
    });
  }

  useEffect(() => {
    let cancelled = false;
    void Promise.all([loadReportSnapshot(), loadConfirmedRoadTeams(), loadPaymentConfirmations(), loadActiveDealOfficeCorrections()]).then(([snapshot, teams, confirmations, corrections]) => {
      if (!cancelled) {
        applyLoad(snapshot, teams, corrections);
        setCorrectionMessage(corrections.state === 'ready' ? null : 'Office corrections could not be loaded. Report numbers show the saved manifest values.');
        if (confirmations.state === 'ready') {
          setPayments(reportPayments(confirmations.rows));
          setOfficeStatus('ready');
          setPaymentMessage(null);
        } else {
          setPayments([]);
          setOfficeStatus('unavailable');
          setPaymentMessage('Payment confirmations could not be loaded. Confirmed paid and canceled amounts are omitted.');
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function sync() {
    setSyncing(true);
    setSyncMessage(null);
    const result = await syncReportSnapshot();
    const [snapshot, teams, confirmations, corrections] = await Promise.all([loadReportSnapshot(), loadConfirmedRoadTeams(), loadPaymentConfirmations(), loadActiveDealOfficeCorrections()]);
    applyLoad(snapshot, teams, corrections);
    setCorrectionMessage(corrections.state === 'ready' ? null : 'Office corrections could not be loaded. Report numbers show the saved manifest values.');
    if (confirmations.state === 'ready') {
      setPayments(reportPayments(confirmations.rows));
      setOfficeStatus('ready');
      setPaymentMessage(null);
    } else {
      setPayments([]);
      setOfficeStatus('unavailable');
      setPaymentMessage('Payment confirmations could not be loaded. Confirmed paid and canceled amounts are omitted.');
    }
    setSyncMessage(result.state === 'ready' ? 'The saved report was updated.' : result.message);
    setSyncing(false);
  }

  if (state.status === 'loading') {
    return (
      <ScrollView contentContainerStyle={styles.centered}>
        <ActivityIndicator />
        <Text style={styles.message}>Loading the show report…</Text>
      </ScrollView>
    );
  }
  if (state.status === 'error' || state.status === 'empty') {
    return (
      <ScrollView contentContainerStyle={styles.centered}>
        <Text accessibilityRole="alert" style={styles.message}>
          {state.message}
        </Text>
        {canSync ? (
          <Pressable accessibilityRole="button" disabled={syncing} onPress={() => void sync()} style={styles.detailsButton}>
            <Text style={styles.heading}>{syncing ? 'Syncing…' : 'Sync manifest'}</Text>
          </Pressable>
        ) : null}
        {syncMessage ? <Text style={styles.note}>{syncMessage}</Text> : null}
      </ScrollView>
    );
  }

  const selected = showKey === 'ytd' ? null : parseReportShowKey(showKey);
  const showSelection: ShowSelection = selected?.sheetId ?? 'ytd';
  const records = reportRecords(state.snapshot);
  const teamLeads = reportTeamLeads(state.snapshot);
  const asOf = reportAsOf(new Date());
  const report = buildShowReport({
    records,
    mappings: state.teams,
    rep,
    teamId,
    teamLeads,
    showSelection,
    spreadsheetId: selected?.spreadsheetId,
    asOf,
    missingShows: state.snapshot.missingShows,
    outsideColumnRows: state.snapshot.shows.flatMap((show) => show.outsideColumnRows),
    coverage: null,
    coverages: state.snapshot.shows.map((show) => ({ showName: show.tab, coverage: show.coverage })),
    presenter,
    director,
    headers: reportHeaders(state.snapshot),
    payments,
    officeStatus,
  });
  const callCenter = buildCallCenterReport({
    records,
    showSelection,
    spreadsheetId: selected?.spreadsheetId,
    asOf,
    team: callTeam,
    presenter,
    director,
    headers: reportHeaders(state.snapshot),
  });
  const selectedShow = selected
    ? state.snapshot.shows.find((show) => show.spreadsheetId === selected.spreadsheetId && show.sheetId === selected.sheetId)
    : undefined;
  const showLabel = showSelection === 'ytd' ? 'YTD — loaded shows' : (selectedShow?.tab ?? 'YTD — loaded shows');
  const teamName = report.teams.find((team) => team.teamId === teamId)?.teamName ?? null;
  const title =
    mode === 'road' ? selectionTitle(showLabel, rep, teamName) : selectionTitle(showLabel, callTeam, null);
  const includedShows = mode === 'road' ? report.includedShows : callCenter.includedShows;
  return (
    <ScrollView contentContainerStyle={styles.list}>
      <ChoiceRow
        label="Report"
        value={mode}
        choices={[
          { id: 'road', label: 'Road reps' },
          { id: 'call-center', label: 'Call-center teams' },
        ]}
        onChange={(next) => setMode(next === 'call-center' ? 'call-center' : 'road')}
      />
      <Text style={styles.note}>
        Saved {new Date(state.snapshot.syncedAt).toLocaleString()}.{' '}
        {state.snapshot.incomplete ? 'Coverage is incomplete.' : 'Coverage is complete for the saved shows.'}
      </Text>
      {state.snapshot.lastFailure ? (
        <Text style={styles.note}>
          The latest sync failed: {state.snapshot.lastFailure.message} This report is still the earlier save.
        </Text>
      ) : null}
      {state.snapshot.access === 'delayed' ? (
        <Text style={styles.note}>
          Aggregate numbers include completed reporting weeks through {state.snapshot.releaseThrough}. Newer weeks are not included.
        </Text>
      ) : null}
      {canSync ? (
        <Pressable accessibilityRole="button" disabled={syncing} onPress={() => void sync()} style={styles.detailsButton}>
          <Text style={styles.heading}>{syncing ? 'Syncing…' : 'Sync manifest'}</Text>
        </Pressable>
      ) : null}
      {syncMessage ? <Text style={styles.note}>{syncMessage}</Text> : null}
      <ChoiceRow
        label="Show"
        value={selected ? reportShowKey(selected.spreadsheetId, selected.sheetId) : 'ytd'}
        choices={[
          { id: 'ytd', label: 'YTD — loaded shows' },
          ...state.snapshot.shows.map((show) => ({
            id: reportShowKey(show.spreadsheetId, show.sheetId),
            label: show.tab,
          })),
        ]}
        onChange={(next) => {
          if (next === 'ytd') {
            setShowKey('ytd');
            return;
          }
          const parsed = parseReportShowKey(next);
          setShowKey(
            parsed &&
              state.snapshot.shows.some((show) => show.spreadsheetId === parsed.spreadsheetId && show.sheetId === parsed.sheetId)
              ? next
              : 'ytd',
          );
        }}
      />
      {mode === 'road' ? (
        <>
          <ChoiceRow
            label="Road team"
            value={teamId ?? 'all'}
            choices={[
              { id: 'all', label: 'All road teams' },
              ...report.teams.map((team) => ({ id: team.teamId, label: team.teamName })),
            ]}
            onChange={(next) => setTeamId(next === 'all' ? null : next)}
          />
          <ChoiceRow
            label="Rep"
            value={rep ?? 'all'}
            choices={[{ id: 'all', label: 'All reps' }, ...report.repNames.map((name) => ({ id: name, label: name }))]}
            onChange={(next) => setRep(next === 'all' ? null : next)}
          />
          {state.teamsUnavailable ? (
            <Text style={styles.note}>Road teams are unavailable.</Text>
          ) : report.teams.length === 0 ? (
            <Text style={styles.note}>No confirmed road teams.</Text>
          ) : null}
        </>
      ) : (
        <ChoiceRow
          label="Call-center team"
          value={callTeam ?? 'all'}
          choices={[
            { id: 'all', label: 'All call-center teams' },
            ...callCenter.teamNames.map((name) => ({ id: name, label: name })),
          ]}
          onChange={(next) => setCallTeam(next === 'all' ? null : next)}
        />
      )}
      <ChoiceRow
        label="Presenter"
        value={presenter ?? 'all'}
        choices={[
          { id: 'all', label: 'All presenters' },
          ...labeledNames(state.snapshot.shows, 'presenterName').map((name) => ({ id: name, label: name })),
        ]}
        onChange={(next) => setPresenter(next === 'all' ? null : next)}
      />
      <ChoiceRow
        label="Director"
        value={director ?? 'all'}
        choices={[
          { id: 'all', label: 'All directors' },
          ...labeledNames(state.snapshot.shows, 'directorName').map((name) => ({ id: name, label: name })),
        ]}
        onChange={(next) => setDirector(next === 'all' ? null : next)}
      />
      <Text style={styles.note}>{CONFIRMED_PAID_NOTE}</Text>
      {paymentMessage ? <Text style={styles.note}>{paymentMessage}</Text> : null}
      {correctionMessage ? <Text style={styles.note}>{correctionMessage}</Text> : null}
      <Text style={styles.heading}>{title}</Text>
      {showSelection === 'ytd' ? (
        <Text style={styles.note}>
          Includes {includedShows.length === 0 ? 'no loaded shows' : includedShows.join(', ')}. The full year is not
          loaded.
        </Text>
      ) : null}
      {mode === 'road' ? (
        <GroupMetrics group={report.selected} officeStatus={report.officeStatus} />
      ) : (
        <CallCenterMetrics metrics={callCenter.selected} reasons={callCenter.reasons} />
      )}
      {mode === 'road' ? (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: detailsOpen }}
        onPress={() => setDetailsOpen((open) => !open)}
        style={styles.detailsButton}
      >
        <Text style={styles.heading}>Details</Text>
      </Pressable>
      ) : null}
      {mode === 'road' && detailsOpen ? (
        <View>
          <Text style={styles.subheading}>Full show</Text>
          <Metric label="Attended tours" value={String(report.reconciliation.tours)} />
          <Metric label="YES tours" value={String(report.reconciliation.yesTours)} />
          <Metric label="POP tours" value={String(report.reconciliation.popTours)} />
          <Metric label="NQ tours" value={String(report.reconciliation.nqTours)} />
          <Metric label="Written deals" value={String(report.reconciliation.deals)} />
          <Metric label="Written sales" value={formatCents(report.reconciliation.salesCents)} />
          <Metric label="Confirmed paid deals" value={officeMetric(report.officeStatus, String(report.reconciliation.paidDeals))} />
          <Metric label="Confirmed paid sales" value={officeMetric(report.officeStatus, formatCents(report.reconciliation.paidSalesCents))} />
          <Metric label="Late confirmed sales, already included above" value={officeMetric(report.officeStatus, formatCents(report.reconciliation.lateSalesCents))} />
          <Metric label="Confirmed sales with no confirmation time, already included above" value={officeMetric(report.officeStatus, formatCents(report.reconciliation.untimedPaidSalesCents))} />
          <Metric label="Canceled deals" value={officeMetric(report.officeStatus, String(report.reconciliation.canceledDeals))} />
          <Metric label="Canceled sales" value={officeMetric(report.officeStatus, formatCents(report.reconciliation.canceledSalesCents))} />
          <Metric label="Cancellation percentage" value={officeMetric(report.officeStatus, report.reconciliation.deals === 0 ? 'Unavailable. No written deals.' : formatPercent({ n: report.reconciliation.canceledDeals, d: 1 }, { n: report.reconciliation.deals, d: 1 }))} />
          <Metric label="Average confirmed paid sale" value={officeMetric(report.officeStatus, report.reconciliation.paidDeals === 0 ? 'Unavailable. No confirmed paid deals.' : formatRationalCents(reduceRational(report.reconciliation.paidSalesCents, report.reconciliation.paidDeals)))} />
          <Metric label="Allocated sales" value={formatCents(report.reconciliation.allocatedSalesCents)} />
          <Metric label="Unallocated sales" value={formatCents(report.reconciliation.unallocatedSalesCents)} />
          <Text style={styles.note}>
            Read {state.snapshot.shows[0]?.range ?? 'the saved rows'}.{' '}
            {state.snapshot.shows[0]?.coverage?.complete
              ? `The first saved show covers all ${state.snapshot.shows[0].coverage.gridRows} rows and ${state.snapshot.shows[0].coverage.gridColumns} columns.`
              : 'Full-tab coverage is not confirmed.'}
          </Text>
          <Text style={styles.note}>
            Close percentage = written deal credit ÷ tour credit for that category. Confirmed paid sales are not added
            to that percentage. POP and NQ percentages use attended tour credit. Average written sale = written sales ÷
            written deal credit. Cancellation percentage = canceled deal credit ÷ written deal credit. Canceled deals
            are not confirmed paid. Average confirmed paid sale = confirmed paid sales ÷ confirmed paid deal credit.
          </Text>
          <Text style={styles.subheading}>Data exceptions</Text>
          {report.exceptions.length === 0 ? (
            <Text style={styles.line}>No data exceptions.</Text>
          ) : (
            report.exceptions.map((exception) => (
              <Text key={`${exception.sourceRow}-${exception.reason}`} style={styles.line}>
                {exception.sourceRow > 0 ? `Row ${exception.sourceRow}` : 'Read'}
                {exception.bookingId !== '' ? `, booking ${exception.bookingId}` : ''}: {exception.reason}
                {exception.salesCents > 0 ? ` ${formatCents(exception.salesCents)} remains in the show total.` : ''}
              </Text>
            ))
          )}
          <Text style={styles.subheading}>Unavailable</Text>
          {unavailableReportMetrics.map((metric) => (
            <Text key={metric.name} style={styles.line}>
              {metric.name}: Unavailable. Needs {metric.needs}
            </Text>
          ))}
        </View>
      ) : mode === 'call-center' && state.snapshot.shows.some((show) => show.coverage === null || !show.coverage.complete) ? (
        <Text style={styles.note}>Full-tab coverage is not confirmed.</Text>
      ) : null}
    </ScrollView>
  );
}

function CallCenterMetrics({ metrics, reasons }: { metrics: CallCenterMetricCounts; reasons: { yes: TourReasonCategory; pop: TourReasonCategory; nq: TourReasonCategory } }) {
  const rate = callCenterShowRate(metrics);
  const share = (part: number) => callCenterShare(part, metrics.shown) ?? 'Unavailable. No shown tours.';
  return (
    <View>
      <Metric label="Confirmed appointments" value={String(metrics.confirmed)} />
      <Metric label="Shown tours" value={String(metrics.shown)} />
      <Metric label="Show rate" value={rate ?? 'Unavailable. No confirmed appointments.'} />
      <Metric label="YES tours" value={String(metrics.yes)} />
      <Metric label="POP tours" value={String(metrics.pop)} />
      <Metric label="NQ tours" value={String(metrics.nq)} />
      <Metric label="YES %" value={share(metrics.yes)} />
      <Metric label="POP %" value={share(metrics.pop)} />
      <Metric label="NQ %" value={share(metrics.nq)} />
      <Metric label="Purchase %" value={share(metrics.purchases)} />
      <Metric label="Confirmed paid sales" value="Listed with road reps. This view keeps written purchase counts." />
      <ReasonBreakdown title="YES tour reasons" category={reasons.yes} noneMessage="Unavailable. No YES tours." />
      <ReasonBreakdown title="POP tour reasons" category={reasons.pop} noneMessage="Unavailable. No POP tours." />
      <ReasonBreakdown title="NQ tour reasons" category={reasons.nq} noneMessage="Unavailable. No NQ tours." />
    </View>
  );
}

function ReasonBreakdown({ title, category, noneMessage }: { title: string; category: TourReasonCategory; noneMessage: string }) {
  const view = tourReasonEntries(category, noneMessage);
  return (
    <View>
      <Text style={styles.subheading}>{title}</Text>
      {view.message ? <Text style={styles.note}>{view.message}</Text> : null}
      {view.lines.map((line) => (
        <Metric key={`${title}-${line.reason}`} label={line.reason} value={line.value} />
      ))}
    </View>
  );
}

function ratioLabel(part: MetricGroup['tours'], whole: MetricGroup['tours'], empty: string): string {
  if (whole.n === 0) {
    return empty;
  }
  return formatPercent(part, whole);
}

function GroupMetrics({ group, officeStatus }: { group: MetricGroup; officeStatus: 'ready' | 'unavailable' }) {
  const average = averageWrittenSale(group);
  const paidAverage = averageConfirmedPaidSale(group);
  const cancellation = cancellationPercentage(group);
  return (
    <View>
      <Metric label="Tours" value={formatRational(group.tours)} />
      <Metric label="YES tours" value={formatRational(group.yesTours)} />
      <Metric label="POP tours" value={formatRational(group.popTours)} />
      <Metric label="NQ tours" value={formatRational(group.nqTours)} />
      <Metric label="Written deals" value={formatRational(group.deals)} />
      <Metric label="Written sales" value={formatRationalCents(group.sales)} />
      <Metric label="Confirmed paid deals" value={officeMetric(officeStatus, formatRational(group.paidDeals))} />
      <Metric label="Confirmed paid sales" value={officeMetric(officeStatus, formatRationalCents(group.paidSales))} />
      <Metric label="Late confirmed sales, already included above" value={officeMetric(officeStatus, formatRationalCents(group.lateSales))} />
      <Metric label="Confirmed sales with no confirmation time, already included above" value={officeMetric(officeStatus, formatRationalCents(group.untimedPaidSales))} />
      <Metric label="Canceled deals" value={officeMetric(officeStatus, formatRational(group.canceledDeals))} />
      <Metric label="Canceled sales" value={officeMetric(officeStatus, formatRationalCents(group.canceledSales))} />
      <Metric label="Cancellation percentage" value={officeMetric(officeStatus, cancellation ?? 'Unavailable. No written deals.')} />
      <Metric label="Average confirmed paid sale" value={officeMetric(officeStatus, paidAverage === null ? 'Unavailable. No confirmed paid deals.' : formatRationalCents(paidAverage))} />
      <Metric
        label="Close percentage, all attended"
        value={ratioLabel(group.deals, group.tours, 'Unavailable. No attended tours.')}
      />
      <Metric
        label="Close percentage, YES"
        value={ratioLabel(group.yesDeals, group.yesTours, 'Unavailable. No YES tours.')}
      />
      <Metric
        label="Close percentage, POP"
        value={ratioLabel(group.popDeals, group.popTours, 'Unavailable. No POP tours.')}
      />
      <Metric
        label="Close percentage, NQ"
        value={ratioLabel(group.nqDeals, group.nqTours, 'Unavailable. No NQ tours.')}
      />
      <Metric
        label="POP percentage"
        value={ratioLabel(group.popTours, group.tours, 'Unavailable. No attended tours.')}
      />
      <Metric
        label="NQ percentage"
        value={ratioLabel(group.nqTours, group.tours, 'Unavailable. No attended tours.')}
      />
      <Metric
        label="Average written sale"
        value={average === null ? 'Unavailable. No written deals.' : formatRationalCents(average)}
      />
    </View>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <Text style={styles.line}>
      {label}: {value}
    </Text>
  );
}

function ChoiceRow({
  label,
  value,
  choices,
  onChange,
}: {
  label: string;
  value: string;
  choices: readonly { id: string; label: string }[];
  onChange: (id: string) => void;
}) {
  return (
    <View style={styles.choices}>
      <Text style={styles.choiceLabel}>{label}</Text>
      {choices.map((choice) => {
        const selected = choice.id === value;
        return (
          <Pressable
            key={choice.id}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => onChange(choice.id)}
            style={selected ? styles.choiceSelected : styles.choice}
          >
            <Text style={styles.choiceText}>{choice.label}</Text>
          </Pressable>
        );
      })}
    </View>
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
  heading: {
    fontSize: 20,
    fontWeight: '600',
    marginTop: 16,
  },
  subheading: {
    fontSize: 17,
    fontWeight: '600',
    marginTop: 12,
  },
  note: {
    fontSize: 14,
    marginTop: 6,
  },
  line: {
    fontSize: 16,
    marginTop: 4,
  },
  message: {
    fontSize: 16,
    marginTop: 12,
    textAlign: 'center',
  },
  choices: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    marginBottom: 8,
  },
  choiceLabel: {
    fontSize: 16,
    fontWeight: '600',
    marginRight: 8,
  },
  choice: {
    borderColor: '#666',
    borderWidth: 1,
    borderRadius: 6,
    marginRight: 8,
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  choiceSelected: {
    borderColor: '#163',
    borderWidth: 1,
    borderRadius: 6,
    marginRight: 8,
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: '#e7f3ec',
  },
  choiceText: {
    fontSize: 15,
  },
  detailsButton: {
    alignSelf: 'flex-start',
  },
});
