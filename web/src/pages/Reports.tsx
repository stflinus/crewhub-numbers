import { DollarSign, Printer, Target, TrendingUp, Users, XCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import RepPerformanceTable from '../components/reports/RepPerformanceTable';
import TourTypeChart from '../components/reports/TourTypeChart';
import { DateRangeFilterBar } from '../components/DateRangeFilter';
import { Card, Field, Spinner, Tabs } from '../components/ui';
import { hasRole, useAuth } from '../lib/auth';
import {
  clearedDateRange,
  dateRangeIsActive,
  dateRangeLabel,
  type DateRangeFilter,
} from '../../../app/src/numbers/lib/date-range';
import { logQuietError } from '../lib/errors';
import { loadActiveDealOfficeCorrections } from '../lib/load-deal-corrections';
import { loadAllDeals } from '../lib/load-deals';
import { loadDealOfficeFinance } from '../lib/load-deal-office-finance';
import { loadPaymentConfirmations } from '../lib/load-payment-confirmations';
import { loadShowProfitLoss } from '../lib/load-profit-loss';
import { loadSalesLocations, loadSalesProjects } from '../lib/load-projects';
import { loadConfirmedRoadTeams, loadReportSnapshot, syncReportSnapshot } from '../lib/load-show-report';
import { Role } from '../lib/types';
import { summarizeOfficeFinance, type OfficeFinanceRow } from '../../../app/src/numbers/lib/deal-office-finance';
import {
  reportPayments,
  type PaymentConfirmation,
} from '../../../app/src/numbers/lib/payment-confirmations';
import type { DealRow } from '../../../app/src/numbers/lib/parse-deals';
import type { ShowProfitLoss } from '../../../app/src/numbers/lib/parse-profit-loss';
import {
  locationMatchesShow,
  projectShowKeys,
  type SalesLocation,
  type SalesProject,
} from '../../../app/src/numbers/lib/parse-projects';
import {
  applyOfficeCorrectionsToSnapshot,
  parseReportShowKey,
  reportHeaders,
  reportRecords,
  reportShowKey,
  reportTeamLeads,
  type SavedReportShow,
  type SavedReportSnapshot,
} from '../../../app/src/numbers/lib/report-snapshot';
import {
  averageConfirmedPaidSale,
  averageWrittenSale,
  buildCallCenterReport,
  buildShowReport,
  callCenterShare,
  callCenterShowRate,
  cancellationPercentage,
  formatCents,
  formatPercent,
  formatRational,
  formatRationalCents,
  groupReportExceptions,
  officeMetric,
  reduceRational,
  readSalesmanTokens,
  reportAsOf,
  selectionTitle,
  showInCustomDateRange,
  tourReasonEntries,
  UNAVAILABLE_VALUE,
  type CallCenterMetrics as CallCenterMetricCounts,
  type ConfirmedRoadTeam,
  type MetricGroup,
  type ReportPayment,
  type ShowSelection,
  type TourReasonCategory,
} from '../../../app/src/numbers/lib/show-report';
import {
  FINANCIAL_RULE_CONFLICTS,
  FINANCIAL_UNAVAILABLE,
  allocateProjectSharedByShowId,
  attributeCollectedByRep,
  buildRepProfitability,
  dealAssigneeRepNames,
  financeRowsToInputs,
  formatMoneyCents,
  provisionalDerivedFees,
  sharedAllocationCentsForShowIds,
  summarizeShowExpenseCents,
} from '../../../app/src/numbers/lib/financial-report';
import {
  callCenterFinancialCsv,
  downloadTextFile,
  repProfitabilityCsv,
  tourHistoryCsv,
} from '../../../app/src/numbers/lib/financial-export';
import {
  buildCallCenterFinancialReport,
  buildPersonTourReport,
  formatParityMoney,
  formatParityRateBps,
  type PersonReportRole,
} from '../../../app/src/numbers/lib/parity-reporting';

type ReportMode = 'overview' | 'road' | 'call-center' | 'people';

/** Same role gates as Layout/App for CrewHub report shortcuts. */
const REPORT_SHORTCUTS: { to: string; label: string; roles?: Role[] }[] = [
  { to: '/profit-loss', label: 'Project P&L', roles: ['admin'] },
  { to: '/projects', label: 'Projects', roles: ['admin'] },
  { to: '/deals', label: 'Project Deals', roles: ['admin', 'support', 'team_lead'] },
  { to: '/bookings', label: 'Bookings', roles: ['admin', 'support'] },
  { to: '/invoices', label: 'Invoices', roles: ['admin'] },
  { to: '/pay', label: 'Commission / Pay' },
];

type ReportState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'empty'; message: string }
  | { status: 'ready'; snapshot: SavedReportSnapshot; teams: ConfirmedRoadTeam[]; teamsUnavailable: boolean };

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

function rationalNumber(value: MetricGroup['tours']): number {
  return value.d === 0 ? 0 : value.n / value.d;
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

export default function Reports() {
  const { me } = useAuth();
  const canSync = hasRole(me, 'admin');
  const canViewFinancials = hasRole(me, 'admin');
  const reportShortcuts = REPORT_SHORTCUTS.filter(
    (item) => !item.roles || item.roles.some((role) => hasRole(me, role)),
  );
  const [state, setState] = useState<ReportState>({ status: 'loading' });
  const [mode, setMode] = useState<ReportMode>('overview');
  const [rep, setRep] = useState<string | null>(null);
  const [teamId, setTeamId] = useState<string | null>(null);
  const [callTeam, setCallTeam] = useState<string | null>(null);
  const [personRole, setPersonRole] = useState<PersonReportRole>('salesman');
  const [personName, setPersonName] = useState<string>('');
  const [showKey, setShowKey] = useState('ytd');
  const [dateRange, setDateRange] = useState<DateRangeFilter>(clearedDateRange);
  const [presenter, setPresenter] = useState<string | null>(null);
  const [director, setDirector] = useState<string | null>(null);
  const [projects, setProjects] = useState<SalesProject[]>([]);
  const [locations, setLocations] = useState<SalesLocation[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [locationId, setLocationId] = useState<string | null>(null);
  const [payments, setPayments] = useState<ReportPayment[]>([]);
  const [paymentConfirmations, setPaymentConfirmations] = useState<PaymentConfirmation[]>([]);
  const [officeStatus, setOfficeStatus] = useState<'ready' | 'unavailable'>('unavailable');
  const [financeRows, setFinanceRows] = useState<OfficeFinanceRow[]>([]);
  const [financeStatus, setFinanceStatus] = useState<'ready' | 'unavailable'>('unavailable');
  const [dealRows, setDealRows] = useState<DealRow[]>([]);
  const [profitLossShows, setProfitLossShows] = useState<ShowProfitLoss[] | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const loggedExceptions = useRef<string | null>(null);
  const reportMode: 'road' | 'call-center' = mode === 'call-center' ? 'call-center' : 'road';
  const financeByDealId = new Map(financeRows.map((row) => [row.dealId, row]));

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
      void logQuietError('reports/office-corrections', 'Office corrections could not be loaded.');
    }
    if (confirmations.state === 'ready') {
      setPaymentConfirmations(confirmations.rows);
      setPayments(reportPayments(confirmations.rows));
      setOfficeStatus('ready');
    } else {
      setPaymentConfirmations([]);
      setPayments([]);
      setOfficeStatus('unavailable');
      void logQuietError('reports/payment-confirmations', 'Payment confirmations could not be loaded.');
    }
    if (finance.state === 'ready') {
      setFinanceRows(finance.rows);
      setFinanceStatus('ready');
    } else {
      setFinanceRows([]);
      setFinanceStatus('unavailable');
      void logQuietError('reports/office-finance', 'Office finance could not be loaded.');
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
    if (state.status !== 'ready') return;
    let cancelled = false;
    void loadSalesProjects(true)
      .then((next) => {
        if (!cancelled) setProjects(next);
      })
      .catch(() => {
        void logQuietError('reports/projects', 'Projects could not be loaded.');
      });
    void loadSalesLocations(false)
      .then((next) => {
        if (!cancelled) setLocations(next);
      })
      .catch(() => {
        void logQuietError('reports/locations', 'Locations could not be loaded.');
      });
    return () => {
      cancelled = true;
    };
  }, [state.status]);

  useEffect(() => {
    if (state.status !== 'ready' || !canViewFinancials) return;
    let cancelled = false;
    void loadAllDeals('names').then((result) => {
      if (cancelled) return;
      if (result.state === 'ready') {
        setDealRows(result.rows);
      } else {
        setDealRows([]);
        void logQuietError('reports/deals', 'Deals could not be loaded for profitability.');
      }
    });
    void loadShowProfitLoss()
      .then((rows) => {
        if (!cancelled) setProfitLossShows(rows);
      })
      .catch(() => {
        if (!cancelled) {
          setProfitLossShows(null);
          void logQuietError('reports/profit-loss', 'Show expenses could not be loaded for profitability.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [state.status, canViewFinancials]);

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
    if (state.status !== 'ready' || reportMode !== 'road') {
      return;
    }
    const project = projects.find((item) => item.id === projectId) ?? null;
    const location = locations.find((item) => item.id === locationId) ?? null;
    const projectKeys = project ? projectShowKeys(project) : null;
    const scopedShows = state.snapshot.shows.filter((show) => matchesReportFilters(show, projectKeys, location));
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
      void logQuietError(`reports/data-exception`, `${group.count}× ${group.summary}`, {
        samples: group.samples.slice(0, 5),
      });
    }
  }, [
    state,
    reportMode,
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

  if (state.status === 'loading') return <Spinner />;
  if (state.status === 'error' || state.status === 'empty') {
    return (
      <div className="report-dashboard">
        <div className="report-page-head">
          <div>
            <h1>Reports</h1>
            <p className="muted">Sales performance overview</p>
          </div>
          <div className="actions">
            {canSync ? (
              <button className="btn" type="button" disabled={syncing} onClick={() => void sync()}>
                {syncing ? 'Syncing…' : 'Sync manifest'}
              </button>
            ) : null}
          </div>
        </div>
        <p className="form-error" role="alert">{state.message}</p>
        {syncMessage ? <p className="small">{syncMessage}</p> : null}
      </div>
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
    rep: mode === 'overview' ? null : rep,
    teamId: mode === 'overview' ? null : teamId,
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
  const callCenterFinancial = buildCallCenterFinancialReport({
    records,
    deals: dealRows,
    financeByDealId,
    team: callTeam,
    dateRange,
  });
  const personRoster = buildPersonTourReport({
    records,
    role: personRole,
    person: '',
    deals: dealRows,
    financeByDealId,
    dateRange,
  }).people;
  const selectedPerson = personName && personRoster.includes(personName)
    ? personName
    : (personRoster[0] ?? '');
  const personReport = buildPersonTourReport({
    records,
    role: personRole,
    person: selectedPerson,
    deals: dealRows,
    financeByDealId,
    dateRange,
  });
  const selectedShow = selected
    ? filteredShows.find((show) => show.spreadsheetId === selected.spreadsheetId && show.sheetId === selected.sheetId)
    : undefined;
  const showLabel = showSelection === 'ytd'
    ? (dateRangeIsActive(dateRange) ? dateRangeLabel(dateRange) : 'YTD — loaded shows')
    : (selectedShow?.tab ?? 'YTD — loaded shows');
  const teamName = report.teams.find((team) => team.teamId === teamId)?.teamName ?? null;
  const title = reportMode === 'road'
    ? selectionTitle(showLabel, mode === 'overview' ? null : rep, mode === 'overview' ? null : teamName)
    : selectionTitle(showLabel, callTeam, null);
  const includedShows = reportMode === 'road' ? report.includedShows : callCenter.includedShows;
  const scopedFinanceRows = projectId || locationId
    ? financeRows.filter((row) => filteredShowKeys.has(reportShowKey(row.spreadsheetId, row.sheetId)))
    : financeRows;
  const expenseShowKeys = selected
    ? new Set([reportShowKey(selected.spreadsheetId, selected.sheetId)])
    : filteredShowKeys;
  const allProjectShowIds = new Set(projects.flatMap((project) => project.showIds));
  const linkedShowIds: string[] = [];
  for (const project of (selectedProject ? [selectedProject] : projects)) {
    for (const show of project.shows) {
      if (
        show.spreadsheetId
        && show.sheetId !== null
        && expenseShowKeys.has(reportShowKey(show.spreadsheetId, show.sheetId))
      ) {
        linkedShowIds.push(show.id);
      }
    }
  }
  const reportTabs = selected
    ? filteredShows
      .filter((show) => reportShowKey(show.spreadsheetId, show.sheetId) === reportShowKey(selected.spreadsheetId, selected.sheetId))
      .map((show) => show.tab)
    : filteredShows.map((show) => show.tab);
  const unlinkedProfitShows = (profitLossShows ?? []).filter((show) => {
    if (allProjectShowIds.has(show.showId)) return false;
    if (selectedProject) return false;
    if (!(selected || projectId || locationId)) return true;
    return reportTabs.some(
      (tab) => tab === show.showName || locationMatchesShow(show.showName, tab, tab.split(' — ')[0]?.trim() || null),
    );
  });
  const applicableShowIds = [...new Set([...linkedShowIds, ...unlinkedProfitShows.map((show) => show.showId)])];
  const scopedProfitShows = profitLossShows === null
    ? null
    : profitLossShows.filter((show) => applicableShowIds.includes(show.showId));
  // Allocate shared costs across each full project first, then take only applicable shares.
  const sharedByShow = allocateProjectSharedByShowId(selectedProject ? [selectedProject] : projects);
  const operatingSharedCents = sharedAllocationCentsForShowIds(sharedByShow, applicableShowIds);
  const operatingShowExpenseCents = scopedProfitShows === null
    ? null
    : summarizeShowExpenseCents(scopedProfitShows).cents;
  const financeSummary = summarizeOfficeFinance(
    scopedFinanceRows,
    selected ? { spreadsheetId: selected.spreadsheetId, sheetId: selected.sheetId } : 'ytd',
  );
  const financeValue = (ready: string | null) =>
    financeStatus === 'ready' && ready !== null ? ready : UNAVAILABLE_VALUE;
  const fullCancellation = officeMetric(
    report.officeStatus,
    report.reconciliation.deals === 0
      ? UNAVAILABLE_VALUE
      : formatPercent({ n: report.reconciliation.canceledDeals, d: 1 }, { n: report.reconciliation.deals, d: 1 }),
  );
  const fullPaidAverage = officeMetric(
    report.officeStatus,
    report.reconciliation.paidDeals === 0
      ? UNAVAILABLE_VALUE
      : formatRationalCents(reduceRational(report.reconciliation.paidSalesCents, report.reconciliation.paidDeals)),
  );
  const repChoices = rep !== null && !report.repNames.includes(rep) ? [rep, ...report.repNames] : report.repNames;

  const showFilter = (
    <div className="stack print-hide" style={{ gap: 8 }}>
      <DateRangeFilterBar
        value={dateRange}
        onChange={setDateRange}
        releaseThrough={state.snapshot.access === 'delayed' ? state.snapshot.releaseThrough : null}
        trailing={canSync ? (
          <button className="btn btn-sm" type="button" disabled={syncing} onClick={() => void sync()}>
            {syncing ? 'Syncing…' : 'Sync manifest'}
          </button>
        ) : null}
      />
      <div className="date-filter-bar">
        <span className="date-filter-label">Show</span>
        <select
          aria-label="Show"
          className="date-filter-input"
          value={selected ? reportShowKey(selected.spreadsheetId, selected.sheetId) : 'ytd'}
          onChange={(event) => {
            const next = event.target.value;
            if (next === 'ytd') {
              setShowKey('ytd');
              return;
            }
            const parsed = parseReportShowKey(next);
            setShowKey(
              parsed && filteredShows.some((show) => show.spreadsheetId === parsed.spreadsheetId && show.sheetId === parsed.sheetId)
                ? next
                : 'ytd',
            );
          }}
        >
          <option value="ytd">{dateRangeIsActive(dateRange) ? 'All shows in range' : 'YTD — loaded shows'}</option>
          {filteredShows.map((show) => (
            <option key={reportShowKey(show.spreadsheetId, show.sheetId)} value={reportShowKey(show.spreadsheetId, show.sheetId)}>
              {show.tab}
            </option>
          ))}
        </select>
      </div>
    </div>
  );

  const filterToolbar = (
    <form className="filter-toolbar" onSubmit={(event) => event.preventDefault()}>
      {mode === 'road' || mode === 'overview' ? (
        <>
          <Field label="Road team">
            <select
              aria-label="Road team"
              value={mode === 'overview' ? 'all' : (teamId ?? 'all')}
              disabled={mode === 'overview'}
              onChange={(event) => setTeamId(event.target.value === 'all' ? null : event.target.value)}
            >
              <option value="all">All road teams</option>
              {report.teams.map((team) => (
                <option key={team.teamId} value={team.teamId}>{team.teamName}</option>
              ))}
            </select>
          </Field>
          <Field label="Rep">
            <select
              aria-label="Rep"
              value={mode === 'overview' ? 'all' : (rep ?? 'all')}
              disabled={mode === 'overview'}
              onChange={(event) => setRep(event.target.value === 'all' ? null : event.target.value)}
            >
              <option value="all">All reps</option>
              {repChoices.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </Field>
        </>
      ) : (
        <Field label="Call-center team">
          <select
            aria-label="Call-center team"
            value={callTeam ?? 'all'}
            onChange={(event) => setCallTeam(event.target.value === 'all' ? null : event.target.value)}
          >
            <option value="all">All call-center teams</option>
            {callCenter.teamNames.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        </Field>
      )}
      <Field label="Presenter">
        <select aria-label="Presenter" value={presenter ?? 'all'} onChange={(event) => setPresenter(event.target.value === 'all' ? null : event.target.value)}>
          <option value="all">All presenters</option>
          {labeledNames(filteredShows, 'presenterName').map((name) => (
            <option key={name} value={name}>{name}</option>
          ))}
        </select>
      </Field>
      <Field label="Director">
        <select aria-label="Director" value={director ?? 'all'} onChange={(event) => setDirector(event.target.value === 'all' ? null : event.target.value)}>
          <option value="all">All directors</option>
          {labeledNames(filteredShows, 'directorName').map((name) => (
            <option key={name} value={name}>{name}</option>
          ))}
        </select>
      </Field>
      <Field label="Project">
        <select
          aria-label="Project"
          value={projectId ?? 'all'}
          onChange={(event) => setProjectId(event.target.value === 'all' ? null : event.target.value)}
        >
          <option value="all">All projects</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}{project.archived ? ' (archived)' : ''}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Location">
        <select
          aria-label="Location"
          value={locationId ?? 'all'}
          onChange={(event) => setLocationId(event.target.value === 'all' ? null : event.target.value)}
        >
          <option value="all">All locations</option>
          {locations.map((location) => (
            <option key={location.id} value={location.id}>{location.name}</option>
          ))}
        </select>
      </Field>
    </form>
  );

  return (
    <div id="report-print-root" className="report-dashboard">
      <div className="report-page-head">
        <div>
          <h1>Reports</h1>
          <p className="muted">Sales performance overview</p>
        </div>
        <div className="actions print-hide">
          <button className="btn" type="button" onClick={() => window.print()}>
            <Printer className="btn-icon" aria-hidden /> Print / Save PDF
          </button>
        </div>
      </div>

      <div className="report-meta">
        <p className="small muted">
          Saved {new Date(state.snapshot.syncedAt).toLocaleString()}
          {state.snapshot.incomplete ? ' · Incomplete coverage' : ''}
        </p>
        {state.snapshot.access === 'delayed' ? (
          <p className="small muted">Through {state.snapshot.releaseThrough}. Newer weeks are not included.</p>
        ) : null}
        {state.snapshot.lastFailure ? (
          <p className="small muted">Sync failed: {state.snapshot.lastFailure.message}</p>
        ) : null}
        {syncMessage ? <p className="small muted">{syncMessage}</p> : null}
      </div>

      {showFilter}

      <Tabs
        value={mode}
        onChange={setMode}
        options={[
          { value: 'overview', label: 'Overview' },
          { value: 'road', label: 'Road Reps' },
          { value: 'call-center', label: 'Call Centers' },
          { value: 'people', label: 'People' },
        ]}
      />
      {reportShortcuts.length > 0 ? (
        <div className="report-extension-tabs print-hide" aria-label="CrewHub report links">
          {reportShortcuts.map((item) => (
            <Link key={item.to} className="ext-tab" to={item.to}>{item.label}</Link>
          ))}
        </div>
      ) : null}

      <div className="report-tab-panel">
        {filterToolbar}
        {reportMode === 'road' && state.teamsUnavailable ? <p className="small">Road teams are unavailable.</p> : null}
        {reportMode === 'road' && !state.teamsUnavailable && report.teams.length === 0 ? (
          <p className="small">No confirmed road teams.</p>
        ) : null}

        <p className="report-selection-title">{title}
          {showSelection === 'ytd' ? (
            <span className="muted"> · {includedShows.length} loaded show{includedShows.length === 1 ? '' : 's'}</span>
          ) : null}
        </p>

        {mode === 'people' ? (
          <PersonTourHistoryPanel
            role={personRole}
            onRole={setPersonRole}
            person={selectedPerson}
            people={personRoster}
            onPerson={setPersonName}
            report={personReport}
          />
        ) : reportMode === 'road' ? (
          <GroupMetrics
            financeStatus={financeStatus}
            financeSummary={financeSummary}
            financeRows={scopedFinanceRows}
            financeSelection={
              selected ? { spreadsheetId: selected.spreadsheetId, sheetId: selected.sheetId } : 'ytd'
            }
            group={report.selected}
            officeStatus={report.officeStatus}
            showChart={mode === 'overview' || mode === 'road'}
            showTable={mode === 'overview' || mode === 'road'}
            reps={report.reps}
            canViewFinancials={canViewFinancials}
            deals={dealRows}
            paymentConfirmations={paymentConfirmations}
            bookings={records.flatMap((record) => {
              if (!record.spreadsheetId || record.sheetId === undefined || record.sheetId === null) return [];
              return [{
                spreadsheetId: record.spreadsheetId,
                sheetId: record.sheetId,
                bookingId: record.bookingId,
                repNames: readSalesmanTokens(record.salesman).tokens,
              }];
            })}
            showExpenseCents={operatingShowExpenseCents}
            sharedProjectCents={operatingSharedCents}
          />
        ) : (
          <CallCenterMetrics
            metrics={callCenter.selected}
            reasons={callCenter.reasons}
            financial={callCenterFinancial}
            canViewFinancials={canViewFinancials}
          />
        )}

        {filteredMissingShows.length > 0 ? (
          <Card title="Tabs left out">
            <ul className="plain">
              {filteredMissingShows.map((show) => (
                <li key={reportShowKey(show.spreadsheetId, show.sheetId)}><strong>{show.tab}.</strong> {show.reason}</li>
              ))}
            </ul>
          </Card>
        ) : null}

        {reportMode === 'road' ? (
          <Card
            title="Details"
            actions={<button className="btn btn-ghost btn-sm" aria-expanded={detailsOpen} onClick={() => setDetailsOpen((open) => !open)}>{detailsOpen ? 'Hide' : 'Show'}</button>}
          >
            {detailsOpen ? (
              <>
                <h3>Full show</h3>
                <MetricList rows={[
                  ['Attended tours', String(report.reconciliation.tours)],
                  ['YES tours', String(report.reconciliation.yesTours)],
                  ['POP tours', String(report.reconciliation.popTours)],
                  ['NQ tours', String(report.reconciliation.nqTours)],
                  ['Written deals', String(report.reconciliation.deals)],
                  ['Written sales', formatCents(report.reconciliation.salesCents)],
                  ['Amount collected', financeValue(financeSummary.collectedCents !== null ? formatCents(financeSummary.collectedCents) : null)],
                  ['Confirmed paid deals', officeMetric(report.officeStatus, String(report.reconciliation.paidDeals))],
                  ['Confirmed paid sales', officeMetric(report.officeStatus, formatCents(report.reconciliation.paidSalesCents))],
                  ['Late confirmed sales, already included above', officeMetric(report.officeStatus, formatCents(report.reconciliation.lateSalesCents))],
                  ['Confirmed sales with no confirmation time, already included above', officeMetric(report.officeStatus, formatCents(report.reconciliation.untimedPaidSalesCents))],
                  ['Canceled deals', officeMetric(report.officeStatus, String(report.reconciliation.canceledDeals))],
                  ['Canceled sales', officeMetric(report.officeStatus, formatCents(report.reconciliation.canceledSalesCents))],
                  ['Cancellation percentage', fullCancellation],
                  ['Average confirmed paid sale', fullPaidAverage],
                  ['Paid-off deeds', financeValue(financeSummary.paidOffCount !== null ? String(financeSummary.paidOffCount) : null)],
                  ['Loan deeds', financeValue(financeSummary.mortgagedCount !== null ? String(financeSummary.mortgagedCount) : null)],
                  ['PAC', financeValue(financeSummary.pacCents !== null ? formatCents(financeSummary.pacCents) : null)],
                  ['Payment method', financeValue(
                    financeSummary.paymentMethods.length > 0
                      ? financeSummary.paymentMethods.map((item) => `${item.method} (${item.count})`).join(', ')
                      : null,
                  )],
                  ['Allocated written sales', formatCents(report.reconciliation.allocatedSalesCents)],
                  ['Unallocated written sales', formatCents(report.reconciliation.unallocatedSalesCents)],
                ]} />
              </>
            ) : (
              <p className="small muted">Show totals and office finance</p>
            )}
          </Card>
        ) : null}
      </div>
    </div>
  );
}

function ratioLabel(part: MetricGroup['tours'], whole: MetricGroup['tours'], empty: string): string {
  if (whole.n === 0) return empty;
  return formatPercent(part, whole);
}

function MetricCard({
  label,
  value,
  subtitle,
  icon: Icon,
}: {
  label: string;
  value: string;
  subtitle?: string;
  icon?: typeof Users;
}) {
  return (
    <div className="metric-card">
      <div className="metric-card-row">
        <div>
          <p className="metric-label">{label}</p>
          <p className="metric-value">{value}</p>
          {subtitle ? <p className="metric-sub">{subtitle}</p> : null}
        </div>
        {Icon ? (
          <span className="metric-icon" aria-hidden="true">
            <Icon className="metric-lucide" />
          </span>
        ) : null}
      </div>
    </div>
  );
}

function GroupMetrics({
  group,
  officeStatus,
  financeStatus,
  financeSummary,
  financeRows,
  financeSelection,
  showChart,
  showTable,
  reps,
  canViewFinancials,
  deals,
  paymentConfirmations,
  bookings,
  showExpenseCents,
  sharedProjectCents,
}: {
  group: MetricGroup;
  officeStatus: 'ready' | 'unavailable';
  financeStatus: 'ready' | 'unavailable';
  financeSummary: ReturnType<typeof summarizeOfficeFinance>;
  financeRows: OfficeFinanceRow[];
  financeSelection: { spreadsheetId: string; sheetId: number } | 'ytd';
  showChart: boolean;
  showTable: boolean;
  reps: ReturnType<typeof buildShowReport>['reps'];
  canViewFinancials: boolean;
  deals: readonly DealRow[];
  paymentConfirmations: readonly PaymentConfirmation[];
  bookings: readonly { spreadsheetId: string; sheetId: number; bookingId: string; repNames: readonly string[] }[];
  showExpenseCents: number | null;
  sharedProjectCents: number;
}) {
  const average = averageWrittenSale(group);
  const paidAverage = averageConfirmedPaidSale(group);
  const cancellation = cancellationPercentage(group);
  const financeValue = (ready: string | null) =>
    financeStatus === 'ready' && ready !== null ? ready : UNAVAILABLE_VALUE;
  const closeAll = ratioLabel(group.deals, group.tours, UNAVAILABLE_VALUE);
  const closeYes = ratioLabel(group.yesDeals, group.yesTours, UNAVAILABLE_VALUE);
  const closePop = ratioLabel(group.popDeals, group.popTours, UNAVAILABLE_VALUE);
  const tourTotal = formatRational(group.tours);
  const paidOfWritten = group.sales.n === 0
    ? '0.0%'
    : formatPercent(group.paidSales, group.sales);
  const collectedLabel = financeValue(
    financeSummary.collectedCents !== null ? formatCents(financeSummary.collectedCents) : null,
  );
  const yesN = rationalNumber(group.yesTours);
  const popN = rationalNumber(group.popTours);
  const nqN = rationalNumber(group.nqTours);
  const toursN = rationalNumber(group.tours);
  const paidAvgYes = yesN === 0 || officeStatus !== 'ready'
    ? UNAVAILABLE_VALUE
    : formatRationalCents(reduceRational(group.paidSales.n, group.yesTours.n));
  const paidAvgAll = toursN === 0 || officeStatus !== 'ready'
    ? UNAVAILABLE_VALUE
    : formatRationalCents(reduceRational(group.paidSales.n, group.tours.n));

  return (
    <div className="overview-stack">
      <div className="metric-grid">
        <MetricCard label="Total Tours" value={tourTotal} icon={Users} />
        <MetricCard
          label="Volume Written"
          value={formatRationalCents(group.sales)}
          subtitle={average === null ? undefined : `Avg ${formatRationalCents(average)}`}
          icon={DollarSign}
        />
        <MetricCard
          label="Volume Paid"
          value={officeMetric(officeStatus, formatRationalCents(group.paidSales))}
          subtitle={officeStatus === 'ready' ? `${paidOfWritten} of written` : undefined}
          icon={TrendingUp}
        />
        <MetricCard
          label="Total Sold"
          value={officeMetric(officeStatus, formatRational(group.paidDeals))}
          subtitle={`${formatRational(group.deals)} written`}
          icon={Target}
        />
        <MetricCard
          label="% Deals Paid"
          value={closeAll}
          subtitle={`${formatRational(group.deals)} deals / ${tourTotal} tours`}
          icon={Target}
        />
        <MetricCard
          label="% Volume Paid"
          value={officeMetric(officeStatus, paidOfWritten)}
          subtitle={`${officeMetric(officeStatus, formatRationalCents(group.paidSales))} of ${formatRationalCents(group.sales)}`}
          icon={TrendingUp}
        />
        <MetricCard
          label="Avg Paid / YES Tour"
          value={paidAvgYes}
          subtitle={`${formatRational(group.yesTours)} YES tours`}
          icon={DollarSign}
        />
        <MetricCard
          label="Avg Paid / All Tours"
          value={paidAvgAll}
          subtitle={`${tourTotal} total tours`}
          icon={DollarSign}
        />
        <MetricCard
          label="% Deals Cancelled/Unpaid"
          value={officeMetric(officeStatus, cancellation ?? UNAVAILABLE_VALUE)}
          subtitle={officeMetric(officeStatus, `${formatRational(group.canceledDeals)} of ${formatRational(group.deals)} contracted`)}
          icon={XCircle}
        />
        <MetricCard
          label="Amount Collected"
          value={collectedLabel}
          subtitle={financeStatus === 'ready' ? 'Office finance' : undefined}
          icon={DollarSign}
        />
      </div>

      <div className="tour-type-grid">
        <div className="tour-type-card tour-type-yes">
          <p className="metric-label">Qualified Tours</p>
          <p className="metric-value">{formatRational(group.yesTours)}</p>
          <p className="metric-sub">{ratioLabel(group.yesTours, group.tours, UNAVAILABLE_VALUE)} of all tours</p>
        </div>
        <div className="tour-type-card tour-type-pop">
          <p className="metric-label">Pay on Purchase</p>
          <p className="metric-value">{formatRational(group.popTours)}</p>
          <p className="metric-sub">{ratioLabel(group.popTours, group.tours, UNAVAILABLE_VALUE)} of all tours</p>
        </div>
        <div className="tour-type-card tour-type-nq">
          <p className="metric-label">Not Qualified</p>
          <p className="metric-value">{formatRational(group.nqTours)}</p>
          <p className="metric-sub">{ratioLabel(group.nqTours, group.tours, UNAVAILABLE_VALUE)} of all tours</p>
        </div>
      </div>

      <div className="close-rate-grid">
        <div className="close-rate-card">
          <p className="metric-label">Overall Close Rate</p>
          <p className="metric-value close-primary">{closeAll}</p>
          <p className="metric-sub">{formatRational(group.deals)} written deals / {tourTotal} tours</p>
        </div>
        <div className="close-rate-card">
          <p className="metric-label">Qualified (YES) Close Rate</p>
          <p className="metric-value close-yes">{closeYes}</p>
          <p className="metric-sub">{formatRational(group.yesDeals)} / {formatRational(group.yesTours)}</p>
        </div>
        <div className="close-rate-card">
          <p className="metric-label">Pay on Purchase (POP) Close Rate</p>
          <p className="metric-value close-pop">{closePop}</p>
          <p className="metric-sub">{formatRational(group.popDeals)} / {formatRational(group.popTours)}</p>
        </div>
      </div>

      {showChart ? (
        <div className="chart-split">
          <TourTypeChart yes={yesN} pop={popN} nq={nqN} />
          <div className="type-stat-stack">
            {([
              { key: 'YES', label: 'Qualified Tours', tours: group.yesTours, deals: group.yesDeals },
              { key: 'POP', label: 'Pay on Purchase', tours: group.popTours, deals: group.popDeals },
              { key: 'NQ', label: 'Not Qualified', tours: group.nqTours, deals: group.nqDeals },
            ] as const).map((row) => (
              <div key={row.key} className="type-stat-card">
                <div className="row-between">
                  <p className="type-stat-title">{row.label}</p>
                  <p className="small muted">{formatRational(row.tours)} tours</p>
                </div>
                <div className="type-stat-grid">
                  <div className="type-stat-box">
                    <p className="metric-label">Written</p>
                    <p className="type-stat-value">{formatRational(row.deals)} deals</p>
                    <p className="metric-sub">{ratioLabel(row.deals, row.tours, UNAVAILABLE_VALUE)} close</p>
                  </div>
                  <div className="type-stat-box">
                    <p className="metric-label">Share</p>
                    <p className="type-stat-value">{ratioLabel(row.tours, group.tours, UNAVAILABLE_VALUE)}</p>
                    <p className="metric-sub">of attended</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {showTable ? (
        <RepPerformanceTable title="Sales Rep Performance" reps={reps} officeStatus={officeStatus} />
      ) : null}

      {showTable && canViewFinancials ? (
        <RepProfitabilityPanel
          reps={reps}
          financeStatus={financeStatus}
          financeRows={financeRows}
          financeSelection={financeSelection}
          deals={deals}
          paymentConfirmations={paymentConfirmations}
          bookings={bookings}
          showExpenseCents={showExpenseCents}
          sharedProjectCents={sharedProjectCents}
        />
      ) : null}

      <Card title="All metrics">
        <MetricList rows={[
          ['Tours', tourTotal],
          ['YES tours', formatRational(group.yesTours)],
          ['POP tours', formatRational(group.popTours)],
          ['NQ tours', formatRational(group.nqTours)],
          ['Written deals', formatRational(group.deals)],
          ['Written sales', formatRationalCents(group.sales)],
          ['Amount collected', financeValue(financeSummary.collectedCents !== null ? formatCents(financeSummary.collectedCents) : null)],
          ['Confirmed paid deals', officeMetric(officeStatus, formatRational(group.paidDeals))],
          ['Confirmed paid sales', officeMetric(officeStatus, formatRationalCents(group.paidSales))],
          ['Late confirmed sales, already included above', officeMetric(officeStatus, formatRationalCents(group.lateSales))],
          ['Confirmed sales with no confirmation time, already included above', officeMetric(officeStatus, formatRationalCents(group.untimedPaidSales))],
          ['Canceled deals', officeMetric(officeStatus, formatRational(group.canceledDeals))],
          ['Canceled sales', officeMetric(officeStatus, formatRationalCents(group.canceledSales))],
          ['Cancellation percentage', officeMetric(officeStatus, cancellation ?? UNAVAILABLE_VALUE)],
          ['Average confirmed paid sale', officeMetric(officeStatus, paidAverage === null ? UNAVAILABLE_VALUE : formatRationalCents(paidAverage))],
          ['Paid-off deeds', financeValue(financeSummary.paidOffCount !== null ? String(financeSummary.paidOffCount) : null)],
          ['Loan deeds', financeValue(financeSummary.mortgagedCount !== null ? String(financeSummary.mortgagedCount) : null)],
          ['PAC', financeValue(financeSummary.pacCents !== null ? formatCents(financeSummary.pacCents) : null)],
          ['Payment method', financeValue(
            financeSummary.paymentMethods.length > 0
              ? financeSummary.paymentMethods.map((item) => `${item.method} (${item.count})`).join(', ')
              : null,
          )],
          ['Close percentage, all attended', closeAll],
          ['Close percentage, YES', closeYes],
          ['Close percentage, POP', closePop],
          ['Close percentage, NQ', ratioLabel(group.nqDeals, group.nqTours, UNAVAILABLE_VALUE)],
          ['POP percentage', ratioLabel(group.popTours, group.tours, UNAVAILABLE_VALUE)],
          ['NQ percentage', ratioLabel(group.nqTours, group.tours, UNAVAILABLE_VALUE)],
          ['Average written sale', average === null ? UNAVAILABLE_VALUE : formatRationalCents(average)],
        ]} />
      </Card>
    </div>
  );
}

function PersonTourHistoryPanel({
  role,
  onRole,
  person,
  people,
  onPerson,
  report,
}: {
  role: PersonReportRole;
  onRole: (role: PersonReportRole) => void;
  person: string;
  people: readonly string[];
  onPerson: (name: string) => void;
  report: ReturnType<typeof buildPersonTourReport>;
}) {
  return (
    <div className="overview-stack">
      <Card title="Individual report">
        <p className="muted">
          Tour history for a salesman, presenter, or director. Presenter and director are the same Master column C name for now.
          Speculative presentation costs and Velocity-only fees are omitted.
        </p>
        <div className="form-grid" style={{ marginTop: 8 }}>
          <Field label="Role">
            <select aria-label="Person role" value={role} onChange={(event) => onRole(event.target.value as PersonReportRole)}>
              <option value="salesman">Salesman</option>
              <option value="presenter">Presenter</option>
              <option value="director">Director</option>
            </select>
          </Field>
          <Field label="Person">
            <select
              aria-label="Person"
              value={person}
              onChange={(event) => onPerson(event.target.value)}
              disabled={people.length === 0}
            >
              {people.length === 0 ? <option value="">No people in range</option> : null}
              {people.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </Field>
        </div>
      </Card>
      {person ? (
        <>
          <div className="metric-grid">
            <MetricCard label="Attended" value={String(report.attendedCount)} icon={Users} />
            <MetricCard label="Written" value={String(report.writtenCount)} icon={Target} />
            <MetricCard label="Paid in Full" value={String(report.paidCount)} icon={DollarSign} />
            <MetricCard label="Written volume" value={formatParityMoney(report.writtenSaleCents)} icon={TrendingUp} />
          </div>
          <Card
            title={`Tour history · ${person}`}
            actions={(
              <button
                className="btn btn-ghost btn-sm print-hide"
                type="button"
                disabled={report.tours.length === 0}
                onClick={() => downloadTextFile(
                  `tour-history-${person.replace(/\s+/g, '-').toLowerCase()}.csv`,
                  tourHistoryCsv(report.tours),
                )}
              >
                Export CSV
              </button>
            )}
          >
            <MetricList rows={[
              ['YES / POP / NQ', `${report.yesCount} / ${report.popCount} / ${report.nqCount}`],
              ['Unpaid written', String(report.unpaidWrittenCount)],
              ['Paid volume', formatParityMoney(report.paidSaleCents)],
              ['Collected', formatParityMoney(report.collectedCents)],
            ]} />
            {report.tours.length === 0 ? <p className="muted">No tours for this person in the current filters.</p> : (
              <div className="table-wrap" style={{ marginTop: 12 }}>
                <table className="perf-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Show</th>
                      <th>Booking</th>
                      <th>Type</th>
                      <th>Sale</th>
                      <th>Status</th>
                      <th>Collected</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.tours.map((tour) => (
                      <tr key={`${tour.showName}:${tour.bookingId}:${tour.showCode}`}>
                        <td>{tour.showStart ?? '—'}</td>
                        <td>{tour.showName || '—'}</td>
                        <td>{tour.bookingId || '—'}</td>
                        <td>{tour.showCode}</td>
                        <td>{formatParityMoney(tour.saleCents)}</td>
                        <td>{tour.officeStatus ?? (tour.written ? '—' : 'No contract')}</td>
                        <td>{formatParityMoney(tour.collectedCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      ) : null}
    </div>
  );
}

function CallCenterMetrics({
  metrics,
  reasons,
  financial,
  canViewFinancials,
}: {
  metrics: CallCenterMetricCounts;
  reasons: { yes: TourReasonCategory; pop: TourReasonCategory; nq: TourReasonCategory };
  financial: ReturnType<typeof buildCallCenterFinancialReport>;
  canViewFinancials: boolean;
}) {
  const rate = callCenterShowRate(metrics);
  const share = (part: number) => callCenterShare(part, metrics.shown) ?? UNAVAILABLE_VALUE;
  const selected = financial.selected;
  return (
    <div className="overview-stack">
      <div className="metric-grid">
        <MetricCard label="Confirmed appointments" value={String(metrics.confirmed)} icon={Users} />
        <MetricCard label="Shown tours" value={String(metrics.shown)} icon={Target} />
        <MetricCard label="Show rate" value={rate ?? UNAVAILABLE_VALUE} icon={TrendingUp} />
        <MetricCard label="Purchase %" value={share(metrics.purchases)} icon={DollarSign} />
      </div>
      {canViewFinancials && selected ? (
        <Card
          title="Call-center financials"
          actions={(
            <button
              className="btn btn-ghost btn-sm print-hide"
              type="button"
              onClick={() => downloadTextFile('call-center-financials.csv', callCenterFinancialCsv(financial.teams))}
            >
              Export CSV
            </button>
          )}
        >
          <p className="muted">
            Grouped by manifest Team. Written volume uses valid sale prices. Collected is office-entered only.
            Close rate is Paid in Full ÷ attended. C1/C6 client-number grouping is not used.
          </p>
          <div className="metric-grid">
            <MetricCard label="Attended" value={String(selected.attendedCount)} icon={Users} />
            <MetricCard label="Written volume" value={formatParityMoney(selected.writtenSaleCents)} icon={DollarSign} />
            <MetricCard label="Paid volume" value={formatParityMoney(selected.paidSaleCents)} icon={DollarSign} />
            <MetricCard label="Close rate" value={formatParityRateBps(selected.closeRateBps)} icon={TrendingUp} />
          </div>
          <div className="table-wrap">
            <table className="perf-table">
              <thead>
                <tr>
                  <th>Team</th>
                  <th>Attended</th>
                  <th>Written</th>
                  <th>Paid</th>
                  <th>No contract</th>
                  <th>Written $</th>
                  <th>Collected</th>
                  <th>Close</th>
                </tr>
              </thead>
              <tbody>
                {financial.teams.map((team) => (
                  <tr key={team.team}>
                    <td>{team.team}</td>
                    <td>{team.attendedCount}</td>
                    <td>{team.writtenCount}</td>
                    <td>{team.paidCount}</td>
                    <td>{team.noContractCount}</td>
                    <td>{formatParityMoney(team.writtenSaleCents)}</td>
                    <td>{formatParityMoney(team.collectedCents)}</td>
                    <td>{formatParityRateBps(team.closeRateBps)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
      <div className="tour-type-grid">
        <div className="tour-type-card tour-type-yes">
          <p className="metric-label">YES tours</p>
          <p className="metric-value">{metrics.yes}</p>
          <p className="metric-sub">{share(metrics.yes)}</p>
        </div>
        <div className="tour-type-card tour-type-pop">
          <p className="metric-label">POP tours</p>
          <p className="metric-value">{metrics.pop}</p>
          <p className="metric-sub">{share(metrics.pop)}</p>
        </div>
        <div className="tour-type-card tour-type-nq">
          <p className="metric-label">NQ tours</p>
          <p className="metric-value">{metrics.nq}</p>
          <p className="metric-sub">{share(metrics.nq)}</p>
        </div>
      </div>
      <TourTypeChart yes={metrics.yes} pop={metrics.pop} nq={metrics.nq} />
      <Card title="All metrics">
        <MetricList rows={[
          ['Confirmed appointments', String(metrics.confirmed)],
          ['Shown tours', String(metrics.shown)],
          ['Show rate', rate ?? UNAVAILABLE_VALUE],
          ['YES tours', String(metrics.yes)],
          ['POP tours', String(metrics.pop)],
          ['NQ tours', String(metrics.nq)],
          ['YES %', share(metrics.yes)],
          ['POP %', share(metrics.pop)],
          ['NQ %', share(metrics.nq)],
          ['Purchase %', share(metrics.purchases)],
        ]} />
      </Card>
      <ReasonBreakdown title="YES tour reasons" category={reasons.yes} noneMessage={UNAVAILABLE_VALUE} />
      <ReasonBreakdown title="POP tour reasons" category={reasons.pop} noneMessage={UNAVAILABLE_VALUE} />
      <ReasonBreakdown title="NQ tour reasons" category={reasons.nq} noneMessage={UNAVAILABLE_VALUE} />
    </div>
  );
}

function buildDealAttributionEntries(
  deals: readonly DealRow[],
  paymentConfirmations: readonly PaymentConfirmation[],
  bookings: readonly { spreadsheetId: string; sheetId: number; bookingId: string; repNames: readonly string[] }[],
): { dealId: string; repNames: readonly string[] }[] {
  const byBooking = new Map<string, readonly string[]>();
  for (const booking of bookings) {
    if (booking.bookingId === '') continue;
    byBooking.set(`${booking.spreadsheetId}:${booking.sheetId}:${booking.bookingId}`, booking.repNames);
  }
  const byDealId = new Map<string, readonly string[]>();
  for (const deal of deals) {
    byDealId.set(deal.dealId, dealAssigneeRepNames(deal));
  }
  // Prefer salesman tokens from non-blank booking matches so names align with the rep table.
  for (const confirmation of paymentConfirmations) {
    if (confirmation.bookingId === '') continue;
    const names = byBooking.get(
      `${confirmation.spreadsheetId}:${confirmation.sheetId}:${confirmation.bookingId}`,
    );
    if (names && names.length > 0) {
      byDealId.set(confirmation.dealId, names);
    }
  }
  return [...byDealId.entries()].map(([dealId, repNames]) => ({ dealId, repNames }));
}

function RepProfitabilityPanel({
  reps,
  financeStatus,
  financeRows,
  financeSelection,
  deals,
  paymentConfirmations,
  bookings,
  showExpenseCents,
  sharedProjectCents,
}: {
  reps: ReturnType<typeof buildShowReport>['reps'];
  financeStatus: 'ready' | 'unavailable';
  financeRows: OfficeFinanceRow[];
  financeSelection: { spreadsheetId: string; sheetId: number } | 'ytd';
  deals: readonly DealRow[];
  paymentConfirmations: readonly PaymentConfirmation[];
  bookings: readonly { spreadsheetId: string; sheetId: number; bookingId: string; repNames: readonly string[] }[];
  showExpenseCents: number | null;
  sharedProjectCents: number;
}) {
  const scoped = financeSelection === 'ytd'
    ? financeRows
    : financeRows.filter(
      (row) => row.spreadsheetId === financeSelection.spreadsheetId && row.sheetId === financeSelection.sheetId,
    );
  const statusByDealId = new Map([
    ...paymentConfirmations.map((row) => [row.dealId, row.status] as const),
    ...deals.map((deal) => [deal.dealId, deal.confirmedStatus] as const),
  ]);
  const attributionDeals = buildDealAttributionEntries(deals, paymentConfirmations, bookings);
  const derived = financeStatus === 'ready'
    ? provisionalDerivedFees(financeRowsToInputs(scoped, statusByDealId))
    : { status: 'unavailable' as const, lines: [], totalCents: null };
  const attributed = financeStatus === 'ready'
    ? attributeCollectedByRep({ finance: scoped, deals: attributionDeals })
    : { byRep: new Map<string, number>(), entered: false };
  const rows = buildRepProfitability({
    reps: reps.map((rep) => ({
      name: rep.name,
      collectedCents: attributed.entered ? (attributed.byRep.get(rep.name) ?? 0) : null,
    })),
    showExpenseCents,
    sharedProjectCents,
    derivedFeeCents: derived.status === 'ready' ? derived.totalCents : null,
  });

  return (
    <Card
      title="Sales rep profitability"
      actions={(
        <div className="actions print-hide">
          <button
            className="btn btn-ghost btn-sm"
            type="button"
            disabled={rows.length === 0}
            onClick={() => downloadTextFile('rep-profitability.csv', repProfitabilityCsv(rows))}
          >
            Export CSV
          </button>
        </div>
      )}
    >
      <p className="muted">
        Admin-only. Collected uses office-entered amount collected attributed by unique deal identity — not written sales or Paid in Full contract values.
        Show operating expenses and each seminar's share of project costs (allocated across the full project before this report filter) are then split evenly across listed reps.
        Unlinked seminars keep their own show expenses with no project share. Partial expense records stay Unavailable; $0.00 is a confirmed zero.
        Provisional fees apply only to Paid in Full deals with verified payment information.
      </p>
      {rows.length === 0 ? <p className="muted small">No rep data yet</p> : (
        <div className="table-wrap">
          <table className="perf-table">
            <thead>
              <tr>
                <th>Rep</th>
                <th className="right">Collected (office-entered)</th>
                <th className="right">Provisional derived share</th>
                <th className="right">Net after provisional fees</th>
                <th className="right">Confirmed operating net</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.repName}>
                  <td>{row.repName}</td>
                  <td className="right mono">{formatMoneyCents(row.collectedCents)}</td>
                  <td className="right mono">{formatMoneyCents(row.derivedFeeCents)}</td>
                  <td className="right mono">
                    {formatMoneyCents(
                      row.collectedCents === null || row.derivedFeeCents === null
                        ? null
                        : row.collectedCents - row.derivedFeeCents,
                    )}
                  </td>
                  <td className="right mono">{formatMoneyCents(row.confirmedNetCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {derived.status === 'unavailable' ? (
        <p className="small muted">Provisional fees: {FINANCIAL_UNAVAILABLE}</p>
      ) : null}
      <p className="small muted">Conflicts: {FINANCIAL_RULE_CONFLICTS.map((item) => item.id).join(', ')}</p>
    </Card>
  );
}

function ReasonBreakdown({ title, category, noneMessage }: { title: string; category: TourReasonCategory; noneMessage: string }) {
  const view = tourReasonEntries(category, noneMessage);
  return (
    <Card title={title}>
      {view.message ? <p className="small">{view.message}</p> : null}
      {view.lines.length > 0 ? <MetricList rows={view.lines.map((line) => [line.reason, line.value])} /> : null}
    </Card>
  );
}

function MetricList({ rows }: { rows: readonly (readonly [string, string])[] }) {
  return (
    <ul className="doc-list">
      {rows.map(([label, value]) => (
        <li key={label}><span>{label}</span><strong>{value}</strong></li>
      ))}
    </ul>
  );
}
