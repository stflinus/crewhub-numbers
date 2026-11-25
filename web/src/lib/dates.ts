import { addDays, format, isSameDay, isSameMonth, isSameYear, parseISO } from 'date-fns';

/** Date-only strings ("2026-11-23") are always treated as local calendar days. */
export const d = (s: string) => parseISO(s);
export const iso = (date: Date) => format(date, 'yyyy-MM-dd');
export const todayIso = () => iso(new Date());

/** "Nov 23, 2026" for one day, "Nov 23–24, 2026", "Nov 30 – Dec 1, 2026", or full dates across years. */
export function formatRange(start: string, end: string): string {
  const a = d(start);
  const b = d(end);
  if (isSameDay(a, b)) return format(a, 'MMM d, yyyy');
  if (isSameMonth(a, b)) return `${format(a, 'MMM d')}–${format(b, 'd, yyyy')}`;
  if (isSameYear(a, b)) return `${format(a, 'MMM d')} – ${format(b, 'MMM d, yyyy')}`;
  return `${format(a, 'MMM d, yyyy')} – ${format(b, 'MMM d, yyyy')}`;
}

export const formatDate = (s: string) => format(d(s), 'MMM d, yyyy');
export const formatDateTime = (s: string) => format(new Date(s), 'MMM d, yyyy, h:mm a');
export const formatTime = (s: string) => format(new Date(s), 'h:mm a');

/** Inclusive overlap of two date-only ranges. */
export function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string) {
  return aStart <= bEnd && bStart <= aEnd;
}

export const covers = (start: string, end: string, day: string) => start <= day && day <= end;

export function daysBetween(start: string, end: string): string[] {
  const out: string[] = [];
  for (let x = d(start); iso(x) <= end; x = addDays(x, 1)) out.push(iso(x));
  return out;
}

/** Value for <input type="datetime-local"> from an ISO timestamp. */
export const toLocalInput = (s: string | null) => (s ? format(new Date(s), "yyyy-MM-dd'T'HH:mm") : '');
export const fromLocalInput = (s: string) => (s ? new Date(s).toISOString() : null);
