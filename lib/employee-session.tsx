import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { loadCurrentEmployee, type CurrentEmployee } from './current-employee';
import { isCurrentProfileRequest } from './profile-request';
import { supabase } from './supabase';

type Phase = 'starting' | 'signed-out' | 'loading-profile' | 'profile-error' | 'ready';
type Notice = 'missing-profile' | null;
type ProfileError = 'network' | 'unavailable' | null;

export type EmployeeSessionValue = {
  phase: Phase;
  employee: CurrentEmployee | null;
  notice: Notice;
  profileError: ProfileError;
  retryProfile: () => void;
  logout: () => void;
  clearNotice: () => void;
};

const EmployeeSessionContext = createContext<EmployeeSessionValue | null>(null);

export function EmployeeSessionProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('starting');
  const [initialized, setInitialized] = useState(false);
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  const [employee, setEmployee] = useState<CurrentEmployee | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [profileError, setProfileError] = useState<ProfileError>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const generation = useRef(0);
  const ignoredUserId = useRef<string | null>(null);
  const sessionUserIdRef = useRef<string | null>(null);
  const receivedAuthEvent = useRef(false);

  useEffect(() => {
    // Keep this callback synchronous. Profile loading lives in the effect below.
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      const nextUserId = nextSession?.user.id ?? null;
      const userChanged = receivedAuthEvent.current && sessionUserIdRef.current !== nextUserId;
      receivedAuthEvent.current = true;
      sessionUserIdRef.current = nextUserId;
      setInitialized(true);
      setSessionUserId(nextUserId);
      if (!nextUserId) {
        generation.current += 1;
        setEmployee(null);
        setProfileError(null);
        setPhase('signed-out');
        return;
      }
      if (userChanged) {
        generation.current += 1;
        setEmployee(null);
        setProfileError(null);
        setPhase('loading-profile');
      }
    });
    return () => {
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!initialized || !sessionUserId) {
      if (initialized && !sessionUserId) {
        ignoredUserId.current = null;
      }
      return;
    }
    if (ignoredUserId.current && ignoredUserId.current !== sessionUserId) {
      ignoredUserId.current = null;
    }
    if (ignoredUserId.current === sessionUserId) {
      return;
    }

    const requestToken = generation.current;
    const userId = sessionUserId;
    let cancelled = false;
    setEmployee(null);
    setProfileError(null);
    setPhase('loading-profile');

    void loadCurrentEmployee().then(async (result) => {
      if (!isCurrentProfileRequest(requestToken, generation.current, cancelled)) {
        return;
      }
      if (result.state === 'ready') {
        setEmployee(result.employee);
        setNotice(null);
        setProfileError(null);
        setPhase('ready');
        return;
      }
      if (result.state === 'missing') {
        const signOutToken = generation.current + 1;
        generation.current = signOutToken;
        ignoredUserId.current = userId;
        setEmployee(null);
        setNotice('missing-profile');
        setProfileError(null);
        const { error } = await supabase.auth.signOut({ scope: 'local' });
        if (generation.current !== signOutToken) {
          return;
        }
        if (error) {
          setProfileError('unavailable');
          setPhase('profile-error');
        }
        return;
      }
      setEmployee(null);
      setProfileError(result.kind);
      setPhase('profile-error');
    });

    return () => {
      cancelled = true;
    };
  }, [initialized, sessionUserId, reloadNonce]);

  const logout = useCallback(() => {
    generation.current += 1;
    ignoredUserId.current = null;
    setEmployee(null);
    setProfileError(null);
    setNotice(null);
    setPhase('signed-out');
    void supabase.auth.signOut({ scope: 'local' });
  }, []);

  const retryProfile = useCallback(() => {
    generation.current += 1;
    ignoredUserId.current = null;
    setEmployee(null);
    setProfileError(null);
    setPhase('loading-profile');
    setReloadNonce((value) => value + 1);
  }, []);

  const clearNotice = useCallback(() => {
    setNotice(null);
  }, []);

  const value = useMemo<EmployeeSessionValue>(
    () => ({
      phase,
      employee,
      notice,
      profileError,
      retryProfile,
      logout,
      clearNotice,
    }),
    [phase, employee, notice, profileError, retryProfile, logout, clearNotice],
  );

  return <EmployeeSessionContext.Provider value={value}>{children}</EmployeeSessionContext.Provider>;
}

export function useEmployeeSession(): EmployeeSessionValue {
  const value = useContext(EmployeeSessionContext);
  if (!value) {
    throw new Error('useEmployeeSession must be used within EmployeeSessionProvider');
  }
  return value;
}
