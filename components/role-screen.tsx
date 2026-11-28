import type { ReactNode } from 'react';
import { Redirect } from 'expo-router';

import { canAccess, shouldShowProtectedApp, type AppScreen } from '../lib/access';
import { useEmployeeSession } from '../lib/employee-session';
import { CheckingSignIn } from './auth-status';

export function RoleScreen({ screen, children }: { screen: AppScreen; children: ReactNode }) {
  const session = useEmployeeSession();
  if (!shouldShowProtectedApp(session.phase, session.employee !== null) || !session.employee) {
    return <CheckingSignIn />;
  }
  if (!canAccess(session.employee.roles, screen)) {
    return <Redirect href="/" />;
  }
  return children;
}
