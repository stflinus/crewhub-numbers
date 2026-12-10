/**
 * Shared custom date-range filtering for Reports, Bookings, Deals, P&L, and Invoices.
 * Inclusive YYYY-MM-DD bounds. Null start/end means open-ended (all available data).
 * Does not relax four-week report delay or commission cutoff semantics — callers clamp
 * the selectable end to releaseThrough when access is delayed.
 */

import { centralToday } from './bookings.ts';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export type DateRangeFilter = {
  /** Inclusive start day, or null for no lower bound. */
  start: string | null;
  /** Inclusive end day, or null for no upper bound. */
  end: string | null;
};

export const clearedDateRange = (): DateRangeFilter => ({ start: null, end: null });

export function isIsoDay(value: string | null | undefined): value is string {
  return typeof value === 'string' && ISO_DAY.test(value);
}

export function normalizeDateRange(range: DateRangeFilter): DateRangeFilter {
  const start = isIsoDay(range.start) ? range.start : null;
  const end = isIsoDay(range.end) ? range.end : null;
  if (start && end && start > end) return { start: end, end: start };
  return { start, end };
}

export function dateRangeIsActive(range: DateRangeFilter): boolean {
  const normalized = normalizeDateRange(range);
  return normalized.start !== null || normalized.end !== null;
}

export function dateRangeEquals(left: DateRangeFilter, right: DateRangeFilter): boolean {
  const a = normalizeDateRange(left);
  const b = normalizeDateRange(right);
  return a.start === b.start && a.end === b.end;
}

/** Calendar YTD in America/Chicago civil dates. */
export function ytdDateRange(asOf: Date | string = new Date()): DateRangeFilter {
  const day = typeof asOf === 'string' && isIsoDay(asOf) ? asOf : centralToday(asOf instanceof Date ? asOf : new Date());
  return { start: `${day.slice(0, 4)}-01-01`, end: day };
}

export function chicagoTodayIso(now: Date = new Date()): string {
  return centralToday(now);
}

/**
 * When report access is delayed, never let the UI ask for days after releaseThrough.
 * Historical data already released stays selectable.
 */
export function clampDateRangeToRelease(
  range: DateRangeFilter,
  releaseThrough: string | null | undefined,
): DateRangeFilter {
  const normalized = normalizeDateRange(range);
  if (!isIsoDay(releaseThrough)) return normalized;
  return normalizeDateRange({
    start: normalized.start && normalized.start > releaseThrough ? releaseThrough : normalized.start,
    end: normalized.end === null
      ? releaseThrough
      : normalized.end > releaseThrough
        ? releaseThrough
        : normalized.end,
  });
}

/** True when a single civil day falls inside the inclusive range. Missing days fail closed when range is active. */
export function dayInDateRange(day: string | null | undefined, range: DateRangeFilter): boolean {
  const normalized = normalizeDateRange(range);
  if (!dateRangeIsActive(normalized)) return true;
  if (!isIsoDay(day)) return false;
  if (normalized.start && day < normalized.start) return false;
  if (normalized.end && day > normalized.end) return false;
  return true;
}

/**
 * Inclusive overlap of a period (show/event/week) with the filter range.
 * Open period ends are treated as the start day.
 */
export function periodOverlapsDateRange(
  periodStart: string | null | undefined,
  periodEnd: string | null | undefined,
  range: DateRangeFilter,
): boolean {
  const normalized = normalizeDateRange(range);
  if (!dateRangeIsActive(normalized)) return true;
  if (!isIsoDay(periodStart)) return false;
  const end = isIsoDay(periodEnd) ? periodEnd : periodStart;
  const rangeStart = normalized.start ?? '0001-01-01';
  const rangeEnd = normalized.end ?? '9999-12-31';
  return periodStart <= rangeEnd && end >= rangeStart;
}

export function dateRangeLabel(range: DateRangeFilter): string {
  const normalized = normalizeDateRange(range);
  if (!dateRangeIsActive(normalized)) return 'All dates';
  if (normalized.start && normalized.end) {
    const ytd = ytdDateRange(normalized.end);
    if (normalized.start === ytd.start && normalized.end === ytd.end) {
      return `YTD through ${normalized.end}`;
    }
    return `${normalized.start} → ${normalized.end}`;
  }
  if (normalized.start) return `From ${normalized.start}`;
  return `Through ${normalized.end}`;
}

/** Instant/timestamptz → Chicago civil date when possible; otherwise first 10 chars if ISO day. */
export function civilDateFromInstant(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || value === '') return null;
  if (ISO_DAY.test(value)) return value;
  const prefix = value.slice(0, 10);
  if (ISO_DAY.test(prefix) && (value.length === 10 || value[10] === 'T' || value[10] === ' ')) {
    // Prefer explicit calendar prefix for date-only and timestamptz strings.
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Chicago',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(new Date(value));
      const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
      const day = `${part('year')}-${part('month')}-${part('day')}`;
      return ISO_DAY.test(day) ? day : prefix;
    } catch {
      return ISO_DAY.test(prefix) ? prefix : null;
    }
  }
  return null;
}
