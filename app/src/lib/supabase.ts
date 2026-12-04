import 'expo-sqlite/localStorage/install';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from './config';

/** One session for scheduling and Numbers. The old Numbers key is never read. */
export const SESSION_STORAGE_KEY = 'crewhub-session';
const RETIRED_NUMBERS_SESSION_KEY = 'crewhub-numbers-session';

try {
  localStorage.removeItem(RETIRED_NUMBERS_SESSION_KEY);
} catch {
  // Storage can be unavailable while the runtime is still starting.
}
void AsyncStorage.removeItem(RETIRED_NUMBERS_SESSION_KEY);

export const configured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

export const supabase = createClient(SUPABASE_URL || 'http://localhost', SUPABASE_ANON_KEY || 'missing', {
  auth: {
    storage: localStorage, // kept on the phone so people stay signed in
    storageKey: SESSION_STORAGE_KEY,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// Only refresh the login while the app is open.
if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') void supabase.auth.startAutoRefresh();
    else void supabase.auth.stopAutoRefresh();
  });
}
