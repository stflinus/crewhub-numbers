import type { EmployeeRole } from './parse-current-employee';

export type AppScreen =
  | 'my-deals'
  | 'team-deals'
  | 'deal-notes'
  | 'all-deals'
  | 'reports'
  | 'pay'
  | 'expenses'
  | 'employees';

export type AppHref =
  | '/my-deals'
  | '/team-deals'
  | '/deal-notes'
  | '/all-deals'
  | '/reports'
  | '/pay'
  | '/expenses'
  | '/employees';

export type SessionPhase = 'starting' | 'signed-out' | 'loading-profile' | 'profile-error' | 'ready';

export type DirectoryView = 'ids' | 'names';

export type NavigationItem = {
  screen: AppScreen;
  title: string;
  href: AppHref;
};

export const navigationScreens: readonly NavigationItem[] = [
  { screen: 'my-deals', title: 'My deals', href: '/my-deals' },
  { screen: 'team-deals', title: 'Team deals', href: '/team-deals' },
  { screen: 'deal-notes', title: 'Deal notes', href: '/deal-notes' },
  { screen: 'all-deals', title: 'All deals', href: '/all-deals' },
  { screen: 'reports', title: 'Reports', href: '/reports' },
  { screen: 'pay', title: 'Pay', href: '/pay' },
  { screen: 'expenses', title: 'Expenses', href: '/expenses' },
  { screen: 'employees', title: 'Employees', href: '/employees' },
];

export const redirectedScreens = [
  { name: 'teams', title: 'CrewHub Numbers' },
  { name: 'manifest-preview', title: 'CrewHub Numbers' },
  { name: 'pay-records', title: 'Pay' },
  { name: 'approvals', title: 'Pay' },
  { name: 'final-approval', title: 'Pay' },
  { name: 'all-expenses', title: 'Expenses' },
] as const;

export const approvedPayPlaceholder = 'No approved statement is available yet.';

export const payPreparationNote =
  'This review shows the commission calculation. Eligible for approval is not approved pay.';

export const payFirstApprovalPlaceholder =
  'First approval of pay and reimbursements is not available yet. Admin approval cannot finalize them.';

export const payFinalApprovalPlaceholder =
  'Final approval of pay and reimbursements is not available yet. Final approval stays a separate role from admin.';

export const expenseSubmissionPlaceholder =
  'Submitting expenses is not available yet. You will be able to submit your own expenses or declare that you have none.';

export const expenseStatusPlaceholder =
  'An expense needs admin approval and then final approval. No submission or approval result is available yet.';

export const expenseAdminReviewPlaceholder =
  'Reviewing all expenses is not available yet. Admin approval cannot finalize a reimbursement.';

export const expenseFinalReviewPlaceholder =
  'Final review of other employees’ admin-approved expenses is not available yet. This does not grant admin access.';

export function hasRole(roles: readonly EmployeeRole[], role: EmployeeRole): boolean {
  return roles.includes(role);
}

export function shouldShowProtectedApp(phase: SessionPhase, hasEmployee: boolean): boolean {
  return phase === 'ready' && hasEmployee;
}

export function canAccess(roles: readonly EmployeeRole[], screen: AppScreen): boolean {
  const isRep = hasRole(roles, 'rep');
  const isTeamLead = hasRole(roles, 'team_lead');
  const isSupport = hasRole(roles, 'support');
  const isAdmin = hasRole(roles, 'admin');

  switch (screen) {
    case 'pay':
    case 'expenses':
      return true;
    case 'my-deals':
      return isRep;
    case 'team-deals':
      return isTeamLead;
    case 'deal-notes':
      return false;
    case 'all-deals':
      return isSupport || isAdmin;
    case 'reports':
      return isRep || isTeamLead || isAdmin;
    case 'employees':
      return isRep || isAdmin;
    default: {
      const unreachable: never = screen;
      return unreachable;
    }
  }
}

export function visibleNavigation(roles: readonly EmployeeRole[]): NavigationItem[] {
  return navigationScreens.filter((item) => canAccess(roles, item.screen));
}

/** Admin note reads include author legal names. Every other role receives employee IDs. */
export function noteAuthorView(roles: readonly EmployeeRole[]): DirectoryView {
  return hasRole(roles, 'admin') ? 'names' : 'ids';
}

/** Assignee legal names are included only for an admin reading every deal. */
export function dealAssigneeView(
  roles: readonly EmployeeRole[],
  screen: Extract<AppScreen, 'my-deals' | 'team-deals' | 'all-deals'>,
): DirectoryView {
  if (screen === 'all-deals' && hasRole(roles, 'admin')) {
    return 'names';
  }
  return 'ids';
}

/** Admin names win when a person also holds rep. Other roles do not open the directory. */
export function directoryView(roles: readonly EmployeeRole[]): DirectoryView | null {
  if (hasRole(roles, 'admin')) {
    return 'names';
  }
  if (hasRole(roles, 'rep')) {
    return 'ids';
  }
  return null;
}

export function screenMessages(screen: AppScreen, roles: readonly EmployeeRole[]): string[] {
  switch (screen) {
    case 'my-deals':
    case 'team-deals':
      return [];
    case 'all-deals':
    case 'deal-notes':
      return [];
    case 'reports':
      if (hasRole(roles, 'admin')) {
        return [];
      }
      return [
        'Performance reports are not available yet. Reps and team leads will see them four weeks behind.',
      ];
    case 'pay':
      return [
        'Approved pay appears after admin approval and then final approval.',
        approvedPayPlaceholder,
      ];
    case 'expenses':
      return [expenseSubmissionPlaceholder, expenseStatusPlaceholder];
    case 'employees':
      return [];
    default: {
      const unreachable: never = screen;
      return unreachable;
    }
  }
}
