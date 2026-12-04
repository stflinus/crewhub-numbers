export type ManifestPotential = {
  manifestId: string;
  spreadsheetId: string;
  sheetId: number;
  bookingId: string;
  showName: string;
  showCode: 'YES' | 'POP' | 'NQ';
  salePrice: string;
  salesmanText: string;
  participantNames: string[];
  shareCents: number[] | null;
  linkedEmployeeIds: string[];
  paidOffCount: number;
  mortgagedCount: number;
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
  weekStart: string | null;
  weekEnd: string | null;
  approvalEligibility: 'eligible' | 'not_eligible';
  approved: false;
};

const keys = [
  'manifest_id',
  'spreadsheet_id',
  'sheet_id',
  'booking_id',
  'show_name',
  'show_code',
  'sale_price',
  'salesman_text',
  'participant_names',
  'share_cents',
  'linked_employee_ids',
  'paid_off_count',
  'mortgaged_count',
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
  'week_start',
  'week_end',
  'approval_eligibility',
  'approved',
] as const;

function textValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function integerValue(value: unknown): number | undefined {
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

function centsValue(value: unknown): number | null | undefined {
  if (value === null) {
    return null;
  }
  return integerValue(value);
}

function flagValue(value: unknown): boolean | null | undefined {
  if (value === null || typeof value === 'boolean') {
    return value;
  }
  return undefined;
}

function textList(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    return undefined;
  }
  return value;
}

export function interpretManifestPotential(
  data: unknown,
): { status: 'ready'; rows: ManifestPotential[] } | { status: 'invalid' } {
  if (!Array.isArray(data)) {
    return { status: 'invalid' };
  }
  const rows: ManifestPotential[] = [];
  const seen = new Set<string>();
  for (const entry of data) {
    if (!entry || typeof entry !== 'object') {
      return { status: 'invalid' };
    }
    const row = entry as Record<string, unknown>;
    if (Object.keys(row).some((key) => !keys.includes(key as (typeof keys)[number])) || keys.some((key) => !(key in row))) {
      return { status: 'invalid' };
    }
    const manifestId = textValue(row.manifest_id)?.trim();
    const spreadsheetId = textValue(row.spreadsheet_id)?.trim();
    const sheetId = integerValue(row.sheet_id);
    const bookingId = textValue(row.booking_id)?.trim();
    const showName = textValue(row.show_name)?.trim();
    const showCode = textValue(row.show_code);
    const salePrice = textValue(row.sale_price)?.trim();
    const salesmanText = textValue(row.salesman_text);
    const participantNames = textList(row.participant_names);
    const linkedEmployeeIds = textList(row.linked_employee_ids);
    const explanation = textValue(row.explanation);
    const paidOffCount = integerValue(row.paid_off_count);
    const mortgagedCount = integerValue(row.mortgaged_count);
    const card = flagValue(row.credit_card_preauthorization);
    const overnight = flagValue(row.check_overnighted_before_friday);
    const clearance = flagValue(row.rescission_cleared);
    const pacCents = centsValue(row.pac_cents);
    const netCents = centsValue(row.net_cents);
    const rateBasisPoints = centsValue(row.rate_basis_points);
    const commissionCents = centsValue(row.commission_cents);
    const unavailableReason = row.unavailable_reason === null ? null : textValue(row.unavailable_reason);
    const weekStart = row.week_start === null ? null : textValue(row.week_start);
    const weekEnd = row.week_end === null ? null : textValue(row.week_end);
    let shareCents: number[] | null = null;
    if (row.share_cents !== null) {
      if (!Array.isArray(row.share_cents)) {
        return { status: 'invalid' };
      }
      const shares: number[] = [];
      for (const share of row.share_cents) {
        const cents = integerValue(share);
        if (cents === undefined) {
          return { status: 'invalid' };
        }
        shares.push(cents);
      }
      shareCents = shares;
    }
    if (
      !manifestId ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(manifestId) ||
      seen.has(manifestId) ||
      !spreadsheetId ||
      sheetId === undefined ||
      sheetId <= 0 ||
      !bookingId ||
      !showName ||
      (showCode !== 'YES' && showCode !== 'POP' && showCode !== 'NQ') ||
      !salePrice ||
      !/^\d+\.\d{2}$/.test(salePrice) ||
      salesmanText === undefined ||
      !participantNames ||
      !linkedEmployeeIds ||
      participantNames.length !== linkedEmployeeIds.length ||
      (shareCents !== null && shareCents.length !== participantNames.length) ||
      paidOffCount === undefined ||
      paidOffCount < 0 ||
      mortgagedCount === undefined ||
      mortgagedCount < 0 ||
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
      weekStart === undefined ||
      weekEnd === undefined ||
      (weekStart === null) !== (weekEnd === null) ||
      (row.approval_eligibility !== 'eligible' && row.approval_eligibility !== 'not_eligible') ||
      row.approved !== false
    ) {
      return { status: 'invalid' };
    }
    seen.add(manifestId);
    rows.push({
      manifestId,
      spreadsheetId,
      sheetId,
      bookingId,
      showName,
      showCode,
      salePrice,
      salesmanText,
      participantNames,
      shareCents,
      linkedEmployeeIds,
      paidOffCount,
      mortgagedCount,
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
      weekStart,
      weekEnd,
      approvalEligibility: row.approval_eligibility,
      approved: false,
    });
  }
  return { status: 'ready', rows };
}
