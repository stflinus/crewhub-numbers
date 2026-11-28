export type DirectoryRow = {
  employeeId: string;
  givenName: string | null;
  familyName: string | null;
};

export type DirectoryPayload =
  | { status: 'ready'; rows: DirectoryRow[] }
  | { status: 'invalid' };

function nameValue(value: unknown): string | null | undefined {
  if (value == null) {
    return null;
  }
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  return trimmed;
}

/**
 * Rep results must not include a legal name.
 * Admin results must include both names.
 * Any other shape is invalid so the list is not shown.
 */
export function interpretEmployeeDirectory(
  data: unknown,
  view: 'ids' | 'names',
): DirectoryPayload {
  if (!Array.isArray(data)) {
    return { status: 'invalid' };
  }
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  for (const entry of data) {
    if (!entry || typeof entry !== 'object') {
      return { status: 'invalid' };
    }
    const row = entry as Record<string, unknown>;
    if (typeof row.employee_id !== 'string' || row.employee_id.trim() === '') {
      return { status: 'invalid' };
    }
    const givenName = nameValue(row.given_name);
    const familyName = nameValue(row.family_name);
    if (givenName === undefined || familyName === undefined) {
      return { status: 'invalid' };
    }
    if (view === 'ids' && (givenName !== null || familyName !== null)) {
      return { status: 'invalid' };
    }
    if (view === 'names' && (givenName === null || familyName === null)) {
      return { status: 'invalid' };
    }
    if (seen.has(row.employee_id)) {
      return { status: 'invalid' };
    }
    seen.add(row.employee_id);
    rows.push({
      employeeId: row.employee_id,
      givenName,
      familyName,
    });
  }
  return { status: 'ready', rows };
}
