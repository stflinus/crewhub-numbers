import type { EmployeeRole } from './parse-current-employee';

export type AppScreen =
  | 'my-deals'
  | 'team-deals'
  | 'teams'
  | 'all-deals'
  | 'manifest-preview'
  | 'reports'
  | 'pay'
  | 'pay-records'
  | 'expenses'
  | 'all-expenses'
  | 'employees'
  | 'approvals'
  | 'final-approval';

export type AppHref =
  | '/my-deals'
  | '/team-deals'
  | '/teams'
  | '/all-deals'
  | '/manifest-preview'
  | '/reports'
  | '/pay'
  | '/pay-records'
  | '/expenses'
  | '/all-expenses'
  | '/employees'
  | '/approvals'
  | '/final-approval';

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
  { screen: 'teams', title: 'All teams', href: '/teams' },
  { screen: 'all-deals', title: 'All deals', href: '/all-deals' },
  { screen: 'manifest-preview', title: 'Manifest preview', href: '/manifest-preview' },
  { screen: 'reports', title: 'Reports', href: '/reports' },
  { screen: 'pay', title: 'Pay', href: '/pay' },
  { screen: 'pay-records', title: 'Pay records', href: '/pay-records' },
  { screen: 'expenses', title: 'Expenses', href: '/expenses' },
  { screen: 'all-expenses', title: 'All expenses', href: '/all-expenses' },
  { screen: 'employees', title: 'Employees', href: '/employees' },
  { screen: 'approvals', title: 'First approval', href: '/approvals' },
  { screen: 'final-approval', title: 'Final approval', href: '/final-approval' },
];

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
  const isFinalApprover = hasRole(roles, 'final_approver');

  switch (screen) {
    case 'pay':
    case 'expenses':
      return true;
    case 'my-deals':
      return isRep;
    case 'team-deals':
      return isTeamLead;
    case 'teams':
      return isSupport || isAdmin;
    case 'all-deals':
    case 'manifest-preview':
    case 'all-expenses':
    case 'pay-records':
    case 'approvals':
      return isAdmin;
    case 'reports':
      return isRep || isTeamLead || isAdmin;
    case 'employees':
      return isRep || isAdmin;
    case 'final-approval':
      return isFinalApprover;
    default: {
      const unreachable: never = screen;
      return unreachable;
    }
  }
}

export function visibleNavigation(roles: readonly EmployeeRole[]): NavigationItem[] {
  return navigationScreens.filter((item) => canAccess(roles, item.screen));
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
      return ['Tracking your own live deals is not available yet.'];
    case 'team-deals':
      return ["Tracking your team's live deals is not available yet."];
    case 'teams': {
      const messages: string[] = [];
      if (hasRole(roles, 'admin')) {
        messages.push('Viewing all teams is not available yet.');
      }
      if (hasRole(roles, 'support')) {
        messages.push(
          'Cross-team support work is not available yet. Changes that require approval need admin approval and then final approval.',
        );
      }
      return messages;
    }
    case 'all-deals':
      return ['Viewing all deals is not available yet.'];
    case 'manifest-preview':
      return [];
    case 'reports':
      if (hasRole(roles, 'admin')) {
        return ['Current reports are not available yet.'];
      }
      return [
        'Performance reports are not available yet. Reps and team leads will see them four weeks behind.',
      ];
    case 'pay':
      return [
        'Your approved pay statement will appear here immediately after final approval. Performance-report delays do not hide it.',
        'Pay statements are not available yet.',
      ];
    case 'pay-records':
      return ['Viewing all pay records is not available yet.'];
    case 'expenses':
      return [
        'Submitting expenses is not available yet. You will be able to submit your own expenses or declare that you have none.',
        'An expense needs admin approval and then final approval.',
      ];
    case 'all-expenses':
      return ['Viewing all expenses is not available yet.'];
    case 'approvals':
      return [
        'First-stage approval is not available yet. Admin approval cannot finalize a submission.',
      ];
    case 'final-approval':
      return [
        'Final approval is not available yet. Final approval stays a separate role from admin.',
      ];
    case 'employees':
      return [];
    default: {
      const unreachable: never = screen;
      return unreachable;
    }
  }
}
