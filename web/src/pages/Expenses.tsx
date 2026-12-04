import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  EXPENSE_RULES,
  EXPENSE_UNRESOLVED_RULES,
  expenseEventLabel,
  expenseLinesTotal,
  expensePayerTotal,
  expenseReceiptAttached,
  expenseSubmissionStatusText,
  normalizeExpenseAmount,
  type ExpenseLine,
  type ExpenseReceipt,
  type ExpenseSubmission,
} from '../../../app/src/numbers/lib/parse-expenses';
import {
  chicagoCivilDate,
  currentReportingWeek,
  reportingWeekContaining,
  shiftReportingWeek,
  type ReportingWeek,
} from '../../../app/src/numbers/lib/expense-week';
import { Card, Empty, Field, PageHeader, Spinner } from '../components/ui';
import { useAuth } from '../lib/auth';
import { formatDateTime, formatRange } from '../lib/dates';
import { useExpenseAccess } from '../lib/expense-access';
import { uploadFile, viewFile } from '../lib/files';
import {
  addExpenseLine,
  attachExpenseReceipt,
  finalApproveExpense,
  firstApproveExpense,
  loadExpenseWorkspace,
  removeExpenseLine,
  saveExpenseDraft,
  submitExpense,
  updateExpenseLine,
  type ExpenseWorkspace,
} from '../lib/load-expenses';
import { allows } from '../lib/permissions';

interface DraftRow {
  key: string;
  lineId: string | null;
  spentOn: string;
  item: string;
  details: string;
  amount: string;
  payer: 'company' | 'personal';
  receipts: ExpenseReceipt[];
}

function money(amount: string): string {
  return Number(amount).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

function blankRow(week: ReportingWeek): DraftRow {
  const today = chicagoCivilDate(new Date());
  const spentOn = today >= week.weekStart && today <= week.weekEnd ? today : week.weekStart;
  return { key: crypto.randomUUID(), lineId: null, spentOn, item: '', details: '', amount: '', payer: 'personal', receipts: [] };
}

function rowFromLine(line: ExpenseLine): DraftRow {
  return {
    key: line.lineId,
    lineId: line.lineId,
    spentOn: line.spentOn,
    item: line.item,
    details: line.details,
    amount: line.amount,
    payer: line.payer,
    receipts: line.receipts,
  };
}

function rowIsBlank(row: DraftRow): boolean {
  return row.lineId === null && row.item.trim() === '' && row.details.trim() === '' && row.amount.trim() === '' && row.receipts.length === 0;
}

export default function Expenses() {
  const { me } = useAuth();
  const { compliance, refresh } = useExpenseAccess();
  const [workspace, setWorkspace] = useState<ExpenseWorkspace | null>(null);
  const [weekDay, setWeekDay] = useState(() => currentReportingWeek().weekStart);
  const [reportDate, setReportDate] = useState(() => chicagoCivilDate(new Date()));
  const [location, setLocation] = useState('');
  const [signature, setSignature] = useState('');
  const [signedOn, setSignedOn] = useState(() => chicagoCivilDate(new Date()));
  const [rows, setRows] = useState<DraftRow[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setWorkspace(await loadExpenseWorkspace());
  }, []);

  useEffect(() => {
    void load().catch((caught: unknown) => {
      setError(caught instanceof Error ? caught.message : 'Expenses could not be loaded.');
    });
  }, [load]);

  const current = useMemo(() => currentReportingWeek(), []);
  const week = useMemo(() => {
    try {
      return reportingWeekContaining(weekDay);
    } catch {
      return current;
    }
  }, [weekDay, current]);

  useEffect(() => {
    setMessage(null);
    setError(null);
  }, [week.weekStart]);

  const future = week.weekStart > current.weekStart;
  const mine = workspace?.submissions.find((item) => item.weekStart === week.weekStart) ?? null;
  const editable = !future && (!mine || mine.status === 'draft');
  const canReview = Boolean(me && (allows(me.roles, 'expense.first_approve') || allows(me.roles, 'expense.final_approve')));
  const contractorName = me?.full_name ?? mine?.contractorName ?? '';

  useEffect(() => {
    const today = chicagoCivilDate(new Date());
    setReportDate(mine?.reportDate ?? today);
    setLocation(mine?.location ?? '');
    setSignature(mine?.signature ?? '');
    setSignedOn(mine?.signedOn ?? today);
    if (mine?.declaration === 'none') setRows([]);
    else if (mine && mine.lines.length > 0) setRows(mine.lines.map(rowFromLine));
    else setRows([blankRow(week)]);
  }, [mine, week.weekStart]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      await action();
      await load();
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The expense action was denied.');
    } finally {
      setBusy(false);
    }
  }

  function headerInput() {
    return {
      weekStart: week.weekStart,
      reportDate: reportDate || null,
      location: location.trim() || null,
      signature: signature.trim() || null,
      signedOn: signedOn || null,
    };
  }

  function preparedRows() {
    return rows.filter((row) => !rowIsBlank(row)).map((row) => {
      const amount = normalizeExpenseAmount(row.amount);
      if (!row.spentOn || row.spentOn < week.weekStart || row.spentOn > week.weekEnd) {
        throw new Error('Each expense date must fall in this reporting week.');
      }
      if (row.item.trim() === '' || row.details.trim() === '' || amount === null) {
        throw new Error('Each expense needs an item, a description, and an amount.');
      }
      return { ...row, item: row.item.trim(), details: row.details.trim(), amount };
    });
  }

  async function persist(declaration: 'lines' | 'none') {
    const prepared = declaration === 'lines' ? preparedRows() : [];
    if (declaration === 'lines' && prepared.length > 0 && location.trim() === '') {
      throw new Error('Enter a location before recording expenses.');
    }
    let saved = await saveExpenseDraft({ ...headerInput(), declaration });
    if (declaration === 'none') return saved;
    const kept = new Set(prepared.map((row) => row.lineId).filter((id): id is string => id !== null));
    for (const line of saved.lines) {
      if (!kept.has(line.lineId)) saved = await removeExpenseLine(line.lineId);
    }
    for (const row of prepared) {
      const input = {
        payer: row.payer,
        amount: row.amount,
        details: row.details,
        spentOn: row.spentOn,
        item: row.item,
      };
      saved = row.lineId
        ? await updateExpenseLine({ ...input, lineId: row.lineId })
        : await addExpenseLine({ ...input, submissionId: saved.submissionId });
    }
    return saved;
  }

  const draftAmounts = rows.map((row) => normalizeExpenseAmount(row.amount)).filter((amount): amount is string => amount !== null);
  const draftPayers = rows.flatMap((row) => {
    const amount = normalizeExpenseAmount(row.amount);
    return amount ? [{ payer: row.payer, amount }] : [];
  });
  const formRows = editable ? rows : (mine?.lines.map(rowFromLine) ?? []);
  const total = expenseLinesTotal(editable ? draftAmounts : (mine?.lines ?? []).map((line) => line.amount));
  const personalTotal = editable ? expensePayerTotal(draftPayers, 'personal') : expensePayerTotal(mine?.lines ?? [], 'personal');
  const companyTotal = editable ? expensePayerTotal(draftPayers, 'company') : expensePayerTotal(mine?.lines ?? [], 'company');

  return (
    <>
      <PageHeader
        title="Expenses"
        sub="One reporting week runs Saturday through Friday, America/Chicago. Friday closes that week, and the next Saturday opens a new one."
      />
      <Card title="Expense rules">
        <p>{EXPENSE_RULES}</p>
      </Card>
      <Card title="Open rules">
        <p>{EXPENSE_UNRESOLVED_RULES}</p>
      </Card>
      {compliance?.locked && (
        <Card title="Access locked">
          <p>Access is locked because an expense week is twelve days overdue. Submit that week, or declare no expenses, to unlock. A reimbursement still needs first approval and then final approval.</p>
          <ul className="plain">
            {compliance.locks.map((week) => (
              <li key={week.weekEnd}>{formatRange(week.weekStart, week.weekEnd)} is {week.daysOverdue} days overdue.</li>
            ))}
          </ul>
        </Card>
      )}
      {compliance && compliance.reminders.length > 0 && (
        <Card title="Overdue reminder">
          <ul className="plain">
            {compliance.reminders.map((week) => (
              <li key={week.weekEnd}>{formatRange(week.weekStart, week.weekEnd)} is {week.daysOverdue} days overdue. Access locks at twelve days.</li>
            ))}
          </ul>
        </Card>
      )}
      {message && <p role="status">{message}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {!workspace ? (error ? null : <Spinner />) : (
        <>
          <Card title="Expense reimbursement">
            <div className="actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setWeekDay(shiftReportingWeek(week.weekStart, -1).weekStart)}>Previous week</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setWeekDay(current.weekStart)}>Current week</button>
              <Field label="Day in the reporting week" hint={future ? 'A future week is not open.' : `${formatRange(week.weekStart, week.weekEnd)}.`}>
                <input type="date" value={weekDay} onChange={(event) => setWeekDay(event.target.value)} />
              </Field>
            </div>
            {mine && <p>{expenseSubmissionStatusText(mine)}</p>}
            <div className="reimburse-head">
              <Field label="Contractor name">
                <input value={contractorName} readOnly aria-readonly="true" />
              </Field>
              <Field label="Report date">
                <input type="date" value={reportDate} max={chicagoCivilDate(new Date())} disabled={!editable} onChange={(event) => setReportDate(event.target.value)} />
              </Field>
              <Field label="Location" hint="A show name is attributed to that show. Any other location is the project.">
                <input value={location} list="expense-locations" disabled={!editable} onChange={(event) => setLocation(event.target.value)} />
                <datalist id="expense-locations">
                  {workspace.shows.map((show) => <option key={show.showId} value={show.showName} />)}
                </datalist>
              </Field>
            </div>
            {mine?.declaration === 'none' ? <p>No expenses this week.</p> : (
              <div className="expense-sheet">
                <div className="expense-head">
                  <span>Date</span>
                  <span>Expense item</span>
                  <span>Description</span>
                  <span>Paid by</span>
                  <span>Amount</span>
                  <span>Receipt attached</span>
                  <span />
                </div>
                {formRows.map((row, index) => (
                  <ExpenseRow
                    key={row.key}
                    row={row}
                    week={week}
                    editable={editable && mine?.declaration !== 'none'}
                    busy={busy}
                    onChange={(next) => setRows((currentRows) => currentRows.map((item) => item.key === row.key ? next : item))}
                    onRemove={() => void run(async () => {
                      if (row.lineId) await removeExpenseLine(row.lineId);
                      else setRows((currentRows) => currentRows.filter((item) => item.key !== row.key));
                      setMessage('Removed the expense.');
                    })}
                    onAttach={(file) => void run(async () => {
                      if (!me || !row.lineId) return;
                      const path = await uploadFile('receipts', me.id, file);
                      await attachExpenseReceipt(row.lineId, path, file.name);
                      setMessage('Attached the receipt.');
                    })}
                    rowLabel={index + 1}
                  />
                ))}
              </div>
            )}
            <div className="expense-total">
              <span>Personal reimbursement {money(personalTotal)}</span>
              <span>Company-paid {money(companyTotal)}</span>
              <strong>Total {money(total)}</strong>
            </div>
            <div className="reimburse-sign">
              <Field label="Contractor signature">
                <input value={signature} disabled={!editable} onChange={(event) => setSignature(event.target.value)} />
              </Field>
              <Field label="Signature date">
                <input type="date" value={signedOn} max={chicagoCivilDate(new Date())} disabled={!editable} onChange={(event) => setSignedOn(event.target.value)} />
              </Field>
            </div>
            {editable && (
              <>
              <p className="muted">Every expense needs a stored receipt before the week can be submitted. No expenses this week cannot include a receipt.</p>
              <div className="actions">
                {mine?.declaration !== 'none' && (
                  <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setRows((currentRows) => [...currentRows, blankRow(week)])}>Add expense</button>
                )}
                <button type="button" className="btn" disabled={busy} onClick={() => void run(async () => {
                  await persist(mine?.declaration === 'none' ? 'none' : 'lines');
                  setMessage('Saved the reimbursement form.');
                })}>Save</button>
                <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void run(async () => {
                  await persist('none');
                  setMessage('Saved a week with no expenses.');
                })}>No expenses this week</button>
                {mine?.declaration === 'none' && (
                  <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void run(async () => {
                    await saveExpenseDraft({ ...headerInput(), declaration: 'lines' });
                    setMessage('Saved the expense week.');
                  })}>Record expenses</button>
                )}
                {mine && (
                  <button type="button" className="btn" disabled={busy} onClick={() => void run(async () => {
                    const saved = await persist(mine.declaration === 'none' ? 'none' : 'lines');
                    const submitted = await submitExpense(saved.submissionId);
                    setMessage(submitted.declaration === 'none' ? 'Submitted a week with no expenses.' : 'Submitted. This is not an approved reimbursement.');
                  })}>Submit week</button>
                )}
              </div>
              </>
            )}
            {mine && mine.status !== 'draft' && (
              <p className="muted">Changes after submission are not available. Whether a submitted week can be edited or deleted is unresolved.</p>
            )}
            {mine && mine.events.length > 0 && (
              <ol className="plain">
                {mine.events.map((event) => (
                  <li key={event.eventId}>{expenseEventLabel(event.action)} by {event.actorCode} at {formatDateTime(event.createdAt)}</li>
                ))}
              </ol>
            )}
          </Card>
          {canReview && (
            <Card title="Review" sub="First approval and final approval are separate. Neither step is granted by holding the other role.">
              {workspace.review.length === 0 ? <Empty>Nothing is waiting for your review.</Empty> : workspace.review.map((item) => (
                <ReviewItem
                  key={item.submissionId}
                  submission={item}
                  busy={busy}
                  canFirst={Boolean(me && allows(me.roles, 'expense.first_approve'))}
                  canFinal={Boolean(me && allows(me.roles, 'expense.final_approve'))}
                  onFirst={() => void run(async () => {
                    await firstApproveExpense(item.submissionId);
                    setMessage('First approval recorded. This is not final approval.');
                  })}
                  onFinal={() => void run(async () => {
                    await finalApproveExpense(item.submissionId);
                    setMessage('Final approval recorded.');
                  })}
                />
              ))}
            </Card>
          )}
        </>
      )}
    </>
  );
}

function ExpenseRow({
  row,
  week,
  editable,
  busy,
  onChange,
  onRemove,
  onAttach,
  rowLabel,
}: {
  row: DraftRow;
  week: ReportingWeek;
  editable: boolean;
  busy: boolean;
  onChange: (row: DraftRow) => void;
  onRemove: () => void;
  onAttach: (file: File) => void;
  rowLabel: number;
}) {
  const [file, setFile] = useState<File | null>(null);
  const attached = expenseReceiptAttached(row.receipts);
  return (
    <div className="expense-row">
      <Field label="Date">
        <input type="date" aria-label={`Date ${rowLabel}`} value={row.spentOn} min={week.weekStart} max={week.weekEnd} disabled={!editable} onChange={(event) => onChange({ ...row, spentOn: event.target.value })} />
      </Field>
      <Field label="Expense item">
        <input aria-label={`Expense item ${rowLabel}`} value={row.item} disabled={!editable} onChange={(event) => onChange({ ...row, item: event.target.value })} />
      </Field>
      <Field label="Description">
        <input aria-label={`Description ${rowLabel}`} value={row.details} disabled={!editable} onChange={(event) => onChange({ ...row, details: event.target.value })} />
      </Field>
      <Field label="Paid by">
        <select aria-label={`Paid by ${rowLabel}`} value={row.payer} disabled={!editable} onChange={(event) => onChange({ ...row, payer: event.target.value as DraftRow['payer'] })}>
          <option value="personal">Reimbursement</option>
          <option value="company">Company-paid</option>
        </select>
      </Field>
      <Field label="Amount">
        <input className="num" aria-label={`Amount ${rowLabel}`} inputMode="decimal" value={row.amount} disabled={!editable} onChange={(event) => onChange({ ...row, amount: event.target.value })} />
      </Field>
      <div className="receipt-cell">
        <span>{attached ? 'Yes' : 'No'}</span>
        {row.receipts.map((receipt) => (
          receipt.storagePath ? (
            <button key={receipt.receiptId} type="button" className="btn btn-ghost btn-sm" onClick={() => viewFile('receipts', receipt.storagePath!, receipt.fileName, 'expenses/receipt')}>
              {receipt.fileName}
            </button>
          ) : (
            <span key={receipt.receiptId}>Receipt on file. The file stays private to the owner, an admin, and a final approver.</span>
          )
        ))}
        {editable && row.lineId && (
          <>
            <input aria-label={`Receipt for row ${rowLabel}`} type="file" disabled={busy} onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
            <button type="button" className="btn btn-ghost btn-sm" disabled={!file || busy} onClick={() => file && onAttach(file)}>Attach receipt</button>
          </>
        )}
        {editable && !row.lineId && <span className="muted">Save to attach</span>}
      </div>
      {editable && <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={onRemove}>Remove</button>}
    </div>
  );
}

function ReviewItem({
  submission,
  busy,
  canFirst,
  canFinal,
  onFirst,
  onFinal,
}: {
  submission: ExpenseSubmission;
  busy: boolean;
  canFirst: boolean;
  canFinal: boolean;
  onFirst: () => void;
  onFinal: () => void;
}) {
  const total = expenseLinesTotal(submission.lines.map((line) => line.amount));
  return (
    <article>
      <p><strong>{submission.contractorName}</strong> · {submission.employeeCode} · {formatRange(submission.weekStart, submission.weekEnd)}</p>
      <p>{expenseSubmissionStatusText(submission)}</p>
      <p>Report date {submission.reportDate ?? '—'} · Location {submission.location ?? '—'}</p>
      {submission.declaration === 'none' ? <p>No expenses this week.</p> : (
        <ul className="plain">
          {submission.lines.map((line) => (
            <li key={line.lineId}>
              {line.spentOn} · {line.item} · {line.details} · {line.payer === 'company' ? 'Company-paid' : 'Reimbursement'} · {money(line.amount)}
              {' · Receipt attached '}
              {expenseReceiptAttached(line.receipts) ? 'Yes' : 'No'}
              {line.receipts.map((receipt) => (
                <span key={receipt.receiptId}>
                  {' '}
                  {receipt.storagePath ? (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => viewFile('receipts', receipt.storagePath!, receipt.fileName, 'expenses/receipt')}>{receipt.fileName}</button>
                  ) : (
                    <span>Receipt on file. The file stays private to the owner, an admin, and a final approver.</span>
                  )}
                </span>
              ))}
            </li>
          ))}
        </ul>
      )}
      <p><strong>Total {money(total)}</strong> · Personal reimbursement {money(expensePayerTotal(submission.lines, 'personal'))} · Company-paid {money(expensePayerTotal(submission.lines, 'company'))}</p>
      <p>Contractor signature {submission.signature ?? '—'} · Signature date {submission.signedOn ?? '—'}</p>
      <div className="actions">
        {canFirst && submission.status === 'submitted' && <button type="button" className="btn" disabled={busy} onClick={onFirst}>First approval</button>}
        {canFinal && submission.status === 'first_approved' && <button type="button" className="btn" disabled={busy} onClick={onFinal}>Final approval</button>}
      </div>
    </article>
  );
}
