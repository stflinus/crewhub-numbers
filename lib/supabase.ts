import 'react-native-url-polyfill/auto';

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { AppState, type NativeEventSubscription } from 'react-native';

const publicEnv = {
  EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
  EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
} as const;

function requirePublicSetting(name: keyof typeof publicEnv): string {
  const value = publicEnv[name]?.trim();
  if (!value) {
    throw new Error(`Missing ${name}. Add it to .env.local before starting the app.`);
  }
  return value;
}

export const supabase = createClient(
  requirePublicSetting('EXPO_PUBLIC_SUPABASE_URL'),
  requirePublicSetting('EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY'),
  {
    auth: {
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  },
);

let appStateSubscription: NativeEventSubscription | null = null;
let refreshListeners = 0;

function syncAuthRefresh(state: string | null | undefined) {
  if (state === 'active') {
    void supabase.auth.startAutoRefresh();
    return;
  }
  void supabase.auth.stopAutoRefresh();
}

/** Starts foreground/background token refresh. Safe to call once; later calls share the same listener. */
export function registerSupabaseAuthRefresh(): () => void {
  refreshListeners += 1;

  if (!appStateSubscription) {
    syncAuthRefresh(AppState.currentState);
    appStateSubscription = AppState.addEventListener('change', syncAuthRefresh);
  }

  let removed = false;
  return () => {
    if (removed) {
      return;
    }
    removed = true;
    refreshListeners -= 1;
    if (refreshListeners > 0) {
      return;
    }
    appStateSubscription?.remove();
    appStateSubscription = null;
    void supabase.auth.stopAutoRefresh();
  };
}
