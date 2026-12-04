import * as Crypto from 'expo-crypto';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Button, Card, Choice, DateField, Empty, Field, Loading, Muted, s, Screen } from '../../components/ui';
import { C } from '../../components/theme';
import { useAuth } from '../../lib/auth';
import { useExpenseAccessOptional } from '../../lib/expense-access';
import { formatDateTime, formatRange } from '../../lib/dates';
import { allows } from '../lib/access';
import { openReceipt, pickReceiptFile, uploadReceipt } from '../lib/expense-files';
import {
  chicagoCivilDate,
  currentReportingWeek,
  reportingWeekContaining,
  shiftReportingWeek,
  type ReportingWeek,
} from '../lib/expense-week';
import {
  addExpenseLine,
  attachExpenseReceipt,
  finalApproveExpense,
  firstApproveExpense,
  loadExpenseCompliance,
  loadExpenseWorkspace,
  removeExpenseLine,
  saveExpenseDraft,
  submitExpense,
  updateExpenseLine,
  type ExpenseWorkspace,
} from '../lib/load-expenses';
import {
  EXPENSE_RULES,
  EXPENSE_UNRESOLVED_RULES,
  expenseEventLabel,
  expenseLinesTotal,
  expensePayerTotal,
  expenseReceiptAttached,
  expenseSubmissionStatusText,
  normalizeExpenseAmount,
  type ExpenseCompliance,
  type ExpenseLine,
  type ExpensePayer,
  type ExpenseReceipt,
  type ExpenseSubmission,
} from '../lib/parse-expenses';
import { useEmployeeSession } from '../lib/employee-session';

interface DraftRow {
  key: string;
  lineId: string | null;
  spentOn: string;
  item: string;
  details: string;
  amount: string;
  payer: ExpensePayer;
  receipts: ExpenseReceipt[];
}

function money(amount: string): string {
  return Number(amount).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

function blankRow(week: ReportingWeek): DraftRow {
  const today = chicagoCivilDate(new Date());
  const spentOn = today >= week.weekStart && today <= week.weekEnd ? today : week.weekStart;
  return { key: Crypto.randomUUID(), lineId: null, spentOn, item: '', details: '', amount: '', payer: 'personal', receipts: [] };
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

function savedFormKey(weekStart: string, item: ExpenseSubmission | null): string {
  if (!item) return `empty:${weekStart}`;
  const lines = item.lines.map((line) => (
    `${line.lineId}:${line.spentOn}:${line.item}:${line.details}:${line.amount}:${line.payer}:${line.receipts.map((receipt) => receipt.receiptId).join(',')}`
  )).join(';');
  return `${item.submissionId}:${item.status}:${item.declaration}:${item.reportDate ?? ''}:${item.location ?? ''}:${item.signature ?? ''}:${item.signedOn ?? ''}:${lines}`;
}

export function ExpenseHome() {
  const { me } = useAuth();
  const access = useExpenseAccessOptional();
  const refreshAccess = access?.refresh;
  const session = useEmployeeSession();
  const roles = session.roles;
  const [workspace, setWorkspace] = useState<ExpenseWorkspace | null>(null);
  const [compliance, setCompliance] = useState<ExpenseCompliance | null>(null);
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

  const current = useMemo(() => currentReportingWeek(), []);
  const week = useMemo(() => {
    try {
      return reportingWeekContaining(weekDay);
    } catch {
      return current;
    }
  }, [weekDay, current]);

  const future = week.weekStart > current.weekStart;
  const mine = workspace?.submissions.find((item) => item.weekStart === week.weekStart) ?? null;
  const savedKey = savedFormKey(week.weekStart, mine);
  const [appliedKey, setAppliedKey] = useState<string | null>(null);
  const [shownWeek, setShownWeek] = useState(week.weekStart);
  if (shownWeek !== week.weekStart) {
    setShownWeek(week.weekStart);
    setMessage(null);
    setError(null);
  }
  if (appliedKey !== savedKey) {
    setAppliedKey(savedKey);
    const day = chicagoCivilDate(new Date());
    setReportDate(mine?.reportDate ?? day);
    setLocation(mine?.location ?? '');
    setSignature(mine?.signature ?? '');
    setSignedOn(mine?.signedOn ?? day);
    if (mine?.declaration === 'none') setRows([]);
    else if (mine && mine.lines.length > 0) setRows(mine.lines.map(rowFromLine));
    else setRows([blankRow(week)]);
  }
  const editable = !future && (!mine || mine.status === 'draft');
  const canFirst = allows(roles, 'expense.first_approve');
  const canFinal = allows(roles, 'expense.final_approve');
  const canReview = canFirst || canFinal;
  const shownCompliance = access?.compliance ?? compliance;
  const contractorName = me?.full_name ?? mine?.contractorName ?? '';
  const today = chicagoCivilDate(new Date());

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      await action();
      await load();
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

  async function attachTo(row: DraftRow) {
    if (!me || !row.lineId) return;
    setError(null);
    let picked: Awaited<ReturnType<typeof pickReceiptFile>>;
    try {
      picked = await pickReceiptFile();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The receipt could not be chosen.');
      return;
    }
    if (!picked) return;
    const lineId = row.lineId;
    const chosen = picked;
    await run(async () => {
      const path = await uploadReceipt(me.id, chosen.file, chosen.fileName);
      await attachExpenseReceipt(lineId, path, chosen.fileName);
      setMessage('Attached the receipt.');
    });
  }

  async function viewReceipt(path: string, fileName: string) {
    const opened = await openReceipt(path, fileName);
    if (!opened.ok) setError(opened.message);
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
    <Screen onRefresh={load}>
      <View>
        <Text style={s.h1}>Expenses</Text>
        <Muted>One reporting week runs Saturday through Friday, America/Chicago. Friday closes that week, and the next Saturday opens a new one.</Muted>
      </View>
      <Card title="Expense rules">
        <Text style={s.body}>{EXPENSE_RULES}</Text>
      </Card>
      <Card title="Open rules">
        <Text style={s.body}>{EXPENSE_UNRESOLVED_RULES}</Text>
      </Card>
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
            <Text key={item.weekEnd} style={s.body}>{formatRange(item.weekStart, item.weekEnd)} is {item.daysOverdue} days overdue. Access locks at twelve days.</Text>
          ))}
        </Card>
      )}
      {message && <Text accessibilityLiveRegion="polite" style={s.body}>{message}</Text>}
      {error && <Text accessibilityRole="alert" style={[s.body, { color: C.red }]}>{error}</Text>}
      {!workspace ? (error ? null : <Loading />) : (
        <>
          <Card title="Expense reimbursement">
            <View style={{ gap: 8 }}>
              <Button title="Previous week" kind="ghost" small disabled={busy} onPress={() => setWeekDay(shiftReportingWeek(week.weekStart, -1).weekStart)} />
              <Button title="Current week" kind="ghost" small disabled={busy} onPress={() => setWeekDay(current.weekStart)} />
            </View>
            <DateField label="Day in the reporting week" value={weekDay} onChange={setWeekDay} />
            <Muted>{future ? 'A future week is not open.' : formatRange(week.weekStart, week.weekEnd)}</Muted>
            {mine && <Text style={[s.body, { marginTop: 8 }]}>{expenseSubmissionStatusText(mine)}</Text>}
            <Field label="Contractor name" value={contractorName} editable={false} />
            <DateField label="Report date" value={reportDate} maximum={today} disabled={!editable} onChange={setReportDate} />
            <Field
              label="Location"
              hint="A show name is attributed to that show. Any other location is the project."
              value={location}
              editable={editable}
              onChangeText={setLocation}
            />
            {editable && workspace.shows.length > 0 && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                {workspace.shows.map((show) => (
                  <Pressable key={show.showId} onPress={() => setLocation(show.showName)} style={{ borderWidth: 1, borderColor: C.line, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 }}>
                    <Text style={{ color: C.text }}>{show.showName}</Text>
                  </Pressable>
                ))}
              </View>
            )}
            {mine?.declaration === 'none' ? <Text style={s.body}>No expenses this week.</Text> : formRows.map((row, index) => (
              <ExpenseCard
                key={row.key}
                row={row}
                week={week}
                index={index}
                editable={editable && mine?.declaration !== 'none'}
                busy={busy}
                onChange={(next) => setRows((currentRows) => currentRows.map((item) => item.key === row.key ? next : item))}
                onRemove={() => void run(async () => {
                  if (row.lineId) await removeExpenseLine(row.lineId);
                  else setRows((currentRows) => currentRows.filter((item) => item.key !== row.key));
                  setMessage('Removed the expense.');
                })}
                onAttach={() => void attachTo(row)}
                onView={(path, fileName) => void viewReceipt(path, fileName)}
              />
            ))}
            <Text style={[s.body, { marginTop: 8 }]}>Personal reimbursement {money(personalTotal)}</Text>
            <Text style={s.body}>Company-paid {money(companyTotal)}</Text>
            <Text style={[s.rowTitle, { marginTop: 4 }]}>Total {money(total)}</Text>
            <Field label="Contractor signature" value={signature} editable={editable} onChangeText={setSignature} />
            <DateField label="Signature date" value={signedOn} maximum={today} disabled={!editable} onChange={setSignedOn} />
            {editable && (
              <View style={{ gap: 8 }}>
                <Muted>Every expense needs a stored receipt before the week can be submitted. No expenses this week cannot include a receipt.</Muted>
                {mine?.declaration !== 'none' && (
                  <Button title="Add expense" kind="ghost" small disabled={busy} onPress={() => setRows((currentRows) => [...currentRows, blankRow(week)])} />
                )}
                <Button title="Save" disabled={busy} onPress={() => void run(async () => {
                  await persist(mine?.declaration === 'none' ? 'none' : 'lines');
                  setMessage('Saved the reimbursement form.');
                })} />
                <Button title="No expenses this week" kind="ghost" disabled={busy} onPress={() => void run(async () => {
                  await persist('none');
                  setMessage('Saved a week with no expenses.');
                })} />
                {mine?.declaration === 'none' && (
                  <Button title="Record expenses" kind="ghost" disabled={busy} onPress={() => void run(async () => {
                    await saveExpenseDraft({ ...headerInput(), declaration: 'lines' });
                    setMessage('Saved the expense week.');
                  })} />
                )}
                {mine && (
                  <Button title="Submit week" disabled={busy} onPress={() => void run(async () => {
                    const saved = await persist(mine.declaration === 'none' ? 'none' : 'lines');
                    const submitted = await submitExpense(saved.submissionId);
                    setMessage(submitted.declaration === 'none' ? 'Submitted a week with no expenses.' : 'Submitted. This is not an approved reimbursement.');
                  })} />
                )}
              </View>
            )}
            {mine && mine.status !== 'draft' && (
              <Muted>Changes after submission are not available. Whether a submitted week can be edited or deleted is unresolved.</Muted>
            )}
            {mine && mine.events.length > 0 && mine.events.map((event) => (
              <Text key={event.eventId} style={[s.small, { marginTop: 6 }]}>
                {expenseEventLabel(event.action)} by {event.actorCode} at {formatDateTime(event.createdAt)}
              </Text>
            ))}
          </Card>
          {canReview && (
            <Card title="Review" sub="First approval and final approval are separate. Neither step is granted by holding the other role.">
              {workspace.review.length === 0 ? <Empty>Nothing is waiting for your review.</Empty> : workspace.review.map((item) => (
                <ReviewCard
                  key={item.submissionId}
                  submission={item}
                  busy={busy}
                  canFirst={canFirst}
                  canFinal={canFinal}
                  onView={(path, fileName) => void viewReceipt(path, fileName)}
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
    </Screen>
  );
}

function ExpenseCard({
  row, week, index, editable, busy, onChange, onRemove, onAttach, onView,
}: {
  row: DraftRow;
  week: ReportingWeek;
  index: number;
  editable: boolean;
  busy: boolean;
  onChange: (row: DraftRow) => void;
  onRemove: () => void;
  onAttach: () => void;
  onView: (path: string, fileName: string) => void;
}) {
  const attached = expenseReceiptAttached(row.receipts);
  const label = index + 1;
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: C.line, marginTop: 12, paddingTop: 12 }}>
      <Text style={s.rowTitle}>Expense {label}</Text>
      <DateField label="Date" value={row.spentOn} minimum={week.weekStart} maximum={week.weekEnd} disabled={!editable} onChange={(spentOn) => onChange({ ...row, spentOn })} />
      <Field label="Expense item" value={row.item} editable={editable} onChangeText={(item) => onChange({ ...row, item })} />
      <Field label="Description" value={row.details} editable={editable} onChangeText={(details) => onChange({ ...row, details })} />
      {editable ? (
        <Choice
          label="Paid by"
          value={row.payer}
          onChange={(payer) => onChange({ ...row, payer })}
          options={[{ value: 'personal', label: 'Reimbursement' }, { value: 'company', label: 'Company-paid' }]}
        />
      ) : <Text style={s.body}>Paid by {row.payer === 'company' ? 'Company-paid' : 'Reimbursement'}</Text>}
      <Field label="Amount" value={row.amount} editable={editable} keyboardType="decimal-pad" onChangeText={(amount) => onChange({ ...row, amount })} />
      <Text style={s.body}>Receipt attached {attached ? 'Yes' : 'No'}</Text>
      {row.receipts.map((receipt) => (
        receipt.storagePath ? (
          <Button key={receipt.receiptId} title={receipt.fileName} kind="ghost" small onPress={() => onView(receipt.storagePath!, receipt.fileName)} />
        ) : (
          <Muted key={receipt.receiptId}>Receipt on file. The file stays private to the owner, an admin, and a final approver.</Muted>
        )
      ))}
      {editable && row.lineId && <Button title="Attach photo or file" kind="ghost" small disabled={busy} onPress={onAttach} />}
      {editable && !row.lineId && <Muted>Save to attach</Muted>}
      {editable && <Button title="Remove" kind="ghost" small disabled={busy} onPress={onRemove} />}
    </View>
  );
}

function ReviewCard({
  submission, busy, canFirst, canFinal, onFirst, onFinal, onView,
}: {
  submission: ExpenseSubmission;
  busy: boolean;
  canFirst: boolean;
  canFinal: boolean;
  onFirst: () => void;
  onFinal: () => void;
  onView: (path: string, fileName: string) => void;
}) {
  const total = expenseLinesTotal(submission.lines.map((line) => line.amount));
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: C.line, marginTop: 12, paddingTop: 12, gap: 6 }}>
      <Text style={s.rowTitle}>{submission.contractorName}</Text>
      <Muted>{submission.employeeCode} · {formatRange(submission.weekStart, submission.weekEnd)}</Muted>
      <Text style={s.body}>{expenseSubmissionStatusText(submission)}</Text>
      <Text style={s.body}>Report date {submission.reportDate ?? '—'} · Location {submission.location ?? '—'}</Text>
      {submission.declaration === 'none' ? <Text style={s.body}>No expenses this week.</Text> : submission.lines.map((line) => (
        <View key={line.lineId} style={{ marginTop: 6 }}>
          <Text style={s.body}>
            {line.spentOn} · {line.item} · {line.details} · {line.payer === 'company' ? 'Company-paid' : 'Reimbursement'} · {money(line.amount)}
          </Text>
          <Text style={s.body}>Receipt attached {expenseReceiptAttached(line.receipts) ? 'Yes' : 'No'}</Text>
          {line.receipts.map((receipt) => (
            receipt.storagePath ? (
              <Button key={receipt.receiptId} title={receipt.fileName} kind="ghost" small onPress={() => onView(receipt.storagePath!, receipt.fileName)} />
            ) : (
              <Muted key={receipt.receiptId}>Receipt on file. The file stays private to the owner, an admin, and a final approver.</Muted>
            )
          ))}
        </View>
      ))}
      <Text style={s.rowTitle}>Total {money(total)}</Text>
      <Muted>Personal reimbursement {money(expensePayerTotal(submission.lines, 'personal'))} · Company-paid {money(expensePayerTotal(submission.lines, 'company'))}</Muted>
      <Text style={s.body}>Contractor signature {submission.signature ?? '—'} · Signature date {submission.signedOn ?? '—'}</Text>
      {canFirst && submission.status === 'submitted' && <Button title="First approval" disabled={busy} onPress={onFirst} />}
      {canFinal && submission.status === 'first_approved' && <Button title="Final approval" disabled={busy} onPress={onFinal} />}
    </View>
  );
}
