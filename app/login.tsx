import { useState } from 'react';
import { Redirect } from 'expo-router';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { CheckingSignIn } from '../components/auth-status';
import { classifySignInError, type SignInFailure } from '../lib/auth-errors';
import { useEmployeeSession } from '../lib/employee-session';
import { supabase } from '../lib/supabase';

type FormFailure = SignInFailure | 'empty';

function failureMessage(failure: FormFailure): string {
  if (failure === 'empty') {
    return 'Enter your email and password.';
  }
  if (failure === 'invalid') {
    return 'Email or password is incorrect.';
  }
  if (failure === 'network') {
    return 'Could not reach the server. Check your connection and try again.';
  }
  if (failure === 'unconfirmed') {
    return 'Confirm this email before signing in.';
  }
  return 'Sign-in failed. Try again.';
}

export default function LoginScreen() {
  const session = useEmployeeSession();
  if (session.phase === 'ready' || session.phase === 'profile-error') {
    return <Redirect href="/" />;
  }
  if (session.phase !== 'signed-out') {
    return <CheckingSignIn />;
  }
  return <LoginForm />;
}

function LoginForm() {
  const session = useEmployeeSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [failure, setFailure] = useState<FormFailure | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit() {
    if (submitting) {
      return;
    }
    session.clearNotice();
    const trimmedEmail = email.trim();
    if (!trimmedEmail || password.length === 0) {
      setFailure('empty');
      return;
    }
    setSubmitting(true);
    setFailure(null);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      });
      if (error) {
        setFailure(classifySignInError(error));
      }
    } catch (error) {
      const like =
        error instanceof Error ? { message: error.message, name: error.name } : { message: '' };
      setFailure(classifySignInError(like));
    } finally {
      setSubmitting(false);
    }
  }

  const notice =
    session.notice === 'missing-profile' ? 'This login is not linked to an employee.' : null;

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Sign in</Text>
      <Text style={styles.subtitle}>Use the email and password for your CrewHub account.</Text>
      <TextInput
        accessibilityLabel="Email"
        autoCapitalize="none"
        autoComplete="email"
        autoCorrect={false}
        editable={!submitting}
        keyboardType="email-address"
        onChangeText={setEmail}
        placeholder="Email"
        style={styles.input}
        textContentType="username"
        value={email}
      />
      <TextInput
        accessibilityLabel="Password"
        autoCapitalize="none"
        autoComplete="current-password"
        autoCorrect={false}
        editable={!submitting}
        onChangeText={setPassword}
        onSubmitEditing={() => {
          void onSubmit();
        }}
        placeholder="Password"
        secureTextEntry
        style={styles.input}
        textContentType="password"
        value={password}
      />
      {notice ? (
        <Text accessibilityRole="alert" style={styles.message}>
          {notice}
        </Text>
      ) : null}
      {failure ? (
        <Text accessibilityRole="alert" style={styles.message}>
          {failureMessage(failure)}
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: submitting }}
        disabled={submitting}
        onPress={() => {
          void onSubmit();
        }}
        style={({ pressed }) => [
          styles.button,
          submitting && styles.buttonDisabled,
          pressed && !submitting && styles.buttonPressed,
        ]}
      >
        <Text style={styles.buttonLabel}>{submitting ? 'Signing in…' : 'Sign in'}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    padding: 24,
  },
  title: {
    fontSize: 28,
    fontWeight: '600',
    marginBottom: 8,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 16,
    marginBottom: 20,
    textAlign: 'center',
  },
  input: {
    borderRadius: 8,
    borderWidth: 1,
    fontSize: 16,
    marginBottom: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  message: {
    fontSize: 14,
    marginBottom: 12,
    textAlign: 'center',
  },
  button: {
    alignItems: 'center',
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonPressed: {
    opacity: 0.8,
  },
  buttonLabel: {
    fontSize: 16,
    fontWeight: '600',
  },
});
