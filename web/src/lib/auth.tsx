import type { Session } from '@supabase/supabase-js';
import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { reportError } from './errors';
import { supabase } from './supabase';
import { Person, Role } from './types';

interface AuthState {
  loading: boolean;
  session: Session | null;
  me: Person | null;
  recovery: boolean; // arrived from an invite or password-reset link
  refreshMe: () => Promise<void>;
  signOut: () => Promise<void>;
  can: (...roles: Role[]) => boolean;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [me, setMe] = useState<Person | null>(null);
  const [loading, setLoading] = useState(true);
  const [recovery, setRecovery] = useState(
    () => /type=(invite|recovery)/.test(location.hash) || location.pathname.endsWith('/set-password'),
  );

  const loadMe = useCallback(async (s: Session | null) => {
    if (!s) {
      setMe(null);
      return;
    }
    try {
      const { data: id, error } = await supabase.rpc('link_my_account');
      if (error) throw error;
      if (!id) {
        setMe(null);
        return;
      }
      const { data, error: e2 } = await supabase.from('people').select('*').eq('id', id as string).single();
      if (e2) throw e2;
      setMe(data as Person);
    } catch (err) {
      setMe(null);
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
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') {
        setSession(s);
        // Run outside the auth callback to avoid a Supabase client deadlock.
        setTimeout(() => void loadMe(s), 0);
      }
      if (event === 'TOKEN_REFRESHED') setSession(s);
    });
    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, [loadMe]);

  const signOut = useCallback(async () => {
    try {
      await supabase.rpc('log_client_activity', { p_event: 'Signed out' });
    } catch {
      /* ignore */
    }
    await supabase.auth.signOut();
    setMe(null);
    setRecovery(false);
  }, []);

  const value: AuthState = {
    loading,
    session,
    me,
    recovery,
    refreshMe: () => loadMe(session),
    signOut,
    can: (...roles) => !!me && roles.includes(me.role),
  };
  // Leaving the set-password screen ends "recovery" mode.
  useEffect(() => {
    if (recovery && session && !location.pathname.endsWith('/set-password')) setRecovery(false);
  }, [recovery, session]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}

export const isAdmin = (p: Person | null) => p?.role === 'admin';
export const isTravel = (p: Person | null) => p?.role === 'admin' || p?.role === 'travel_manager';
