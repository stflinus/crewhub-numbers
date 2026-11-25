import { FormEvent, useEffect, useState } from 'react';
import { Card, Field, PageHeader } from '../components/ui';
import { VAPID_PUBLIC_KEY } from '../config';
import { useAuth } from '../lib/auth';
import { useData } from '../lib/data';
import { reportError, toast } from '../lib/errors';
import { supabase } from '../lib/supabase';
import { ROLE_LABEL } from '../lib/types';
import { passwordProblem } from './Login';

const urlB64ToUint8 = (b64: string) => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
};

export default function Account() {
  const { me, signOut } = useAuth();
  const { teamOf } = useData();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [push, setPush] = useState<'unsupported' | 'off' | 'on' | 'blocked' | 'unconfigured'>('off');

  useEffect(() => {
    if (!VAPID_PUBLIC_KEY) return setPush('unconfigured');
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return setPush('unsupported');
    if (Notification.permission === 'denied') return setPush('blocked');
    navigator.serviceWorker.getRegistration().then(async (reg) => {
      const sub = await reg?.pushManager.getSubscription();
      setPush(sub ? 'on' : 'off');
    });
  }, []);

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    const problem = passwordProblem(pw, pw2);
    if (problem) return setError(problem);
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) return setError(error.message);
    setError('');
    setPw(''); setPw2('');
    void supabase.rpc('log_client_activity', { p_event: 'Password changed' });
    toast('Password changed');
  }

  async function enablePush() {
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') return setPush(perm === 'denied' ? 'blocked' : 'off');
      const reg = await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(VAPID_PUBLIC_KEY) });
      const j = sub.toJSON();
      const { error } = await supabase.from('push_subscriptions').upsert(
        { person_id: me!.id, endpoint: j.endpoint, p256dh: j.keys!.p256dh, auth: j.keys!.auth }, { onConflict: 'endpoint' });
      if (error) throw error;
      setPush('on');
      toast('Notifications turned on for this device');
    } catch (err) {
      void reportError('account/push_subscribe', err, 'Notifications could not be turned on.');
    }
  }
  async function disablePush() {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
      await sub.unsubscribe();
    }
    setPush('off');
  }

  return (
    <>
      <PageHeader title="Account" />
      <div className="grid-2">
        <Card title={me!.full_name}>
          <dl className="details">
            <dt>Email</dt><dd>{me!.email}</dd>
            <dt>Role</dt><dd>{ROLE_LABEL[me!.role]}</dd>
            <dt>Team</dt><dd>{teamOf(me!.team_id)?.name ?? 'Not assigned'}</dd>
          </dl>
          <button className="btn btn-ghost" onClick={() => void signOut()}>Sign out</button>
        </Card>
        <div className="stack">
          <Card title="Change password">
            <form className="form-grid" onSubmit={changePassword}>
              <Field label="New password" hint="At least 10 characters, letters and numbers"><input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
              <Field label="Confirm"><input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
              {error && <p className="form-error wide">{error}</p>}
              <button className="btn btn-primary" disabled={busy || !pw}>Change password</button>
            </form>
          </Card>
          <Card title="Notifications on this device" sub="Reminders and updates even when the app is closed">
            {push === 'unconfigured' && <p className="small muted">An administrator still needs to finish push-notification setup (SETUP.md, step 7). Until then you'll see notifications inside the app.</p>}
            {push === 'unsupported' && <p className="small muted">This browser doesn't support notifications. On iPhone, add this app to your Home Screen first (Share → Add to Home Screen), then open it from there.</p>}
            {push === 'blocked' && <p className="small muted">Notifications are blocked for this site in your browser settings.</p>}
            {push === 'off' && <button className="btn btn-primary" onClick={() => void enablePush()}>Turn on notifications</button>}
            {push === 'on' && <><p className="small">Notifications are on for this device.</p><button className="btn btn-ghost" onClick={() => void disablePush()}>Turn off</button></>}
          </Card>
        </div>
      </div>
    </>
  );
}
