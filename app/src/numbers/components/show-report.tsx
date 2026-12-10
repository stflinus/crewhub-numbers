import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { logQuietError } from '../../lib/errors';
import { summarizeOfficeFinance, type OfficeFinanceRow } from '../lib/deal-office-finance';
import { loadActiveDealOfficeCorrections } from '../lib/load-deal-corrections';
import { loadDealOfficeFinance } from '../lib/load-deal-office-finance';
import { loadPaymentConfirmations } from '../lib/load-payment-confirmations';
import { loadSalesLocations, loadSalesProjects } from '../lib/load-projects';
import { loadConfirmedRoadTeams } from '../lib/load-report-teams';
import { loadReportSnapshot, syncReportSnapshot } from '../lib/load-report-snapshot';
import { reportPayments } from '../lib/payment-confirmations';
import {
  locationMatchesShow,
  projectShowKeys,
  type SalesLocation,
  type SalesProject,
} from '../lib/parse-projects';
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
  formatCents,
  formatPercent,
  formatRational,
  formatRationalCents,
  groupReportExceptions,
  officeMetric,
  reduceRational,
  reportAsOf,
  selectionTitle,
  showInCustomDateRange,
  tourReasonEntries,
  UNAVAILABLE_VALUE,
  type ConfirmedRoadTeam,
  type MetricGroup,
  type ReportPayment,
  type ShowSelection,
  type TourReasonCategory,
} from '../lib/show-report';
import {
  clearedDateRange,
  dateRangeIsActive,
  dateRangeLabel,
  type DateRangeFilter,
} from '../lib/date-range';
import {
  buildCallCenterFinancialReport,
  buildPersonTourReport,
  formatParityMoney,
  formatParityRateBps,
  type PersonReportRole,
} from '../lib/parity-reporting';
import { DateRangeFilterControls } from './date-range-filter';
function labeledNames(shows: readonly SavedReportShow[], field: 'presenterName' | 'directorName'): string[] {
  const names = new Set<string>();
  for (const show of shows) {
    if (show[field]) {
      names.add(show[field]);
    }
    // Master column C is per tour; presenter and director are the same person for now.
    for (const entry of show.entries) {
      if (entry.kind !== 'record' || typeof entry.director !== 'string') {
        continue;
      }
      const trimmed = entry.director.trim();
      if (trimmed !== '') {
        names.add(trimmed);
      }
    }
  }
  return [...names].sort((left, right) => left.localeCompare(right));
}

function matchesReportFilters(
  show: { spreadsheetId: string; sheetId: number; tab: string },
  projectKeys: Set<string> | null,
  location: SalesLocation | null,
): boolean {
  if (projectKeys && !projectKeys.has(reportShowKey(show.spreadsheetId, show.sheetId))) return false;
  const locationLabel = show.tab.split(' — ')[0]?.trim() || null;
  return !location || locationMatchesShow(location.name, show.tab, locationLabel);
}

type ReportState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'empty'; message: string }
  | { status: 'ready'; snapshot: SavedReportSnapshot; teams: ConfirmedRoadTeam[]; teamsUnavailable: boolean };

export function ShowReportPanel({ canSync = false }: { canSync?: boolean }) {
  const [state, setState] = useState<ReportState>({ status: 'loading' });
  const [mode, setMode] = useState<'road' | 'call-center' | 'people'>('road');
  const [rep, setRep] = useState<string | null>(null);
  const [teamId, setTeamId] = useState<string | null>(null);
  const [callTeam, setCallTeam] = useState<string | null>(null);
  const [personRole, setPersonRole] = useState<PersonReportRole>('salesman');
  const [personName, setPersonName] = useState('');
  const [showKey, setShowKey] = useState('ytd');
  const [dateRange, setDateRange] = useState<DateRangeFilter>(clearedDateRange);
  const [presenter, setPresenter] = useState<string | null>(null);
  const [director, setDirector] = useState<string | null>(null);
  const [projects, setProjects] = useState<SalesProject[]>([]);
  const [locations, setLocations] = useState<SalesLocation[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [locationId, setLocationId] = useState<string | null>(null);
  const [payments, setPayments] = useState<ReportPayment[]>([]);
  const [officeStatus, setOfficeStatus] = useState<'ready' | 'unavailable'>('unavailable');
  const [financeRows, setFinanceRows] = useState<OfficeFinanceRow[]>([]);
  const [financeStatus, setFinanceStatus] = useState<'ready' | 'unavailable'>('unavailable');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const loggedExceptions = useRef<string | null>(null);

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

  function applySideLoads(
    confirmations: Awaited<ReturnType<typeof loadPaymentConfirmations>>,
    corrections: Awaited<ReturnType<typeof loadActiveDealOfficeCorrections>>,
    finance: Awaited<ReturnType<typeof loadDealOfficeFinance>>,
  ) {
    if (corrections.state !== 'ready') {
      void logQuietError('reports/office-corrections', 'Office corrections could not be loaded.', '/reports');
    }
    if (confirmations.state === 'ready') {
      setPayments(reportPayments(confirmations.rows));
      setOfficeStatus('ready');
    } else {
      setPayments([]);
      setOfficeStatus('unavailable');
      void logQuietError('reports/payment-confirmations', 'Payment confirmations could not be loaded.', '/reports');
    }
    if (finance.state === 'ready') {
      setFinanceRows(finance.rows);
      setFinanceStatus('ready');
    } else {
      setFinanceRows([]);
      setFinanceStatus('unavailable');
      void logQuietError('reports/office-finance', 'Office finance could not be loaded.', '/reports');
    }
  }

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      loadReportSnapshot(),
      loadConfirmedRoadTeams(),
      loadPaymentConfirmations(),
      loadActiveDealOfficeCorrections(),
      loadDealOfficeFinance(),
    ]).then(([snapshot, teams, confirmations, corrections, finance]) => {
      if (!cancelled) {
        applyLoad(snapshot, teams, corrections);
        applySideLoads(confirmations, corrections, finance);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadSalesProjects(true)
      .then((next) => {
        if (!cancelled) setProjects(next);
      })
      .catch(() => {
        void logQuietError('reports/projects', 'Projects could not be loaded.', '/reports');
      });
    void loadSalesLocations(false)
      .then((next) => {
        if (!cancelled) setLocations(next);
      })
      .catch(() => {
        void logQuietError('reports/locations', 'Locations could not be loaded.', '/reports');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (state.status !== 'ready' || showKey === 'ytd') return;
    const project = projects.find((item) => item.id === projectId) ?? null;
    const location = locations.find((item) => item.id === locationId) ?? null;
    const projectKeys = project ? projectShowKeys(project) : null;
    const remainsAvailable = state.snapshot.shows.some(
      (show) => reportShowKey(show.spreadsheetId, show.sheetId) === showKey
        && matchesReportFilters(show, projectKeys, location)
        && showInCustomDateRange(show.showStart, dateRange),
    );
    if (!remainsAvailable) setShowKey('ytd');
  }, [state, showKey, projects, locations, projectId, locationId, dateRange]);

  useEffect(() => {
    if (state.status !== 'ready' || mode !== 'road') {
      return;
    }
    const project = projects.find((item) => item.id === projectId) ?? null;
    const location = locations.find((item) => item.id === locationId) ?? null;
    const projectKeys = project ? projectShowKeys(project) : null;
    const scopedShows = state.snapshot.shows.filter(
      (show) =>
        matchesReportFilters(show, projectKeys, location)
        && showInCustomDateRange(show.showStart, dateRange),
    );
    const scopedMissingShows = state.snapshot.missingShows.filter((show) => matchesReportFilters(show, projectKeys, location));
    const scopedSnapshot = { ...state.snapshot, shows: scopedShows, missingShows: scopedMissingShows };
    const selectedShow = showKey === 'ytd' ? null : parseReportShowKey(showKey);
    const showSelection: ShowSelection = selectedShow?.sheetId ?? 'ytd';
    const built = buildShowReport({
      records: reportRecords(scopedSnapshot),
      mappings: state.teams,
      rep,
      teamId,
      teamLeads: reportTeamLeads(scopedSnapshot),
      showSelection,
      spreadsheetId: selectedShow?.spreadsheetId,
      asOf: reportAsOf(new Date()),
      dateRange,
      missingShows: scopedMissingShows,
      outsideColumnRows: scopedShows.flatMap((show) => show.outsideColumnRows),
      coverage: null,
      coverages: scopedShows.map((show) => ({ showName: show.tab, coverage: show.coverage })),
      presenter,
      director,
      headers: reportHeaders(scopedSnapshot),
      payments,
      officeStatus,
    });
    const groups = groupReportExceptions(built.exceptions);
    const key = groups.map((group) => `${group.summary}:${group.count}`).join('|');
    if (key === '' || loggedExceptions.current === key) {
      return;
    }
    loggedExceptions.current = key;
    for (const group of groups) {
      void logQuietError(
        'reports/data-exception',
        `${group.count}× ${group.summary}`,
        '/reports',
        { samples: group.samples.slice(0, 5) },
      );
    }
  }, [
    state,
    mode,
    showKey,
    rep,
    teamId,
    presenter,
    director,
    payments,
    officeStatus,
    projects,
    locations,
    projectId,
    locationId,
    dateRange,
  ]);

  async function sync() {
    setSyncing(true);
    setSyncMessage(null);
    const result = await syncReportSnapshot();
    const [snapshot, teams, confirmations, corrections, finance] = await Promise.all([
      loadReportSnapshot(),
      loadConfirmedRoadTeams(),
      loadPaymentConfirmations(),
      loadActiveDealOfficeCorrections(),
      loadDealOfficeFinance(),
    ]);
    applyLoad(snapshot, teams, corrections);
    applySideLoads(confirmations, corrections, finance);
    setSyncMessage(result.state === 'ready' ? 'The saved report was updated.' : result.message);
    setSyncing(false);
  }

  if (state.status === 'loading') {
    return (
      <ScrollView contentContainerStyle={styles.centered}>
        <ActivityIndicator />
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
  const selectedProject = projects.find((project) => project.id === projectId) ?? null;
  const selectedLocation = locations.find((location) => location.id === locationId) ?? null;
  const selectedProjectKeys = selectedProject ? projectShowKeys(selectedProject) : null;
  const filteredShows = state.snapshot.shows.filter(
    (show) =>
      matchesReportFilters(show, selectedProjectKeys, selectedLocation)
      && showInCustomDateRange(show.showStart, dateRange),
  );
  const filteredMissingShows = state.snapshot.missingShows.filter(
    (show) => matchesReportFilters(show, selectedProjectKeys, selectedLocation),
  );
  const filteredSnapshot = {
    ...state.snapshot,
    shows: filteredShows,
    missingShows: filteredMissingShows,
  };
  const filteredShowKeys = new Set(
    filteredShows.map((show) => reportShowKey(show.spreadsheetId, show.sheetId)),
  );
  const records = reportRecords(filteredSnapshot);
  const teamLeads = reportTeamLeads(filteredSnapshot);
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
    dateRange,
    missingShows: filteredMissingShows,
    outsideColumnRows: filteredShows.flatMap((show) => show.outsideColumnRows),
    coverage: null,
    coverages: filteredShows.map((show) => ({ showName: show.tab, coverage: show.coverage })),
    presenter,
    director,
    headers: reportHeaders(filteredSnapshot),
    payments,
    officeStatus,
  });
  const callCenter = buildCallCenterReport({
    records,
    showSelection,
    spreadsheetId: selected?.spreadsheetId,
    asOf,
    dateRange,
    team: callTeam,
    presenter,
    director,
    headers: reportHeaders(filteredSnapshot),
  });
  const selectedShow = selected
    ? filteredShows.find((show) => show.spreadsheetId === selected.spreadsheetId && show.sheetId === selected.sheetId)
    : undefined;
  const showLabel = showSelection === 'ytd'
    ? (dateRangeIsActive(dateRange) ? dateRangeLabel(dateRange) : 'YTD — loaded shows')
    : (selectedShow?.tab ?? 'YTD — loaded shows');
  const teamName = report.teams.find((team) => team.teamId === teamId)?.teamName ?? null;
  const financeByDealId = new Map(financeRows.map((row) => [row.dealId, row]));
  const callCenterFinancial = buildCallCenterFinancialReport({
    records,
    financeByDealId,
    team: callTeam,
    dateRange,
  });
  const personRoster = buildPersonTourReport({
    records,
    role: personRole,
    person: '',
    financeByDealId,
    dateRange,
  }).people;
  const selectedPerson = personName && personRoster.includes(personName) ? personName : (personRoster[0] ?? '');
  const personReport = buildPersonTourReport({
    records,
    role: personRole,
    person: selectedPerson,
    financeByDealId,
    dateRange,
  });
  const title =
    mode === 'road'
      ? selectionTitle(showLabel, rep, teamName)
      : mode === 'people'
        ? selectionTitle(showLabel, selectedPerson || null, null)
        : selectionTitle(showLabel, callTeam, null);
  const includedShows = mode === 'call-center' ? callCenter.includedShows : report.includedShows;
  const financeSummary = summarizeOfficeFinance(
    projectId || locationId
      ? financeRows.filter((row) => filteredShowKeys.has(reportShowKey(row.spreadsheetId, row.sheetId)))
      : financeRows,
    selected ? { spreadsheetId: selected.spreadsheetId, sheetId: selected.sheetId } : 'ytd',
  );
  return (
    <ScrollView contentContainerStyle={styles.list}>
      <ChoiceRow
        label="Report"
        value={mode}
        choices={[
          { id: 'road', label: 'Road reps' },
          { id: 'call-center', label: 'Call-center teams' },
          { id: 'people', label: 'People' },
        ]}
        onChange={(next) => setMode(next === 'call-center' ? 'call-center' : next === 'people' ? 'people' : 'road')}
      />
      <Text style={styles.note}>
        Saved {new Date(state.snapshot.syncedAt).toLocaleString()}
        {state.snapshot.incomplete ? ' · Incomplete coverage' : ''}
      </Text>
      {state.snapshot.lastFailure ? (
        <Text style={styles.note}>Sync failed: {state.snapshot.lastFailure.message}</Text>
      ) : null}
      {state.snapshot.access === 'delayed' ? (
        <Text style={styles.note}>Through {state.snapshot.releaseThrough}. Newer weeks are not included.</Text>
      ) : null}
      {canSync ? (
        <Pressable accessibilityRole="button" disabled={syncing} onPress={() => void sync()} style={styles.detailsButton}>
          <Text style={styles.heading}>{syncing ? 'Syncing…' : 'Sync manifest'}</Text>
        </Pressable>
      ) : null}
      {syncMessage ? <Text style={styles.note}>{syncMessage}</Text> : null}
      <DateRangeFilterControls
        value={dateRange}
        onChange={setDateRange}
        releaseThrough={state.snapshot.access === 'delayed' ? state.snapshot.releaseThrough : null}
      />
      <ChoiceRow
        label="Project"
        value={projectId ?? 'all'}
        choices={[
          { id: 'all', label: 'All projects' },
          ...projects.map((project) => ({
            id: project.id,
            label: `${project.name}${project.archived ? ' (archived)' : ''}`,
          })),
        ]}
        onChange={(next) => setProjectId(next === 'all' ? null : next)}
      />
      <ChoiceRow
        label="Location"
        value={locationId ?? 'all'}
        choices={[
          { id: 'all', label: 'All locations' },
          ...locations.map((location) => ({ id: location.id, label: location.name })),
        ]}
        onChange={(next) => setLocationId(next === 'all' ? null : next)}
      />
      <ChoiceRow
        label="Show"
        value={selected ? reportShowKey(selected.spreadsheetId, selected.sheetId) : 'ytd'}
        choices={[
          {
            id: 'ytd',
            label: dateRangeIsActive(dateRange) ? 'All shows in range' : 'YTD — loaded shows',
          },
          ...filteredShows.map((show) => ({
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
              filteredShows.some((show) => show.spreadsheetId === parsed.spreadsheetId && show.sheetId === parsed.sheetId)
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
      ) : mode === 'call-center' ? (
        <ChoiceRow
          label="Call-center team"
          value={callTeam ?? 'all'}
          choices={[
            { id: 'all', label: 'All call-center teams' },
            ...callCenter.teamNames.map((name) => ({ id: name, label: name })),
          ]}
          onChange={(next) => setCallTeam(next === 'all' ? null : next)}
        />
      ) : (
        <>
          <ChoiceRow
            label="Role"
            value={personRole}
            choices={[
              { id: 'salesman', label: 'Salesman' },
              { id: 'presenter', label: 'Presenter' },
              { id: 'director', label: 'Director' },
            ]}
            onChange={(next) => setPersonRole(next as PersonReportRole)}
          />
          <ChoiceRow
            label="Person"
            value={selectedPerson || 'none'}
            choices={
              personRoster.length === 0
                ? [{ id: 'none', label: 'No people in range' }]
                : personRoster.map((name) => ({ id: name, label: name }))
            }
            onChange={(next) => setPersonName(next === 'none' ? '' : next)}
          />
        </>
      )}
      <ChoiceRow
        label="Presenter"
        value={presenter ?? 'all'}
        choices={[
          { id: 'all', label: 'All presenters' },
          ...labeledNames(filteredShows, 'presenterName').map((name) => ({ id: name, label: name })),
        ]}
        onChange={(next) => setPresenter(next === 'all' ? null : next)}
      />
      <ChoiceRow
        label="Director"
        value={director ?? 'all'}
        choices={[
          { id: 'all', label: 'All directors' },
          ...labeledNames(filteredShows, 'directorName').map((name) => ({ id: name, label: name })),
        ]}
        onChange={(next) => setDirector(next === 'all' ? null : next)}
      />
      <Text style={styles.heading}>{title}</Text>
      {showSelection === 'ytd' ? (
        <Text style={styles.note}>
          {includedShows.length} loaded show{includedShows.length === 1 ? '' : 's'}. The full year is not loaded.
        </Text>
      ) : null}
      {mode === 'road' ? (
        <GroupMetrics
          financeStatus={financeStatus}
          financeSummary={financeSummary}
          group={report.selected}
          officeStatus={report.officeStatus}
        />
      ) : mode === 'call-center' ? (
        <CallCenterMetrics
          metrics={callCenter.selected}
          reasons={callCenter.reasons}
          financial={callCenterFinancial}
        />
      ) : (
        <PersonTourMetrics report={personReport} />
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
          <Metric
            label="Amount collected"
            value={
              financeStatus === 'ready' && financeSummary.collectedCents !== null
                ? formatCents(financeSummary.collectedCents)
                : UNAVAILABLE_VALUE
            }
          />
          <Metric label="Confirmed paid deals" value={officeMetric(report.officeStatus, String(report.reconciliation.paidDeals))} />
          <Metric label="Confirmed paid sales" value={officeMetric(report.officeStatus, formatCents(report.reconciliation.paidSalesCents))} />
          <Metric label="Late confirmed sales, already included above" value={officeMetric(report.officeStatus, formatCents(report.reconciliation.lateSalesCents))} />
          <Metric label="Confirmed sales with no confirmation time, already included above" value={officeMetric(report.officeStatus, formatCents(report.reconciliation.untimedPaidSalesCents))} />
          <Metric label="Canceled deals" value={officeMetric(report.officeStatus, String(report.reconciliation.canceledDeals))} />
          <Metric label="Canceled sales" value={officeMetric(report.officeStatus, formatCents(report.reconciliation.canceledSalesCents))} />
          <Metric label="Cancellation percentage" value={officeMetric(report.officeStatus, report.reconciliation.deals === 0 ? UNAVAILABLE_VALUE : formatPercent({ n: report.reconciliation.canceledDeals, d: 1 }, { n: report.reconciliation.deals, d: 1 }))} />
          <Metric label="Average confirmed paid sale" value={officeMetric(report.officeStatus, report.reconciliation.paidDeals === 0 ? UNAVAILABLE_VALUE : formatRationalCents(reduceRational(report.reconciliation.paidSalesCents, report.reconciliation.paidDeals)))} />
          <Metric
            label="Paid-off deeds"
            value={
              financeStatus === 'ready' && financeSummary.paidOffCount !== null
                ? String(financeSummary.paidOffCount)
                : UNAVAILABLE_VALUE
            }
          />
          <Metric
            label="Loan deeds"
            value={
              financeStatus === 'ready' && financeSummary.mortgagedCount !== null
                ? String(financeSummary.mortgagedCount)
                : UNAVAILABLE_VALUE
            }
          />
          <Metric
            label="PAC"
            value={
              financeStatus === 'ready' && financeSummary.pacCents !== null
                ? formatCents(financeSummary.pacCents)
                : UNAVAILABLE_VALUE
            }
          />
          <Metric
            label="Payment method"
            value={
              financeStatus === 'ready' && financeSummary.paymentMethods.length > 0
                ? financeSummary.paymentMethods.map((item) => `${item.method} (${item.count})`).join(', ')
                : UNAVAILABLE_VALUE
            }
          />
          <Metric label="Allocated sales" value={formatCents(report.reconciliation.allocatedSalesCents)} />
          <Metric label="Unallocated sales" value={formatCents(report.reconciliation.unallocatedSalesCents)} />
        </View>
      ) : null}
    </ScrollView>
  );
}

function CallCenterMetrics({
  metrics,
  reasons,
  financial,
}: {
  metrics: CallCenterMetricCounts;
  reasons: { yes: TourReasonCategory; pop: TourReasonCategory; nq: TourReasonCategory };
  financial: ReturnType<typeof buildCallCenterFinancialReport>;
}) {
  const rate = callCenterShowRate(metrics);
  const share = (part: number) => callCenterShare(part, metrics.shown) ?? UNAVAILABLE_VALUE;
  const selected = financial.selected;
  return (
    <View>
      <Metric label="Confirmed appointments" value={String(metrics.confirmed)} />
      <Metric label="Shown tours" value={String(metrics.shown)} />
      <Metric label="Show rate" value={rate ?? UNAVAILABLE_VALUE} />
      <Metric label="YES tours" value={String(metrics.yes)} />
      <Metric label="POP tours" value={String(metrics.pop)} />
      <Metric label="NQ tours" value={String(metrics.nq)} />
      <Metric label="YES %" value={share(metrics.yes)} />
      <Metric label="POP %" value={share(metrics.pop)} />
      <Metric label="NQ %" value={share(metrics.nq)} />
      <Metric label="Purchase %" value={share(metrics.purchases)} />
      {selected ? (
        <>
          <Text style={styles.subheading}>Financials (manifest Team)</Text>
          <Metric label="Attended" value={String(selected.attendedCount)} />
          <Metric label="Written volume" value={formatParityMoney(selected.writtenSaleCents)} />
          <Metric label="Paid volume" value={formatParityMoney(selected.paidSaleCents)} />
          <Metric label="No contract" value={String(selected.noContractCount)} />
          <Metric label="Close rate" value={formatParityRateBps(selected.closeRateBps)} />
          <Metric label="Collected" value={formatParityMoney(selected.collectedCents)} />
        </>
      ) : null}
      <ReasonBreakdown title="YES tour reasons" category={reasons.yes} noneMessage={UNAVAILABLE_VALUE} />
      <ReasonBreakdown title="POP tour reasons" category={reasons.pop} noneMessage={UNAVAILABLE_VALUE} />
      <ReasonBreakdown title="NQ tour reasons" category={reasons.nq} noneMessage={UNAVAILABLE_VALUE} />
    </View>
  );
}

function PersonTourMetrics({ report }: { report: ReturnType<typeof buildPersonTourReport> }) {
  return (
    <View>
      <Text style={styles.subheading}>{report.person || 'Select a person'}</Text>
      <Metric label="Attended" value={String(report.attendedCount)} />
      <Metric label="YES / POP / NQ" value={`${report.yesCount} / ${report.popCount} / ${report.nqCount}`} />
      <Metric label="Written" value={String(report.writtenCount)} />
      <Metric label="Paid in Full" value={String(report.paidCount)} />
      <Metric label="Unpaid written" value={String(report.unpaidWrittenCount)} />
      <Metric label="Written volume" value={formatParityMoney(report.writtenSaleCents)} />
      <Metric label="Collected" value={formatParityMoney(report.collectedCents)} />
      {report.tours.slice(0, 40).map((tour) => (
        <Text key={`${tour.bookingId}:${tour.showName}:${tour.showCode}`} style={styles.note}>
          {tour.showStart ?? '—'} · {tour.showName || 'Show'} · {tour.bookingId || 'No booking'} · {tour.showCode}
          {tour.written ? ` · ${formatParityMoney(tour.saleCents)}` : ' · No contract'}
        </Text>
      ))}
      {report.tours.length > 40 ? <Text style={styles.note}>Showing first 40 tours.</Text> : null}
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

function GroupMetrics({
  group,
  officeStatus,
  financeStatus,
  financeSummary,
}: {
  group: MetricGroup;
  officeStatus: 'ready' | 'unavailable';
  financeStatus: 'ready' | 'unavailable';
  financeSummary: ReturnType<typeof summarizeOfficeFinance>;
}) {
  const average = averageWrittenSale(group);
  const paidAverage = averageConfirmedPaidSale(group);
  const cancellation = cancellationPercentage(group);
  const financeValue = (ready: string | null) =>
    financeStatus === 'ready' && ready !== null ? ready : UNAVAILABLE_VALUE;
  return (
    <View>
      <Metric label="Tours" value={formatRational(group.tours)} />
      <Metric label="YES tours" value={formatRational(group.yesTours)} />
      <Metric label="POP tours" value={formatRational(group.popTours)} />
      <Metric label="NQ tours" value={formatRational(group.nqTours)} />
      <Metric label="Written deals" value={formatRational(group.deals)} />
      <Metric label="Written sales" value={formatRationalCents(group.sales)} />
      <Metric
        label="Amount collected"
        value={financeValue(
          financeSummary.collectedCents !== null ? formatCents(financeSummary.collectedCents) : null,
        )}
      />
      <Metric label="Confirmed paid deals" value={officeMetric(officeStatus, formatRational(group.paidDeals))} />
      <Metric label="Confirmed paid sales" value={officeMetric(officeStatus, formatRationalCents(group.paidSales))} />
      <Metric label="Late confirmed sales, already included above" value={officeMetric(officeStatus, formatRationalCents(group.lateSales))} />
      <Metric label="Confirmed sales with no confirmation time, already included above" value={officeMetric(officeStatus, formatRationalCents(group.untimedPaidSales))} />
      <Metric label="Canceled deals" value={officeMetric(officeStatus, formatRational(group.canceledDeals))} />
      <Metric label="Canceled sales" value={officeMetric(officeStatus, formatRationalCents(group.canceledSales))} />
      <Metric label="Cancellation percentage" value={officeMetric(officeStatus, cancellation ?? UNAVAILABLE_VALUE)} />
      <Metric label="Average confirmed paid sale" value={officeMetric(officeStatus, paidAverage === null ? UNAVAILABLE_VALUE : formatRationalCents(paidAverage))} />
      <Metric
        label="Paid-off deeds"
        value={financeValue(financeSummary.paidOffCount !== null ? String(financeSummary.paidOffCount) : null)}
      />
      <Metric
        label="Loan deeds"
        value={financeValue(financeSummary.mortgagedCount !== null ? String(financeSummary.mortgagedCount) : null)}
      />
      <Metric
        label="PAC"
        value={financeValue(financeSummary.pacCents !== null ? formatCents(financeSummary.pacCents) : null)}
      />
      <Metric
        label="Payment method"
        value={financeValue(
          financeSummary.paymentMethods.length > 0
            ? financeSummary.paymentMethods.map((item) => `${item.method} (${item.count})`).join(', ')
            : null,
        )}
      />
      <Metric
        label="Close percentage, all attended"
        value={ratioLabel(group.deals, group.tours, UNAVAILABLE_VALUE)}
      />
      <Metric
        label="Close percentage, YES"
        value={ratioLabel(group.yesDeals, group.yesTours, UNAVAILABLE_VALUE)}
      />
      <Metric
        label="Close percentage, POP"
        value={ratioLabel(group.popDeals, group.popTours, UNAVAILABLE_VALUE)}
      />
      <Metric
        label="Close percentage, NQ"
        value={ratioLabel(group.nqDeals, group.nqTours, UNAVAILABLE_VALUE)}
      />
      <Metric
        label="POP percentage"
        value={ratioLabel(group.popTours, group.tours, UNAVAILABLE_VALUE)}
      />
      <Metric
        label="NQ percentage"
        value={ratioLabel(group.nqTours, group.tours, UNAVAILABLE_VALUE)}
      />
      <Metric
        label="Average written sale"
        value={average === null ? UNAVAILABLE_VALUE : formatRationalCents(average)}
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
            <Text style={selected ? styles.choiceTextSelected : styles.choiceText}>{choice.label}</Text>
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
    backgroundColor: '#f4f6f9',
  },
  list: {
    padding: 20,
    backgroundColor: '#f4f6f9',
  },
  heading: {
    fontSize: 20,
    fontWeight: '700',
    marginTop: 16,
    color: '#0f172a',
    letterSpacing: -0.3,
  },
  subheading: {
    fontSize: 16,
    fontWeight: '700',
    marginTop: 14,
    color: '#0f172a',
  },
  note: {
    fontSize: 13,
    marginTop: 6,
    color: '#64748b',
  },
  line: {
    fontSize: 15,
    marginTop: 6,
    color: '#0f172a',
  },
  message: {
    fontSize: 16,
    marginTop: 12,
    textAlign: 'center',
    color: '#0f172a',
  },
  choices: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    marginBottom: 10,
  },
  choiceLabel: {
    fontSize: 13,
    fontWeight: '700',
    marginRight: 8,
    color: '#64748b',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  choice: {
    borderColor: '#e2e8f0',
    borderWidth: 1,
    borderRadius: 8,
    marginRight: 8,
    marginTop: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: '#ffffff',
  },
  choiceSelected: {
    borderColor: '#2563eb',
    borderWidth: 1,
    borderRadius: 8,
    marginRight: 8,
    marginTop: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: '#2563eb',
  },
  choiceText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0f172a',
  },
  choiceTextSelected: {
    fontSize: 14,
    fontWeight: '600',
    color: '#ffffff',
  },
  detailsButton: {
    alignSelf: 'flex-start',
  },
});
