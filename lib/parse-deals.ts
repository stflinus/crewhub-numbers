export type DealStatus = 'pending' | 'paid_in_full' | 'canceled';

export type DealRow = {
  dealId: string;
  bookingId: string;
  showName: string;
  showCode: string;
  clientGivenName: string;
  clientFamilyName: string;
  clientEmail: string;
  clientCell: string;
  salePrice: string;
  confirmedStatus: DealStatus;
  appointmentConfCxl: string;
  callCenterTeam: string;
  roadTeams: string;
  assigneeIds: string;
  assigneeNames: string | null;
};

export type DealPayload =
  | { status: 'ready'; rows: DealRow[] }
  | { status: 'invalid' };

const statuses: readonly DealStatus[] = ['pending', 'paid_in_full', 'canceled'];

function textValue(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  return value;
}

function isStatus(value: string): value is DealStatus {
  return statuses.includes(value as DealStatus);
}

/**
 * Rep and team-lead rows must not include assignee legal names.
 * Admin rows must include them.
 * Any other shape is invalid so the list is not shown.
 */
export function interpretDeals(data: unknown, view: 'ids' | 'names'): DealPayload {
  if (!Array.isArray(data)) {
    return { status: 'invalid' };
  }
  const rows: DealRow[] = [];
  const seen = new Set<string>();
  for (const entry of data) {
    if (!entry || typeof entry !== 'object') {
      return { status: 'invalid' };
    }
    const row = entry as Record<string, unknown>;
    const dealId = textValue(row.deal_id)?.trim();
    const bookingId = textValue(row.booking_id)?.trim();
    const showName = textValue(row.show_name)?.trim();
    const showCode = textValue(row.show_code);
    const clientGivenName = textValue(row.client_given_name);
    const clientFamilyName = textValue(row.client_family_name);
    const clientEmail = textValue(row.client_email);
    const clientCell = textValue(row.client_cell);
    const salePrice = textValue(row.sale_price)?.trim();
    const confirmedStatus = textValue(row.confirmed_status);
    const appointmentConfCxl = textValue(row.appointment_conf_cxl);
    const callCenterTeam = textValue(row.call_center_team);
    const roadTeams = textValue(row.road_teams);
    const assigneeIds = textValue(row.assignee_ids)?.trim();
    if (
      !dealId ||
      !bookingId ||
      !showName ||
      showCode === undefined ||
      clientGivenName === undefined ||
      clientFamilyName === undefined ||
      clientEmail === undefined ||
      clientCell === undefined ||
      !salePrice ||
      !/^\d+\.\d{2}$/.test(salePrice) ||
      Number(salePrice) <= 0 ||
      confirmedStatus === undefined ||
      !isStatus(confirmedStatus) ||
      appointmentConfCxl === undefined ||
      callCenterTeam === undefined ||
      roadTeams === undefined ||
      !assigneeIds
    ) {
      return { status: 'invalid' };
    }
    let assigneeNames: string | null;
    if (view === 'ids') {
      if (row.assignee_names !== null) {
        return { status: 'invalid' };
      }
      assigneeNames = null;
    } else if (typeof row.assignee_names === 'string' && row.assignee_names.trim() !== '') {
      assigneeNames = row.assignee_names.trim();
    } else {
      return { status: 'invalid' };
    }
    if (seen.has(dealId)) {
      return { status: 'invalid' };
    }
    seen.add(dealId);
    rows.push({
      dealId,
      bookingId,
      showName,
      showCode,
      clientGivenName,
      clientFamilyName,
      clientEmail,
      clientCell,
      salePrice,
      confirmedStatus,
      appointmentConfCxl,
      callCenterTeam,
      roadTeams,
      assigneeIds,
      assigneeNames,
    });
  }
  return { status: 'ready', rows };
}

export function dealStatusLabel(status: DealStatus): string {
  switch (status) {
    case 'pending':
      return 'Pending';
    case 'paid_in_full':
      return 'Paid in Full';
    case 'canceled':
      return 'Canceled';
    default: {
      const unreachable: never = status;
      return unreachable;
    }
  }
}
