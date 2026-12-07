/**
 * Shared role and permission catalog for CrewHub and Numbers.
 *
 * FOUNDATION_IMPLEMENTED means this catalog and the operations-database
 * migration exist. SINGLE_LOGIN_INTEGRATION_COMPLETE means the mobile app
 * was checked on one client, one session, and one sign-out. It does not mean
 * hosted Numbers rows were migrated or that this build is production-ready.
 */
export const FOUNDATION_IMPLEMENTED = true;
export const SINGLE_LOGIN_INTEGRATION_COMPLETE = true;

export const ROLES = [
  'admin',
  'travel_manager',
  'team_lead',
  'rep',
  'call_center',
  'support',
  'final_approver',
] as const;

export type Role = (typeof ROLES)[number];

/** Roles the existing People form can store in people.role. */
export const OPERATIONS_ROLES = [
  'admin',
  'travel_manager',
  'team_lead',
  'rep',
  'call_center',
] as const satisfies readonly Role[];

export type OperationsRole = (typeof OPERATIONS_ROLES)[number];

export const PERMISSIONS = [
  'schedule.names',
  'contact.read_own',
  'contact.read_all',
  'directory.ids',
  'directory.legal_names',
  'pay.own',
  'expense.own',
  'deals.own',
  'deals.team',
  'deals.all',
  'deals.change',
  'reports.delayed',
  'reports.current',
  'commission.first_approve',
  'expense.first_approve',
  'commission.final_approve',
  'expense.final_approve',
  'travel.view',
  'travel.manage',
  'people.manage',
  'teams.manage',
  'activity.read',
  'errors.manage',
  'helpdesk.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const OWN: readonly Permission[] = ['schedule.names', 'contact.read_own', 'pay.own', 'expense.own'];

/** Direct grants. Team-lead inheritance of rep is applied in allows(), not stored here. */
export const DIRECT_GRANTS: Record<Role, readonly Permission[]> = {
  rep: [...OWN, 'directory.ids', 'deals.own', 'reports.delayed', 'travel.view'],
  team_lead: [...OWN, 'deals.team', 'travel.view'],
  support: [...OWN, 'deals.all', 'deals.change', 'reports.current', 'commission.first_approve', 'expense.first_approve'],
  admin: [
    ...OWN,
    'contact.read_all',
    'directory.ids',
    'directory.legal_names',
    'deals.all',
    'deals.change',
    'reports.delayed',
    'reports.current',
    'commission.first_approve',
    'expense.first_approve',
    'travel.view',
    'travel.manage',
    'people.manage',
    'teams.manage',
    'activity.read',
    'errors.manage',
    'helpdesk.manage',
  ],
  travel_manager: [...OWN, 'travel.view', 'travel.manage', 'commission.first_approve', 'expense.first_approve'],
  call_center: [...OWN],
  final_approver: [...OWN, 'commission.final_approve', 'expense.final_approve'],
};

/** Delete these role_permissions rows to drop that first-approval grant on its own.
 * Support reimbursement first approval is confirmed and is not in this list.
 * Support commission first approval, and both travel-manager first approvals, stay provisional.
 */
export const PROVISIONAL_FIRST_APPROVAL: readonly (readonly [Role, Permission])[] = [
  ['support', 'commission.first_approve'],
  ['travel_manager', 'commission.first_approve'],
  ['travel_manager', 'expense.first_approve'],
];

const REP_PERMISSIONS = new Set<Permission>(DIRECT_GRANTS.rep);

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

export function personRoles(person: { role?: Role; roles?: readonly Role[] } | null | undefined): Role[] {
  if (!person) return [];
  const listed = (person.roles ?? []).filter((role) => isRole(role));
  if (listed.length > 0) return [...new Set(listed)];
  return person.role && isRole(person.role) ? [person.role] : [];
}

export function hasRole(
  person: { role?: Role; roles?: readonly Role[] } | null | undefined,
  role: Role,
): boolean {
  return personRoles(person).includes(role);
}

/** Team lead receives every rep permission. No role receives final approval from another role. */
export function allows(roles: readonly Role[], permission: Permission): boolean {
  return roles.some((role) => {
    if (DIRECT_GRANTS[role].includes(permission)) return true;
    return role === 'team_lead' && REP_PERMISSIONS.has(permission);
  });
}

export function allowsFirstApproval(roles: readonly Role[]): boolean {
  return allows(roles, 'commission.first_approve') && allows(roles, 'expense.first_approve');
}

export function firstApprovalIsProvisional(roles: readonly Role[]): boolean {
  if (!allowsFirstApproval(roles) || roles.includes('admin')) return false;
  return roles.includes('support') || roles.includes('travel_manager');
}

/**
 * True only when the shared profile functions are absent from this database.
 * Permission failures and network errors are not a reason to read another way.
 */
export function isMissingFoundationRpc(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  if (code === '42501' || code === 'PGRST301' || code === '401' || code === '403') return false;
  const message = error.message ?? '';
  if (/permission denied|failed to fetch|network|timeout|jwt/i.test(message)) return false;
  if (code === 'PGRST202' || code === '42883') return true;
  return /could not find the function/i.test(message) && /schema cache/i.test(message);
}
