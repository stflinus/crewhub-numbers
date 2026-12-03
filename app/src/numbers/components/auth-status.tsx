import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export function CheckingSignIn() {
  return (
    <SafeAreaView style={styles.container}>
      <ActivityIndicator />
      <Text style={styles.message}>Checking your sign-in…</Text>
    </SafeAreaView>
  );
}

export function ProfileLoadError({
  kind,
  onRetry,
  onLogout,
}: {
  kind: 'network' | 'unavailable' | 'setup';
  onRetry: () => void;
  onLogout: () => void;
}) {
  const message =
    kind === 'setup'
      ? 'This database is missing the shared account migrations. Apply the operations migrations, including the shared foundation and Numbers schema, then try again.'
      : kind === 'network'
        ? 'Could not load your profile. Check your connection and try again.'
        : 'Could not load your profile. Try again.';

  return (
    <SafeAreaView style={styles.container}>
      <Text accessibilityRole="alert" style={styles.message}>
        {message}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={onRetry}
        style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
      >
        <Text style={styles.buttonLabel}>Retry</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        onPress={onLogout}
        style={({ pressed }) => [styles.button, styles.secondButton, pressed && styles.buttonPressed]}
      >
        <Text style={styles.buttonLabel}>Log out</Text>
      </Pressable>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    padding: 24,
  },
  message: {
    fontSize: 16,
    marginTop: 12,
    textAlign: 'center',
  },
  button: {
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  secondButton: {
    marginTop: 12,
  },
  buttonPressed: {
    opacity: 0.8,
  },
  buttonLabel: {
    fontSize: 16,
    fontWeight: '600',
  },
});
