import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  SHOW_EXPENSE_CATEGORIES,
  combineShowProfitLoss,
  draftExpenseAmount,
  enteredExpenseTotal,
  missingExpenseCategories,
  showProfitLoss,
  type ShowExpenseCategory,
  type ShowProfitLoss,
} from '../../../app/src/numbers/lib/parse-profit-loss';
import {
  PROJECT_EXPENSE_CATEGORIES,
  allocateProjectExpenseCents,
  formatProjectCents,
  projectExpenseTotalCents,
  type SalesProject,
} from '../../../app/src/numbers/lib/parse-projects';
import { expenseLinesTotal, type ExpenseSubmission, type PaidReimbursement } from '../../../app/src/numbers/lib/parse-expenses';
import {
  FINANCIAL_RULE_CONFLICTS,
  FINANCIAL_UNAVAILABLE,
  buildCombinedSeminarFinancials,
  buildProjectFinancialSummary,
  collectedCentsByShowId,
  financeRowsToInputs,
  formatMarginBps,
  formatMoneyCents,
} from '../../../app/src/numbers/lib/financial-report';
import {
  downloadTextFile,
  projectFinancialCsv,
  seminarFinancialCsv,
} from '../../../app/src/numbers/lib/financial-export';
import {
  buildSeminarExpenseItemization,
  formatParityMoney,
  splitReimbursementAcrossShows,
} from '../../../app/src/numbers/lib/parity-reporting';
import type { OfficeFinanceRow } from '../../../app/src/numbers/lib/deal-office-finance';
import {
  civilDateFromInstant,
  clearedDateRange,
  dateRangeIsActive,
  dayInDateRange,
  type DateRangeFilter,
} from '../../../app/src/numbers/lib/date-range';
import type { DealStatus } from '../../../app/src/numbers/lib/parse-deals';
import { DateRangeFilterBar } from '../components/DateRangeFilter';
import { Card, Empty, PageHeader, Spinner } from '../components/ui';
import { formatRange } from '../lib/dates';
import { loadDealOfficeFinance } from '../lib/load-deal-office-finance';
import { loadExpenseWorkspace } from '../lib/load-expenses';
import { loadPaymentConfirmations } from '../lib/load-payment-confirmations';
import { loadPaidReimbursements, loadShowProfitLoss, saveShowExpense } from '../lib/load-profit-loss';
import { loadSalesProjects } from '../lib/load-projects';

const ALL_SHOWS = 'all';
const ALL_PROJECTS = 'all';
const MISSING_COST_NOTICE = 'Some costs are missing. A blank amount has not been entered, and $0.00 is a confirmed zero. Total expenses and net profit/loss stay blank until every category is entered.';

function money(amount: string): string {
  const negative = amount.startsWith('-');
  const absolute = negative ? amount.slice(1) : amount;
  const formatted = Number(absolute).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  return negative ? `-${formatted}` : formatted;
}

function amountText(amount: string | null): string {
  return amount === null ? '—' : money(amount);
}

function projectMoney(cents: number): string {
  return `$${formatProjectCents(cents)}`;
}

function financeForShows(finance: OfficeFinanceRow[], shows: readonly ShowProfitLoss[], projects: readonly SalesProject[]): OfficeFinanceRow[] {
  const keys = new Set<string>();
  for (const project of projects) {
    for (const show of project.shows) {
      if (show.spreadsheetId && show.sheetId !== null && shows.some((row) => row.showId === show.id)) {
        keys.add(`${show.spreadsheetId}:${show.sheetId}`);
      }
    }
  }
  if (keys.size === 0) return [];
  return finance.filter((row) => keys.has(`${row.spreadsheetId}:${row.sheetId}`));
}

export default function ProfitLoss() {
  const [shows, setShows] = useState<ShowProfitLoss[] | null>(null);
  const [paid, setPaid] = useState<PaidReimbursement[] | null>(null);
  const [projects, setProjects] = useState<SalesProject[]>([]);
  const [finance, setFinance] = useState<OfficeFinanceRow[]>([]);
  const [dealStatusById, setDealStatusById] = useState<ReadonlyMap<string, DealStatus>>(new Map());
  const [selectedProjectId, setSelectedProjectId] = useState(ALL_PROJECTS);
  const [selectedId, setSelectedId] = useState(ALL_SHOWS);
  const [dateRange, setDateRange] = useState<DateRangeFilter>(clearedDateRange);
  const [drafts, setDrafts] = useState<Record<ShowExpenseCategory, string> | null>(null);
  const [expenseSubmissions, setExpenseSubmissions] = useState<ExpenseSubmission[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const next = await loadShowProfitLoss();
    setShows(next);
    setSelectedId((current) => (current !== ALL_SHOWS && next.some((show) => show.showId === current) ? current : ALL_SHOWS));
  }, []);

  useEffect(() => {
    void load().catch((caught: unknown) => {
      setError(caught instanceof Error ? caught.message : 'Show profit and loss could not be loaded.');
    });
    void loadPaidReimbursements()
      .then(setPaid)
      .catch((caught: unknown) => {
        setError(caught instanceof Error ? caught.message : 'Paid reimbursements could not be loaded.');
      });
    void loadSalesProjects(true)
      .then(setProjects)
      .catch((caught: unknown) => {
        setError(caught instanceof Error ? caught.message : 'Projects could not be loaded.');
        setProjects([]);
      });
    void loadExpenseWorkspace()
      .then((workspace) => setExpenseSubmissions([...workspace.submissions, ...workspace.review]))
      .catch(() => setExpenseSubmissions([]));
    void loadDealOfficeFinance().then((result) => {
      if (result.state === 'ready') setFinance(result.rows);
    });
    void loadPaymentConfirmations().then((result) => {
      if (result.state === 'ready') {
        setDealStatusById(new Map(result.rows.map((row) => [row.dealId, row.status])));
      }
    });
  }, [load]);

  const selectedProject = projects.find((project) => project.id === selectedProjectId) ?? null;
  const projectShowIds = selectedProject ? new Set(selectedProject.showIds) : null;
  const showStartById = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const project of projects) {
      for (const show of project.shows) {
        map.set(show.id, civilDateFromInstant(show.startsAt));
      }
    }
    return map;
  }, [projects]);
  const availableShows = shows?.filter((show) => {
    if (projectShowIds && !projectShowIds.has(show.showId)) return false;
    if (!dateRangeIsActive(dateRange)) return true;
    return dayInDateRange(showStartById.get(show.showId) ?? null, dateRange);
  }) ?? null;
  const selected = availableShows?.find((show) => show.showId === selectedId) ?? null;
  const combined = availableShows && availableShows.length > 0 ? combineShowProfitLoss(availableShows) : null;

  const projectSummary = useMemo(() => {
    if (!selectedProject || !shows) return null;
    const scoped = shows.filter((show) => {
      if (!selectedProject.showIds.includes(show.showId)) return false;
      if (!dateRangeIsActive(dateRange)) return true;
      return dayInDateRange(showStartById.get(show.showId) ?? null, dateRange);
    });
    const rows = financeForShows(finance, scoped, [selectedProject]);
    const collectedByShow = collectedCentsByShowId(selectedProject.shows, rows);
    return buildProjectFinancialSummary(
      selectedProject,
      scoped,
      financeRowsToInputs(rows, dealStatusById),
      collectedByShow,
    );
  }, [selectedProject, shows, finance, dealStatusById, dateRange, showStartById]);

  const seminarRows = useMemo(() => {
    if (!availableShows) return [];
    const relevantProjects = selectedProject ? [selectedProject] : projects;
    const showMeta = relevantProjects.flatMap((project) => project.shows);
    const collectedByShow = collectedCentsByShowId(showMeta, finance);
    return buildCombinedSeminarFinancials(availableShows, relevantProjects, collectedByShow);
  }, [availableShows, projects, selectedProject, finance]);

  useEffect(() => {
    if (selectedId !== ALL_SHOWS && availableShows && !availableShows.some((show) => show.showId === selectedId)) {
      setSelectedId(ALL_SHOWS);
    }
  }, [availableShows, selectedId]);

  useEffect(() => {
    if (!selected) {
      setDrafts(null);
      return;
    }
    setDrafts(Object.fromEntries(
      SHOW_EXPENSE_CATEGORIES.map(([category]) => [category, selected.expenses[category] ?? '']),
    ) as Record<ShowExpenseCategory, string>);
  }, [selected]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!selected || !drafts) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const updates: { category: ShowExpenseCategory; next: string | null }[] = [];
      for (const [category, label] of SHOW_EXPENSE_CATEGORIES) {
        const typed = drafts[category].trim();
        const next = draftExpenseAmount(typed);
        if (typed !== '' && next === null) throw new Error(`${label} must be a dollar amount or left blank.`);
        if (next === selected.expenses[category]) continue;
        updates.push({ category, next });
      }
      let latest = shows ?? [];
      for (const update of updates) {
        latest = await saveShowExpense(selected.showId, update.category, update.next);
      }
      setShows(latest);
      setMessage(updates.length === 0 ? 'No expense changes to save.' : 'Saved the show expenses.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The show expense could not be saved.');
      await load().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  const viewExpenses = selected
    ? Object.fromEntries(SHOW_EXPENSE_CATEGORIES.map(([category]) => [
      category,
      drafts ? draftExpenseAmount(drafts[category]) : selected.expenses[category],
    ])) as Record<ShowExpenseCategory, string | null>
    : combined?.expenses ?? null;
  const weGotPaid = selected?.weGotPaid ?? combined?.weGotPaid ?? null;
  const total = viewExpenses ? enteredExpenseTotal(viewExpenses) : null;
  const profit = weGotPaid && viewExpenses ? showProfitLoss(weGotPaid, viewExpenses) : null;
  const missing = viewExpenses ? missingExpenseCategories(viewExpenses) : [];

  function exportCsv() {
    if (projectSummary) {
      downloadTextFile(`project-pnl-${projectSummary.projectName.replace(/\s+/g, '-').toLowerCase()}.csv`, projectFinancialCsv(projectSummary));
      return;
    }
    downloadTextFile('seminar-pnl.csv', seminarFinancialCsv(seminarRows));
  }

  return (
    <div id="profit-loss-print-root">
      <PageHeader
        title="P&L"
        actions={shows && shows.length > 0 ? (
          <div className="actions print-hide">
            <label className="inline-label">
              Project
              <select
                value={selectedProjectId}
                onChange={(event) => {
                  setSelectedProjectId(event.target.value);
                  setSelectedId(ALL_SHOWS);
                  setMessage(null);
                  setError(null);
                }}
              >
                <option value={ALL_PROJECTS}>All projects</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}{project.archived ? ' (archived)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-label">
              Show
              <select value={selectedId} onChange={(event) => { setSelectedId(event.target.value); setMessage(null); setError(null); }}>
                <option value={ALL_SHOWS}>All shows</option>
                {availableShows?.map((show) => <option key={show.showId} value={show.showId}>{show.showName}</option>)}
              </select>
            </label>
            <button className="btn btn-ghost" type="button" onClick={exportCsv}>Export CSV</button>
            <button className="btn btn-ghost" type="button" onClick={() => window.print()}>Print / Save PDF</button>
          </div>
        ) : undefined}
      />
      <DateRangeFilterBar value={dateRange} onChange={setDateRange} />
      {message && <p role="status">{message}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {!shows ? (error ? null : <Spinner />) : !availableShows || availableShows.length === 0 || !viewExpenses || weGotPaid === null ? <Empty>No shows are available.</Empty> : (
        <Card title={selected?.showName ?? (selectedProject ? `${selectedProject.name} — all shows` : 'All shows')}>
          <form onSubmit={(event) => void save(event)}>
            <div className="table-wrap">
              <table className="pl-sheet">
                <thead>
                  <tr>
                    <th>Category</th>
                    <th className="num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>We Got Paid</td>
                    <td className="num">{money(weGotPaid)}</td>
                  </tr>
                  {SHOW_EXPENSE_CATEGORIES.map(([category, label]) => (
                    <tr key={category}>
                      <td>{label}</td>
                      <td className="num">
                        {selected && drafts ? (
                          <input
                            aria-label={label}
                            inputMode="decimal"
                            value={drafts[category]}
                            onChange={(event) => setDrafts({ ...drafts, [category]: event.target.value })}
                          />
                        ) : amountText(viewExpenses[category])}
                      </td>
                    </tr>
                  ))}
                  <tr className="total">
                    <td>Total Expenses</td>
                    <td className="num">{amountText(total)}</td>
                  </tr>
                  <tr className="total">
                    <td>Net Profit/Loss</td>
                    <td className={`num${profit?.startsWith('-') ? ' neg' : ''}`}>{amountText(profit)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            {missing.length > 0 && <p className="notice">{MISSING_COST_NOTICE}</p>}
            {selected && <button className="btn btn-primary print-hide" type="submit" disabled={busy}>Save</button>}
          </form>
        </Card>
      )}

      {selected ? (() => {
        const itemization = buildSeminarExpenseItemization({
          show: selected,
          projects: selectedProject ? [selectedProject] : projects,
          expenseSubmissions,
        });
        return (
          <Card title="Itemized seminar expenses">
            <p className="muted">
              Category totals remain the show P&amp;L inputs. Shared project expense lines and associated reimbursements
              (matched by seminar location) are listed for detail. Reimbursements stay outside show/project nets.
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Source</th>
                    <th>Item</th>
                    <th>Detail</th>
                    <th className="num">Amount</th>
                    <th>In net</th>
                  </tr>
                </thead>
                <tbody>
                  {itemization.items.map((item, index) => (
                    <tr key={`${item.source}:${item.label}:${index}`}>
                      <td>{item.source === 'show_category' ? 'Category' : item.source === 'project_expense' ? 'Project' : 'Reimbursement'}</td>
                      <td>{item.label}</td>
                      <td>{item.detail}</td>
                      <td className="num">{formatParityMoney(item.amountCents)}</td>
                      <td>{item.inNet ? 'Yes' : 'No'}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="total">
                    <td colSpan={3}>Category total</td>
                    <td className="num">{formatParityMoney(itemization.categoryTotalCents)}</td>
                    <td />
                  </tr>
                  <tr>
                    <td colSpan={3}>Shared project share</td>
                    <td className="num">{formatParityMoney(itemization.projectShareCents)}</td>
                    <td />
                  </tr>
                  <tr>
                    <td colSpan={3}>Associated reimbursements</td>
                    <td className="num">{formatParityMoney(itemization.reimbursementCents)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          </Card>
        );
      })() : null}

      {selectedProject ? (
        <Card title="Project reimbursement association preview">
          <p className="muted">
            Entering a project name as the expense form Location associates lines to that project label.
            Even split below is a display helper for paid reimbursements tagged with this project name — amounts are not written into show categories.
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Show</th>
                  <th className="num">Even-split preview of project-tagged reimbursements</th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  const tagged = expenseSubmissions.flatMap((submission) =>
                    submission.lines
                      .filter((line) => line.projectName === selectedProject.name && line.payer === 'personal')
                      .map((line) => Number(line.amount.replace('.', ''))),
                  );
                  const total = tagged.reduce((sum, cents) => sum + cents, 0);
                  const shares = splitReimbursementAcrossShows(total, selectedProject.showIds);
                  return selectedProject.shows.map((show) => {
                    const share = shares.find((row) => row.showId === show.id)?.amountCents ?? 0;
                    return (
                      <tr key={show.id}>
                        <td>{show.name}</td>
                        <td className="num">{formatParityMoney(share)}</td>
                      </tr>
                    );
                  });
                })()}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {projectSummary ? (
        <Card title={`Project P&L · ${projectSummary.projectName}`}>
          <p className="muted">
            We Got Paid stays Paid in Full contract sale totals. Collected uses office-entered amount collected only.
            Confirmed expenses add shared-project allocations once. Provisional Velocity fees stay separate and require verified payment info.
          </p>
          <div className="table-wrap">
            <table className="pl-sheet">
              <tbody>
                <tr><td>We Got Paid (PIF contracts)</td><td className="num">{formatMoneyCents(projectSummary.weGotPaidCents)}</td></tr>
                <tr><td>Collected (office-entered)</td><td className="num">{formatMoneyCents(projectSummary.collectedCents)}</td></tr>
                <tr><td>Entered show expenses</td><td className="num">{formatMoneyCents(projectSummary.showExpenseCents)}</td></tr>
                <tr><td>Shared project expenses</td><td className="num">{formatMoneyCents(projectSummary.sharedProjectCents)}</td></tr>
                <tr className="total"><td>Confirmed expenses</td><td className="num">{formatMoneyCents(projectSummary.confirmedExpenseCents)}</td></tr>
                <tr className="total"><td>Confirmed net (PIF − expenses)</td><td className="num">{formatMoneyCents(projectSummary.confirmedNetCents)}</td></tr>
                <tr className="total"><td>Collected net (collected − expenses)</td><td className="num">{formatMoneyCents(projectSummary.collectedNetCents)}</td></tr>
                <tr><td>Margin on collected</td><td className="num">{formatMarginBps(projectSummary.marginBps)}</td></tr>
              </tbody>
            </table>
          </div>
          <h3 className="section-title">Seminar profitability</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Seminar</th>
                  <th className="num">We Got Paid</th>
                  <th className="num">Collected</th>
                  <th className="num">Show expenses</th>
                  <th className="num">Shared allocation</th>
                  <th className="num">Collected net</th>
                </tr>
              </thead>
              <tbody>
                {projectSummary.seminars.map((seminar) => (
                  <tr key={seminar.showId}>
                    <td>{seminar.showName}</td>
                    <td className="num">{formatMoneyCents(seminar.weGotPaidCents)}</td>
                    <td className="num">{formatMoneyCents(seminar.collectedCents)}</td>
                    <td className="num">{formatMoneyCents(seminar.showExpenseCents)}</td>
                    <td className="num">{formatMoneyCents(seminar.sharedAllocationCents)}</td>
                    <td className="num">{formatMoneyCents(seminar.collectedNetCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3 className="section-title">Provisional merchant, funding, and deed fees</h3>
          <p className="notice">
            These Velocity reference rates are not confirmed CrewHub business rules. They apply only to deals with verified payment information and stay out of confirmed show expense categories and commission PAC deductions.
          </p>
          <div className="table-wrap">
            <table className="pl-sheet">
              <tbody>
                {projectSummary.derivedFees.status === 'unavailable' ? (
                  <tr>
                    <td>Provisional derived fees</td>
                    <td className="num">{FINANCIAL_UNAVAILABLE}</td>
                  </tr>
                ) : (
                  <>
                    {projectSummary.derivedFees.lines.map((fee) => (
                      <tr key={fee.kind}>
                        <td>{fee.label}</td>
                        <td className="num">{formatMoneyCents(fee.cents)}</td>
                      </tr>
                    ))}
                    <tr className="total">
                      <td>Provisional fees total</td>
                      <td className="num">{formatMoneyCents(projectSummary.derivedFees.totalCents)}</td>
                    </tr>
                    <tr className="total">
                      <td>Collected net after provisional fees</td>
                      <td className="num">
                        {formatMoneyCents(
                          projectSummary.collectedNetCents === null || projectSummary.derivedFees.totalCents === null
                            ? null
                            : projectSummary.collectedNetCents - projectSummary.derivedFees.totalCents,
                        )}
                      </td>
                    </tr>
                  </>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {!selectedProject && seminarRows.length > 0 ? (
        <Card title="Seminar profitability">
          <p className="muted">
            Each seminar includes its even share of linked project expenses (allocated across the full project, then scoped to this list).
            Unlinked seminars appear with show expenses only. Partial expense records stay Unavailable; $0.00 is a confirmed zero. Collected is office-entered only.
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Seminar</th>
                  <th className="num">We Got Paid</th>
                  <th className="num">Collected</th>
                  <th className="num">Show expenses</th>
                  <th className="num">Shared allocation</th>
                  <th className="num">Collected net</th>
                </tr>
              </thead>
              <tbody>
                {seminarRows.map((seminar) => (
                  <tr key={seminar.showId}>
                    <td>{seminar.showName}</td>
                    <td className="num">{formatMoneyCents(seminar.weGotPaidCents)}</td>
                    <td className="num">{formatMoneyCents(seminar.collectedCents)}</td>
                    <td className="num">{formatMoneyCents(seminar.showExpenseCents)}</td>
                    <td className="num">{formatMoneyCents(seminar.sharedAllocationCents)}</td>
                    <td className="num">{formatMoneyCents(seminar.collectedNetCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {selectedProject ? <ProjectExpenses project={selectedProject} /> : null}

      <Card title="Rule conflicts flagged for review">
        <ul className="doc-list">
          {FINANCIAL_RULE_CONFLICTS.map((conflict) => (
            <li key={conflict.id}>
              <span><strong>{conflict.id}</strong><span className="small muted"> — {conflict.summary}</span></span>
            </li>
          ))}
        </ul>
      </Card>

      <Card title="Paid reimbursements">
        <p className="muted">Each payment is listed once. Draft, submitted, and approved-but-unpaid reports are not included. These payments are not added to the show category totals or net profit above.</p>
        {!paid ? <Spinner /> : paid.length === 0 ? <Empty>No reimbursement has been paid.</Empty> : (
          <>
            {paid.map((payment) => (
              <p key={payment.submissionId}>{payment.employeeCode} · {formatRange(payment.weekStart, payment.weekEnd)} · {money(payment.amount)} on {payment.paidOn} · {payment.recordedByCode}</p>
            ))}
            <p>Paid reimbursements {money(expenseLinesTotal(paid.map((payment) => payment.amount)))}</p>
          </>
        )}
      </Card>
    </div>
  );
}

function ProjectExpenses({ project }: { project: SalesProject }) {
  const totalCents = projectExpenseTotalCents(project.expenses);
  const allocations = allocateProjectExpenseCents(totalCents, project.shows.length);
  return (
    <Card
      title="Shared project expenses"
      actions={<Link className="btn btn-ghost btn-sm print-hide" to="/projects">Manage projects</Link>}
    >
      <p className="muted">
        Shared expenses are included once in the project/seminar confirmed net above. They are not written into show category fields, so saving a show expense cannot double-count them.
      </p>
      {project.expenses.length === 0 ? <Empty>No shared project expenses.</Empty> : (
        <ul className="doc-list">
          {project.expenses.map((expense) => (
            <li key={expense.id}>
              <span>
                <strong>{expense.description}</strong>
                <span className="small muted">
                  {' · '}{PROJECT_EXPENSE_CATEGORIES.find(([category]) => category === expense.category)?.[1]}
                </span>
              </span>
              <strong>${expense.amount}</strong>
            </li>
          ))}
        </ul>
      )}
      <p><strong>Total: {projectMoney(totalCents)}</strong></p>
      {project.shows.length === 0 ? (
        <p className="small muted">Link a show to calculate the even per-show allocation.</p>
      ) : (
        <ul className="doc-list">
          {project.shows.map((show, index) => (
            <li key={show.id}>
              <span>Even allocation · {show.name}</span>
              <strong>{projectMoney(allocations[index])}</strong>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
