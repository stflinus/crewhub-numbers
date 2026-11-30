import { Redirect, Stack } from 'expo-router';

import { CheckingSignIn, ProfileLoadError } from '../../components/auth-status';
import { navigationScreens, redirectedScreens, shouldShowProtectedApp } from '../../lib/access';
import { useEmployeeSession } from '../../lib/employee-session';

export default function ProtectedLayout() {
  const session = useEmployeeSession();

  if (session.phase === 'profile-error') {
    return (
      <ProfileLoadError
        kind={session.profileError ?? 'unavailable'}
        onLogout={session.logout}
        onRetry={session.retryProfile}
      />
    );
  }

  if (shouldShowProtectedApp(session.phase, session.employee !== null) && session.employee) {
    return (
      <Stack>
        <Stack.Screen name="index" options={{ title: 'CrewHub Numbers' }} />
        {navigationScreens.map((item) => (
          <Stack.Screen key={item.screen} name={item.screen} options={{ title: item.title }} />
        ))}
        {redirectedScreens.map((item) => (
          <Stack.Screen key={item.name} name={item.name} options={{ title: item.title }} />
        ))}
      </Stack>
    );
  }

  if (session.phase === 'signed-out') {
    return <Redirect href="/login" />;
  }

  return <CheckingSignIn />;
}
