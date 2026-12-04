export type ApprovalEligibility = 'eligible' | 'not_eligible';

export type PotentialCommission = {
  dealId: string;
  bookingId: string;
  showName: string;
  salePrice: string;
  potentialLabel: 'Potential';
  ownShareCents: number | null;
  unavailableReason: string | null;
  explanation: string;
  approvalEligibility: ApprovalEligibility;
  approved: false;
  weekStart: string | null;
  weekEnd: string | null;
};

export type CommissionReview = {
  dealId: string;
  bookingId: string;
  showName: string;
  showCode: string;
  salePrice: string;
  confirmedStatus: 'pending' | 'paid_in_full' | 'canceled';
  deedList: string;
  creditCardPreauthorization: boolean | null;
  checkOvernightedBeforeFriday: boolean | null;
  rescissionCleared: boolean | null;
  availability: 'available' | 'unavailable';
  unavailableReason: string | null;
  explanation: string;
  pacCents: number | null;
  netCents: number | null;
  rateBasisPoints: number | null;
  commissionCents: number | null;
  assigneeIds: string;
  shareCents: number[] | null;
  approvalEligibility: ApprovalEligibility;
  approved: false;
  paidOffCount: number | null;
  mortgagedCount: number | null;
  weekStart: string | null;
  weekEnd: string | null;
};

export type CommissionPayload<T> = { status: 'ready'; rows: T[] } | { status: 'invalid' };

const potentialKeys = new Set([
  'deal_id',
  'booking_id',
  'show_name',
  'sale_price',
  'potential_label',
  'own_share_cents',
  'unavailable_reason',
  'explanation',
  'approval_eligibility',
  'approved',
  'week_start',
  'week_end',
]);

const reviewKeys = new Set([
  'deal_id',
  'booking_id',
  'show_name',
  'show_code',
  'sale_price',
  'confirmed_status',
  'deed_list',
  'credit_card_preauthorization',
  'check_overnighted_before_friday',
  'rescission_cleared',
  'availability',
  'unavailable_reason',
  'explanation',
  'pac_cents',
  'net_cents',
  'rate_basis_points',
  'commission_cents',
  'assignee_ids',
  'share_cents',
  'approval_eligibility',
  'approved',
  'paid_off_count',
  'mortgaged_count',
  'week_start',
  'week_end',
]);

const dealIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function textValue(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  return value;
}

function centsValue(value: unknown): number | null | undefined {
  if (value === null) {
    return null;
  }
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return value;
  }
  if (typeof value === 'string' && /^-?\d+$/.test(value)) {
    const parsed = Number(value);
    if (Number.isSafeInteger(parsed)) {
      return parsed;
    }
  }
  return undefined;
}

function flagValue(value: unknown): boolean | null | undefined {
  if (value === null) {
    return null;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  return undefined;
}

function dateValue(value: unknown): string | null | undefined {
  if (value === null) {
    return null;
  }
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value;
  }
  return undefined;
}

function countValue(value: unknown): number | null | undefined {
  if (value === null) {
    return null;
  }
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
    return value;
  }
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const parsed = Number(value);
    if (Number.isSafeInteger(parsed)) {
      return parsed;
    }
  }
  return undefined;
}

function eligibilityValue(value: unknown): ApprovalEligibility | undefined {
  if (value === 'eligible' || value === 'not_eligible') {
    return value;
  }
  return undefined;
}

function exactKeys(row: Record<string, unknown>, allowed: Set<string>): boolean {
  return Object.keys(row).every((key) => allowed.has(key)) && [...allowed].every((key) => key in row);
}

export function formatCommissionCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const absolute = Math.abs(cents);
  const dollars = Math.floor(absolute / 100);
  const remainder = String(absolute % 100).padStart(2, '0');
  return `${sign}$${String(dollars).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${remainder}`;
}

export function formatCommissionRate(basisPoints: number): string {
  const hundredths = String(Math.abs(basisPoints) % 100).padStart(2, '0');
  return `${basisPoints < 0 ? '-' : ''}${Math.floor(Math.abs(basisPoints) / 100)}.${hundredths}%`;
}

export function interpretPotentialCommission(data: unknown): CommissionPayload<PotentialCommission> {
  if (!Array.isArray(data)) {
    return { status: 'invalid' };
  }
  const rows: PotentialCommission[] = [];
  const seen = new Set<string>();
  for (const entry of data) {
    if (!entry || typeof entry !== 'object') {
      return { status: 'invalid' };
    }
    const row = entry as Record<string, unknown>;
    if (!exactKeys(row, potentialKeys)) {
      return { status: 'invalid' };
    }
    const dealId = textValue(row.deal_id)?.trim();
    const bookingId = textValue(row.booking_id)?.trim();
    const showName = textValue(row.show_name)?.trim();
    const salePrice = textValue(row.sale_price)?.trim();
    const explanation = textValue(row.explanation);
    const ownShareCents = centsValue(row.own_share_cents);
    const unavailableReason = row.unavailable_reason === null ? null : textValue(row.unavailable_reason);
    const approvalEligibility = eligibilityValue(row.approval_eligibility);
    const weekStart = dateValue(row.week_start);
    const weekEnd = dateValue(row.week_end);
    if (
      !dealId ||
      !dealIdPattern.test(dealId) ||
      seen.has(dealId) ||
      !bookingId ||
      !showName ||
      !salePrice ||
      !/^\d+\.\d{2}$/.test(salePrice) ||
      Number(salePrice) <= 0 ||
      row.potential_label !== 'Potential' ||
      ownShareCents === undefined ||
      unavailableReason === undefined ||
      explanation === undefined ||
      !approvalEligibility ||
      row.approved !== false ||
      weekStart === undefined ||
      weekEnd === undefined ||
      (weekStart === null) !== (weekEnd === null)
    ) {
      return { status: 'invalid' };
    }
    seen.add(dealId);
    rows.push({
      dealId,
      bookingId,
      showName,
      salePrice,
      potentialLabel: 'Potential',
      ownShareCents,
      unavailableReason,
      explanation,
      approvalEligibility,
      approved: false,
      weekStart,
      weekEnd,
    });
  }
  return { status: 'ready', rows };
}

export function interpretCommissionReview(data: unknown): CommissionPayload<CommissionReview> {
  if (!Array.isArray(data)) {
    return { status: 'invalid' };
  }
  const rows: CommissionReview[] = [];
  const seen = new Set<string>();
  for (const entry of data) {
    if (!entry || typeof entry !== 'object') {
      return { status: 'invalid' };
    }
    const row = entry as Record<string, unknown>;
    if (!exactKeys(row, reviewKeys)) {
      return { status: 'invalid' };
    }
    const dealId = textValue(row.deal_id)?.trim();
    const bookingId = textValue(row.booking_id)?.trim();
    const showName = textValue(row.show_name)?.trim();
    const showCode = textValue(row.show_code);
    const salePrice = textValue(row.sale_price)?.trim();
    const confirmedStatus = textValue(row.confirmed_status);
    const deedList = textValue(row.deed_list);
    const explanation = textValue(row.explanation);
    const assigneeIds = textValue(row.assignee_ids);
    const card = flagValue(row.credit_card_preauthorization);
    const overnight = flagValue(row.check_overnighted_before_friday);
    const clearance = flagValue(row.rescission_cleared);
    const pacCents = centsValue(row.pac_cents);
    const netCents = centsValue(row.net_cents);
    const rateBasisPoints = centsValue(row.rate_basis_points);
    const commissionCents = centsValue(row.commission_cents);
    const unavailableReason = row.unavailable_reason === null ? null : textValue(row.unavailable_reason);
    const approvalEligibility = eligibilityValue(row.approval_eligibility);
    const paidOffCount = countValue(row.paid_off_count);
    const mortgagedCount = countValue(row.mortgaged_count);
    const weekStart = dateValue(row.week_start);
    const weekEnd = dateValue(row.week_end);
    let shareCents: number[] | null = null;
    if (row.share_cents !== null) {
      if (!Array.isArray(row.share_cents)) {
        return { status: 'invalid' };
      }
      const shares: number[] = [];
      for (const share of row.share_cents) {
        const cents = centsValue(share);
        if (cents === undefined || cents === null) {
          return { status: 'invalid' };
        }
        shares.push(cents);
      }
      shareCents = shares;
    }
    if (
      !dealId ||
      !dealIdPattern.test(dealId) ||
      seen.has(dealId) ||
      !bookingId ||
      !showName ||
      showCode === undefined ||
      !salePrice ||
      !/^\d+\.\d{2}$/.test(salePrice) ||
      Number(salePrice) <= 0 ||
      (confirmedStatus !== 'pending' && confirmedStatus !== 'paid_in_full' && confirmedStatus !== 'canceled') ||
      deedList === undefined ||
      card === undefined ||
      overnight === undefined ||
      clearance === undefined ||
      (row.availability !== 'available' && row.availability !== 'unavailable') ||
      unavailableReason === undefined ||
      explanation === undefined ||
      pacCents === undefined ||
      netCents === undefined ||
      rateBasisPoints === undefined ||
      commissionCents === undefined ||
      assigneeIds === undefined ||
      !approvalEligibility ||
      row.approved !== false ||
      paidOffCount === undefined ||
      mortgagedCount === undefined ||
      (paidOffCount === null) !== (mortgagedCount === null) ||
      weekStart === undefined ||
      weekEnd === undefined ||
      (weekStart === null) !== (weekEnd === null)
    ) {
      return { status: 'invalid' };
    }
    seen.add(dealId);
    rows.push({
      dealId,
      bookingId,
      showName,
      showCode,
      salePrice,
      confirmedStatus,
      deedList,
      creditCardPreauthorization: card,
      checkOvernightedBeforeFriday: overnight,
      rescissionCleared: clearance,
      availability: row.availability,
      unavailableReason,
      explanation,
      pacCents,
      netCents,
      rateBasisPoints,
      commissionCents,
      assigneeIds,
      shareCents,
      approvalEligibility,
      approved: false,
      paidOffCount,
      mortgagedCount,
      weekStart,
      weekEnd,
    });
  }
  return { status: 'ready', rows };
}
