export interface ReportingWeek {
  weekStart: string;
  weekEnd: string;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function utcDate(isoDate: string): Date {
  const match = ISO_DATE.exec(isoDate);
  if (!match) throw new Error('reporting day is not a calendar date');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error('reporting day is not a calendar date');
  }
  return date;
}

function isoUtc(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Saturday–Friday week used for potential commission, in America/Chicago. */
export function reportingWeekContaining(isoDate: string): ReportingWeek {
  const date = utcDate(isoDate);
  const offset = (date.getUTCDay() + 1) % 7;
  const start = new Date(date);
  start.setUTCDate(start.getUTCDate() - offset);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  return { weekStart: isoUtc(start), weekEnd: isoUtc(end) };
}

export function chicagoCivilDate(instant: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  if (!year || !month || !day) throw new Error('Chicago date is unavailable');
  return `${year}-${month}-${day}`;
}

export function currentReportingWeek(instant = new Date()): ReportingWeek {
  return reportingWeekContaining(chicagoCivilDate(instant));
}

export function shiftReportingWeek(weekStart: string, weeks: number): ReportingWeek {
  const date = utcDate(weekStart);
  date.setUTCDate(date.getUTCDate() + weeks * 7);
  return reportingWeekContaining(isoUtc(date));
}

export const EXPENSE_REMINDER_OVERDUE_DAYS = 5;
export const EXPENSE_LOCK_OVERDUE_DAYS = 12;

/** First Friday a reporting week can be owed. Earlier Fridays closed before these rules were in force. */
export const EXPENSE_FIRST_DUE_FRIDAY = '2026-12-04';

export type ExpenseCompletion = 'missing' | 'draft' | 'submitted' | 'first_approved' | 'final_approved';

export interface ExpenseWeekStanding {
  weekStart: string;
  weekEnd: string;
  owed: boolean;
  complete: boolean;
  daysOverdue: number;
  reminder: boolean;
  locked: boolean;
}

function civilDayOffset(isoDate: string, days: number): string {
  const date = utcDate(isoDate);
  date.setUTCDate(date.getUTCDate() + days);
  return isoUtc(date);
}

function civilDaysBetween(earlier: string, later: string): number {
  return Math.round((utcDate(later).getTime() - utcDate(earlier).getTime()) / 86_400_000);
}

/** Fridays from the first owed Friday through the civil day, inclusive. */
export function owedExpenseFridays(civilToday: string): string[] {
  utcDate(civilToday);
  if (civilToday < EXPENSE_FIRST_DUE_FRIDAY) return [];
  const fridays: string[] = [];
  let friday = EXPENSE_FIRST_DUE_FRIDAY;
  while (friday <= civilToday) {
    fridays.push(friday);
    friday = civilDayOffset(friday, 7);
  }
  return fridays;
}

/** Overdue days are Chicago civil dates after Friday. Friday itself is not overdue. */
export function expenseWeekStanding(
  weekEnd: string,
  civilToday: string,
  status: ExpenseCompletion,
): ExpenseWeekStanding {
  const week = reportingWeekContaining(weekEnd);
  if (week.weekEnd !== weekEnd) throw new Error('expense due date is not a Friday');
  utcDate(civilToday);
  const owed = weekEnd >= EXPENSE_FIRST_DUE_FRIDAY;
  const complete = status === 'submitted' || status === 'first_approved' || status === 'final_approved';
  const daysOverdue = owed && civilToday > weekEnd ? civilDaysBetween(weekEnd, civilToday) : 0;
  const open = owed && !complete && daysOverdue > 0;
  return {
    weekStart: week.weekStart,
    weekEnd,
    owed,
    complete,
    daysOverdue,
    reminder: open && daysOverdue >= EXPENSE_REMINDER_OVERDUE_DAYS && daysOverdue < EXPENSE_LOCK_OVERDUE_DAYS,
    locked: open && daysOverdue >= EXPENSE_LOCK_OVERDUE_DAYS,
  };
}

/** A week is filed when any form for it has left draft. One draft does not replace that. */
export function filingStatusByWeek(
  submissions: readonly { weekEnd: string; status: ExpenseCompletion }[],
): Record<string, ExpenseCompletion> {
  const grouped = new Map<string, ExpenseCompletion[]>();
  for (const item of submissions) {
    const list = grouped.get(item.weekEnd) ?? [];
    list.push(item.status);
    grouped.set(item.weekEnd, list);
  }
  const statuses: Record<string, ExpenseCompletion> = {};
  for (const [weekEnd, list] of grouped) {
    statuses[weekEnd] = list.some((status) => status !== 'draft') ? 'submitted' : 'draft';
  }
  return statuses;
}

/**
 * Filed weeks that can take a separate reimbursement. A week with an open draft
 * is already being continued. This does not reopen a future week.
 */
export function weeksOpenForAnotherForm(
  submissions: readonly { weekStart: string; weekEnd: string; status: ExpenseCompletion }[],
  civilToday: string,
): ReportingWeek[] {
  const filing = filingStatusByWeek(submissions);
  return owedExpenseFridays(civilToday)
    .map((weekEnd) => reportingWeekContaining(weekEnd))
    .filter((week) => filing[week.weekEnd] === 'submitted')
    .filter((week) => !submissions.some((item) => item.weekStart === week.weekStart && item.status === 'draft'));
}

/** Week shown in the editor. An explicit additional week wins, then the oldest required week, then a saved additional draft. */
export function expenseEditorWeek(
  submissions: readonly { weekStart: string; weekEnd: string; status: ExpenseCompletion }[],
  civilToday: string,
  extraWeekStart: string | null,
): ReportingWeek | null {
  const filing = filingStatusByWeek(submissions);
  if (extraWeekStart) {
    const extra = reportingWeekContaining(extraWeekStart);
    if (owedExpenseFridays(civilToday).includes(extra.weekEnd) && filing[extra.weekEnd] === 'submitted') return extra;
  }
  const required = oldestOpenExpenseWeek(filing, civilToday);
  if (required) return required;
  const draft = submissions.find((item) => item.status === 'draft' && filing[item.weekEnd] === 'submitted');
  return draft ? { weekStart: draft.weekStart, weekEnd: draft.weekEnd } : null;
}

/** The earliest owed week that is missing or still a draft. A draft is not filed. */
export function oldestOpenExpenseWeek(
  statuses: Readonly<Record<string, ExpenseCompletion>>,
  civilToday: string,
): ReportingWeek | null {
  for (const weekEnd of owedExpenseFridays(civilToday)) {
    const status = statuses[weekEnd] ?? 'missing';
    if (status === 'missing' || status === 'draft') return reportingWeekContaining(weekEnd);
  }
  return null;
}

export function expenseComplianceFor(
  statuses: Readonly<Record<string, ExpenseCompletion>>,
  civilToday: string,
): { locked: boolean; reminders: ExpenseWeekStanding[]; locks: ExpenseWeekStanding[] } {
  const reminders: ExpenseWeekStanding[] = [];
  const locks: ExpenseWeekStanding[] = [];
  for (const weekEnd of owedExpenseFridays(civilToday)) {
    const standing = expenseWeekStanding(weekEnd, civilToday, statuses[weekEnd] ?? 'missing');
    if (standing.locked) locks.push(standing);
    else if (standing.reminder) reminders.push(standing);
  }
  return { locked: locks.length > 0, reminders, locks };
}
