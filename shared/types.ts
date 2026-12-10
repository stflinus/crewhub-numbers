import { personRoles } from './permissions';
import type { Role } from './permissions';

export type { Role };
export { OPERATIONS_ROLES } from './permissions';
export type StaffStatus = 'active' | 'inactive';
export type AccountStatus = 'not_invited' | 'invited' | 'active' | 'disabled';
export type ItemStatus = 'missing' | 'in_progress' | 'complete' | 'not_required';
export type HotelStatus = 'none' | 'selected' | 'booked' | 'not_required';
export type TimeOffStatus = 'pending' | 'approved' | 'denied' | 'cancelled';
export const TIME_OFF_LABEL: Record<TimeOffStatus, string> = {
  pending: 'Pending',
  approved: 'Approved',
  denied: 'Denied',
  cancelled: 'Canceled',
};

export const ROLE_LABEL: Record<Role, string> = {
  admin: 'CEO / Administrator',
  travel_manager: 'Travel Manager',
  team_lead: 'Team Lead',
  rep: 'Rep',
  call_center: 'Call Center',
  support: 'Support',
  final_approver: 'Final Approver',
};

export function formatRoles(person: { role?: Role; roles?: readonly Role[] } | null | undefined): string {
  return personRoles(person).map((role) => ROLE_LABEL[role]).join(', ');
}
export const ROLES = Object.keys(ROLE_LABEL) as Role[];

export const ACCOUNT_LABEL: Record<AccountStatus, string> = {
  not_invited: 'Not invited',
  invited: 'Waiting for setup',
  active: 'Active',
  disabled: 'Disabled',
};

export const ITEM_LABEL: Record<ItemStatus, string> = {
  missing: 'Missing',
  in_progress: 'In progress',
  complete: 'Complete',
  not_required: 'Not required',
};

export const HOTEL_LABEL: Record<HotelStatus, string> = {
  none: 'Missing',
  selected: 'Selected — not confirmed',
  booked: 'Booked',
  not_required: 'Not required',
};

export interface Team {
  id: string;
  name: string;
  color: string;
  lead_id: string | null;
  target_size: number | null;
  is_active: boolean;
}

export interface Person {
  id: string;
  user_id: string | null;
  full_name: string;
  email: string;
  phone: string | null;
  role: Role;
  roles: Role[];
  employee_code: string | null;
  team_id: string | null;
  staff_status: StaffStatus;
  account_status: AccountStatus;
  created_at: string;
}

export interface TempAssignment {
  id: string;
  person_id: string;
  team_id: string;
  start_date: string;
  end_date: string;
  note: string | null;
}

export interface Trip {
  id: string;
  team_id: string | null;
  city: string;
  state: string | null;
  start_date: string;
  end_date: string;
  venue_name: string | null;
  venue_address: string | null;
  venue_status: ItemStatus;
  hotel_name: string | null;
  hotel_address: string | null;
  hotel_phone: string | null;
  hotel_confirmation: string | null;
  hotel_status: HotelStatus;
  beo_status: ItemStatus;
  cc_auth_status: ItemStatus;
  flights_required: boolean;
  notes: string | null;
  updated_at: string;
  updated_by: string | null;
}

export interface TripMember {
  trip_id: string;
  person_id: string;
}

export interface Flight {
  id: string;
  trip_id: string;
  person_id: string | null;
  direction: 'outbound' | 'return' | 'other';
  airline: string | null;
  flight_number: string | null;
  depart_airport: string | null;
  arrive_airport: string | null;
  depart_at: string | null;
  arrive_at: string | null;
  confirmation: string | null;
  status: 'needed' | 'booked' | 'changed' | 'cancelled';
}

export const FLIGHT_STATUS_LABEL: Record<Flight['status'], string> = {
  needed: 'Needed',
  booked: 'Booked',
  changed: 'Changed',
  cancelled: 'Canceled',
};

export const FLIGHT_DIRECTION_LABEL: Record<Flight['direction'], string> = {
  outbound: 'Outbound',
  return: 'Return',
  other: 'Other',
};

export interface TripDocument {
  id: string;
  trip_id: string;
  storage_path: string;
  file_name: string;
  doc_type: 'beo' | 'cc_auth' | 'hotel' | 'contract' | 'other';
  uploaded_at: string;
}

export type EventType = 'event' | 'meeting' | 'training' | 'deadline' | 'team_day';
export const EVENT_TYPE_LABEL: Record<EventType, string> = {
  event: 'Event',
  meeting: 'Meeting',
  training: 'Training',
  deadline: 'Deadline',
  team_day: 'Team Day',
};

export interface CalEvent {
  id: string;
  title: string;
  event_type: EventType;
  starts_at: string;
  ends_at: string | null;
  all_day: boolean;
  team_id: string | null;
  location: string | null;
  description: string | null;
  reminder_minutes: number | null;
  cancelled: boolean;
}

export interface TimeOff {
  id: string;
  person_id: string;
  start_date: string;
  end_date: string;
  status: TimeOffStatus;
  decided_by: string | null;
  decided_at: string | null;
  created_at: string;
}

export interface PayDocument {
  id: string;
  kind: 'paystub' | 'deals_paid';
  person_id: string | null;
  team_id: string | null;
  pay_period: string | null;
  title: string | null;
  file_name: string;
  storage_path: string;
  uploaded_at: string;
}

export interface AppNotification {
  id: string;
  title: string;
  body: string | null;
  link: string | null;
  read_at: string | null;
  created_at: string;
}

export interface ActivityRow {
  id: number;
  actor_id: string | null;
  actor_name: string | null;
  event: string;
  module: string;
  description: string | null;
  outcome: string;
  created_at: string;
}

export interface ErrorRow {
  id: string;
  code: string;
  area: string;
  message: string;
  details: unknown;
  person_id: string | null;
  user_agent: string | null;
  url: string | null;
  status: 'open' | 'resolved';
  created_at: string;
  resolved_at: string | null;
  occurrence_count?: number;
}

// ---------------------------------------------------------------------------
// Help Desk (formerly the separate Employee Help Desk site)
// ---------------------------------------------------------------------------
export type TicketStatus = 'open' | 'in_progress' | 'closed';
export type TicketPriority = 'low' | 'normal' | 'urgent';

export const TICKET_STATUS_LABEL: Record<TicketStatus, string> = { open: 'Open', in_progress: 'In Progress', closed: 'Closed' };
export const TICKET_PRIORITY_LABEL: Record<TicketPriority, string> = { low: 'Low', normal: 'Normal', urgent: 'Urgent' };

/** Same categories as the old help desk. Must match the check in the database. */
export const TICKET_CATEGORIES: { name: string; hint: string }[] = [
  { name: 'IT / Computer', hint: 'Computers, email, logins, printers, phones' },
  { name: 'Pay / Payroll', hint: 'Paycheck, hours, direct deposit, taxes' },
  { name: 'Complaint', hint: 'Workplace concerns or complaints' },
  { name: 'HR / Benefits', hint: 'Time off, benefits, paperwork' },
  { name: 'Facilities', hint: 'Building, equipment, supplies' },
  { name: 'Other', hint: 'Anything else' },
];

export interface Ticket {
  id: string;
  number: number;
  person_id: string;
  category: string;
  priority: TicketPriority;
  subject: string;
  description: string;
  department: string | null;
  status: TicketStatus;
  assigned_to: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TicketMessage {
  id: string;
  ticket_id: string;
  author_id: string | null;
  body: string;
  internal: boolean;
  is_system: boolean;
  created_at: string;
}
