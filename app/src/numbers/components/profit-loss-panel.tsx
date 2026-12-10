import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Button, Card, Empty, Field, Loading, Muted, s, Screen } from '../../components/ui';
import { formatRange } from '../../lib/dates';
import { C } from '../../components/theme';
import {
  civilDateFromInstant,
  clearedDateRange,
  dateRangeIsActive,
  dayInDateRange,
  type DateRangeFilter,
} from '../lib/date-range';
import { loadSalesProjects } from '../lib/load-projects';
import { loadPaidReimbursements, loadShowProfitLoss, saveShowExpense } from '../lib/load-profit-loss';
import { expenseLinesTotal, type PaidReimbursement } from '../lib/parse-expenses';
import {
  PROJECT_EXPENSE_CATEGORIES,
  allocateProjectExpenseCents,
  formatProjectCents,
  projectExpenseTotalCents,
  type SalesProject,
} from '../lib/parse-projects';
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
import {
  FINANCIAL_RULE_CONFLICTS,
  FINANCIAL_UNAVAILABLE,
  buildCombinedSeminarFinancials,
  buildProjectFinancialSummary,
  formatMarginBps,
  formatMoneyCents,
} from '../lib/financial-report';
import { DateRangeFilterControls } from './date-range-filter';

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

export function ProfitLossPanel() {
  const [shows, setShows] = useState<ShowProfitLoss[] | null>(null);
  const [projects, setProjects] = useState<SalesProject[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState(ALL_PROJECTS);
  const [selectedId, setSelectedId] = useState(ALL_SHOWS);
  const [dateRange, setDateRange] = useState<DateRangeFilter>(clearedDateRange);
  const [openProjects, setOpenProjects] = useState(false);
  const [openShows, setOpenShows] = useState(false);
  const [drafts, setDrafts] = useState<Record<ShowExpenseCategory, string> | null>(null);
  const [paid, setPaid] = useState<PaidReimbursement[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [next, nextProjects] = await Promise.all([
      loadShowProfitLoss(),
      loadSalesProjects(true).catch((caught: unknown) => {
        setError(caught instanceof Error ? caught.message : 'Projects could not be loaded.');
        return null;
      }),
    ]);
    setShows(next);
    setSelectedId((current) => (current !== ALL_SHOWS && next.some((show) => show.showId === current) ? current : ALL_SHOWS));
    if (nextProjects) {
      setProjects(nextProjects);
      setSelectedProjectId((current) => (
        current !== ALL_PROJECTS && nextProjects.some((project) => project.id === current) ? current : ALL_PROJECTS
      ));
    }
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
    void load()
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'Show profit and loss could not be loaded.');
      });
    return () => { cancelled = true; };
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
  useEffect(() => {
    if (selectedId !== ALL_SHOWS && availableShows && !availableShows.some((show) => show.showId === selectedId)) {
      setSelectedId(ALL_SHOWS);
    }
  }, [availableShows, selectedId]);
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
  const showLabel = selected?.showName ?? (selectedProject ? `${selectedProject.name} — all shows` : 'All shows');
  const projectSummary = selectedProject && shows
    ? buildProjectFinancialSummary(
      selectedProject,
      shows.filter((show) => {
        if (!selectedProject.showIds.includes(show.showId)) return false;
        if (!dateRangeIsActive(dateRange)) return true;
        return dayInDateRange(showStartById.get(show.showId) ?? null, dateRange);
      }),
      [],
    )
    : null;
  const seminarRows = availableShows
    ? buildCombinedSeminarFinancials(availableShows, selectedProject ? [selectedProject] : projects)
    : [];

  return (
    <Screen onRefresh={load}>
      <View>
        <Text style={s.h1}>P&L</Text>
        <Muted>We Got Paid counts each Paid in Full booking once, on the original seminar, even when payment is confirmed later. Written sales are not added. Expenses stay on the show where they are entered. Shared project allocations are added once in project/seminar confirmed net and are not written into show categories.</Muted>
      </View>
      <DateRangeFilterControls value={dateRange} onChange={setDateRange} />
      {message && <Text accessibilityLiveRegion="polite" style={s.body}>{message}</Text>}
      {error && <Text accessibilityRole="alert" style={[s.body, { color: C.red }]}>{error}</Text>}
      {shows ? (
        <Card title="Project">
          <Text style={s.label}>Project</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={`Project ${selectedProject?.name ?? 'All projects'}`} onPress={() => setOpenProjects((open) => !open)} style={s.input}>
            <Text style={{ fontSize: 16, color: C.text }}>{selectedProject?.name ?? 'All projects'}</Text>
          </Pressable>
          {openProjects && (
            <View style={{ marginTop: 8 }}>
              <Pressable accessibilityRole="button" onPress={() => { setSelectedProjectId(ALL_PROJECTS); setSelectedId(ALL_SHOWS); setOpenProjects(false); setMessage(null); setError(null); }} style={{ paddingVertical: 8 }}>
                <Text style={s.body}>All projects</Text>
              </Pressable>
              {projects.map((project) => (
                <Pressable key={project.id} accessibilityRole="button" onPress={() => { setSelectedProjectId(project.id); setSelectedId(ALL_SHOWS); setOpenProjects(false); setMessage(null); setError(null); }} style={{ paddingVertical: 8 }}>
                  <Text style={s.body}>{project.name}{project.archived ? ' (archived)' : ''}</Text>
                </Pressable>
              ))}
            </View>
          )}
        </Card>
      ) : null}
      {!shows ? (error ? null : <Loading />) : !availableShows || availableShows.length === 0 || !viewExpenses || weGotPaid === null ? <Empty>No shows are available.</Empty> : (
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
              {availableShows.map((show) => (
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
      {projectSummary ? (
        <Card title={`Project P&L · ${projectSummary.projectName}`} sub="We Got Paid stays PIF contracts. Collected is office-entered only. Shared allocations reconcile exactly. Provisional fees require verified payment info on web P&L.">
          <AmountRow label="We Got Paid (PIF contracts)" value={formatMoneyCents(projectSummary.weGotPaidCents)} />
          <AmountRow label="Collected (office-entered)" value={formatMoneyCents(projectSummary.collectedCents)} />
          <AmountRow label="Entered show expenses" value={formatMoneyCents(projectSummary.showExpenseCents)} />
          <AmountRow label="Shared project expenses" value={formatMoneyCents(projectSummary.sharedProjectCents)} />
          <AmountRow label="Confirmed expenses" value={formatMoneyCents(projectSummary.confirmedExpenseCents)} strong />
          <AmountRow label="Confirmed net (PIF)" value={formatMoneyCents(projectSummary.confirmedNetCents)} strong negative={(projectSummary.confirmedNetCents ?? 0) < 0} />
          <AmountRow label="Collected net" value={formatMoneyCents(projectSummary.collectedNetCents)} strong negative={(projectSummary.collectedNetCents ?? 0) < 0} />
          <AmountRow label="Margin on collected" value={formatMarginBps(projectSummary.marginBps)} />
          {projectSummary.seminars.map((seminar) => (
            <AmountRow
              key={seminar.showId}
              label={`${seminar.showName} · collected ${formatMoneyCents(seminar.collectedCents)}`}
              value={formatMoneyCents(seminar.collectedNetCents)}
            />
          ))}
          <Muted>
            Provisional fees: {projectSummary.derivedFees.status === 'unavailable'
              ? FINANCIAL_UNAVAILABLE
              : formatMoneyCents(projectSummary.derivedFees.totalCents)}
          </Muted>
        </Card>
      ) : null}
      {!selectedProject && seminarRows.length > 0 ? (
        <Card title="Seminar profitability" sub="Includes even shared project allocations without altering show-entered categories. Collected is office-entered only.">
          {seminarRows.map((seminar) => (
            <AmountRow
              key={seminar.showId}
              label={seminar.showName}
              value={formatMoneyCents(seminar.collectedNetCents)}
              negative={(seminar.collectedNetCents ?? 0) < 0}
            />
          ))}
        </Card>
      ) : null}
      {selectedProject ? <ProjectExpenses project={selectedProject} /> : null}
      <Card title="Rule conflicts for review" sub="Flagged instead of inventing CrewHub rates.">
        {FINANCIAL_RULE_CONFLICTS.map((conflict) => (
          <Muted key={conflict.id}>{conflict.id}: {conflict.summary}</Muted>
        ))}
      </Card>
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

function projectMoney(cents: number): string {
  return `$${formatProjectCents(cents)}`;
}

function ProjectExpenses({ project }: { project: SalesProject }) {
  const totalCents = projectExpenseTotalCents(project.expenses);
  const allocations = allocateProjectExpenseCents(totalCents, project.shows.length);
  return (
    <Card title="Shared project expenses" sub="Included once in project/seminar confirmed net. Not written into show category fields.">
      {project.expenses.length === 0 ? <Empty>No shared project expenses.</Empty> : project.expenses.map((expense) => (
        <AmountRow
          key={expense.id}
          label={`${expense.description} · ${PROJECT_EXPENSE_CATEGORIES.find(([category]) => category === expense.category)?.[1] ?? expense.category}`}
          value={money(expense.amount)}
        />
      ))}
      <AmountRow label="Total" value={projectMoney(totalCents)} strong />
      {project.shows.length === 0 ? (
        <Muted>Link a show to calculate the even per-show allocation.</Muted>
      ) : project.shows.map((show, index) => (
        <AmountRow key={show.id} label={`Even allocation · ${show.name}`} value={projectMoney(allocations[index])} />
      ))}
    </Card>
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
