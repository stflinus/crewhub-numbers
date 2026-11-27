type ErrorLike = {
  message?: string;
  name?: string;
  status?: number;
  code?: string;
};

export type SignInFailure = 'invalid' | 'network' | 'unconfirmed' | 'unavailable';

export function isNetworkFailure(error: ErrorLike): boolean {
  if (error.name === 'AuthRetryableFetchError') {
    return true;
  }
  if (error.status === 0) {
    return true;
  }
  const message = (error.message ?? '').toLowerCase();
  return (
    message.includes('failed to fetch') ||
    message.includes('network request failed') ||
    message.includes('network error') ||
    message.includes('fetch failed') ||
    message.includes('timeout')
  );
}

export function classifySignInError(error: ErrorLike): SignInFailure {
  if (isNetworkFailure(error)) {
    return 'network';
  }
  if (error.code === 'invalid_credentials' || error.message === 'Invalid login credentials') {
    return 'invalid';
  }
  if (error.code === 'email_not_confirmed' || error.message === 'Email not confirmed') {
    return 'unconfirmed';
  }
  return 'unavailable';
}
