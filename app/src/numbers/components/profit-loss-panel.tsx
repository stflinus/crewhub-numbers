import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Button, Card, Empty, Field, Loading, Muted, s, Screen } from '../../components/ui';
import { formatRange } from '../../lib/dates';
import { C } from '../../components/theme';
import { loadPaidReimbursements, loadShowProfitLoss, saveShowExpense } from '../lib/load-profit-loss';
import { expenseLinesTotal, type PaidReimbursement } from '../lib/parse-expenses';
import {
  SHOW_EXPENSE_CATEGORIES,
  combineShowProfitLoss,
  draftExpenseAmount,
  enteredExpenseTotal,
  missingExpenseCategories,
  showProfitLoss,
  type ShowExpenseCategory,
  type ShowProfitLoss,
} from '../lib/parse-profit-loss';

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

export function ProfitLossPanel() {
  const [shows, setShows] = useState<ShowProfitLoss[] | null>(null);
  const [selectedId, setSelectedId] = useState(ALL_SHOWS);
  const [openShows, setOpenShows] = useState(false);
  const [drafts, setDrafts] = useState<Record<ShowExpenseCategory, string> | null>(null);
  const [paid, setPaid] = useState<PaidReimbursement[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const next = await loadShowProfitLoss();
    setShows(next);
    setSelectedId((current) => (current !== ALL_SHOWS && next.some((show) => show.showId === current) ? current : ALL_SHOWS));
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadPaidReimbursements()
      .then((next) => { if (!cancelled) setPaid(next); })
      .catch((caught) => { if (!cancelled) setError(caught instanceof Error ? caught.message : 'Paid reimbursements could not be loaded.'); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadShowProfitLoss()
      .then((next) => {
        if (cancelled) return;
        setShows(next);
        setSelectedId((current) => (current !== ALL_SHOWS && next.some((show) => show.showId === current) ? current : ALL_SHOWS));
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'Show profit and loss could not be loaded.');
      });
    return () => { cancelled = true; };
  }, []);

  const selected = shows?.find((show) => show.showId === selectedId) ?? null;
  const combined = shows && shows.length > 0 ? combineShowProfitLoss(shows) : null;
  const draftKey = selected
    ? `${selected.showId}:${SHOW_EXPENSE_CATEGORIES.map(([category]) => selected.expenses[category] ?? '').join('|')}`
    : 'all';
  const [appliedDraft, setAppliedDraft] = useState<string | null>(null);
  if (appliedDraft !== draftKey) {
    setAppliedDraft(draftKey);
    setDrafts(selected
      ? Object.fromEntries(SHOW_EXPENSE_CATEGORIES.map(([category]) => [category, selected.expenses[category] ?? ''])) as Record<ShowExpenseCategory, string>
      : null);
  }

  async function save() {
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
  const showLabel = selected?.showName ?? 'All shows';

  return (
    <Screen onRefresh={load}>
      <View>
        <Text style={s.h1}>P&L</Text>
        <Muted>We Got Paid counts each Paid in Full booking once, on the original seminar, even when payment is confirmed later. Written sales are not added. Expenses stay on the show where they are entered.</Muted>
      </View>
      {message && <Text accessibilityLiveRegion="polite" style={s.body}>{message}</Text>}
      {error && <Text accessibilityRole="alert" style={[s.body, { color: C.red }]}>{error}</Text>}
      {!shows ? (error ? null : <Loading />) : shows.length === 0 || !viewExpenses || weGotPaid === null ? <Empty>No shows are available.</Empty> : (
        <Card title={showLabel}>
          <Text style={s.label}>Show</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={`Show ${showLabel}`} onPress={() => setOpenShows((open) => !open)} style={[s.input, { marginBottom: 8 }]}>
            <Text style={{ fontSize: 16, color: C.text }}>{showLabel}</Text>
          </Pressable>
          {openShows && (
            <View style={{ marginBottom: 12 }}>
              <Pressable accessibilityRole="button" onPress={() => { setSelectedId(ALL_SHOWS); setOpenShows(false); setMessage(null); setError(null); }} style={{ paddingVertical: 8 }}>
                <Text style={s.body}>All shows</Text>
              </Pressable>
              {shows.map((show) => (
                <Pressable key={show.showId} accessibilityRole="button" onPress={() => { setSelectedId(show.showId); setOpenShows(false); setMessage(null); setError(null); }} style={{ paddingVertical: 8 }}>
                  <Text style={s.body}>{show.showName}</Text>
                </Pressable>
              ))}
            </View>
          )}
          <AmountRow label="We Got Paid" value={money(weGotPaid)} />
          {SHOW_EXPENSE_CATEGORIES.map(([category, label]) => (
            <View key={category}>
              {selected && drafts ? (
                <Field
                  label={label}
                  value={drafts[category]}
                  keyboardType="decimal-pad"
                  onChangeText={(value) => setDrafts({ ...drafts, [category]: value })}
                />
              ) : <AmountRow label={label} value={amountText(viewExpenses[category])} />}
            </View>
          ))}
          <AmountRow label="Total Expenses" value={amountText(total)} strong />
          <AmountRow label="Net Profit/Loss" value={amountText(profit)} strong negative={profit?.startsWith('-') ?? false} />
          {missing.length > 0 && <Muted>{MISSING_COST_NOTICE}</Muted>}
          {selected && <Button title="Save" disabled={busy} busy={busy} onPress={() => void save()} />}
        </Card>
      )}
      <Card title="Paid reimbursements" sub="Each payment is listed once. Draft, submitted, and approved-but-unpaid reports are not included. These payments are not added to the show category totals or net profit above.">
        {!paid ? <Loading /> : paid.length === 0 ? <Empty>No reimbursement has been paid.</Empty> : (
          <>
            {paid.map((payment) => (
              <Text key={payment.submissionId} style={s.body}>{payment.employeeCode} · {formatRange(payment.weekStart, payment.weekEnd)} · {money(payment.amount)} on {payment.paidOn} · {payment.recordedByCode}</Text>
            ))}
            <AmountRow label="Paid reimbursements" value={money(expenseLinesTotal(paid.map((payment) => payment.amount)))} strong />
          </>
        )}
      </Card>
    </Screen>
  );
}

function AmountRow({ label, value, strong, negative }: { label: string; value: string; strong?: boolean; negative?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: C.line }}>
      <Text style={[s.body, strong && { fontWeight: '700' }]}>{label}</Text>
      <Text style={[s.body, strong && { fontWeight: '700' }, negative && { color: C.red }]}>{value}</Text>
    </View>
  );
}
