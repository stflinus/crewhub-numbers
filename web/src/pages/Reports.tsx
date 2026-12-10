import { DollarSign, Printer, Target, TrendingUp, Users, XCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import RepPerformanceTable from '../components/reports/RepPerformanceTable';
import TourTypeChart from '../components/reports/TourTypeChart';
import { Card, Field, Spinner, Tabs } from '../components/ui';
import { hasRole, useAuth } from '../lib/auth';
import { logQuietError } from '../lib/errors';
import { loadActiveDealOfficeCorrections } from '../lib/load-deal-corrections';
import { loadDealOfficeFinance } from '../lib/load-deal-office-finance';
import { loadPaymentConfirmations } from '../lib/load-payment-confirmations';
import { loadSalesLocations, loadSalesProjects } from '../lib/load-projects';
import { loadConfirmedRoadTeams, loadReportSnapshot, syncReportSnapshot } from '../lib/load-show-report';
import { Role } from '../lib/types';
import { summarizeOfficeFinance, type OfficeFinanceRow } from '../../../app/src/numbers/lib/deal-office-finance';
import { reportPayments } from '../../../app/src/numbers/lib/payment-confirmations';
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
  reportAsOf,
  selectionTitle,
  tourReasonEntries,
  UNAVAILABLE_VALUE,
  type CallCenterMetrics as CallCenterMetricCounts,
  type ConfirmedRoadTeam,
  type MetricGroup,
  type ReportPayment,
  type ShowSelection,
  type TourReasonCategory,
} from '../../../app/src/numbers/lib/show-report';

type ReportMode = 'overview' | 'road' | 'call-center';

/** Same role gates as Layout/App for CrewHub report shortcuts. */
const REPORT_SHORTCUTS: { to: string; label: string; roles?: Role[] }[] = [
  { to: '/profit-loss', label: 'Project P&L', roles: ['admin'] },
  { to: '/projects', label: 'Projects', roles: ['admin'] },
  { to: '/deals', label: 'Project Deals', roles: ['admin', 'support', 'team_lead'] },
  { to: '/bookings', label: 'Bookings', roles: ['admin', 'support'] },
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
  const reportShortcuts = REPORT_SHORTCUTS.filter(
    (item) => !item.roles || item.roles.some((role) => hasRole(me, role)),
  );
  const [state, setState] = useState<ReportState>({ status: 'loading' });
  const [mode, setMode] = useState<ReportMode>('overview');
  const [rep, setRep] = useState<string | null>(null);
  const [teamId, setTeamId] = useState<string | null>(null);
  const [callTeam, setCallTeam] = useState<string | null>(null);
  const [showKey, setShowKey] = useState('ytd');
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
  const reportMode: 'road' | 'call-center' = mode === 'call-center' ? 'call-center' : 'road';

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
      setPayments(reportPayments(confirmations.rows));
      setOfficeStatus('ready');
    } else {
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
    if (state.status !== 'ready' || showKey === 'ytd') return;
    const project = projects.find((item) => item.id === projectId) ?? null;
    const location = locations.find((item) => item.id === locationId) ?? null;
    const projectKeys = project ? projectShowKeys(project) : null;
    const remainsAvailable = state.snapshot.shows.some(
      (show) => reportShowKey(show.spreadsheetId, show.sheetId) === showKey
        && matchesReportFilters(show, projectKeys, location),
    );
    if (!remainsAvailable) setShowKey('ytd');
  }, [state, showKey, projects, locations, projectId, locationId]);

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
    (show) => matchesReportFilters(show, selectedProjectKeys, selectedLocation),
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
    team: callTeam,
    presenter,
    director,
    headers: reportHeaders(filteredSnapshot),
  });
  const selectedShow = selected
    ? filteredShows.find((show) => show.spreadsheetId === selected.spreadsheetId && show.sheetId === selected.sheetId)
    : undefined;
  const showLabel = showSelection === 'ytd' ? 'YTD — loaded shows' : (selectedShow?.tab ?? 'YTD — loaded shows');
  const teamName = report.teams.find((team) => team.teamId === teamId)?.teamName ?? null;
  const title = reportMode === 'road'
    ? selectionTitle(showLabel, mode === 'overview' ? null : rep, mode === 'overview' ? null : teamName)
    : selectionTitle(showLabel, callTeam, null);
  const includedShows = reportMode === 'road' ? report.includedShows : callCenter.includedShows;
  const financeSummary = summarizeOfficeFinance(
    projectId || locationId
      ? financeRows.filter((row) => filteredShowKeys.has(reportShowKey(row.spreadsheetId, row.sheetId)))
      : financeRows,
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
    <div className="date-filter-bar print-hide">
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
        <option value="ytd">YTD — loaded shows</option>
        {filteredShows.map((show) => (
          <option key={reportShowKey(show.spreadsheetId, show.sheetId)} value={reportShowKey(show.spreadsheetId, show.sheetId)}>
            {show.tab}
          </option>
        ))}
      </select>
      {canSync ? (
        <button className="btn btn-sm" type="button" disabled={syncing} onClick={() => void sync()}>
          {syncing ? 'Syncing…' : 'Sync manifest'}
        </button>
      ) : null}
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

        {reportMode === 'road' ? (
          <GroupMetrics
            financeStatus={financeStatus}
            financeSummary={financeSummary}
            group={report.selected}
            officeStatus={report.officeStatus}
            showChart={mode === 'overview' || mode === 'road'}
            showTable={mode === 'overview' || mode === 'road'}
            reps={report.reps}
          />
        ) : (
          <CallCenterMetrics metrics={callCenter.selected} reasons={callCenter.reasons} />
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
  showChart,
  showTable,
  reps,
}: {
  group: MetricGroup;
  officeStatus: 'ready' | 'unavailable';
  financeStatus: 'ready' | 'unavailable';
  financeSummary: ReturnType<typeof summarizeOfficeFinance>;
  showChart: boolean;
  showTable: boolean;
  reps: ReturnType<typeof buildShowReport>['reps'];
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

function CallCenterMetrics({ metrics, reasons }: { metrics: CallCenterMetricCounts; reasons: { yes: TourReasonCategory; pop: TourReasonCategory; nq: TourReasonCategory } }) {
  const rate = callCenterShowRate(metrics);
  const share = (part: number) => callCenterShare(part, metrics.shown) ?? UNAVAILABLE_VALUE;
  return (
    <div className="overview-stack">
      <div className="metric-grid">
        <MetricCard label="Confirmed appointments" value={String(metrics.confirmed)} icon={Users} />
        <MetricCard label="Shown tours" value={String(metrics.shown)} icon={Target} />
        <MetricCard label="Show rate" value={rate ?? UNAVAILABLE_VALUE} icon={TrendingUp} />
        <MetricCard label="Purchase %" value={share(metrics.purchases)} icon={DollarSign} />
      </div>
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
