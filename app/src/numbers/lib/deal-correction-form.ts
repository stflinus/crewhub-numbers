/** Draft helpers shared by the web and native office-correction editors. */

import {
  equalSaleShares,
  formatSalePriceCents,
  isTourShowCode,
  normalizeBookingIdInput,
  normalizeRepresentativeIds,
  salePriceInputCents,
  type DealCorrectionDraft,
  type TourShowCode,
} from './deal-corrections';
import type { DealRow } from './parse-deals';
import type { DirectoryRow } from './parse-employee-directory';

export const MAX_CORRECTION_REPS = 4;

/** Starting draft from the stored deal. The change reason always starts blank. */
export function draftFromDeal(deal: DealRow): DealCorrectionDraft {
  const ids: string[] = [];
  for (const rep of deal.assignees) {
    if (rep.employeeId !== '' && !ids.includes(rep.employeeId)) ids.push(rep.employeeId);
  }
  const showCode: TourShowCode = isTourShowCode(deal.showCode) ? deal.showCode : 'YES';
  const cents = salePriceInputCents(deal.salePrice);
  return {
    bookingId: deal.bookingId,
    showCode,
    popNqReason: deal.popNqReason ?? '',
    salePrice: cents === null ? deal.salePrice : formatSalePriceCents(cents),
    representativeIds: ids,
    changeReason: '',
  };
}

/** Stored reasons only, plus a blank choice and the current value when it is not stored. */
export function reasonChoices(stored: readonly string[], current: string): string[] {
  const choices = ['', ...stored];
  const value = current.trim();
  if (value !== '' && !choices.includes(value)) choices.push(value);
  return choices;
}

/** Blur formatting. Leaves unparseable text alone so validation can name the problem. */
export function formatSalePriceInput(value: string): string {
  const cents = salePriceInputCents(value);
  return cents === null ? value : formatSalePriceCents(cents);
}

export function directoryLabel(row: DirectoryRow, view: 'ids' | 'names'): string {
  const name = [row.givenName, row.familyName].filter((part): part is string => !!part).join(' ');
  return view === 'names' && name !== '' ? `${row.employeeId} ${name}` : row.employeeId;
}

export function repLabel(employeeId: string, directory: readonly DirectoryRow[], view: 'ids' | 'names'): string {
  const row = directory.find((entry) => entry.employeeId === employeeId);
  return row ? directoryLabel(row, view) : employeeId;
}

/** True when booking ID, classification, reason, sale, or reps differ from the stored deal. */
export function draftDiffersFromDeal(draft: DealCorrectionDraft, deal: DealRow): boolean {
  const base = draftFromDeal(deal);
  const draftCents = salePriceInputCents(draft.salePrice);
  const baseCents = salePriceInputCents(base.salePrice);
  const draftReps = normalizeRepresentativeIds(draft.representativeIds);
  return (
    normalizeBookingIdInput(draft.bookingId) !== normalizeBookingIdInput(base.bookingId)
    || draft.showCode !== base.showCode
    || draft.popNqReason.trim() !== base.popNqReason.trim()
    || draftCents !== baseCents
    || draftReps === null
    || draftReps.length !== base.representativeIds.length
    || draftReps.some((id, index) => id !== base.representativeIds[index])
  );
}

export type RepCredit = { employeeId: string; shareCents: number };

/** Equal credit for each rep in the draft. Empty while the sale or rep list is not usable. */
export function draftRepCredits(draft: DealCorrectionDraft): RepCredit[] {
  const cents = salePriceInputCents(draft.salePrice);
  const ids = draft.representativeIds.filter((id) => id.trim() !== '');
  if (cents === null || ids.length < 1 || ids.length > MAX_CORRECTION_REPS) return [];
  const shares = equalSaleShares(cents, ids.length);
  return ids.map((employeeId, index) => ({ employeeId, shareCents: shares[index] ?? 0 }));
}

export function addRep(ids: readonly string[], employeeId: string): string[] {
  if (ids.includes(employeeId) || ids.length >= MAX_CORRECTION_REPS) return ids.slice();
  return [...ids, employeeId];
}

export function removeRep(ids: readonly string[], employeeId: string): string[] {
  return ids.filter((id) => id !== employeeId);
}

/** Replaces one rep in place. Ignored when the replacement is already assigned. */
export function replaceRep(ids: readonly string[], from: string, to: string): string[] {
  if (from !== to && ids.includes(to)) return ids.slice();
  return ids.map((id) => (id === from ? to : id));
}
