import { commissionPaymentTiming, commissionPeriodExplanation } from './commission-cutoff';
import type { PotentialCommission } from './parse-commission';

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export type ExcludedPotential = {
  dealId: string;
  bookingId: string;
  showName: string;
  explanation: string;
  reason: 'unavailable' | 'unassigned';
};

export type PotentialWeekGroup = {
  key: string;
  assigned: boolean;
  label: string;
  potentialTotalCents: number | null;
  approved: false;
  excluded: ExcludedPotential[];
  rows: PotentialCommission[];
};

function civilParts(iso: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  return { year, month, day };
}

export function formatPotentialWeek(weekStart: string, weekEnd: string): string {
  const start = civilParts(weekStart);
  const end = civilParts(weekEnd);
  if (!start || !end) {
    return 'Week not assigned';
  }
  const startMonth = months[start.month - 1];
  const endMonth = months[end.month - 1];
  return `${startMonth} ${start.day}, ${start.year} – ${endMonth} ${end.day}, ${end.year}`;
}

function assignedWeek(row: PotentialCommission): { weekStart: string; weekEnd: string } | null {
  if (!row.weekStart || !row.weekEnd) {
    return null;
  }
  return { weekStart: row.weekStart, weekEnd: row.weekEnd };
}

export type WeekPayment = {
  status: string;
  paidAt: string | null;
};

function periodTiming(row: PotentialCommission, payments: ReadonlyMap<string, WeekPayment> | undefined) {
  if (payments === undefined) {
    return null;
  }
  const payment = payments.get(row.dealId);
  return commissionPaymentTiming({
    weekEnd: row.weekEnd,
    paidAt: payment?.status === 'paid_in_full' && payment.paidAt ? new Date(payment.paidAt) : null,
  });
}

function countsInPeriod(row: PotentialCommission, payments: ReadonlyMap<string, WeekPayment> | undefined): boolean {
  if (row.ownShareCents === null) {
    return false;
  }
  const timing = periodTiming(row, payments);
  return timing === null || timing === 'in_period';
}

export function potentialWeekGroups(
  rows: readonly PotentialCommission[],
  payments?: ReadonlyMap<string, WeekPayment>,
): PotentialWeekGroup[] {
  const assigned = new Map<string, PotentialCommission[]>();
  const unassigned: PotentialCommission[] = [];
  for (const row of rows) {
    const week = assignedWeek(row);
    if (!week) {
      unassigned.push(row);
      continue;
    }
    const key = `${week.weekStart}:${week.weekEnd}`;
    const current = assigned.get(key);
    if (current) {
      current.push(row);
    } else {
      assigned.set(key, [row]);
    }
  }

  const groups: PotentialWeekGroup[] = [...assigned.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, weekRows]) => {
      const week = assignedWeek(weekRows[0]);
      const included = weekRows.filter((row) => countsInPeriod(row, payments));
      return {
        key,
        assigned: true,
        label: week ? formatPotentialWeek(week.weekStart, week.weekEnd) : 'Week not assigned',
        potentialTotalCents:
          included.length === 0
            ? null
            : included.reduce((sum, row) => sum + (row.ownShareCents ?? 0), 0),
        approved: false,
        excluded: weekRows
          .filter((row) => !countsInPeriod(row, payments))
          .map((row) => {
            const timing = periodTiming(row, payments);
            return {
              dealId: row.dealId,
              bookingId: row.bookingId,
              showName: row.showName,
              explanation: timing && timing !== 'in_period' ? commissionPeriodExplanation(timing) : row.explanation,
              reason: 'unavailable' as const,
            };
          }),
        rows: weekRows,
      };
    });

  if (unassigned.length > 0) {
    groups.push({
      key: 'unassigned',
      assigned: false,
      label: 'Week not assigned',
      potentialTotalCents: null,
      approved: false,
      excluded: unassigned.map((row) => ({
        dealId: row.dealId,
        bookingId: row.bookingId,
        showName: row.showName,
        explanation: row.ownShareCents === null ? row.explanation : 'Week not assigned',
        reason: row.ownShareCents === null ? 'unavailable' : 'unassigned',
      })),
      rows: unassigned,
    });
  }

  return groups;
}
