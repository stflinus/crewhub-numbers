import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { useAuth } from '../../lib/auth';
import { loadCurrentEmployee, type CurrentEmployee } from './current-employee';
import { isCurrentProfileRequest } from './profile-request';
import type { EmployeeRole } from './parse-current-employee';

type Phase = 'starting' | 'signed-out' | 'loading-profile' | 'profile-error' | 'unmapped' | 'ready';
type Notice = 'missing-profile' | null;
type ProfileError = 'network' | 'unavailable' | 'setup' | null;

export type EmployeeSessionValue = {
  phase: Phase;
  employee: CurrentEmployee | null;
  /** Shared person roles. These are not translated and do not invent an employee code. */
  roles: readonly EmployeeRole[];
  accountId: string | null;
  notice: Notice;
  profileError: ProfileError;
  retryProfile: () => void;
  logout: () => void;
  clearNotice: () => void;
};

const EmployeeSessionContext = createContext<EmployeeSessionValue | null>(null);
const EMPTY_ROLES: readonly EmployeeRole[] = [];

type ProfileResult =
  | { accountId: string; status: 'ready'; employee: CurrentEmployee }
  | { accountId: string; status: 'missing' }
  | { accountId: string; status: 'error'; kind: Exclude<ProfileError, null> };

export function EmployeeSessionProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const accountId = auth.me?.id ?? null;
  const roles = auth.me?.roles ?? EMPTY_ROLES;
  const [result, setResult] = useState<ProfileResult | null>(null);
  const [noticeCleared, setNoticeCleared] = useState(false);
  const [noticeAccount, setNoticeAccount] = useState(accountId);
  if (noticeAccount !== accountId) {
    setNoticeAccount(accountId);
    setNoticeCleared(false);
  }
  const [reloadNonce, setReloadNonce] = useState(0);
  const [suppressedId, setSuppressedId] = useState<string | null>(null);
  const generation = useRef(0);

  useEffect(() => {
    if (auth.loading || !auth.session || !auth.me || auth.setupError) return;
    const requestToken = ++generation.current;
    const requestedAccount = auth.me.id;
    let cancelled = false;
    void loadCurrentEmployee().then((loaded) => {
      if (cancelled || !isCurrentProfileRequest(requestToken, generation.current, false)) return;
      if (loaded.state === 'ready') {
        setResult({ accountId: requestedAccount, status: 'ready', employee: loaded.employee });
        return;
      }
      if (loaded.state === 'missing') {
        setResult({ accountId: requestedAccount, status: 'missing' });
        return;
      }
      setResult({
        accountId: requestedAccount,
        status: 'error',
        kind: loaded.kind === 'setup' ? 'setup' : loaded.kind,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [auth.loading, auth.session, auth.me, auth.setupError, reloadNonce]);

  const current = result && result.accountId === accountId ? result : null;
  const suppressed = suppressedId !== null && suppressedId === accountId;
  let phase: Phase = 'starting';
  let employee: CurrentEmployee | null = null;
  let notice: Notice = null;
  let profileError: ProfileError = null;
  if (suppressed || (!auth.loading && (!auth.session || !auth.me))) {
    phase = 'signed-out';
  } else if (auth.loading) {
    phase = 'starting';
  } else if (auth.setupError) {
    phase = 'profile-error';
    profileError = 'setup';
  } else if (!current) {
    phase = 'loading-profile';
  } else if (current.status === 'ready') {
    phase = 'ready';
    employee = current.employee;
  } else if (current.status === 'missing') {
    phase = 'unmapped';
    notice = noticeCleared ? null : 'missing-profile';
  } else {
    phase = 'profile-error';
    profileError = current.kind;
  }

  const logout = useCallback(() => {
    generation.current += 1;
    setSuppressedId(accountId);
    void auth.signOut();
  }, [accountId, auth]);

  const retryProfile = useCallback(() => {
    generation.current += 1;
    setResult(null);
    setReloadNonce((value) => value + 1);
  }, []);

  const clearNotice = useCallback(() => {
    setNoticeCleared(true);
  }, []);

  const value = useMemo<EmployeeSessionValue>(
    () => ({
      phase,
      employee,
      roles,
      accountId,
      notice,
      profileError,
      retryProfile,
      logout,
      clearNotice,
    }),
    [phase, employee, roles, accountId, notice, profileError, retryProfile, logout, clearNotice],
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
