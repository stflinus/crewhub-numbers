import { FormEvent, useCallback, useEffect, useState } from 'react';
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
import { expenseLinesTotal, type PaidReimbursement } from '../../../app/src/numbers/lib/parse-expenses';
import { Card, Empty, PageHeader, Spinner } from '../components/ui';
import { formatRange } from '../lib/dates';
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

export default function ProfitLoss() {
  const [shows, setShows] = useState<ShowProfitLoss[] | null>(null);
  const [paid, setPaid] = useState<PaidReimbursement[] | null>(null);
  const [projects, setProjects] = useState<SalesProject[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState(ALL_PROJECTS);
  const [selectedId, setSelectedId] = useState(ALL_SHOWS);
  const [drafts, setDrafts] = useState<Record<ShowExpenseCategory, string> | null>(null);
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
  }, [load]);

  const selectedProject = projects.find((project) => project.id === selectedProjectId) ?? null;
  const projectShowIds = selectedProject ? new Set(selectedProject.showIds) : null;
  const availableShows = shows?.filter((show) => !projectShowIds || projectShowIds.has(show.showId)) ?? null;
  const selected = availableShows?.find((show) => show.showId === selectedId) ?? null;
  const combined = availableShows && availableShows.length > 0 ? combineShowProfitLoss(availableShows) : null;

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

  return (
    <>
      <PageHeader
        title="P&L"
        actions={shows && shows.length > 0 ? (
          <div className="actions">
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
          </div>
        ) : undefined}
      />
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
            {selected && <button className="btn btn-primary" type="submit" disabled={busy}>Save</button>}
          </form>
        </Card>
      )}
      {selectedProject ? <ProjectExpenses project={selectedProject} /> : null}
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
    </>
  );
}

function ProjectExpenses({ project }: { project: SalesProject }) {
  const totalCents = projectExpenseTotalCents(project.expenses);
  const allocations = allocateProjectExpenseCents(totalCents, project.shows.length);
  return (
    <Card
      title="Shared project expenses"
      actions={<Link className="btn btn-ghost btn-sm" to="/projects">Manage projects</Link>}
    >
      <p className="muted">
        These shared expenses and allocations are not auto-added to show category totals above, preserving existing show-expense rules and avoiding double counting.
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
