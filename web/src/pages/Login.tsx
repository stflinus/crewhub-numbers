import { FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { APP_NAME, APP_TAGLINE, appUrl } from '../config';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';

function Brand() {
  return (
    <div className="auth-brand">
      <span className="brand-mark lg">{APP_NAME.slice(0, 2).toUpperCase()}</span>
      <div>
        <strong>{APP_NAME}</strong>
        <small>{APP_TAGLINE}</small>
      </div>
    </div>
  );
}

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) {
      setError(error.message === 'Invalid login credentials' ? 'That email and password don’t match.' : error.message);
      return;
    }
    void supabase.rpc('log_client_activity', { p_event: 'Signed in' });
  }

  return (
    <div className="center-screen">
      <form className="auth-card" onSubmit={submit}>
        <Brand />
        <h1>Sign in</h1>
        <label className="field"><span>Email</span>
          <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field"><span>Password</span>
          <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p className="form-error">{error}</p>}
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <Link to="/forgot-password" className="small">Forgot your password?</Link>
      </form>
    </div>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: appUrl('set-password'),
    });
    setBusy(false);
    if (error) setError(error.message);
    else setSent(true);
  }

  return (
    <div className="center-screen">
      <form className="auth-card" onSubmit={submit}>
        <Brand />
        <h1>Reset your password</h1>
        {sent ? (
          <p>If that email belongs to an account, a reset link is on its way. Check your inbox (and spam folder).</p>
        ) : (
          <>
            <label className="field"><span>Email</span>
              <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            {error && <p className="form-error">{error}</p>}
            <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
          </>
        )}
        <Link to="/" className="small">Back to sign in</Link>
      </form>
    </div>
  );
}

export function passwordProblem(pw: string, confirm: string) {
  if (pw.length < 10) return 'Use at least 10 characters.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Use both letters and numbers.';
  if (pw !== confirm) return 'The two passwords don’t match.';
  return '';
}

/** Shown after following an invite or password-reset email link. */
export function SetPassword() {
  const { refreshMe } = useAuth();
  const nav = useNavigate();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = passwordProblem(pw, pw2);
    if (problem) return setError(problem);
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    if (error) {
      setBusy(false);
      return setError(error.message);
    }
    await supabase.rpc('log_client_activity', { p_event: 'Password changed', p_description: 'Set from email link' });
    await refreshMe();
    history.replaceState(null, '', import.meta.env.BASE_URL);
    nav('/', { replace: true });
    location.reload();
  }

  return (
    <div className="center-screen">
      <form className="auth-card" onSubmit={submit}>
        <Brand />
        <h1>Choose your password</h1>
        <p className="muted small">At least 10 characters, with letters and numbers.</p>
        <label className="field"><span>New password</span>
          <input type="password" autoComplete="new-password" required value={pw} onChange={(e) => setPw(e.target.value)} />
        </label>
        <label className="field"><span>Confirm password</span>
          <input type="password" autoComplete="new-password" required value={pw2} onChange={(e) => setPw2(e.target.value)} />
        </label>
        {error && <p className="form-error">{error}</p>}
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
      </form>
    </div>
  );
}
