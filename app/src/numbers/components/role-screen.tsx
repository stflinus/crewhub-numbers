import type { ReactNode } from 'react';
import { Redirect } from 'expo-router';

import { canAccess, shouldShowProtectedApp, type AppScreen } from '../lib/access';
import { useEmployeeSession } from '../lib/employee-session';
import { CheckingSignIn } from './auth-status';

export function RoleScreen({ screen, children }: { screen: AppScreen; children: ReactNode }) {
  const session = useEmployeeSession();
  if (!shouldShowProtectedApp(session.phase, session.accountId !== null)) {
    return <CheckingSignIn />;
  }
  if (!canAccess(session.roles, screen)) {
    return <Redirect href="/numbers" />;
  }
  return children;
}
