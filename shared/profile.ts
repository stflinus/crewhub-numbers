import { isRole, personRoles, type Role } from './permissions';

/** Columns a schedule, staffing board, or trip may show. Contact fields stay off this list. */
export const SCHEDULE_PERSON_COLUMNS =
  'id, full_name, role, team_id, staff_status, account_status, created_at, updated_at';

export type SchedulePersonRow = {
  id: string;
  full_name: string;
  role: string;
  team_id: string | null;
  staff_status: 'active' | 'inactive';
  account_status: 'not_invited' | 'invited' | 'active' | 'disabled';
  created_at: string;
  updated_at?: string;
};

export type ContactRow = {
  person_id: string;
  email: string | null;
  phone: string | null;
  user_id: string | null;
};

export type ProfileRow = SchedulePersonRow & {
  email?: string | null;
  phone?: string | null;
  user_id?: string | null;
  roles?: readonly string[] | null;
  employee_code?: string | null;
};

export type LoadedPerson = {
  id: string;
  user_id: string | null;
  full_name: string;
  email: string;
  phone: string | null;
  role: Role;
  roles: Role[];
  employee_code: string | null;
  team_id: string | null;
  staff_status: SchedulePersonRow['staff_status'];
  account_status: SchedulePersonRow['account_status'];
  created_at: string;
};

export function personFromProfile(row: ProfileRow): LoadedPerson {
  const role = isRole(row.role) ? row.role : 'rep';
  const listed = (row.roles ?? []).filter(isRole);
  return {
    id: row.id,
    user_id: row.user_id ?? null,
    full_name: row.full_name,
    email: row.email ?? '',
    phone: row.phone ?? null,
    role,
    roles: personRoles({ role, roles: listed.length > 0 ? listed : [role] }),
    employee_code: row.employee_code ?? null,
    team_id: row.team_id,
    staff_status: row.staff_status,
    account_status: row.account_status,
    created_at: row.created_at,
  };
}

export function personFromDirectory(row: SchedulePersonRow, contact?: ContactRow): LoadedPerson {
  return personFromProfile({
    ...row,
    email: contact?.email ?? '',
    phone: contact?.phone ?? null,
    user_id: contact?.user_id ?? null,
    roles: [row.role],
  });
}

export function contactsFromLegacy(
  rows: readonly { id: string; email: string | null; phone: string | null; user_id: string | null }[],
): ContactRow[] {
  return rows.map((row) => ({
    person_id: row.id,
    email: row.email,
    phone: row.phone,
    user_id: row.user_id,
  }));
}

export function mergePeople(rows: readonly SchedulePersonRow[], contacts: readonly ContactRow[] | null): LoadedPerson[] {
  const byId = new Map((contacts ?? []).map((contact) => [contact.person_id, contact]));
  return rows.map((row) => personFromDirectory(row, byId.get(row.id)));
}

export function profileRow(data: unknown): ProfileRow | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') return null;
  return row as ProfileRow;
}
