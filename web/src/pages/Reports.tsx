import { useEffect, useState } from 'react';
import { Card, Empty, Field, PageHeader, Spinner, Tabs } from '../components/ui';
import { hasRole, useAuth } from '../lib/auth';
import { loadActiveDealOfficeCorrections } from '../lib/load-deal-corrections';
import { loadPaymentConfirmations } from '../lib/load-payment-confirmations';
import { loadConfirmedRoadTeams, loadReportSnapshot, syncReportSnapshot } from '../lib/load-show-report';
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
  return [...new Set(shows.flatMap((show) => (show[field] ? [show[field]] : [])))].sort((left, right) => left.localeCompare(right));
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

  const syncButton = canSync ? (
    <button className="btn" type="button" disabled={syncing} onClick={() => void sync()}>
      {syncing ? 'Syncing…' : 'Sync manifest'}
    </button>
  ) : null;

  if (state.status === 'loading') return <Spinner />;
  if (state.status === 'error' || state.status === 'empty') {
    return (
      <>
        <PageHeader title="Reports" sub="Written sales from the saved report." actions={syncButton} />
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
  const fullCancellation = officeMetric(
    report.officeStatus,
    report.reconciliation.deals === 0
      ? 'Unavailable. No written deals.'
      : formatPercent({ n: report.reconciliation.canceledDeals, d: 1 }, { n: report.reconciliation.deals, d: 1 }),
  );
  const fullPaidAverage = officeMetric(
    report.officeStatus,
    report.reconciliation.paidDeals === 0
      ? 'Unavailable. No confirmed paid deals.'
      : formatRationalCents(reduceRational(report.reconciliation.paidSalesCents, report.reconciliation.paidDeals)),
  );
  const repChoices = rep !== null && !report.repNames.includes(rep) ? [rep, ...report.repNames] : report.repNames;

  return (
    <>
      <PageHeader
        title="Reports"
        sub="Written sales stay separate from Paid in Full contracts."
        actions={syncButton}
      />
      <p className="small">
        Saved {new Date(state.snapshot.syncedAt).toLocaleString()}.{' '}
        {state.snapshot.incomplete ? 'Coverage is incomplete.' : 'Coverage is complete for the saved shows.'}
        {state.snapshot.snapshots.length > 1
          ? ` ${state.snapshot.snapshots.length} manifests are included.`
          : ''}
      </p>
      {state.snapshot.access === 'delayed' ? (
        <p className="small">
          Aggregate numbers include completed reporting weeks through {state.snapshot.releaseThrough}. Newer weeks are not included.
        </p>
      ) : null}
      {state.snapshot.lastFailure ? (
        <p className="form-error" role="alert">
          The latest sync failed: {state.snapshot.lastFailure.message} This report is still the save from{' '}
          {new Date(state.snapshot.syncedAt).toLocaleString()}.
        </p>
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
              <Field label="Road team" hint="Uses a confirmed team name. Rep names still filter without an employee match.">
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
          <Field label="Presenter" hint="Show-level name from cell E12.">
            <select aria-label="Presenter" value={presenter ?? 'all'} onChange={(event) => setPresenter(event.target.value === 'all' ? null : event.target.value)}>
              <option value="all">All presenters</option>
              {labeledNames(state.snapshot.shows, 'presenterName').map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </Field>
          <Field label="Director" hint="Uses the E12 presenter until the director source is confirmed.">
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
          <p className="small">No confirmed road teams. Rep names still come from the manifest.</p>
        ) : null}
      </Card>

      <Card title={title} sub={CONFIRMED_PAID_NOTE}>
        {paymentMessage ? <p className="form-error" role="alert">{paymentMessage}</p> : null}
        {correctionMessage ? <p className="form-error" role="alert">{correctionMessage}</p> : null}
        {showSelection === 'ytd' ? (
          <p className="small">
            Includes {includedShows.length === 0 ? 'no loaded shows' : includedShows.join(', ')}. The full year is not loaded.
          </p>
        ) : null}
        {mode === 'road' ? (
          <GroupMetrics group={report.selected} officeStatus={report.officeStatus} />
        ) : (
          <CallCenterMetrics metrics={callCenter.selected} reasons={callCenter.reasons} />
        )}
      </Card>

      {state.snapshot.missingShows.length > 0 ? (
        <Card title="Tabs left out of the report">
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
                ['Confirmed paid deals', officeMetric(report.officeStatus, String(report.reconciliation.paidDeals))],
                ['Confirmed paid sales', officeMetric(report.officeStatus, formatCents(report.reconciliation.paidSalesCents))],
                ['Late confirmed sales, already included above', officeMetric(report.officeStatus, formatCents(report.reconciliation.lateSalesCents))],
                ['Confirmed sales with no confirmation time, already included above', officeMetric(report.officeStatus, formatCents(report.reconciliation.untimedPaidSalesCents))],
                ['Canceled deals', officeMetric(report.officeStatus, String(report.reconciliation.canceledDeals))],
                ['Canceled sales', officeMetric(report.officeStatus, formatCents(report.reconciliation.canceledSalesCents))],
                ['Cancellation percentage', fullCancellation],
                ['Average confirmed paid sale', fullPaidAverage],
                ['Allocated written sales', formatCents(report.reconciliation.allocatedSalesCents)],
                ['Unallocated written sales', formatCents(report.reconciliation.unallocatedSalesCents)],
              ]} />
              <p className="small">
                Close percentage = written deal credit ÷ tour credit for that category. Confirmed paid sales are not added to that percentage. POP and NQ percentages use attended tour credit. Average written sale = written sales ÷ written deal credit. Cancellation percentage = canceled deal credit ÷ written deal credit. Canceled deals are not confirmed paid. Average confirmed paid sale = confirmed paid sales ÷ confirmed paid deal credit.
              </p>
              <h3>Data exceptions</h3>
              {report.exceptions.length === 0 ? <Empty>No data exceptions.</Empty> : (
                <ul className="plain">
                  {report.exceptions.map((exception, index) => (
                    <li key={`${exception.sheetId ?? ''}-${exception.sourceRow}-${exception.bookingId}-${index}`}>
                      {exception.sourceRow > 0 ? `Row ${exception.sourceRow}` : 'Read'}
                      {exception.bookingId !== '' ? `, booking ${exception.bookingId}` : ''}: {exception.reason}
                      {exception.salesCents > 0 ? ` ${formatCents(exception.salesCents)} remains in the written sale total.` : ''}
                    </li>
                  ))}
                </ul>
              )}
              <h3>Not in this report</h3>
              <ul className="plain">
                {unavailableReportMetrics.map((metric) => (
                  <li key={metric.name}>
                    <strong>{metric.name}.</strong> {unavailableNeed(metric)}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="small muted">{report.exceptions.length} data exceptions are available.</p>
          )}
        </Card>
      ) : state.snapshot.shows.some((show) => show.coverage === null || !show.coverage.complete) ? (
        <p className="small">Full-tab coverage is not confirmed.</p>
      ) : null}
    </>
  );
}

function ratioLabel(part: MetricGroup['tours'], whole: MetricGroup['tours'], empty: string): string {
  if (whole.n === 0) return empty;
  return formatPercent(part, whole);
}

function GroupMetrics({ group, officeStatus }: { group: MetricGroup; officeStatus: 'ready' | 'unavailable' }) {
  const average = averageWrittenSale(group);
  const paidAverage = averageConfirmedPaidSale(group);
  const cancellation = cancellationPercentage(group);
  return (
    <MetricList rows={[
      ['Tours', formatRational(group.tours)],
      ['YES tours', formatRational(group.yesTours)],
      ['POP tours', formatRational(group.popTours)],
      ['NQ tours', formatRational(group.nqTours)],
      ['Written deals', formatRational(group.deals)],
      ['Written sales', formatRationalCents(group.sales)],
      ['Confirmed paid deals', officeMetric(officeStatus, formatRational(group.paidDeals))],
      ['Confirmed paid sales', officeMetric(officeStatus, formatRationalCents(group.paidSales))],
      ['Late confirmed sales, already included above', officeMetric(officeStatus, formatRationalCents(group.lateSales))],
      ['Confirmed sales with no confirmation time, already included above', officeMetric(officeStatus, formatRationalCents(group.untimedPaidSales))],
      ['Canceled deals', officeMetric(officeStatus, formatRational(group.canceledDeals))],
      ['Canceled sales', officeMetric(officeStatus, formatRationalCents(group.canceledSales))],
      ['Cancellation percentage', officeMetric(officeStatus, cancellation ?? 'Unavailable. No written deals.')],
      ['Average confirmed paid sale', officeMetric(officeStatus, paidAverage === null ? 'Unavailable. No confirmed paid deals.' : formatRationalCents(paidAverage))],
      ['Close percentage, all attended', ratioLabel(group.deals, group.tours, 'Unavailable. No attended tours.')],
      ['Close percentage, YES', ratioLabel(group.yesDeals, group.yesTours, 'Unavailable. No YES tours.')],
      ['Close percentage, POP', ratioLabel(group.popDeals, group.popTours, 'Unavailable. No POP tours.')],
      ['Close percentage, NQ', ratioLabel(group.nqDeals, group.nqTours, 'Unavailable. No NQ tours.')],
      ['POP percentage', ratioLabel(group.popTours, group.tours, 'Unavailable. No attended tours.')],
      ['NQ percentage', ratioLabel(group.nqTours, group.tours, 'Unavailable. No attended tours.')],
      ['Average written sale', average === null ? 'Unavailable. No written deals.' : formatRationalCents(average)],
    ]} />
  );
}

function CallCenterMetrics({ metrics, reasons }: { metrics: CallCenterMetricCounts; reasons: { yes: TourReasonCategory; pop: TourReasonCategory; nq: TourReasonCategory } }) {
  const rate = callCenterShowRate(metrics);
  const share = (part: number) => callCenterShare(part, metrics.shown) ?? 'Unavailable. No shown tours.';
  return (
    <>
      <MetricList rows={[
        ['Confirmed appointments', String(metrics.confirmed)],
        ['Shown tours', String(metrics.shown)],
        ['Show rate', rate ?? 'Unavailable. No confirmed appointments.'],
        ['YES tours', String(metrics.yes)],
        ['POP tours', String(metrics.pop)],
        ['NQ tours', String(metrics.nq)],
        ['YES %', share(metrics.yes)],
        ['POP %', share(metrics.pop)],
        ['NQ %', share(metrics.nq)],
        ['Purchase %', share(metrics.purchases)],
        ['Confirmed paid sales', 'Listed with road reps. This view keeps written purchase counts.'],
      ]} />
      <ReasonBreakdown title="YES tour reasons" category={reasons.yes} noneMessage="Unavailable. No YES tours." />
      <ReasonBreakdown title="POP tour reasons" category={reasons.pop} noneMessage="Unavailable. No POP tours." />
      <ReasonBreakdown title="NQ tour reasons" category={reasons.nq} noneMessage="Unavailable. No NQ tours." />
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

function unavailableNeed(metric: { name: string; needs: string }): string {
  if (metric.name === 'Amount collected') {
    return 'Needs money collected. Confirmed paid sales are the full sale price of Paid in Full contracts, kept separate from written sales.';
  }
  return `Needs ${metric.needs}`;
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
