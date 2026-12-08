import { VERIFIED_MANIFEST_SHOWS } from '../supabase/functions/_shared/manifest-source';
import { commissionPaymentTiming, commissionPeriodExplanation } from './commission-cutoff';
import type { ManifestPotential } from './parse-manifest-potential';
import { salePriceCents } from './show-report';
import { formatPotentialWeek } from './potential-weeks';

export type ManifestWrittenDeal = {
  showName: string;
  sheetId: number;
  bookingId: string;
  salesman: string;
  category: 'YES' | 'POP' | 'NQ';
  saleCents: number;
};

export type PayRecordLine = {
  key: string;
  deal: ManifestWrittenDeal;
  quote: ManifestPotential | null;
  canEnterPay: boolean;
  block: 'ambiguous' | null;
};

export type NameWeekTotal = {
  key: string;
  name: string;
  label: string;
  potentialCents: number | null;
  excluded: { bookingId: string; explanation: string }[];
};

type NameWeekBucket = NameWeekTotal & { included: number };

type PreviewShow = {
  tab: string;
  sheetId: number;
  entries: readonly {
    kind: string;
    bookingId?: string;
    showCode?: string;
    salesman?: string;
    salePrice?: string;
  }[];
};

function categoryOf(value: string | undefined): ManifestWrittenDeal['category'] | null {
  const category = value?.trim();
  if (category === 'YES' || category === 'POP' || category === 'NQ') {
    return category;
  }
  return null;
}

function verifiedShow(tab: string, sheetId: number): boolean {
  return VERIFIED_MANIFEST_SHOWS.some((show) => show.title === tab && show.sheetId === sheetId);
}

export function writtenManifestDeals(shows: readonly PreviewShow[]): ManifestWrittenDeal[] {
  const deals: ManifestWrittenDeal[] = [];
  for (const show of shows) {
    const showName = show.tab.trim();
    if (!verifiedShow(showName, show.sheetId)) {
      continue;
    }
    for (const entry of show.entries) {
      if (entry.kind !== 'record') {
        continue;
      }
      const bookingId = entry.bookingId?.trim() ?? '';
      const category = categoryOf(entry.showCode);
      const saleCents = salePriceCents(entry.salePrice ?? '');
      if (bookingId === '' || category === null || saleCents === null) {
        continue;
      }
      deals.push({
        showName,
        sheetId: show.sheetId,
        bookingId,
        salesman: (entry.salesman ?? '').trim(),
        category,
        saleCents,
      });
    }
  }
  deals.sort((left, right) => {
    if (left.showName !== right.showName) {
      return left.showName < right.showName ? -1 : 1;
    }
    if (left.bookingId !== right.bookingId) {
      return left.bookingId < right.bookingId ? -1 : 1;
    }
    return left.sheetId - right.sheetId;
  });
  return deals;
}

export function salePriceText(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

export function buildPayRecords(
  deals: readonly ManifestWrittenDeal[],
  quotes: readonly ManifestPotential[],
  inputsLoaded: boolean,
): PayRecordLine[] {
  const bookingCounts = new Map<string, number>();
  for (const deal of deals) {
    const key = `${deal.sheetId}:${deal.bookingId}`;
    bookingCounts.set(key, (bookingCounts.get(key) ?? 0) + 1);
  }
  return deals.map((deal, index) => {
    const matches = quotes.filter(
      (quote) => quote.sheetId === deal.sheetId && quote.bookingId === deal.bookingId,
    );
    const duplicated = (bookingCounts.get(`${deal.sheetId}:${deal.bookingId}`) ?? 0) > 1;
    const ambiguous = duplicated || matches.length > 1;
    return {
      key: `${deal.sheetId}:${deal.bookingId}:${index}`,
      deal,
      quote: matches.length === 1 ? matches[0] : null,
      canEnterPay: inputsLoaded && !ambiguous,
      block: ambiguous ? 'ambiguous' : null,
    };
  });
}

export type PeriodPayment = {
  sheetId: number;
  bookingId: string;
  status: 'pending' | 'paid_in_full' | 'canceled';
  paidAt: string | null;
};

export function namePotentialTotals(
  lines: readonly PayRecordLine[],
  payments?: readonly PeriodPayment[],
): NameWeekTotal[] {
  const groups = new Map<string, NameWeekBucket>();
  for (const line of lines) {
    const quote = line.quote;
    if (!quote) {
      continue;
    }
    const names = quote.participantNames.length > 0 ? quote.participantNames : [line.deal.salesman];
    const assigned = quote.weekStart !== null && quote.weekEnd !== null;
    names.forEach((name, index) => {
      const label = assigned ? formatPotentialWeek(quote.weekStart ?? '', quote.weekEnd ?? '') : 'Week not assigned';
      const key = `${assigned ? quote.weekStart : 'unassigned'}:${name}`;
      const current = groups.get(key) ?? {
        key,
        name,
        label,
        potentialCents: null,
        excluded: [],
        included: 0,
      };
      const share = quote.shareCents?.[index];
      const payment = payments?.find((item) => item.sheetId === line.deal.sheetId && item.bookingId === line.deal.bookingId);
      const timing =
        payments === undefined
          ? null
          : commissionPaymentTiming({
              weekEnd: assigned ? quote.weekEnd : null,
              paidAt: payment?.status === 'paid_in_full' && payment.paidAt ? new Date(payment.paidAt) : null,
            });
      if (assigned && share !== undefined && timing !== 'late' && timing !== 'unconfirmed' && timing !== 'week_not_assigned') {
        current.potentialCents = (current.potentialCents ?? 0) + share;
        current.included += 1;
      } else {
        current.excluded.push({
          bookingId: line.deal.bookingId,
          explanation: timing && timing !== 'in_period' ? commissionPeriodExplanation(timing) : assigned ? quote.explanation : 'Week not assigned',
        });
      }
      groups.set(key, current);
    });
  }
  return [...groups.values()].map((bucket) => ({
    key: bucket.key,
    name: bucket.name,
    label: bucket.label,
    potentialCents: bucket.included === 0 ? null : bucket.potentialCents,
    excluded: bucket.excluded,
  })).sort((left, right) => {
    if (left.label === 'Week not assigned') {
      return 1;
    }
    if (right.label === 'Week not assigned') {
      return -1;
    }
    if (left.label !== right.label) {
      return left.label < right.label ? -1 : 1;
    }
    return left.name < right.name ? -1 : 1;
  });
}
