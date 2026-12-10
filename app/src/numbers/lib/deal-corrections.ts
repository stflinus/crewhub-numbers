/** Equal sale-credit splits for one to four representatives. Leftover cents go first. */

export type TourShowCode = 'YES' | 'POP' | 'NQ';

export type DealCorrectionApproval =
  | 'pending_reapproval'
  | 'first_approved'
  | 'team_lead_approved'
  | 'final_approved';

export const DEAL_CORRECTION_APPROVALS: readonly DealCorrectionApproval[] = [
  'pending_reapproval',
  'first_approved',
  'team_lead_approved',
  'final_approved',
];

export function isDealCorrectionApproval(value: unknown): value is DealCorrectionApproval {
  return typeof value === 'string' && (DEAL_CORRECTION_APPROVALS as readonly string[]).includes(value);
}

export type DealCorrectionRep = {
  employeeId: string;
  label: string;
};

export type DealCorrectionDraft = {
  bookingId: string;
  showCode: TourShowCode;
  popNqReason: string;
  salePrice: string;
  representativeIds: string[];
  changeReason: string;
};

export const MAX_BOOKING_ID_LENGTH = 200;

/** Trims a typed booking / client ID. Blank is allowed until corrected. */
export function normalizeBookingIdInput(value: string): string {
  return value.trim();
}

export const TOUR_SHOW_CODES: readonly TourShowCode[] = ['YES', 'POP', 'NQ'];

export function isTourShowCode(value: string): value is TourShowCode {
  return (TOUR_SHOW_CODES as readonly string[]).includes(value);
}

/** Parses a typed dollar amount into cents. Rejects zero and more than two decimals. */
export function salePriceInputCents(value: string): number | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim().replace(/[$,]/g, ''));
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
  return cents > 0 ? cents : null;
}

export function formatSalePriceCents(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

export function formatUsdCents(cents: number): string {
  const dollars = Math.floor(cents / 100);
  const grouped = String(dollars).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `$${grouped}.${String(cents % 100).padStart(2, '0')}`;
}

/**
 * Splits sale cents equally across 1–4 reps. Remainders of one cent go to earlier
 * positions so the shares always sum to the sale.
 */
export function equalSaleShares(saleCents: number, repCount: number): number[] {
  if (!Number.isInteger(saleCents) || saleCents <= 0 || !Number.isInteger(repCount) || repCount < 1 || repCount > 4) {
    throw new Error('Sale splits need a positive sale and one to four representatives.');
  }
  const base = Math.floor(saleCents / repCount);
  const leftover = saleCents - base * repCount;
  return Array.from({ length: repCount }, (_, index) => base + (index < leftover ? 1 : 0));
}

export function splitPercentLabel(repCount: number): string {
  if (repCount === 1) return '100%';
  if (repCount === 2) return '50%';
  if (repCount === 3) return '33⅓%';
  if (repCount === 4) return '25%';
  throw new Error('Sale splits allow one to four representatives.');
}

export function normalizeRepresentativeIds(ids: readonly string[]): string[] | null {
  const cleaned = ids.map((id) => id.trim()).filter((id) => id !== '');
  if (cleaned.length < 1 || cleaned.length > 4) return null;
  if (new Set(cleaned).size !== cleaned.length) return null;
  return cleaned;
}

export function validateDealCorrectionDraft(draft: DealCorrectionDraft): string | null {
  if (normalizeBookingIdInput(draft.bookingId).length > MAX_BOOKING_ID_LENGTH) {
    return 'The booking ID is too long.';
  }
  if (!isTourShowCode(draft.showCode)) return 'Choose YES, POP, or NQ.';
  if (draft.popNqReason.length > 500) return 'The associated reason is too long.';
  if (salePriceInputCents(draft.salePrice) === null) return 'Enter a sale price greater than zero.';
  if (normalizeRepresentativeIds(draft.representativeIds) === null) {
    return 'Assign one to four different sales representatives.';
  }
  if (draft.changeReason.trim() === '') return 'Enter the reason for this change.';
  if (draft.changeReason.trim().length > 500) return 'The change reason is too long.';
  return null;
}

export function correctionApprovalLabel(status: DealCorrectionApproval | null): string {
  if (status === 'final_approved') return 'Final approved';
  if (status === 'team_lead_approved') return 'Team lead approved. Waiting for Mike’s final approval.';
  if (status === 'first_approved') return 'First approved. Waiting for team lead review.';
  if (status === 'pending_reapproval') return 'Saved. Waiting for approval.';
  return 'No office correction';
}
