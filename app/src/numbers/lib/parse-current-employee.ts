import { isRole, type Role } from '../../lib/permissions';

export type EmployeeRole = Role;

export type CurrentEmployee = {
  id: string;
  employeeId: string;
  givenName: string;
  familyName: string;
  roles: EmployeeRole[];
};

export type CurrentEmployeePayload =
  | { status: 'missing' }
  | { status: 'ready'; employee: CurrentEmployee }
  | { status: 'invalid' };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isEmployeeRole(value: unknown): value is EmployeeRole {
  return typeof value === 'string' && isRole(value);
}

/** A missing stored name stays blank. A non-text value is malformed. */
function storedName(value: unknown): string | null {
  if (value == null) {
    return '';
  }
  if (typeof value !== 'string') {
    return null;
  }
  return value.trim();
}

function parseRow(value: unknown): CurrentEmployee | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const row = value as Record<string, unknown>;
  if (typeof row.id !== 'string' || !uuidPattern.test(row.id)) {
    return null;
  }
  if (typeof row.employee_id !== 'string' || row.employee_id.trim() === '') {
    return null;
  }
  const givenName = storedName(row.given_name);
  const familyName = storedName(row.family_name);
  if (givenName === null || familyName === null) {
    return null;
  }
  if (!Array.isArray(row.roles)) {
    return null;
  }
  const roles: EmployeeRole[] = [];
  for (const role of row.roles) {
    if (!isEmployeeRole(role)) {
      return null;
    }
    if (!roles.includes(role)) {
      roles.push(role);
    }
  }
  return {
    id: row.id,
    employeeId: row.employee_id,
    givenName,
    familyName,
    roles,
  };
}

/**
 * An empty result is a missing profile.
 * A stored code with no legal name is still a profile. The name stays blank.
 * A malformed payload is invalid, so the caller stays signed in and can retry.
 */
export function interpretCurrentEmployeePayload(data: unknown): CurrentEmployeePayload {
  if (data === null || (Array.isArray(data) && data.length === 0)) {
    return { status: 'missing' };
  }
  if (Array.isArray(data) && data.length !== 1) {
    return { status: 'invalid' };
  }
  const employee = parseRow(Array.isArray(data) ? data[0] : data);
  if (!employee) {
    return { status: 'invalid' };
  }
  return { status: 'ready', employee };
}
