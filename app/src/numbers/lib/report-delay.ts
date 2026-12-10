import { reportingWeekContaining } from './expense-week.ts';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function utcDate(isoDate: string): Date {
  const match = ISO_DATE.exec(isoDate);
  if (!match) {
    throw new Error('reporting day is not a calendar date');
  }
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

/**
 * Latest Friday of a completed Saturday–Friday reporting week that is at least
 * four weeks old. A week is released when its Friday is on or before this date.
 * This matches report_release_friday in the database.
 */
export function reportReleaseFriday(asOf: string): string {
  const cutoff = utcDate(asOf);
  cutoff.setUTCDate(cutoff.getUTCDate() - 28);
  const back = (cutoff.getUTCDay() + 2) % 7;
  cutoff.setUTCDate(cutoff.getUTCDate() - back);
  const friday = isoUtc(cutoff);
  if (reportingWeekContaining(friday).weekEnd !== friday) {
    throw new Error('report release is not a Friday');
  }
  return friday;
}

export function reportWeekReleased(showStart: string, showEnd: string, asOf: string): boolean {
  const start = reportingWeekContaining(showStart);
  const end = reportingWeekContaining(showEnd);
  if (start.weekStart !== end.weekStart || start.weekEnd !== end.weekEnd) {
    return false;
  }
  return start.weekEnd <= reportReleaseFriday(asOf);
}
