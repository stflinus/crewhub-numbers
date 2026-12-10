import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  alreadySubmittedMessage,
  draftSubmissionForWeek,
  filedSubmissionForWeek,
  fileNoExpensesDeclaration,
} from '../../../app/src/numbers/lib/expense-reminder-actions';
import { EXPENSE_RULES, expenseEventLabel, expenseLinesTotal, expensePayerTotal, expenseReceiptAttached, expenseSubmissionStatusText, type ExpenseComplianceWeek, type ExpenseSubmission } from '../../../app/src/numbers/lib/parse-expenses';
import { chicagoCivilDate, expenseEditorWeek, owedExpenseFridays, weeksOpenForAnotherForm } from '../../../app/src/numbers/lib/expense-week';
import { expenseReceiptLabel, expenseReceiptRowVisible, lineIdsForSubmission, prepareExpenseForm, reimbursementArchiveModel, reimbursementModelFor, syncExpenseRecords, type ExpenseSignatureStamp } from '../../../app/src/numbers/lib/expense-form';
import { buildReimbursementPdf, REIMBURSEMENT_ROW_COUNT } from '../../../app/src/numbers/lib/reimbursement-pdf';
import { Card, Empty, PageHeader, Spinner } from '../components/ui';
import { ExpensePdfFrame, type ExpensePdfHandle } from '../components/ExpensePdfFrame';
import { useAuth } from '../lib/auth';
import { formatDateTime, formatRange } from '../lib/dates';
import { useExpenseAccess } from '../lib/expense-access';
import { deleteReceiptFile, receiptPreview, uploadExpenseForm, uploadReceipt, viewFile } from '../lib/files';
import {
  addExpenseLine,
  attachExpenseReceipt,
  finalApproveExpense,
  firstApproveExpense,
  loadExpenseWorkspace,
  recordExpensePayment,
  removeExpenseLine,
  removeExpenseReceipt,
  saveExpenseDraft,
  saveExpenseFormPdf,
  submitExpense,
  updateExpenseLine,
  type ExpenseWorkspace,
} from '../lib/load-expenses';
import { allows } from '../lib/permissions';
import { loadSalesProjects } from '../lib/load-projects';
import type { SalesProject } from '../../../app/src/numbers/lib/parse-projects';
import {
  expenseAssociationLocation,
  splitReimbursementAcrossShows,
  formatParityMoney,
} from '../../../app/src/numbers/lib/parity-reporting';

function money(amount: string): string {
  return Number(amount).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

function detail(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message.trim() : '';
  return message || fallback;
}

export default function Expenses() {
  const { me } = useAuth();
  const { compliance, refresh } = useExpenseAccess();
  const pdfRef = useRef<ExpensePdfHandle>(null);
  const lineIdsRef = useRef<(string | null)[]>([]);
  const lock = useRef(false);
  const [workspace, setWorkspace] = useState<ExpenseWorkspace | null>(null);
  const [history, setHistory] = useState(false);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [help, setHelp] = useState(false);
  const [extraStart, setExtraStart] = useState<string | null>(null);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [confirmKind, setConfirmKind] = useState<'lines' | 'none'>('lines');
  const [reminderNoneWeek, setReminderNoneWeek] = useState<ExpenseComplianceWeek | null>(null);
  const [typedItems, setTypedItems] = useState<string[] | null>(null);
  const [occupiedRows, setOccupiedRows] = useState<boolean[] | null>(null);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [typedModel, setTypedModel] = useState('');
  const [packet, setPacket] = useState<{ id: string; bytes: Uint8Array } | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [projects, setProjects] = useState<SalesProject[]>([]);
  const [associateShowId, setAssociateShowId] = useState('');
  const [associateProjectId, setAssociateProjectId] = useState('');
  const [associateHint, setAssociateHint] = useState<string | null>(null);

  const load = useCallback(async () => {
    setWorkspace(await loadExpenseWorkspace());
    await refresh();
  }, [refresh]);

  useEffect(() => {
    void load().catch((caught: unknown) => {
      setError(caught instanceof Error ? caught.message : 'Expenses could not be loaded.');
    });
    void loadSalesProjects(true)
      .then(setProjects)
      .catch(() => setProjects([]));
  }, [load]);

  const today = chicagoCivilDate(new Date());
  const filed = useMemo(() => (workspace?.submissions ?? []).filter((item) => item.status !== 'draft'), [workspace]);
  const openWeek = useMemo(
    () => expenseEditorWeek(workspace?.submissions ?? [], today, extraStart),
    [workspace, today, extraStart],
  );
  const anotherWeeks = useMemo(
    () => weeksOpenForAnotherForm(workspace?.submissions ?? [], today).filter((item) => item.weekStart !== openWeek?.weekStart),
    [workspace, today, openWeek],
  );
  const mine = openWeek ? workspace?.submissions.find((item) => item.weekStart === openWeek.weekStart && item.status === 'draft') ?? null : null;
  const record = historyId ? filed.find((item) => item.submissionId === historyId) ?? null : null;
  const active = record ?? (history ? null : mine);
  const editable = !history && !record && Boolean(openWeek) && (!mine || mine.status === 'draft');
  const week = openWeek;
  const showForm = Boolean(record) || (!history && Boolean(openWeek));
  const contractorName = me?.full_name || active?.contractorName || '';
  const model = useMemo(() => reimbursementModelFor({
    contractorName,
    submission: active,
    lockAll: !editable,
  }), [contractorName, active, editable]);
  const personalLines = active?.declaration === 'none' ? [] : (active?.lines.filter((line) => line.payer === 'personal') ?? []);
  const companyLines = active?.lines.filter((line) => line.payer === 'company') ?? [];
  const modelId = useMemo(() => JSON.stringify(model), [model]);
  const derivedLineIds = useMemo(() => lineIdsForSubmission(active, model.rows.length), [active, model]);
  useEffect(() => {
    lineIdsRef.current = derivedLineIds;
  }, [derivedLineIds]);
  if (typedModel !== modelId) {
    setTypedModel(modelId);
    setTypedItems(null);
    setOccupiedRows(null);
  }
  useEffect(() => {
    if (!showForm) return undefined;
    let cancelled = false;
    void buildReimbursementPdf(model)
      .then((bytes) => { if (!cancelled) setPacket({ id: modelId, bytes }); })
      .catch((caught: unknown) => {
        if (!cancelled) setPdfError(caught instanceof Error ? caught.message : 'The reimbursement form could not be opened.');
      });
    return () => { cancelled = true; };
  }, [model, modelId, showForm]);
  const pdfBytes = packet?.id === modelId ? packet.bytes : null;
  const canReview = Boolean(me && (allows(me.roles, 'expense.first_approve') || allows(me.roles, 'expense.final_approve')));

  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      await action();
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The expense action was denied.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function rememberLineIds(rows: { index: number; lineId: string | null }[]) {
    const next = lineIdsRef.current.slice();
    for (const row of rows) {
      if (row.lineId) next[row.index] = row.lineId;
    }
    lineIdsRef.current = next;
  }

  async function commit(intent: 'draft' | 'submit', declaration: 'lines' | 'none', stamp?: ExpenseSignatureStamp): Promise<ExpenseSubmission> {
    if (!me) throw new Error('Sign in again before saving this reimbursement.');
    if (!week) throw new Error('No expense week is due.');
    if (!pdfRef.current) throw new Error('The reimbursement form is still loading. Wait for it to appear, then try again.');
    const fields = await pdfRef.current.readFields();
    const prepared = prepareExpenseForm({
      fields,
      lineIds: lineIdsRef.current,
      week,
      today: chicagoCivilDate(new Date()),
      declaration,
      intent,
      profileName: me.full_name,
      signatureStamp: intent === 'submit' ? stamp ?? null : null,
    });
    let saved: ExpenseSubmission;
    try {
      saved = await syncExpenseRecords({
        saveExpenseDraft,
        addExpenseLine,
        updateExpenseLine,
        removeExpenseLine,
      }, { weekStart: week.weekStart, declaration, prepared });
    } catch (caught) {
      rememberLineIds(prepared.rows);
      throw new Error(detail(caught, 'The expense week could not be saved. Nothing new was submitted. Retry when the form is ready.'));
    }
    rememberLineIds(prepared.rows);
    const bytes = await buildReimbursementPdf(reimbursementArchiveModel({
      contractorName,
      submission: saved,
      lockAll: intent === 'submit',
      stamp: intent === 'submit' ? stamp ?? null : null,
    }));
    let path: string;
    try {
      path = await uploadExpenseForm(me.id, bytes);
    } catch (caught) {
      throw new Error(`${detail(caught, 'The reimbursement form could not be uploaded.')} The draft is saved. Retry without starting another week.`);
    }
    let archived: ExpenseSubmission;
    try {
      archived = await saveExpenseFormPdf(saved.submissionId, path);
    } catch (caught) {
      throw new Error(`${detail(caught, 'The form file was not linked to this week.')} Retry without starting another week.`);
    }
    if (intent !== 'submit') return archived;
    if (archived.declaration === 'lines' && archived.lines.some((line) => !expenseReceiptAttached(line.receipts))) {
      throw new Error('Each expense needs a stored receipt before this week can be submitted.');
    }
    try {
      return await submitExpense(archived.submissionId);
    } catch (caught) {
      const text = detail(caught, '');
      if (text.includes('cannot be changed')) {
        const next = await loadExpenseWorkspace();
        const currentSubmission = next.submissions.find((item) => item.submissionId === archived.submissionId);
        if (currentSubmission && currentSubmission.status !== 'draft') return currentSubmission;
      }
      throw new Error(`${text || 'The week was not submitted.'} Your draft is saved. Submit again to retry.`);
    }
  }

  async function declareNoExpensesFromReminder(item: ExpenseComplianceWeek) {
    if (!me) throw new Error('Sign in again before filing this week.');
    const submitted = await fileNoExpensesDeclaration({
      weekStart: item.weekStart,
      contractorName: me.full_name,
      today: chicagoCivilDate(new Date()),
      existingDraft: draftSubmissionForWeek(workspace?.submissions ?? [], item.weekStart),
      saveExpenseDraft,
      saveExpenseFormPdf,
      submitExpense,
      uploadExpenseForm: (bytes) => uploadExpenseForm(me.id, bytes),
    });
    setReminderNoneWeek(null);
    setMessage(
      submitted.declaration === 'none'
        ? `Submitted ${formatRange(item.weekStart, item.weekEnd)} with no expenses. The reminder was cleared.`
        : 'Submitted. This is not an approved reimbursement.',
    );
  }

  function verifyAlreadySubmitted(item: ExpenseComplianceWeek) {
    const label = formatRange(item.weekStart, item.weekEnd);
    const filed = filedSubmissionForWeek(workspace?.submissions ?? [], item.weekEnd);
    setError(null);
    setHistory(false);
    setHistoryId(null);
    if (filed) {
      void load().then(() => {
        setMessage(alreadySubmittedMessage(true, label));
      });
      return;
    }
    setExtraStart(null);
    setMessage(alreadySubmittedMessage(false, label));
  }

  async function requestFiling(kind: 'lines' | 'none') {
    if (!me || !week || !pdfRef.current) {
      setError('The reimbursement form is still loading. Wait for it to appear, then try again.');
      return;
    }
    setError(null);
    const declaration = kind === 'none' || mine?.declaration === 'none' ? 'none' : 'lines';
    try {
      const fields = await pdfRef.current.readFields();
      prepareExpenseForm({
        fields,
        lineIds: lineIdsRef.current,
        week,
        today: chicagoCivilDate(new Date()),
        declaration,
        intent: 'submit',
        profileName: me.full_name,
        signatureStamp: { name: me.full_name, date: chicagoCivilDate(new Date()) },
      });
      setConfirmKind(declaration);
      setConfirmSubmit(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The reimbursement form is not ready to submit.');
    }
  }

  async function forgetStoredFile(path: string | null): Promise<string> {
    if (!path) return '';
    try {
      await deleteReceiptFile(path);
      return '';
    } catch {
      return ' The stored file could not be deleted.';
    }
  }

  async function storeReceipt(index: number, file: File, replace?: { receiptId: string; storagePath: string | null }) {
    if (!me) throw new Error('Sign in again before saving this reimbursement.');
    await commit('draft', 'lines');
    const lineId = lineIdsRef.current[index];
    if (!lineId) throw new Error('Enter the expense item before attaching its receipt.');
    const path = await uploadReceipt(me.id, file);
    await attachExpenseReceipt(lineId, path, file.name);
    if (replace) await removeExpenseReceipt(replace.receiptId);
    const leftover = replace ? await forgetStoredFile(replace.storagePath) : '';
    setMessage(`${replace ? 'Replaced the receipt.' : 'Attached the receipt.'}${leftover}`);
  }

  async function detachReceipt(receipt: { receiptId: string; storagePath: string | null }) {
    await removeExpenseReceipt(receipt.receiptId);
    const leftover = await forgetStoredFile(receipt.storagePath);
    setPreviews((current) => {
      const next = { ...current };
      delete next[receipt.receiptId];
      return next;
    });
    setMessage(`Removed the receipt.${leftover}`);
  }

  return (
    <>
      <PageHeader
        title="Expenses"
        sub="Saturday through Friday, America/Chicago. The PDF is the reimbursement form."
        actions={(
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setHistory((open) => !open); setHistoryId(null); }}>{history ? 'Back' : 'History'}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setHelp((open) => !open)}>Help</button>
          </>
        )}
      />
      {help && (
        <Card title="Expense help">
          <p>{EXPENSE_RULES}</p>
          <p>Fill the reimbursement PDF for the oldest required week. Contractor name is filled from the signed-in profile and cannot be edited. Location is entered on the form. The submission date is the America/Chicago date recorded when submit succeeds. Saving a draft does not submit the week. Each expense date uses a calendar limited to this reporting week. The expense item is Airport parking, Uber, Office equipment, or Other. Other reveals a text field for that item. Receipt attached follows a file stored on that line. The signature and signature date stay blank until you confirm Submit. Save a draft without filing the week. Each line keeps its own receipt, with preview, replace, and remove. No expenses this week files that week. Submit places the week in Needs Approval once. Support or an admin gives first approval. Mike gives final approval. A submitted form and its receipts cannot be edited. Additional expenses, including expenses in the same week, are a separate form. The on-time deadline is Friday 5:00 PM Central. Final approval does not record payment.</p>
        </Card>
      )}
      {compliance?.locked && (
        <Card title="Access locked">
          <p>Access is locked because an expense week is twelve days overdue. Submit that week, or declare no expenses, to unlock. A reimbursement still needs first approval and then final approval.</p>
          <ul className="plain">
            {compliance.locks.map((item) => (
              <li key={item.weekEnd}>{formatRange(item.weekStart, item.weekEnd)} is {item.daysOverdue} days overdue.</li>
            ))}
          </ul>
        </Card>
      )}
      {compliance && compliance.reminders.length > 0 && (
        <Card title="Overdue reminder">
          <ul className="plain">
            {compliance.reminders.map((item) => (
              <li key={item.weekEnd} style={{ marginBottom: 12 }}>
                <p>{formatRange(item.weekStart, item.weekEnd)} is {item.daysOverdue} days overdue. Access locks at twelve days.</p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() => setReminderNoneWeek(item)}
                  >
                    No expenses to report
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() => verifyAlreadySubmitted(item)}
                  >
                    Already submitted
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {reminderNoneWeek && (
        <Card title="Declare no expenses">
          <p>
            Sign and submit as {me?.full_name}? This records {me?.full_name} as the signature and {chicagoCivilDate(new Date())} as the signature date for {formatRange(reminderNoneWeek.weekStart, reminderNoneWeek.weekEnd)}. This files the week with no expenses. Approval stays separate.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button
              type="button"
              className="btn"
              disabled={busy || !me}
              onClick={() => void run(() => declareNoExpensesFromReminder(reminderNoneWeek))}
            >
              {busy ? 'Submitting…' : 'Confirm no expenses'}
            </button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setReminderNoneWeek(null)}>
              Cancel
            </button>
          </div>
        </Card>
      )}
      {message && <p role="status">{message}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {!workspace ? (error ? null : <Spinner />) : (
        <>
          {history && !record && (
            <Card title="History">
              {filed.length === 0 ? <Empty>No filed expenses yet.</Empty> : filed.map((item) => (
                <div key={item.submissionId}>
                  <p>{formatRange(item.weekStart, item.weekEnd)}</p>
                  <p>{expenseSubmissionStatusText(item)}</p>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setHistoryId(item.submissionId)}>Open form</button>
                </div>
              ))}
            </Card>
          )}
          {!history && !openWeek && (
            <Card title={owedExpenseFridays(today).length === 0 ? 'No expense week is due yet' : 'All required weeks are filed'}>
              <p>{owedExpenseFridays(today).length === 0 ? 'No expense week is due yet.' : 'All required weeks are filed. A submitted form and its receipts cannot be edited. Additional expenses in a filed week need a separate form. The on-time deadline is Friday 5:00 PM Central.'}</p>
            </Card>
          )}
          {showForm && week && !record && <p className="muted">Filing {formatRange(week.weekStart, week.weekEnd)}. Save draft does not file this week.</p>}
          {showForm && editable ? (
            <Card title="Seminar / project association">
              <p className="muted">
                Location on the reimbursement form associates every line: an exact seminar/show name sets <code>show_id</code>;
                any other text is stored as <code>project_name</code>. Choose one association below, then copy the Location value into the PDF Location field before saving.
              </p>
              <div className="form-grid">
                <label className="inline-label">
                  Seminar
                  <select
                    aria-label="Associate seminar"
                    value={associateShowId}
                    onChange={(event) => {
                      setAssociateShowId(event.target.value);
                      setAssociateProjectId('');
                      const show = workspace?.shows.find((item) => item.showId === event.target.value);
                      try {
                        const location = expenseAssociationLocation({ showName: show?.showName ?? null, projectName: null });
                        setAssociateHint(location || null);
                      } catch (caught) {
                        setAssociateHint(caught instanceof Error ? caught.message : 'Invalid association');
                      }
                    }}
                  >
                    <option value="">No seminar</option>
                    {(workspace?.shows ?? []).map((show) => (
                      <option key={show.showId} value={show.showId}>{show.showName}</option>
                    ))}
                  </select>
                </label>
                <label className="inline-label">
                  Project
                  <select
                    aria-label="Associate project"
                    value={associateProjectId}
                    onChange={(event) => {
                      setAssociateProjectId(event.target.value);
                      setAssociateShowId('');
                      const project = projects.find((item) => item.id === event.target.value);
                      try {
                        const location = expenseAssociationLocation({ showName: null, projectName: project?.name ?? null });
                        setAssociateHint(location || null);
                      } catch (caught) {
                        setAssociateHint(caught instanceof Error ? caught.message : 'Invalid association');
                      }
                    }}
                  >
                    <option value="">No project</option>
                    {projects.filter((project) => !project.archived).map((project) => (
                      <option key={project.id} value={project.id}>{project.name}</option>
                    ))}
                  </select>
                </label>
              </div>
              {associateHint ? (
                <p role="status">
                  Location value: <strong>{associateHint}</strong>
                  {associateProjectId ? (() => {
                    const project = projects.find((item) => item.id === associateProjectId);
                    if (!project || project.showIds.length === 0) return ' · Project has no linked seminars yet.';
                    const sample = splitReimbursementAcrossShows(10000, project.showIds);
                    return ` · Even-split preview for $100.00 would assign ${formatParityMoney(sample[0]?.amountCents ?? 0)} to the first seminar (${project.showIds.length} linked).`;
                  })() : null}
                </p>
              ) : (
                <p className="muted">Leave Location blank only for a no-expenses declaration.</p>
              )}
            </Card>
          ) : null}
          {active && (active.lines.some((line) => line.showId || line.projectName)) ? (
            <Card title="Stored associations">
              <ul className="plain">
                {active.lines.filter((line) => line.payer === 'personal').map((line) => (
                  <li key={line.lineId}>
                    {line.item}: {line.showName
                      ? `Seminar ${line.showName}`
                      : line.projectName
                        ? `Project/location ${line.projectName}`
                        : 'Unassociated'}
                    {' · '}{money(line.amount)}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
          {mine?.status === 'draft' && mine.returnReason && !history && <p>Returned for correction: {mine.returnReason}</p>}
          {!history && anotherWeeks.map((item) => (
            <button type="button" className="btn btn-ghost" key={item.weekStart} onClick={() => setExtraStart(item.weekStart)}>File another reimbursement for {formatRange(item.weekStart, item.weekEnd)}</button>
          ))}
          {record && <p className="muted">{formatRange(record.weekStart, record.weekEnd)}. {expenseSubmissionStatusText(record)} This filed form and its receipts cannot be edited.</p>}
          {showForm && pdfError && <p className="form-error" role="alert">{pdfError}</p>}
          {showForm && (pdfBytes ? <ExpensePdfFrame ref={pdfRef} bytes={pdfBytes} weekStart={(record ?? mine)?.weekStart ?? week?.weekStart} weekEnd={(record ?? mine)?.weekEnd ?? week?.weekEnd} onError={setPdfError} onItems={(items, occupied) => {
            setTypedItems(items);
            setOccupiedRows(occupied ?? null);
          }} /> : <Spinner />)}
          {showForm && <p className="muted">Expense dates use the calendar. Receipt boxes follow stored files. The signature is written when you confirm submit.</p>}
          {confirmSubmit && me && (
            <Card title="Sign and submit">
              <p>Sign and submit as {me.full_name}? This records {me.full_name} as the signature and {today} as the signature date. {confirmKind === 'none' ? 'This files the week with no expenses.' : 'The signed-in account remains the person who submitted.'} Filing is complete when you submit. Approval stays separate.</p>
              <div className="actions">
                <button type="button" className="btn" disabled={busy} onClick={() => {
                  const stamp = { name: me.full_name, date: chicagoCivilDate(new Date()) };
                  const kind = confirmKind;
                  setConfirmSubmit(false);
                  void run(async () => {
                    const submitted = await commit('submit', kind, stamp);
                    setMessage(submitted.declaration === 'none' ? 'Submitted a week with no expenses.' : 'Submitted. This is not an approved reimbursement.');
                  });
                }}>Sign and submit</button>
                <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setConfirmSubmit(false)}>Cancel</button>
              </div>
            </Card>
          )}
          {showForm && <Card title="Receipts">
            {active?.declaration === 'none' ? <p className="muted">No expenses this week cannot include a receipt.</p> : Array.from({ length: REIMBURSEMENT_ROW_COUNT }, (_, index) => {
              const line = personalLines[index];
              const occupied = occupiedRows === null ? null : Boolean(occupiedRows[index]);
              if (!expenseReceiptRowVisible(occupied, Boolean(line), (line?.receipts.length ?? 0) > 0)) return null;
              const item = typedItems?.[index] ?? line?.item ?? '';
              return (
                <div key={line?.lineId ?? `receipt-${index}`}>
                  <p>{expenseReceiptLabel(index, item)}</p>
                  {line?.receipts.map((receipt) => (
                    <div key={receipt.receiptId}>
                      {receipt.storagePath ? <p>Receipt attached · {receipt.fileName}</p> : <p className="muted">Receipt on file. The file stays private to the owner, an admin, and a final approver.</p>}
                      {previews[receipt.receiptId] ? <img src={previews[receipt.receiptId]} alt={`Preview of ${receipt.fileName}`} style={{ display: 'block', maxWidth: 220, marginTop: 6 }} /> : null}
                      {receipt.storagePath ? (
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void run(async () => {
                          const imageUrl = await receiptPreview(receipt.storagePath!);
                          if (imageUrl) setPreviews((current) => ({ ...current, [receipt.receiptId]: imageUrl }));
                          else viewFile('receipts', receipt.storagePath!, receipt.fileName, 'expenses/receipt');
                        })}>Preview</button>
                      ) : null}
                      {editable && receipt.storagePath ? (
                        <label className="btn btn-ghost btn-sm">
                          Replace
                          <input aria-label={`Replace receipt for line ${index + 1}`} type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" disabled={busy} onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.target.value = '';
                            if (!file) return;
                            void run(() => storeReceipt(index, file, receipt));
                          }} />
                        </label>
                      ) : null}
                      {editable ? <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void run(() => detachReceipt(receipt))}>Remove</button> : null}
                    </div>
                  ))}
                  {editable && (line?.receipts.length ?? 0) === 0 && (
                    <label className="btn btn-ghost btn-sm">
                      Attach receipt
                      <input aria-label={`Receipt for line ${index + 1}`} type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" disabled={busy} onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (!file) return;
                        void run(() => storeReceipt(index, file));
                      }} />
                    </label>
                  )}
                </div>
              );
            })}
            {companyLines.length > 0 && <p className="muted">Company-paid expenses stay on this week and are not part of this reimbursement form.</p>}
            {companyLines.map((line) => (
              <div key={line.lineId}>
                <p>{line.item} · Company-paid · Receipt {expenseReceiptAttached(line.receipts) ? 'attached' : 'missing'}</p>
                {line.receipts.map((receipt) => (
                  receipt.storagePath ? (
                    <button key={receipt.receiptId} type="button" className="btn btn-ghost btn-sm" onClick={() => viewFile('receipts', receipt.storagePath!, receipt.fileName, 'expenses/receipt')}>{receipt.fileName}</button>
                  ) : <p key={receipt.receiptId} className="muted">Receipt on file. The file stays private to the owner, an admin, and a final approver.</p>
                ))}
              </div>
            ))}
            {active?.formPdfPath ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => viewFile('receipts', active.formPdfPath!, 'expense-reimbursement.pdf', 'expenses/form')}>Open stored form</button>
            ) : active?.formStored ? (
              <p className="muted">The completed form is stored with this week. The file stays private to the owner, an admin, and a final approver.</p>
            ) : null}
          </Card>}
          {editable && (
            <div className="actions">
              <button type="button" className="btn" disabled={busy || !pdfBytes} onClick={() => void run(async () => {
                await commit('draft', mine?.declaration === 'none' ? 'none' : 'lines');
                setMessage('Saved the draft. This week is not filed.');
              })}>Save draft</button>
              <button type="button" className="btn btn-ghost" disabled={busy || !pdfBytes} onClick={() => void requestFiling('none')}>No expenses this week</button>
              {mine?.declaration === 'none' && week && (
                <button type="button" className="btn btn-ghost" disabled={busy || !pdfBytes} onClick={() => void run(async () => {
                  const fields = await pdfRef.current?.readFields();
                  if (!fields || !week) throw new Error('The reimbursement form is still loading. Wait for it to appear, then try again.');
                  const prepared = prepareExpenseForm({
                    fields,
                    lineIds: lineIdsRef.current,
                    week,
                    today: chicagoCivilDate(new Date()),
                    declaration: 'lines',
                    intent: 'draft',
                    profileName: me?.full_name ?? '',
                  });
                  await saveExpenseDraft({
                    weekStart: week.weekStart,
                    declaration: 'lines',
                    contractorName: prepared.contractorName,
                    reportDate: prepared.reportDate,
                    location: prepared.location,
                    signature: prepared.signature,
                    signedOn: prepared.signedOn,
                  });
                  setMessage('Saved the expense week.');
                })}>Record expenses</button>
              )}
              <button type="button" className="btn" disabled={busy || !pdfBytes} onClick={() => void requestFiling('lines')}>Submit</button>
            </div>
          )}
          {record && <p className="muted">Changes after submission are not available.</p>}
          {active && active.events.length > 0 && (
            <ol className="plain">
              {active.events.map((event) => (
                <li key={event.eventId}>{expenseEventLabel(event.action)} by {event.actorCode} at {formatDateTime(event.createdAt)}{event.note ? ` — ${event.note}` : ''}</li>
              ))}
            </ol>
          )}
          {canReview && (
            <Card title="Review" sub="Support or an admin gives first approval. Mike gives final approval. A submitted form cannot be edited.">
              {workspace.review.length === 0 ? <Empty>Nothing is waiting for your review.</Empty> : workspace.review.map((item) => {
                const total = expenseLinesTotal(item.lines.map((line) => line.amount));
                return (
                  <div key={item.submissionId}>
                    <h3>{item.contractorName}</h3>
                    <p className="muted">{item.employeeCode} · {formatRange(item.weekStart, item.weekEnd)}</p>
                    <p>{expenseSubmissionStatusText(item)}</p>
                    {item.declaration === 'none' ? <p>No expenses this week.</p> : (
                      <p>Personal reimbursement {money(expensePayerTotal(item.lines, 'personal'))} · Company-paid {money(expensePayerTotal(item.lines, 'company'))} · Total {money(total)}</p>
                    )}
                    {item.formPdfPath ? (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => viewFile('receipts', item.formPdfPath!, 'expense-reimbursement.pdf', 'expenses/form')}>Open completed form</button>
                    ) : item.formStored ? (
                      <p className="muted">The completed form is stored with this week. The file stays private to the owner, an admin, and a final approver.</p>
                    ) : <p className="muted">The completed form has not been stored.</p>}
                    {item.lines.map((line) => (
                      <div key={line.lineId}>
                        <p>{line.item} · Receipt {expenseReceiptAttached(line.receipts) ? 'attached' : 'missing'}</p>
                        {line.receipts.map((receipt) => (
                          receipt.storagePath ? (
                            <button key={receipt.receiptId} type="button" className="btn btn-ghost btn-sm" onClick={() => viewFile('receipts', receipt.storagePath!, receipt.fileName, 'expenses/receipt')}>{receipt.fileName}</button>
                          ) : <p key={receipt.receiptId} className="muted">Receipt on file. The file stays private to the owner, an admin, and a final approver.</p>
                        ))}
                      </div>
                    ))}
                    <ReviewActions
                      submission={item}
                      busy={busy}
                      canFirst={Boolean(me && allows(me.roles, 'expense.first_approve'))}
                      canFinal={Boolean(me && allows(me.roles, 'expense.final_approve'))}
                      canRecordPayment={Boolean(me && (allows(me.roles, 'expense.final_approve') || me.roles.includes('admin')))}
                      onFirst={() => void run(async () => {
                        await firstApproveExpense(item.submissionId);
                        setMessage('First approval recorded. This is not final approval.');
                      })}
                      onFinal={() => void run(async () => {
                        await finalApproveExpense(item.submissionId);
                        setMessage('Final approval recorded. This is not a payment.');
                      })}
                      onPay={(amount, paidOn) => void run(async () => {
                        await recordExpensePayment(item.submissionId, amount, paidOn);
                        setMessage('Recorded the reimbursement payment. This is separate from approval.');
                      })}
                    />
                  </div>
                );
              })}
            </Card>
          )}
        </>
      )}
    </>
  );
}

function ReviewActions({
  submission, busy, canFirst, canFinal, canRecordPayment, onFirst, onFinal, onPay,
}: {
  submission: ExpenseSubmission;
  busy: boolean;
  canFirst: boolean;
  canFinal: boolean;
  canRecordPayment: boolean;
  onFirst: () => void;
  onFinal: () => void;
  onPay: (amount: string, paidOn: string) => void;
}) {
  const personal = expensePayerTotal(submission.lines, 'personal');
  const canPay = canRecordPayment && submission.status === 'final_approved' && submission.declaration === 'lines' && personal !== '0.00' && !submission.payment;
  const [paidOn, setPaidOn] = useState(() => chicagoCivilDate(new Date()));
  return (
    <>
      {canFirst && submission.status === 'submitted' && (
        <button type="button" className="btn" disabled={busy} onClick={onFirst}>First approval</button>
      )}
      {canFinal && submission.status === 'first_approved' && (
        <button type="button" className="btn" disabled={busy} onClick={onFinal}>Final approval</button>
      )}
      <p className="muted">A submitted form and its receipts cannot be edited. Additional expenses need a separate form.</p>
      {canPay && (
        <label>
          Payment date
          <input type="date" value={paidOn} onChange={(event) => setPaidOn(event.target.value)} />
          <button type="button" className="btn" disabled={busy} onClick={() => onPay(personal, paidOn)}>Record payment {money(personal)}</button>
        </label>
      )}
      {submission.payment && <p className="muted">Paid {money(submission.payment.amount)} on {submission.payment.paidOn} by {submission.payment.recordedByCode}.</p>}
    </>
  );
}
