import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Modal, Text, useWindowDimensions, View } from 'react-native';
import { router } from 'expo-router';
import { Button, Card, Empty, Field, Loading, Muted, s, Screen } from '../../components/ui';
import { C } from '../../components/theme';
import { useAuth } from '../../lib/auth';
import { useExpenseAccessOptional } from '../../lib/expense-access';
import { formatDateTime, formatRange } from '../../lib/dates';
import { allows } from '../lib/access';
import { deleteReceiptFile, openReceipt, pickReceiptFile, previewReceipt, uploadExpenseForm, uploadReceipt } from '../lib/expense-files';
import {
  chicagoCivilDate,
  expenseEditorWeek,
  owedExpenseFridays,
  weeksOpenForAnotherForm,
} from '../lib/expense-week';
import {
  expenseReceiptLabel,
  expenseReceiptRowVisible,
  lineIdsForSubmission,
  prepareExpenseForm,
  reimbursementArchiveModel,
  reimbursementModelFor,
  syncExpenseRecords,
  type ExpenseSignatureStamp,
} from '../lib/expense-form';
import {
  addExpenseLine,
  attachExpenseReceipt,
  finalApproveExpense,
  firstApproveExpense,
  recordExpensePayment,
  removeExpenseReceipt,
  loadExpenseCompliance,
  loadExpenseWorkspace,
  removeExpenseLine,
  saveExpenseDraft,
  saveExpenseFormPdf,
  submitExpense,
  updateExpenseLine,
  type ExpenseWorkspace,
} from '../lib/load-expenses';
import {
  alreadySubmittedMessage,
  draftSubmissionForWeek,
  filedSubmissionForWeek,
  fileNoExpensesDeclaration,
} from '../lib/expense-reminder-actions';
import {
  EXPENSE_RULES,
  expenseEventLabel,
  expenseLinesTotal,
  expensePayerTotal,
  expenseReceiptAttached,
  expenseSubmissionStatusText,
  type ExpenseCompliance,
  type ExpenseComplianceWeek,
  type ExpenseSubmission,
} from '../lib/parse-expenses';
import { buildReimbursementPdf, REIMBURSEMENT_ROW_COUNT } from '../lib/reimbursement-pdf';
import { useEmployeeSession } from '../lib/employee-session';
import { ExpensePdfEditor, type ExpensePdfHandle } from './expense-pdf-editor';

function money(amount: string): string {
  return Number(amount).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

function detail(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message.trim() : '';
  return message || fallback;
}

export function ExpenseHome() {
  const { me } = useAuth();
  const access = useExpenseAccessOptional();
  const refreshAccess = access?.refresh;
  const session = useEmployeeSession();
  const roles = session.roles;
  const window = useWindowDimensions();
  const pdfRef = useRef<ExpensePdfHandle>(null);
  const lineIdsRef = useRef<(string | null)[]>([]);
  const lock = useRef(false);
  const [workspace, setWorkspace] = useState<ExpenseWorkspace | null>(null);
  const [compliance, setCompliance] = useState<ExpenseCompliance | null>(null);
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

  const load = useCallback(async () => {
    const next = await loadExpenseWorkspace();
    setWorkspace(next);
    if (refreshAccess) await refreshAccess();
    else setCompliance(await loadExpenseCompliance().catch(() => null));
  }, [refreshAccess]);

  useEffect(() => {
    let cancelled = false;
    void loadExpenseWorkspace()
      .then((next) => { if (!cancelled) setWorkspace(next); })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'Expenses could not be loaded.');
      });
    if (!refreshAccess) {
      void loadExpenseCompliance()
        .then((standing) => { if (!cancelled) setCompliance(standing); })
        .catch(() => { if (!cancelled) setCompliance(null); });
    }
    return () => { cancelled = true; };
  }, [refreshAccess]);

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
  const contractorName = me?.full_name || active?.contractorName || '';
  const showForm = Boolean(record) || (!history && Boolean(openWeek));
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
  const canFirst = allows(roles, 'expense.first_approve');
  const canFinal = allows(roles, 'expense.final_approve');
  const canReview = canFirst || canFinal;
  const shownCompliance = access?.compliance ?? compliance;
  const pdfHeight = Math.max(520, Math.min(window.height * 0.68, 900));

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
    const archived = await storePdf(saved, intent === 'submit', intent === 'submit' ? stamp ?? null : null);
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

  async function storePdf(saved: ExpenseSubmission, lockAll: boolean, stamp?: ExpenseSignatureStamp | null): Promise<ExpenseSubmission> {
    if (!me) throw new Error('Sign in again before saving this reimbursement.');
    const bytes = await buildReimbursementPdf(reimbursementArchiveModel({
      contractorName,
      submission: saved,
      lockAll,
      stamp,
    }));
    let path: string;
    try {
      path = await uploadExpenseForm(me.id, bytes);
    } catch (caught) {
      throw new Error(`${detail(caught, 'The reimbursement form could not be uploaded.')} The draft is saved. Retry without starting another week.`);
    }
    try {
      return await saveExpenseFormPdf(saved.submissionId, path);
    } catch (caught) {
      throw new Error(`${detail(caught, 'The form file was not linked to this week.')} Retry without starting another week.`);
    }
  }

  async function viewFile(path: string, fileName: string) {
    const opened = await openReceipt(path, fileName);
    if (!opened.ok) setError(opened.message);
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

  async function storeReceipt(index: number, replace?: { receiptId: string; storagePath: string | null }) {
    if (!me) throw new Error('Sign in again before saving this reimbursement.');
    await commit('draft', 'lines');
    const lineId = lineIdsRef.current[index];
    if (!lineId) throw new Error('Enter the expense item before attaching its receipt.');
    const picked = await pickReceiptFile();
    if (!picked) return;
    const path = await uploadReceipt(me.id, picked.file, picked.fileName);
    await attachExpenseReceipt(lineId, path, picked.fileName);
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

  return (
    <Screen onRefresh={load}>
      <Modal visible={confirmSubmit} animationType="slide" onRequestClose={() => setConfirmSubmit(false)}>
        <Screen>
          <Text style={s.h1}>Sign and submit</Text>
          <Text style={s.body}>
            Sign and submit as {me?.full_name}? This records {me?.full_name} as the signature and {today} as the signature date. {confirmKind === 'none' ? 'This files the week with no expenses.' : 'The signed-in account remains the person who submitted.'} Filing is complete when you submit. Approval stays separate.
          </Text>
          <Button title="Sign and submit" disabled={busy || !me} onPress={() => {
            if (!me) return;
            const stamp = { name: me.full_name, date: chicagoCivilDate(new Date()) };
            const kind = confirmKind;
            setConfirmSubmit(false);
            void run(async () => {
              const submitted = await commit('submit', kind, stamp);
              setMessage(submitted.declaration === 'none' ? 'Submitted a week with no expenses.' : 'Submitted. This is not an approved reimbursement.');
            });
          }} />
          <Button title="Cancel" kind="ghost" onPress={() => setConfirmSubmit(false)} />
        </Screen>
      </Modal>
      <Modal visible={help} animationType="slide" onRequestClose={() => setHelp(false)}>
        <Screen>
          <Text style={s.h1}>Expense help</Text>
          <Text style={s.body}>{EXPENSE_RULES}</Text>
          <Text style={s.body}>
            Fill the reimbursement PDF for the oldest required week. Contractor name is filled from the signed-in profile and cannot be edited. Location is entered on the form. The submission date is the America/Chicago date recorded when submit succeeds. Saving a draft does not submit the week. Each expense date uses a calendar limited to this reporting week. The expense item is Airport parking, Uber, Office equipment, or Other. Other reveals a text field for that item. Receipt attached follows a file stored on that line and cannot be checked by itself. The signature and signature date stay blank until you confirm Submit. Save a draft without filing the week. Each line keeps its own receipt, with preview, replace, and remove. No expenses this week files that week. Submit places the week in Needs Approval once. Support or an admin gives first approval. Mike gives final approval. A submitted form and its receipts cannot be edited. Additional expenses, including expenses in the same week, are a separate form. The on-time deadline is Friday 5:00 PM Central. Final approval does not record payment.
          </Text>
          <Button title="Close" onPress={() => setHelp(false)} />
        </Screen>
      </Modal>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <Text style={s.h1}>Expenses</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button title={history ? 'Back' : 'History'} kind="ghost" small onPress={() => { setHistory((open) => !open); setHistoryId(null); }} />
          <Button title="Help" kind="ghost" small onPress={() => setHelp(true)} />
        </View>
      </View>
      <Muted>Saturday through Friday, America/Chicago. The PDF is the reimbursement form.</Muted>
      {shownCompliance?.locked && (
        <Card title="Access locked">
          <Text style={s.body}>Access is locked because an expense week is twelve days overdue. Submit that week, or declare no expenses, to unlock. A reimbursement still needs first approval and then final approval.</Text>
          <Button title="Account" kind="ghost" onPress={() => router.push('/account')} />
          {shownCompliance.locks.map((item) => (
            <Text key={item.weekEnd} style={[s.body, { marginTop: 6 }]}>{formatRange(item.weekStart, item.weekEnd)} is {item.daysOverdue} days overdue.</Text>
          ))}
        </Card>
      )}
      {shownCompliance && shownCompliance.reminders.length > 0 && (
        <Card title="Overdue reminder">
          {shownCompliance.reminders.map((item) => (
            <View key={item.weekEnd} style={{ marginTop: 8 }}>
              <Text style={s.body}>{formatRange(item.weekStart, item.weekEnd)} is {item.daysOverdue} days overdue. Access locks at twelve days.</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                <Button
                  title="No expenses to report"
                  kind="ghost"
                  small
                  disabled={busy}
                  onPress={() => setReminderNoneWeek(item)}
                />
                <Button
                  title="Already submitted"
                  kind="ghost"
                  small
                  disabled={busy}
                  onPress={() => verifyAlreadySubmitted(item)}
                />
              </View>
            </View>
          ))}
        </Card>
      )}
      <Modal visible={Boolean(reminderNoneWeek)} animationType="slide" onRequestClose={() => setReminderNoneWeek(null)}>
        <Screen>
          <Text style={s.h1}>Declare no expenses</Text>
          <Text style={s.body}>
            Sign and submit as {me?.full_name}? This records {me?.full_name} as the signature and {today} as the signature date for {reminderNoneWeek ? formatRange(reminderNoneWeek.weekStart, reminderNoneWeek.weekEnd) : 'this week'}. This files the week with no expenses. Approval stays separate.
          </Text>
          <Button
            title={busy ? 'Submitting…' : 'Confirm no expenses'}
            disabled={busy || !me}
            onPress={() => {
              if (!reminderNoneWeek) return;
              void run(() => declareNoExpensesFromReminder(reminderNoneWeek));
            }}
          />
          <Button title="Cancel" kind="ghost" disabled={busy} onPress={() => setReminderNoneWeek(null)} />
        </Screen>
      </Modal>
      {message && <Text accessibilityLiveRegion="polite" style={s.body}>{message}</Text>}
      {error && <Text accessibilityRole="alert" style={[s.body, { color: C.red }]}>{error}</Text>}
      {!workspace ? (error ? null : <Loading />) : (
        <>
          {history && !record && (
            <Card title="History">
              {filed.length === 0 ? <Empty>No filed expenses yet.</Empty> : filed.map((item) => (
                <View key={item.submissionId} style={{ marginTop: 10 }}>
                  <Text style={s.body}>{formatRange(item.weekStart, item.weekEnd)}</Text>
                  <Text style={s.body}>{expenseSubmissionStatusText(item)}</Text>
                  <Button title="Open form" kind="ghost" small onPress={() => setHistoryId(item.submissionId)} />
                </View>
              ))}
            </Card>
          )}
          {!history && !openWeek && (
            <Card title={owedExpenseFridays(today).length === 0 ? 'No expense week is due yet' : 'All required weeks are filed'}>
              <Text style={s.body}>{owedExpenseFridays(today).length === 0 ? 'No expense week is due yet.' : 'All required weeks are filed. A submitted form and its receipts cannot be edited. Additional expenses in a filed week need a separate form. The on-time deadline is Friday 5:00 PM Central.'}</Text>
            </Card>
          )}
          {showForm && week && !record && <Muted>Filing {formatRange(week.weekStart, week.weekEnd)}. Save draft does not file this week.</Muted>}
          {mine?.status === 'draft' && mine.returnReason && !history && (
            <Text style={s.body}>Returned for correction: {mine.returnReason}</Text>
          )}
          {!history && anotherWeeks.map((item) => (
            <Button key={item.weekStart} title={`File another reimbursement for ${formatRange(item.weekStart, item.weekEnd)}`} kind="ghost" onPress={() => setExtraStart(item.weekStart)} />
          ))}
          {record && <Muted>{formatRange(record.weekStart, record.weekEnd)}. {expenseSubmissionStatusText(record)} This filed form and its receipts cannot be edited.</Muted>}
          {showForm && pdfError && <Text accessibilityRole="alert" style={[s.body, { color: C.red }]}>{pdfError}</Text>}
          {showForm && pdfBytes ? (
            <ExpensePdfEditor
              ref={pdfRef}
              bytes={pdfBytes}
              height={pdfHeight}
              weekStart={(record ?? mine)?.weekStart ?? week?.weekStart}
              weekEnd={(record ?? mine)?.weekEnd ?? week?.weekEnd}
              onError={(text) => setPdfError(text)}
              onItems={(items, occupied) => {
                setTypedItems(items);
                setOccupiedRows(occupied ?? null);
              }}
            />
          ) : showForm ? <Loading /> : null}
          {showForm && <Muted>Expense dates use the calendar. Receipt boxes follow stored files. The signature is written when you confirm submit.</Muted>}
          {showForm && <Card title="Receipts">
            {active?.declaration === 'none' ? <Muted>No expenses this week cannot include a receipt.</Muted> : Array.from({ length: REIMBURSEMENT_ROW_COUNT }, (_, index) => {
              const line = personalLines[index];
              const occupied = occupiedRows === null ? null : Boolean(occupiedRows[index]);
              if (!expenseReceiptRowVisible(occupied, Boolean(line), (line?.receipts.length ?? 0) > 0)) return null;
              const item = typedItems?.[index] ?? line?.item ?? '';
              return (
                <View key={line?.lineId ?? `receipt-${index}`} style={{ marginBottom: 8 }}>
                  <Text style={s.body}>{expenseReceiptLabel(index, item)}</Text>
                  {line?.receipts.map((receipt) => (
                    <View key={receipt.receiptId}>
                      {receipt.storagePath ? (
                        <Text style={s.body}>Receipt attached · {receipt.fileName}</Text>
                      ) : (
                        <Muted>Receipt on file. The file stays private to the owner, an admin, and a final approver.</Muted>
                      )}
                      {previews[receipt.receiptId] ? (
                        <Image source={{ uri: previews[receipt.receiptId] }} style={{ width: 160, height: 120, marginTop: 6 }} accessibilityLabel={`Preview of ${receipt.fileName}`} />
                      ) : null}
                      {receipt.storagePath ? (
                        <Button title="Preview" kind="ghost" small onPress={() => void run(async () => {
                          const preview = await previewReceipt(receipt.storagePath!, receipt.fileName);
                          if (preview.message) throw new Error(preview.message);
                          if (preview.imageUrl) setPreviews((current) => ({ ...current, [receipt.receiptId]: preview.imageUrl! }));
                        })} />
                      ) : null}
                      {editable && receipt.storagePath ? (
                        <Button title="Replace" kind="ghost" small disabled={busy} onPress={() => void run(() => storeReceipt(index, receipt))} />
                      ) : null}
                      {editable ? (
                        <Button title="Remove" kind="ghost" small disabled={busy} onPress={() => void run(() => detachReceipt(receipt))} />
                      ) : null}
                    </View>
                  ))}
                  {editable && (line?.receipts.length ?? 0) === 0 && (
                    <Button title="Attach receipt" kind="ghost" small disabled={busy} onPress={() => void run(() => storeReceipt(index))} />
                  )}
                </View>
              );
            })}
            {companyLines.length > 0 && <Muted>Company-paid expenses stay on this week and are not part of this reimbursement form.</Muted>}
            {companyLines.map((line) => (
              <View key={line.lineId} style={{ marginBottom: 8 }}>
                <Text style={s.body}>{line.item} · Company-paid · Receipt {expenseReceiptAttached(line.receipts) ? 'attached' : 'missing'}</Text>
                {line.receipts.map((receipt) => (
                  receipt.storagePath ? (
                    <Button key={receipt.receiptId} title={receipt.fileName} kind="ghost" small onPress={() => void viewFile(receipt.storagePath!, receipt.fileName)} />
                  ) : (
                    <Muted key={receipt.receiptId}>Receipt on file. The file stays private to the owner, an admin, and a final approver.</Muted>
                  )
                ))}
              </View>
            ))}
            {active?.formPdfPath ? (
              <Button title="Open stored form" kind="ghost" small onPress={() => void viewFile(active.formPdfPath!, 'expense-reimbursement.pdf')} />
            ) : active?.formStored ? (
              <Muted>The completed form is stored with this week. The file stays private to the owner, an admin, and a final approver.</Muted>
            ) : null}
          </Card>}
          {editable && (
            <View style={{ gap: 8 }}>
              <Button title="Save draft" disabled={busy || !pdfBytes} onPress={() => void run(async () => {
                await commit('draft', mine?.declaration === 'none' ? 'none' : 'lines');
                setMessage('Saved the draft. This week is not filed.');
              })} />
              <Button title="No expenses this week" kind="ghost" disabled={busy || !pdfBytes} onPress={() => void requestFiling('none')} />
              {mine?.declaration === 'none' && week && (
                <Button title="Record expenses" kind="ghost" disabled={busy || !pdfBytes} onPress={() => void run(async () => {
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
                })} />
              )}
              <Button title="Submit" disabled={busy || !pdfBytes} onPress={() => void requestFiling('lines')} />
            </View>
          )}
          {record && (
            <Muted>Changes after submission are not available.</Muted>
          )}
          {active && active.events.map((event) => (
            <Text key={event.eventId} style={[s.small, { marginTop: 6 }]}>
              {expenseEventLabel(event.action)} by {event.actorCode} at {formatDateTime(event.createdAt)}{event.note ? ` — ${event.note}` : ''}
            </Text>
          ))}
          {canReview && (
            <Card title="Review" sub="Support or an admin gives first approval. Mike gives final approval. A submitted form cannot be edited.">
              {workspace.review.length === 0 ? <Empty>Nothing is waiting for your review.</Empty> : workspace.review.map((item) => (
                <ReviewCard
                  key={item.submissionId}
                  submission={item}
                  busy={busy}
                  canFirst={canFirst}
                  canFinal={canFinal}
                  onView={(path, fileName) => void viewFile(path, fileName)}
                  onFirst={() => void run(async () => {
                    await firstApproveExpense(item.submissionId);
                    setMessage('First approval recorded. This is not final approval.');
                  })}
                  onFinal={() => void run(async () => {
                    await finalApproveExpense(item.submissionId);
                    setMessage('Final approval recorded. This is not a payment.');
                  })}
                  canRecordPayment={canFinal || roles.includes('admin')}
                  onPay={(amount, paidOn) => void run(async () => {
                    await recordExpensePayment(item.submissionId, amount, paidOn);
                    setMessage('Recorded the reimbursement payment. This is separate from approval.');
                  })}
                />
              ))}
            </Card>
          )}
        </>
      )}
    </Screen>
  );
}

function ReviewCard({
  submission, busy, canFirst, canFinal, canRecordPayment, onFirst, onFinal, onPay, onView,
}: {
  submission: ExpenseSubmission;
  busy: boolean;
  canFirst: boolean;
  canFinal: boolean;
  canRecordPayment: boolean;
  onFirst: () => void;
  onFinal: () => void;
  onPay: (amount: string, paidOn: string) => void;
  onView: (path: string, fileName: string) => void;
}) {
  const total = expenseLinesTotal(submission.lines.map((line) => line.amount));
  const personal = expensePayerTotal(submission.lines, 'personal');
  const waiting = (canFirst && submission.status === 'submitted') || (canFinal && submission.status === 'first_approved');
  const canPay = canRecordPayment && submission.status === 'final_approved' && submission.declaration === 'lines' && personal !== '0.00' && !submission.payment;
  const [paidOn, setPaidOn] = useState(chicagoCivilDate(new Date()));
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: C.line, marginTop: 12, paddingTop: 12, gap: 6 }}>
      <Text style={s.rowTitle}>{submission.contractorName}</Text>
      <Muted>{submission.employeeCode} · {formatRange(submission.weekStart, submission.weekEnd)}</Muted>
      <Text style={s.body}>{expenseSubmissionStatusText(submission)}</Text>
      {submission.declaration === 'none' ? <Text style={s.body}>No expenses this week.</Text> : (
        <Text style={s.body}>Personal reimbursement {money(expensePayerTotal(submission.lines, 'personal'))} · Company-paid {money(expensePayerTotal(submission.lines, 'company'))} · Total {money(total)}</Text>
      )}
      {submission.formPdfPath ? (
        <Button title="Open completed form" kind="ghost" small onPress={() => onView(submission.formPdfPath!, 'expense-reimbursement.pdf')} />
      ) : submission.formStored ? (
        <Muted>The completed form is stored with this week. The file stays private to the owner, an admin, and a final approver.</Muted>
      ) : (
        <Muted>The completed form has not been stored.</Muted>
      )}
      {submission.declaration === 'lines' && submission.lines.map((line) => (
        <View key={line.lineId}>
          <Text style={s.body}>{line.item} · Receipt {expenseReceiptAttached(line.receipts) ? 'attached' : 'missing'}</Text>
          {line.receipts.map((receipt) => (
            receipt.storagePath ? (
              <Button key={receipt.receiptId} title={receipt.fileName} kind="ghost" small onPress={() => onView(receipt.storagePath!, receipt.fileName)} />
            ) : (
              <Muted key={receipt.receiptId}>Receipt on file. The file stays private to the owner, an admin, and a final approver.</Muted>
            )
          ))}
        </View>
      ))}
      {waiting && canFirst && submission.status === 'submitted' && <Button title="First approval" disabled={busy} onPress={onFirst} />}
      {waiting && canFinal && submission.status === 'first_approved' && <Button title="Final approval" disabled={busy} onPress={onFinal} />}
      <Muted>A submitted form and its receipts cannot be edited. Additional expenses need a separate form.</Muted>
      {canPay && (
        <>
          <Muted>Payment amount {money(personal)}. Approval has not paid this report.</Muted>
          <Field label="Payment date" value={paidOn} onChangeText={setPaidOn} />
          <Button title="Record payment" disabled={busy} onPress={() => onPay(personal, paidOn)} />
        </>
      )}
      {submission.payment && <Muted>Paid {money(submission.payment.amount)} on {submission.payment.paidOn} by {submission.payment.recordedByCode}.</Muted>}
    </View>
  );
}
