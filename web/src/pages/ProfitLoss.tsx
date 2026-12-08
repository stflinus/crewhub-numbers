import { FormEvent, useCallback, useEffect, useState } from 'react';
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
import { expenseLinesTotal, type PaidReimbursement } from '../../../app/src/numbers/lib/parse-expenses';
import { Card, Empty, PageHeader, Spinner } from '../components/ui';
import { formatRange } from '../lib/dates';
import { loadPaidReimbursements, loadShowProfitLoss, saveShowExpense } from '../lib/load-profit-loss';

const ALL_SHOWS = 'all';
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

export default function ProfitLoss() {
  const [shows, setShows] = useState<ShowProfitLoss[] | null>(null);
  const [paid, setPaid] = useState<PaidReimbursement[] | null>(null);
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
  }, [load]);

  const selected = shows?.find((show) => show.showId === selectedId) ?? null;
  const combined = shows && shows.length > 0 ? combineShowProfitLoss(shows) : null;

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
        sub="We Got Paid counts each Paid in Full booking once, on the original seminar, even when payment is confirmed later. Written sales are not added. Expenses stay on the show where they are entered."
        actions={shows && shows.length > 0 ? (
          <label className="inline-label">
            Show
            <select value={selectedId} onChange={(event) => { setSelectedId(event.target.value); setMessage(null); setError(null); }}>
              <option value={ALL_SHOWS}>All shows</option>
              {shows.map((show) => <option key={show.showId} value={show.showId}>{show.showName}</option>)}
            </select>
          </label>
        ) : undefined}
      />
      {message && <p role="status">{message}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {!shows ? (error ? null : <Spinner />) : shows.length === 0 || !viewExpenses || weGotPaid === null ? <Empty>No shows are available.</Empty> : (
        <Card title={selected?.showName ?? 'All shows'}>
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
