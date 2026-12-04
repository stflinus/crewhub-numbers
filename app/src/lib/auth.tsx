import type { Session } from '@supabase/supabase-js';
import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { personFromProfile, profileRow } from '../../../shared/profile';
import { reportError } from './errors';
import { allows, hasRole, isMissingFoundationRpc } from './permissions';
import { unregisterPush } from './push';
import { supabase } from './supabase';
import { Person, Role } from './types';

interface AuthState {
  loading: boolean;
  session: Session | null;
  me: Person | null;
  /** Set when this database does not have the shared account functions. */
  setupError: string | null;
  refreshMe: () => Promise<void>;
  signOut: () => Promise<void>;
  can: (...roles: Role[]) => boolean;
}

export const missingMigrationMessage =
  'This database is missing the shared account migrations. Apply the operations migrations, including the shared foundation and Numbers schema, then sign in again.';

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [me, setMe] = useState<Person | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const profileRequest = useRef(0);

  const loadMe = useCallback(async (s: Session | null) => {
    const request = ++profileRequest.current;
    if (!s) {
      setMe(null);
      setSetupError(null);
      return;
    }
    setMe((current) => (
      current?.user_id && current.user_id !== s.user.id ? null : current
    ));
    try {
      const { data: id, error } = await supabase.rpc('link_my_account');
      if (profileRequest.current !== request) return;
      if (error) {
        if (isMissingFoundationRpc(error)) {
          setMe(null);
          setSetupError(missingMigrationMessage);
          return;
        }
        throw error;
      }
      if (!id) {
        setMe(null);
        setSetupError(null);
        return;
      }
      const profile = await supabase.rpc('my_profile');
      if (profileRequest.current !== request) return;
      if (profile.error && isMissingFoundationRpc(profile.error)) {
        setMe(null);
        setSetupError(missingMigrationMessage);
        return;
      }
      if (profile.error) throw profile.error;
      const row = profileRow(profile.data);
      const person = row ? personFromProfile(row) : null;
      if (person && !person.user_id) person.user_id = s.user.id;
      setSetupError(null);
      setMe(person);
    } catch (err) {
      if (profileRequest.current !== request) return;
      setMe(null);
      setSetupError(null);
      void reportError('auth/link_profile', err, 'Your account could not be loaded.');
    }
  }, []);

  useEffect(() => {
    let alive = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!alive) return;
      setSession(data.session);
      await loadMe(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') {
        setSession(s);
        // Run outside the auth callback to avoid a Supabase client deadlock.
        setTimeout(() => void loadMe(s), 0);
      }
      if (event === 'TOKEN_REFRESHED') setSession(s);
    });
    return () => { alive = false; sub.subscription.unsubscribe(); };
  }, [loadMe]);

  const signOut = useCallback(async () => {
    profileRequest.current += 1;
    setMe(null);
    setSession(null);
    setSetupError(null);
    try {
      await unregisterPush(); // stop notifications to this phone
      await supabase.rpc('log_client_activity', { p_event: 'Signed out' });
    } catch { /* ignore */ }
    const { error } = await supabase.auth.signOut();
    if (error) await supabase.auth.signOut({ scope: 'local' });
    try {
      localStorage.removeItem('crewhub-numbers-session');
    } catch { /* ignore */ }
  }, []);

  const value: AuthState = {
    loading,
    session,
    me,
    setupError,
    refreshMe: () => loadMe(session),
    signOut,
    can: (...roles) => !!me && roles.some((role) => hasRole(me, role)),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}

export { hasRole } from './permissions';
export const isAdmin = (p: Person | null) => hasRole(p, 'admin');
export const isTravel = (p: Person | null) => hasRole(p, 'admin') || hasRole(p, 'travel_manager');
export const canTravel = (p: Person | null) => allows(p?.roles ?? (p ? [p.role] : []), 'travel.view');
