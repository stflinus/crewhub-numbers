import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import type { ExpenseCompliance } from '../../../app/src/numbers/lib/parse-expenses';
import { loadExpenseCompliance } from './load-expenses';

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
    void refresh();
  }, [refresh]);

  return <Ctx.Provider value={{ compliance, refresh }}>{children}</Ctx.Provider>;
}

export function useExpenseAccess(): ExpenseAccessState {
  const value = useContext(Ctx);
  if (!value) throw new Error('useExpenseAccess outside ExpenseAccessProvider');
  return value;
}
