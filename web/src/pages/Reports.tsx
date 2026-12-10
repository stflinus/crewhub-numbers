import { useEffect, useRef, useState } from 'react';
import { Card, Field, PageHeader, Spinner, Tabs } from '../components/ui';
import { hasRole, useAuth } from '../lib/auth';
import { logQuietError } from '../lib/errors';
import { loadActiveDealOfficeCorrections } from '../lib/load-deal-corrections';
import { loadDealOfficeFinance } from '../lib/load-deal-office-finance';
import { loadPaymentConfirmations } from '../lib/load-payment-confirmations';
import { loadConfirmedRoadTeams, loadReportSnapshot, syncReportSnapshot } from '../lib/load-show-report';
import { summarizeOfficeFinance, type OfficeFinanceRow } from '../../../app/src/numbers/lib/deal-office-finance';
import { reportPayments } from '../../../app/src/numbers/lib/payment-confirmations';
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

type ReportMode = 'road' | 'call-center';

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

export default function Reports() {
  const { me } = useAuth();
  const canSync = hasRole(me, 'admin');
  const [state, setState] = useState<ReportState>({ status: 'loading' });
  const [mode, setMode] = useState<ReportMode>('road');
  const [rep, setRep] = useState<string | null>(null);
  const [teamId, setTeamId] = useState<string | null>(null);
  const [callTeam, setCallTeam] = useState<string | null>(null);
  const [showKey, setShowKey] = useState('ytd');
  const [presenter, setPresenter] = useState<string | null>(null);
  const [director, setDirector] = useState<string | null>(null);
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
    if (state.status !== 'ready' || mode !== 'road') {
      return;
    }
    const selectedShow = showKey === 'ytd' ? null : parseReportShowKey(showKey);
    const showSelection: ShowSelection = selectedShow?.sheetId ?? 'ytd';
    const built = buildShowReport({
      records: reportRecords(state.snapshot),
      mappings: state.teams,
      rep,
      teamId,
      teamLeads: reportTeamLeads(state.snapshot),
      showSelection,
      spreadsheetId: selectedShow?.spreadsheetId,
      asOf: reportAsOf(new Date()),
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
  }, [state, mode, showKey, rep, teamId, presenter, director, payments, officeStatus]);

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

  const syncButton = canSync ? (
    <button className="btn" type="button" disabled={syncing} onClick={() => void sync()}>
      {syncing ? 'Syncing…' : 'Sync manifest'}
    </button>
  ) : null;

  if (state.status === 'loading') return <Spinner />;
  if (state.status === 'error' || state.status === 'empty') {
    return (
      <>
        <PageHeader title="Reports" actions={syncButton} />
        <p className="form-error" role="alert">{state.message}</p>
        {syncMessage ? <p className="small">{syncMessage}</p> : null}
      </>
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
  const title = mode === 'road' ? selectionTitle(showLabel, rep, teamName) : selectionTitle(showLabel, callTeam, null);
  const includedShows = mode === 'road' ? report.includedShows : callCenter.includedShows;
  const financeSummary = summarizeOfficeFinance(
    financeRows,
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

  return (
    <>
      <PageHeader title="Reports" actions={syncButton} />
      <p className="small">
        Saved {new Date(state.snapshot.syncedAt).toLocaleString()}
        {state.snapshot.incomplete ? ' · Incomplete coverage' : ''}
      </p>
      {state.snapshot.access === 'delayed' ? (
        <p className="small">Through {state.snapshot.releaseThrough}. Newer weeks are not included.</p>
      ) : null}
      {state.snapshot.lastFailure ? (
        <p className="small">Sync failed: {state.snapshot.lastFailure.message}</p>
      ) : null}
      {syncMessage ? <p className="small">{syncMessage}</p> : null}
      <Card>
        <Tabs
          value={mode}
          onChange={setMode}
          options={[
            { value: 'road', label: 'Road reps' },
            { value: 'call-center', label: 'Call-center teams' },
          ]}
        />
        <form className="form-grid" style={{ marginTop: 16 }} onSubmit={(event) => event.preventDefault()}>
          <Field label="Show">
            <select
              aria-label="Show"
              value={selected ? reportShowKey(selected.spreadsheetId, selected.sheetId) : 'ytd'}
              onChange={(event) => {
                const next = event.target.value;
                if (next === 'ytd') {
                  setShowKey('ytd');
                  return;
                }
                const parsed = parseReportShowKey(next);
                setShowKey(
                  parsed && state.snapshot.shows.some((show) => show.spreadsheetId === parsed.spreadsheetId && show.sheetId === parsed.sheetId)
                    ? next
                    : 'ytd',
                );
              }}
            >
              <option value="ytd">YTD — loaded shows</option>
              {state.snapshot.shows.map((show) => (
                <option key={reportShowKey(show.spreadsheetId, show.sheetId)} value={reportShowKey(show.spreadsheetId, show.sheetId)}>
                  {show.tab}
                </option>
              ))}
            </select>
          </Field>
          {mode === 'road' ? (
            <>
              <Field label="Road team">
                <select
                  aria-label="Road team"
                  value={teamId ?? 'all'}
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
                  value={rep ?? 'all'}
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
              {labeledNames(state.snapshot.shows, 'presenterName').map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </Field>
          <Field label="Director">
            <select aria-label="Director" value={director ?? 'all'} onChange={(event) => setDirector(event.target.value === 'all' ? null : event.target.value)}>
              <option value="all">All directors</option>
              {labeledNames(state.snapshot.shows, 'directorName').map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </Field>
        </form>
        {mode === 'road' && state.teamsUnavailable ? <p className="small">Road teams are unavailable.</p> : null}
        {mode === 'road' && !state.teamsUnavailable && report.teams.length === 0 ? (
          <p className="small">No confirmed road teams.</p>
        ) : null}
      </Card>

      <Card title={title}>
        {showSelection === 'ytd' ? (
          <p className="small">
            {includedShows.length} loaded show{includedShows.length === 1 ? '' : 's'}. The full year is not loaded.
          </p>
        ) : null}
        {mode === 'road' ? (
          <GroupMetrics
            financeStatus={financeStatus}
            financeSummary={financeSummary}
            group={report.selected}
            officeStatus={report.officeStatus}
          />
        ) : (
          <CallCenterMetrics metrics={callCenter.selected} reasons={callCenter.reasons} />
        )}
      </Card>

      {state.snapshot.missingShows.length > 0 ? (
        <Card title="Tabs left out">
          <ul className="plain">
            {state.snapshot.missingShows.map((show) => (
              <li key={reportShowKey(show.spreadsheetId, show.sheetId)}><strong>{show.tab}.</strong> {show.reason}</li>
            ))}
          </ul>
        </Card>
      ) : null}

      {mode === 'road' ? (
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
    </>
  );
}

function ratioLabel(part: MetricGroup['tours'], whole: MetricGroup['tours'], empty: string): string {
  if (whole.n === 0) return empty;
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
    <MetricList rows={[
      ['Tours', formatRational(group.tours)],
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
      ['Close percentage, all attended', ratioLabel(group.deals, group.tours, UNAVAILABLE_VALUE)],
      ['Close percentage, YES', ratioLabel(group.yesDeals, group.yesTours, UNAVAILABLE_VALUE)],
      ['Close percentage, POP', ratioLabel(group.popDeals, group.popTours, UNAVAILABLE_VALUE)],
      ['Close percentage, NQ', ratioLabel(group.nqDeals, group.nqTours, UNAVAILABLE_VALUE)],
      ['POP percentage', ratioLabel(group.popTours, group.tours, UNAVAILABLE_VALUE)],
      ['NQ percentage', ratioLabel(group.nqTours, group.tours, UNAVAILABLE_VALUE)],
      ['Average written sale', average === null ? UNAVAILABLE_VALUE : formatRationalCents(average)],
    ]} />
  );
}

function CallCenterMetrics({ metrics, reasons }: { metrics: CallCenterMetricCounts; reasons: { yes: TourReasonCategory; pop: TourReasonCategory; nq: TourReasonCategory } }) {
  const rate = callCenterShowRate(metrics);
  const share = (part: number) => callCenterShare(part, metrics.shown) ?? UNAVAILABLE_VALUE;
  return (
    <>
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
      <ReasonBreakdown title="YES tour reasons" category={reasons.yes} noneMessage={UNAVAILABLE_VALUE} />
      <ReasonBreakdown title="POP tour reasons" category={reasons.pop} noneMessage={UNAVAILABLE_VALUE} />
      <ReasonBreakdown title="NQ tour reasons" category={reasons.nq} noneMessage={UNAVAILABLE_VALUE} />
    </>
  );
}

function ReasonBreakdown({ title, category, noneMessage }: { title: string; category: TourReasonCategory; noneMessage: string }) {
  const view = tourReasonEntries(category, noneMessage);
  return (
    <>
      <h3>{title}</h3>
      {view.message ? <p className="small">{view.message}</p> : null}
      {view.lines.length > 0 ? <MetricList rows={view.lines.map((line) => [line.reason, line.value])} /> : null}
    </>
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
