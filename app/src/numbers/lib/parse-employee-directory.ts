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
 * Admin results include a legal name only when both names are stored.
 * A code with no stored name stays an id. One name without the other is invalid.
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
    if (view === 'names' && (givenName === null) !== (familyName === null)) {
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

/** Local filter. Reps match employee IDs only. Admins also match legal names. */
export function filterDirectoryRows(
  rows: readonly DirectoryRow[],
  query: string,
  view: 'ids' | 'names',
): DirectoryRow[] {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return rows.slice();
  }
  return rows.filter((row) => directorySearchText(row, view).includes(needle));
}

function directorySearchText(row: DirectoryRow, view: 'ids' | 'names'): string {
  const employeeId = row.employeeId.trim().toLowerCase();
  if (view !== 'names') {
    return employeeId;
  }
  const givenName = row.givenName?.trim().toLowerCase() ?? '';
  const familyName = row.familyName?.trim().toLowerCase() ?? '';
  return `${employeeId}\n${givenName}\n${familyName}\n${givenName} ${familyName}`;
}
