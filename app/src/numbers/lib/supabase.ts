import { configured, supabase } from '../../lib/supabase';

export { configured, supabase };

/** Token refresh belongs to the shared client. This keeps the existing layout call harmless. */
export function registerSupabaseAuthRefresh(): () => void {
  return () => undefined;
}
