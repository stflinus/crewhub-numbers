export type DealStatus = 'paid_in_full' | 'canceled';

export type RoadTeamRef = {
  teamId: string;
  teamName: string;
};

export type AssigneeRef = {
  employeeId: string;
  sourceName: string | null;
};

export type DealCorrectionStatus =
  | 'pending_reapproval'
  | 'first_approved'
  | 'team_lead_approved'
  | 'final_approved';

export type DealRow = {
  dealId: string;
  bookingId: string;
  showId: string;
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
  roadTeamList: RoadTeamRef[] | null;
  assignees: AssigneeRef[];
  assigneeIds: string;
  assigneeNames: string | null;
  location: string | null;
  appointmentTime: string | null;
  resortName: string | null;
  callerName: string | null;
  bookingDate: string | null;
  sourceNotes: string | null;
  popNqReason: string | null;
  manifestShowCode: string | null;
  manifestPopNqReason: string | null;
  manifestSalePrice: string | null;
  correctionStatus: DealCorrectionStatus | null;
  correctionChangeReason: string | null;
};

export type DealPayload =
  | { status: 'ready'; rows: DealRow[] }
  | { status: 'invalid' };

const statuses: readonly DealStatus[] = ['paid_in_full', 'canceled'];

function textValue(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  return value;
}

function isStatus(value: string): value is DealStatus {
  return statuses.includes(value as DealStatus);
}

const clientDetailKeys = [
  'location_text',
  'appointment_time',
  'resort_name',
  'caller_name',
  'booking_date',
  'source_notes',
] as const;

const roadTeamKeys = new Set(['team_id', 'team_name']);
const teamIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const supportAssigneeKeys = new Set(['employee_id']);
const adminAssigneeKeys = new Set(['employee_id', 'source_name']);

function interpretRoadTeamList(value: unknown): RoadTeamRef[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const teams: RoadTeamRef[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') {
      return null;
    }
    const team = entry as Record<string, unknown>;
    if (Object.keys(team).some((key) => !roadTeamKeys.has(key))) {
      return null;
    }
    const teamId = textValue(team.team_id)?.trim();
    const teamName = textValue(team.team_name)?.trim();
    if (!teamId || !teamName || !teamIdPattern.test(teamId) || seen.has(teamId)) {
      return null;
    }
    seen.add(teamId);
    teams.push({ teamId, teamName });
  }
  return teams;
}

function sameKeys(value: Record<string, unknown>, allowed: Set<string>): boolean {
  const keys = Object.keys(value);
  return keys.length === allowed.size && keys.every((key) => allowed.has(key));
}

function interpretAssigneeList(value: unknown, view: 'ids' | 'names'): AssigneeRef[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const reps: AssigneeRef[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') {
      return null;
    }
    const rep = entry as Record<string, unknown>;
    if (view === 'ids') {
      if (!sameKeys(rep, supportAssigneeKeys)) {
        return null;
      }
      const employeeId = textValue(rep.employee_id)?.trim();
      if (!employeeId) {
        return null;
      }
      reps.push({ employeeId, sourceName: null });
    } else {
      if (!sameKeys(rep, adminAssigneeKeys)) {
        return null;
      }
      const employeeId = textValue(rep.employee_id);
      const sourceName = textValue(rep.source_name)?.trim();
      if (employeeId === undefined || !sourceName) {
        return null;
      }
      reps.push({ employeeId: employeeId.trim(), sourceName });
    }
  }
  return reps;
}

/**
 * Rep and team-lead rows must not include assignee legal names.
 * Admin rows on every deal must include them.
 * All-deals rows include the stored client booking details.
 * An all-deals row may list no employee ids when its salesman names are unmapped.
 * An empty road team list is a stored empty list.
 * assignee_list is one object per salesman. Support objects are employee ids.
 * Admin objects include the exact manifest name.
 * Any other shape is invalid so the list is not shown.
 */
export function interpretDeals(
  data: unknown,
  view: 'ids' | 'names',
  details: 'basic' | 'full' = 'basic',
): DealPayload {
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
    const showId = textValue(row.show_id)?.trim();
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
      bookingId === undefined ||
      !showId ||
      !teamIdPattern.test(showId) ||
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
      assigneeIds === undefined ||
      (details === 'basic' && assigneeIds === '')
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
    } else if (details === 'full' && row.assignee_names === '') {
      assigneeNames = '';
    } else {
      return { status: 'invalid' };
    }
    let location: string | null = null;
    let appointmentTime: string | null = null;
    let resortName: string | null = null;
    let callerName: string | null = null;
    let bookingDate: string | null = null;
    let sourceNotes: string | null = null;
    let popNqReason: string | null = null;
    let manifestShowCode: string | null = null;
    let manifestPopNqReason: string | null = null;
    let manifestSalePrice: string | null = null;
    let correctionStatus: DealCorrectionStatus | null = null;
    let correctionChangeReason: string | null = null;
    let roadTeamList: RoadTeamRef[] | null;
    let assignees: AssigneeRef[];
    if (details === 'basic') {
      if (
        clientDetailKeys.some((key) => key in row)
        || 'road_team_list' in row
        || 'assignee_list' in row
        || 'pop_nq_reason' in row
        || 'manifest_show_code' in row
      ) {
        return { status: 'invalid' };
      }
      roadTeamList = null;
      assignees = [];
      const storedCorrection = row.correction_status;
      const storedChangeReason = row.correction_change_reason;
      if (
        !(
          storedCorrection === undefined
          || storedCorrection === null
          || storedCorrection === 'pending_reapproval'
          || storedCorrection === 'first_approved'
          || storedCorrection === 'team_lead_approved'
          || storedCorrection === 'final_approved'
        )
        || !(storedChangeReason === undefined || storedChangeReason === null || typeof storedChangeReason === 'string')
      ) {
        return { status: 'invalid' };
      }
      if (storedCorrection === undefined || storedCorrection === null) {
        correctionStatus = null;
        correctionChangeReason = null;
      } else {
        if (typeof storedChangeReason !== 'string' || storedChangeReason.trim() === '') {
          return { status: 'invalid' };
        }
        correctionStatus = storedCorrection;
        correctionChangeReason = storedChangeReason;
      }
    } else {
      const locationText = textValue(row.location_text);
      const appointment = textValue(row.appointment_time);
      const resort = textValue(row.resort_name);
      const caller = textValue(row.caller_name);
      const booked = textValue(row.booking_date);
      const notes = textValue(row.source_notes);
      if (
        locationText === undefined ||
        appointment === undefined ||
        resort === undefined ||
        caller === undefined ||
        booked === undefined ||
        notes === undefined
      ) {
        return { status: 'invalid' };
      }
      location = locationText;
      appointmentTime = appointment;
      resortName = resort;
      callerName = caller;
      bookingDate = booked;
      sourceNotes = notes;
      roadTeamList = interpretRoadTeamList(row.road_team_list);
      const parsedAssignees = interpretAssigneeList(row.assignee_list, view);
      if (roadTeamList === null || parsedAssignees === null) {
        return { status: 'invalid' };
      }
      assignees = parsedAssignees;
      if (view === 'names' && assigneeNames === '' && assignees.length > 0) {
        return { status: 'invalid' };
      }
      const reason = textValue(row.pop_nq_reason);
      const manifestCode = textValue(row.manifest_show_code);
      const manifestReason = textValue(row.manifest_pop_nq_reason);
      const manifestSale = textValue(row.manifest_sale_price)?.trim();
      const storedCorrection = row.correction_status;
      const storedChangeReason = row.correction_change_reason;
      if (
        reason === undefined
        || manifestCode === undefined
        || manifestReason === undefined
        || !manifestSale
        || !/^\d+\.\d{2}$/.test(manifestSale)
        || Number(manifestSale) <= 0
        || !(
          storedCorrection === null
          || storedCorrection === 'pending_reapproval'
          || storedCorrection === 'first_approved'
          || storedCorrection === 'team_lead_approved'
          || storedCorrection === 'final_approved'
        )
        || !(storedChangeReason === null || typeof storedChangeReason === 'string')
      ) {
        return { status: 'invalid' };
      }
      if (storedCorrection !== null && (typeof storedChangeReason !== 'string' || storedChangeReason.trim() === '')) {
        return { status: 'invalid' };
      }
      popNqReason = reason;
      manifestShowCode = manifestCode;
      manifestPopNqReason = manifestReason;
      manifestSalePrice = manifestSale;
      correctionStatus = storedCorrection;
      correctionChangeReason = storedChangeReason === null ? null : storedChangeReason;
    }
    if (seen.has(dealId)) {
      return { status: 'invalid' };
    }
    seen.add(dealId);
    rows.push({
      dealId,
      bookingId,
      showId,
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
      roadTeamList,
      assignees,
      assigneeIds,
      assigneeNames,
      location,
      appointmentTime,
      resortName,
      callerName,
      bookingDate,
      sourceNotes,
      popNqReason,
      manifestShowCode,
      manifestPopNqReason,
      manifestSalePrice,
      correctionStatus,
      correctionChangeReason,
    });
  }
  return { status: 'ready', rows };
}

const statusResultKeys = new Set(['deal_id', 'confirmed_status']);

/** One stored status row. Any other shape, including client or approver fields, is rejected. */
export function interpretDealStatus(
  data: unknown,
  dealId: string,
  expected: DealStatus,
): DealStatus | null {
  if (!Array.isArray(data) || data.length !== 1) {
    return null;
  }
  const entry = data[0];
  if (!entry || typeof entry !== 'object') {
    return null;
  }
  const row = entry as Record<string, unknown>;
  if (Object.keys(row).some((key) => !statusResultKeys.has(key))) {
    return null;
  }
  const storedId = textValue(row.deal_id)?.trim();
  const storedStatus = textValue(row.confirmed_status);
  if (storedId !== dealId || storedStatus === undefined || storedStatus !== expected || !isStatus(storedStatus)) {
    return null;
  }
  return storedStatus;
}

export function dealStatusLabel(status: DealStatus): string {
  switch (status) {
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
