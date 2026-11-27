import { Redirect, Stack } from 'expo-router';

import { CheckingSignIn, ProfileLoadError } from '../../components/auth-status';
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

  if (session.phase === 'ready' && session.employee) {
    return (
      <Stack>
        <Stack.Screen name="index" options={{ title: 'CrewHub Numbers' }} />
      </Stack>
    );
  }

  if (session.phase === 'signed-out') {
    return <Redirect href="/login" />;
  }

  return <CheckingSignIn />;
}
