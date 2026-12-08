import { allows, allowsFirstApproval, firstApprovalIsProvisional } from '../../lib/permissions';
import type { EmployeeRole } from './parse-current-employee';

export { allows, allowsFirstApproval, firstApprovalIsProvisional };

export type AppScreen =
  | 'my-deals'
  | 'team-deals'
  | 'deal-notes'
  | 'all-deals'
  | 'bookings'
  | 'reports'
  | 'profit-loss'
  | 'pay'
  | 'expenses'
  | 'employees';

export type AppHref =
  | '/my-deals'
  | '/team-deals'
  | '/deal-notes'
  | '/all-deals'
  | '/bookings'
  | '/reports'
  | '/profit-loss'
  | '/pay'
  | '/expenses'
  | '/employees';

export type SessionPhase = 'starting' | 'signed-out' | 'loading-profile' | 'profile-error' | 'unmapped' | 'ready';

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
  { screen: 'bookings', title: 'Bookings', href: '/bookings' },
  { screen: 'reports', title: 'Reports', href: '/reports' },
  { screen: 'profit-loss', title: 'P&L', href: '/profit-loss' },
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
  'Commission first approval is not on this screen yet. Reimbursement first approval is on Expenses. Neither one is final approval.';

export const payFinalApprovalPlaceholder =
  'Commission final approval is not on this screen yet. Reimbursement final approval is on Expenses. Final approval stays separate from admin.';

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

/** Numbers opens from the shared account. A missing employee code does not hide the account. */
export function shouldShowProtectedApp(phase: SessionPhase, hasAccount: boolean): boolean {
  return (phase === 'ready' || phase === 'unmapped') && hasAccount;
}

export function canAccess(roles: readonly EmployeeRole[], screen: AppScreen): boolean {
  switch (screen) {
    case 'pay':
      return allows(roles, 'pay.own');
    case 'expenses':
      return allows(roles, 'expense.own');
    case 'my-deals':
      return allows(roles, 'deals.own');
    case 'team-deals':
      return allows(roles, 'deals.team');
    case 'deal-notes':
      return false;
    case 'all-deals':
      return allows(roles, 'deals.all');
    case 'bookings':
      return allows(roles, 'deals.all');
    case 'reports':
      return allows(roles, 'reports.delayed') || allows(roles, 'reports.current');
    case 'profit-loss':
      return hasRole(roles, 'admin');
    case 'employees':
      return allows(roles, 'directory.ids') || allows(roles, 'directory.legal_names');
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
  return allows(roles, 'directory.legal_names') ? 'names' : 'ids';
}

/** Assignee legal names are included only for an admin reading every deal. */
export function dealAssigneeView(
  roles: readonly EmployeeRole[],
  screen: Extract<AppScreen, 'my-deals' | 'team-deals' | 'all-deals'>,
): DirectoryView {
  if (screen === 'all-deals' && allows(roles, 'directory.legal_names')) {
    return 'names';
  }
  return 'ids';
}

/** Legal names require directory.legal_names. Team leads inherit the id directory only. */
export function directoryView(roles: readonly EmployeeRole[]): DirectoryView | null {
  if (allows(roles, 'directory.legal_names')) {
    return 'names';
  }
  if (allows(roles, 'directory.ids')) {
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
    case 'bookings':
      return [];
    case 'reports':
      if (allows(roles, 'reports.current')) {
        return [];
      }
      return [
        'Aggregate performance includes completed reporting weeks that are at least four weeks old. Your own deals stay available immediately.',
      ];
    case 'profit-loss':
      return [];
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
