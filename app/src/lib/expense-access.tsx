import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { Redirect, usePathname } from 'expo-router';
import { loadExpenseCompliance } from '../numbers/lib/load-expenses';
import type { ExpenseCompliance } from '../numbers/lib/parse-expenses';

interface ExpenseAccessState {
  compliance: ExpenseCompliance | null;
  refresh: () => Promise<void>;
}

const Ctx = createContext<ExpenseAccessState | null>(null);

export function ExpenseAccessProvider({ children }: { children: ReactNode }) {
  const [compliance, setCompliance] = useState<ExpenseCompliance | null>(null);

  const refresh = useCallback(async () => {
    try {
      setCompliance(await loadExpenseCompliance());
    } catch {
      setCompliance(null);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadExpenseCompliance().then(
      (next) => { if (!cancelled) setCompliance(next); },
      () => { if (!cancelled) setCompliance(null); },
    );
    return () => { cancelled = true; };
  }, []);

  return <Ctx.Provider value={{ compliance, refresh }}>{children}</Ctx.Provider>;
}

export function useExpenseAccessOptional(): ExpenseAccessState | null {
  return useContext(Ctx);
}

/** Expenses stays open. Account stays open so the person can sign out. More stays open for that same sign-out. */
export function expenseLockAllows(path: string): boolean {
  return path === '/numbers/expenses' || path === '/account' || path === '/more';
}

export function ExpenseLockRedirect() {
  const access = useExpenseAccessOptional();
  const path = usePathname();
  if (!access?.compliance?.locked || expenseLockAllows(path)) return null;
  return <Redirect href="/numbers/expenses" />;
}
