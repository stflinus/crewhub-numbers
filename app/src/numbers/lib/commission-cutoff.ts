import { reportingWeekContaining } from './expense-week.ts';

/**
 * TODO: CONFIRM WITH MIKE — The Friday commission cutoff and late-payment treatment are provisional business rules. Verify before production deployment.
 *
 * A contract qualifies for its show's Saturday–Friday commission period only when
 * it is marked Paid in Full at or before 5:00 PM America/Chicago on that Friday.
 * A later confirmation stays out of that period. It is not assigned to a future period.
 */
export const COMMISSION_CUTOFF_HOUR = 17;

export type CommissionWeek = {
  weekStart: string;
  weekEnd: string;
};

export type CommissionPaymentTiming = 'in_period' | 'late' | 'unconfirmed' | 'week_not_assigned';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

type CivilClock = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function chicagoClock(instant: Date): CivilClock {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const year = read('year');
  const month = read('month');
  const day = read('day');
  const hour = read('hour');
  const minute = read('minute');
  const second = read('second');
  if ([year, month, day, hour, minute, second].some((part) => !Number.isInteger(part))) {
    throw new Error('Chicago clock is unavailable');
  }
  return { year, month, day, hour, minute, second };
}

function clockUtc(clock: CivilClock): number {
  return Date.UTC(clock.year, clock.month - 1, clock.day, clock.hour, clock.minute, clock.second);
}

/** 5:00 PM America/Chicago on the civil Friday that ends the commission week. */
export function commissionCutoffInstant(weekEnd: string): Date {
  const match = ISO_DATE.exec(weekEnd);
  if (!match) {
    throw new Error('commission week end is not a calendar date');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const wanted = Date.UTC(year, month - 1, day, COMMISSION_CUTOFF_HOUR, 0, 0);
  let utc = wanted;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    utc += wanted - clockUtc(chicagoClock(new Date(utc)));
  }
  const seen = chicagoClock(new Date(utc));
  if (seen.year !== year || seen.month !== month || seen.day !== day || seen.hour !== COMMISSION_CUTOFF_HOUR || seen.minute !== 0 || seen.second !== 0) {
    throw new Error('commission cutoff is not 5:00 PM Central');
  }
  return new Date(utc);
}

/** The show's commission week, or null when the show dates are not one Saturday–Friday week. */
export function commissionWeek(showStart: string | null | undefined, showEnd: string | null | undefined): CommissionWeek | null {
  if (!showStart || !showEnd || !ISO_DATE.test(showStart) || !ISO_DATE.test(showEnd)) {
    return null;
  }
  try {
    const start = reportingWeekContaining(showStart);
    const end = reportingWeekContaining(showEnd);
    if (start.weekStart !== end.weekStart || start.weekEnd !== end.weekEnd) {
      return null;
    }
    return start;
  } catch {
    return null;
  }
}

export function commissionPaymentTiming(input: {
  weekEnd: string | null;
  paidAt: Date | null;
}): CommissionPaymentTiming {
  if (!input.weekEnd) {
    return 'week_not_assigned';
  }
  if (!input.paidAt || Number.isNaN(input.paidAt.getTime())) {
    return 'unconfirmed';
  }
  const cutoff = commissionCutoffInstant(input.weekEnd);
  if (input.paidAt.getTime() <= cutoff.getTime()) {
    return 'in_period';
  }
  return 'late';
}

export function commissionPeriodExplanation(timing: CommissionPaymentTiming): string {
  if (timing === 'late') {
    return 'Marked Paid in Full after Friday 5:00 PM Central. It stays out of this commission period and is not assigned to a later period.';
  }
  if (timing === 'unconfirmed') {
    return 'Not marked Paid in Full with a confirmation time. It is not in this commission period.';
  }
  if (timing === 'week_not_assigned') {
    return 'Week not assigned. It is not placed in a commission period.';
  }
  return '';
}

export function formatChicagoDateTime(iso: string): string {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(instant);
}
