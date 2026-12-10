import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { DateRangeFilterBar } from '../components/DateRangeFilter';
import { Card, Empty, Field, PageHeader, Spinner } from '../components/ui';
import { hasRole, useAuth } from '../lib/auth';
import { logQuietError } from '../lib/errors';
import { clearedDateRange, type DateRangeFilter } from '../../../app/src/numbers/lib/date-range';
import { loadDealOfficeFinance } from '../lib/load-deal-office-finance';
import {
  issueCommissionInvoice,
  loadClaimedInvoiceEarningKeys,
  loadCommissionInvoiceHistory,
} from '../lib/load-invoices';
import { loadManifestPotential } from '../lib/load-manifest-potential';
import { loadPaidReimbursements } from '../lib/load-profit-loss';
import { loadSalesProjects } from '../lib/load-projects';
import { loadReportSnapshot } from '../lib/load-show-report';
import type { OfficeFinanceRow } from '../../../app/src/numbers/lib/deal-office-finance';
import type { PaidReimbursement } from '../../../app/src/numbers/lib/parse-expenses';
import type { ManifestPotential } from '../../../app/src/numbers/lib/parse-manifest-potential';
import type { SalesProject } from '../../../app/src/numbers/lib/parse-projects';
import { moneyCents } from '../../../app/src/numbers/lib/parse-profit-loss';
import { reportRecords } from '../../../app/src/numbers/lib/report-snapshot';
import {
  assertApprovedPaymentAllowed,
  buildAllInvoices,
  canGenerateApprovedPayment,
  filterInvoiceHistory,
  uniqueShowNames,
  uniqueWeekStarts,
  type CommissionInvoice,
  type InvoiceDirectorBooking,
  type InvoiceHistoryFilter,
  type InvoiceKind,
  type IssuedInvoiceRecord,
} from '../../../app/src/numbers/lib/invoice-report';
import {
  downloadTextFile,
  invoiceDetailCsv,
  invoiceHistoryCsv,
  invoiceListCsv,
  openInvoicePrintWindow,
} from '../../../app/src/numbers/lib/invoice-export';
import { formatMoneyCents } from '../../../app/src/numbers/lib/financial-report';

type KindFilter = InvoiceKind | 'all';

export default function Invoices() {
  const { me } = useAuth();
  const admin = hasRole(me, 'admin');
  const [potentials, setPotentials] = useState<ManifestPotential[] | null>(null);
  const [finance, setFinance] = useState<OfficeFinanceRow[]>([]);
  const [projects, setProjects] = useState<SalesProject[]>([]);
  const [directors, setDirectors] = useState<InvoiceDirectorBooking[]>([]);
  const [paidReimbursements, setPaidReimbursements] = useState<PaidReimbursement[]>([]);
  const [claimedKeys, setClaimedKeys] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [showName, setShowName] = useState('');
  const [projectId, setProjectId] = useState('');
  const [weekStart, setWeekStart] = useState('');
  const [dateRange, setDateRange] = useState<DateRangeFilter>(clearedDateRange);
  const [kind, setKind] = useState<KindFilter>('all');
  const [historyFilter, setHistoryFilter] = useState<InvoiceHistoryFilter>({ kind: 'all', query: '' });
  const [history, setHistory] = useState<IssuedInvoiceRecord[]>([]);
  const [historyReady, setHistoryReady] = useState(false);

  async function refreshHistory() {
    const [listed, claimed] = await Promise.all([
      loadCommissionInvoiceHistory(),
      loadClaimedInvoiceEarningKeys(),
    ]);
    if (listed.state === 'ready') setHistory(listed.rows);
    else {
      setHistory([]);
      void logQuietError('invoices/history', 'Persistent invoice history could not be loaded.');
    }
    if (claimed.state === 'ready') setClaimedKeys(claimed.keys);
    else setClaimedKeys(new Set());
    setHistoryReady(true);
  }

  useEffect(() => {
    if (!admin) return;
    let cancelled = false;
    void Promise.all([
      loadManifestPotential(),
      loadDealOfficeFinance(),
      loadSalesProjects(true),
      loadPaidReimbursements(),
      loadReportSnapshot(),
      loadCommissionInvoiceHistory(),
      loadClaimedInvoiceEarningKeys(),
    ]).then(([potential, officeFinance, nextProjects, paid, snapshot, listed, claimed]) => {
      if (cancelled) return;
      if (potential.state === 'ready') setPotentials(potential.rows);
      else {
        setPotentials([]);
        setError('Potential commission could not be loaded.');
        void logQuietError('invoices/potential', 'Potential commission could not be loaded.');
      }
      if (officeFinance.state === 'ready') setFinance(officeFinance.rows);
      setProjects(nextProjects);
      setPaidReimbursements(paid);
      if (snapshot.state === 'ready') {
        // Director attribution: non-blank booking IDs only. Never guess from show-level
        // director for blank bookings (ambiguous → duplicate or wrong deed/director lines).
        const byBooking = new Map<string, string>();
        for (const record of reportRecords(snapshot.snapshot)) {
          if (record.kind !== 'record') continue;
          if (!record.spreadsheetId || record.sheetId === undefined || record.sheetId === null) continue;
          const director = typeof record.director === 'string' ? record.director.trim() : '';
          if (director === '' || record.bookingId === '') continue;
          byBooking.set(`${record.spreadsheetId}:${record.sheetId}:${record.bookingId}`, director);
        }
        const financeRows = officeFinance.state === 'ready' ? officeFinance.rows : [];
        const rows: InvoiceDirectorBooking[] = financeRows.flatMap((row) => {
          if (row.bookingId === '') return [];
          const director = byBooking.get(`${row.spreadsheetId}:${row.sheetId}:${row.bookingId}`);
          if (!director) return [];
          return [{
            dealId: row.dealId,
            spreadsheetId: row.spreadsheetId,
            sheetId: row.sheetId,
            bookingId: row.bookingId,
            directorName: director,
          }];
        });
        setDirectors(rows);
      }
      if (listed.state === 'ready') setHistory(listed.rows);
      else void logQuietError('invoices/history', 'Persistent invoice history could not be loaded.');
      if (claimed.state === 'ready') setClaimedKeys(claimed.keys);
      setHistoryReady(true);
    }).catch((caught: unknown) => {
      if (!cancelled) {
        setError(caught instanceof Error ? caught.message : 'Invoices could not be loaded.');
        setPotentials([]);
        setHistoryReady(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [admin]);

  const invoices = useMemo(() => {
    if (!potentials) return [];
    const built = buildAllInvoices({
      potentials,
      finance,
      directors,
      projects,
      showName: showName || null,
      projectId: projectId || null,
      weekStart: weekStart || null,
      dateRange,
      claimedEarningKeys: claimedKeys,
      // Paid reimbursements are informational only — alreadyPaid excludes them from payable totals.
      reimbursements: paidReimbursements.map((row) => ({
        submissionId: row.submissionId,
        payee: row.employeeCode.trim(),
        amountCents: moneyCents(row.amount),
        weekStart: row.weekStart,
        weekEnd: row.weekEnd,
        detail: `Already paid ${row.paidOn} · week ${row.weekStart}–${row.weekEnd}`,
        alreadyPaid: true,
      })),
    });
    return kind === 'all' ? built : built.filter((invoice) => invoice.kind === kind);
  }, [potentials, finance, directors, projects, showName, projectId, weekStart, dateRange, paidReimbursements, claimedKeys, kind]);

  const filteredHistory = useMemo(
    () => filterInvoiceHistory(history, { ...historyFilter, dateRange }),
    [history, historyFilter, dateRange],
  );

  if (!admin) {
    return (
      <div className="stack">
        <PageHeader title="Invoices" sub="Preview only — admin commission and deed invoice archives" />
        <Empty>Invoices are admin-only and preview-only. Commission preparation and approvals stay on their existing workflows.</Empty>
      </div>
    );
  }

  if (potentials === null || !historyReady) return <Spinner />;

  async function onIssue(invoice: CommissionInvoice) {
    setMessage(null);
    setError(null);
    const payment = assertApprovedPaymentAllowed(invoice);
    const result = await issueCommissionInvoice(invoice);
    if (result.state !== 'ready') {
      setError(result.message);
      return;
    }
    await refreshHistory();
    // Always preview-only until payable claims are verified against first/final approval.
    if (!payment.ok) {
      setMessage(`Saved as PREVIEW ONLY (no payable claims). ${payment.reason}`);
      return;
    }
    setMessage('Saved as PREVIEW ONLY. Payable claims stay off until first/final approval integration is verified; existing commission approval still records pay.');
  }

  function onApprovePayment(invoice: CommissionInvoice) {
    setMessage(null);
    setError(null);
    const allowed = assertApprovedPaymentAllowed(invoice);
    if (!allowed.ok) {
      setError(allowed.reason);
      return;
    }
    setMessage('Approved payment generation stays on the existing CrewHub commission approval path (admin first approval, then final approver). This invoice is eligible but does not itself record a payment.');
  }

  function onPrint(invoice: CommissionInvoice) {
    openInvoicePrintWindow(invoice);
    setMessage('Opened printable invoice (browser Print / Save as PDF). Approval status is unchanged.');
  }

  const shows = uniqueShowNames(potentials);
  const weeks = uniqueWeekStarts(potentials);

  return (
    <div className="stack">
      <PageHeader
        title="Invoices"
        sub="PREVIEW ONLY. Sales commissions reuse CrewHub Potential. Archives never claim payable earnings until first/final approval integration is verified. Director and deed fees stay provisional."
        actions={(
          <div className="actions print-hide">
            <Link className="btn btn-ghost btn-sm" to="/pay">Pay documents</Link>
            <Link className="btn btn-ghost btn-sm" to="/reports">Reports</Link>
            <button
              className="btn btn-ghost btn-sm"
              type="button"
              disabled={invoices.length === 0}
              onClick={() => downloadTextFile('invoices.csv', invoiceListCsv(invoices))}
            >
              Export list CSV
            </button>
            <button
              className="btn btn-ghost btn-sm"
              type="button"
              disabled={filteredHistory.length === 0}
              onClick={() => downloadTextFile('invoice-history.csv', invoiceHistoryCsv(filteredHistory))}
            >
              Export history CSV
            </button>
          </div>
        )}
      />

      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {message ? <p className="small" role="status">{message}</p> : null}

      <DateRangeFilterBar value={dateRange} onChange={setDateRange} />
      <Card title="Filters" className="print-hide">
        <div className="filter-grid">
          <Field label="Kind">
            <select value={kind} onChange={(event) => setKind(event.target.value as KindFilter)}>
              <option value="all">All invoice types</option>
              <option value="sales_rep">Sales rep commission</option>
              <option value="director">Director (provisional)</option>
              <option value="company_deed">Company deed fee (provisional)</option>
              <option value="project_deed">Project deed fee (provisional)</option>
            </select>
          </Field>
          <Field label="Seminar">
            <select value={showName} onChange={(event) => setShowName(event.target.value)}>
              <option value="">All seminars</option>
              {shows.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </Field>
          <Field label="Project">
            <select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
              <option value="">All projects</option>
              {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </select>
          </Field>
          <Field label="Commission week">
            <select value={weekStart} onChange={(event) => setWeekStart(event.target.value)}>
              <option value="">All weeks</option>
              {weeks.map((week) => <option key={week} value={week}>{week}</option>)}
            </select>
          </Field>
        </div>
      </Card>

      {invoices.length === 0 ? (
        <Empty>No invoices for this filter. Enter Potential pay inputs on Numbers Pay preparation, or broaden filters.</Empty>
      ) : (
        invoices.map((invoice) => (
          <InvoiceCard
            key={invoice.invoiceKey}
            invoice={invoice}
            onPrint={() => onPrint(invoice)}
            onCsv={() => downloadTextFile(`${invoice.kind}-${invoice.payee}.csv`, invoiceDetailCsv(invoice))}
            onIssue={() => void onIssue(invoice)}
            onApprovePayment={() => onApprovePayment(invoice)}
          />
        ))
      )}

      <Card
        title="Invoice history"
        actions={(
          <div className="actions print-hide">
            <input
              type="search"
              placeholder="Search payee or scope"
              value={historyFilter.query ?? ''}
              onChange={(event) => setHistoryFilter((current) => ({ ...current, query: event.target.value }))}
            />
            <select
              aria-label="History kind"
              value={historyFilter.kind ?? 'all'}
              onChange={(event) => setHistoryFilter((current) => ({ ...current, kind: event.target.value as KindFilter }))}
            >
              <option value="all">All kinds</option>
              <option value="sales_rep">Sales rep</option>
              <option value="director">Director</option>
              <option value="company_deed">Company deed</option>
              <option value="project_deed">Project deed</option>
            </select>
          </div>
        )}
      >
        <p className="muted small">
          Persistent Supabase history is preview-only: every archived invoice has claimsPayable=false and zero claim rows until approval integration is verified.
          Already-paid reimbursements stay out of payable totals.
        </p>
        {filteredHistory.length === 0 ? <Empty>No issued invoices yet.</Empty> : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Issued</th>
                  <th>Kind</th>
                  <th>Payee</th>
                  <th>Scope</th>
                  <th>Status</th>
                  <th>Claims</th>
                  <th className="num">Payable</th>
                  <th className="print-hide" />
                </tr>
              </thead>
              <tbody>
                {filteredHistory.map((row) => (
                  <tr key={row.invoiceId}>
                    <td className="small">{row.issuedAt}</td>
                    <td>{row.invoice.kind}</td>
                    <td>{row.invoice.payee}</td>
                    <td>{row.invoice.scopeLabel}</td>
                    <td>{row.invoice.rateStatus} · {row.invoice.paymentGate}</td>
                    <td>{row.claimsPayable ? `${row.claimedKeys.length} payable` : 'PREVIEW ONLY'}</td>
                    <td className="num">{formatMoneyCents(row.invoice.payableSubtotalCents)}</td>
                    <td className="print-hide">
                      <button className="btn btn-ghost btn-sm" type="button" onClick={() => onPrint(row.invoice)}>Print</button>
                      <button className="btn btn-ghost btn-sm" type="button" onClick={() => downloadTextFile(`${row.invoiceId}.csv`, invoiceDetailCsv(row.invoice))}>CSV</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function InvoiceCard({
  invoice,
  onPrint,
  onCsv,
  onIssue,
  onApprovePayment,
}: {
  invoice: CommissionInvoice;
  onPrint: () => void;
  onCsv: () => void;
  onIssue: () => void;
  onApprovePayment: () => void;
}) {
  const canPay = canGenerateApprovedPayment(invoice);
  return (
    <Card
      title={`${invoice.title} · ${invoice.payee} · PREVIEW ONLY`}
      actions={(
        <div className="actions print-hide">
          <button className="btn btn-ghost btn-sm" type="button" onClick={onPrint}>Print / PDF</button>
          <button className="btn btn-ghost btn-sm" type="button" onClick={onCsv}>CSV</button>
          <button className="btn btn-ghost btn-sm" type="button" onClick={onIssue}>
            Archive preview only
          </button>
          <button className="btn btn-primary btn-sm" type="button" disabled={!canPay} onClick={onApprovePayment}>
            Approved payment
          </button>
        </div>
      )}
    >
      <p className="notice small">
        PREVIEW ONLY — archival never claims payable earnings while payable claims stay disabled.
      </p>
      <p className="muted small">
        {invoice.scopeLabel} · {invoice.rateStatus} · {invoice.paymentGate}
        {invoice.weekStart ? ` · week ${invoice.weekStart}` : ''}
      </p>
      {!canPay ? (
        <p className="notice small">
          {invoice.rateStatus === 'provisional'
            ? 'Provisional rates cannot generate approved payments and will not claim payable earnings when archived.'
            : 'Not eligible for approved payment from this invoice. Preview archive does not claim payable earnings.'}
        </p>
      ) : (
        <p className="notice small">
          Eligible for the existing CrewHub approval path, but this archive remains preview-only until payable claims are enabled.
        </p>
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Line</th>
              <th>Detail</th>
              <th className="num">Basis</th>
              <th className="num">Deduction</th>
              <th className="num">Amount</th>
              <th>Rate</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line) => (
              <tr key={line.earningKey}>
                <td>{line.label}</td>
                <td className="small">{line.detail}</td>
                <td className="num">{formatMoneyCents(line.basisCents)}</td>
                <td className="num">{formatMoneyCents(line.deductionCents)}</td>
                <td className="num">{formatMoneyCents(line.amountCents)}</td>
                <td>
                  {line.rateStatus}
                  {line.alreadyPaid ? ' · already paid' : line.payable ? '' : ' · not payable'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="strong">Display subtotal {formatMoneyCents(invoice.subtotalCents)}</p>
      <p className="strong">Payable subtotal {formatMoneyCents(invoice.payableSubtotalCents)}</p>
      {invoice.notes.map((note) => <p key={note} className="small muted">{note}</p>)}
    </Card>
  );
}
