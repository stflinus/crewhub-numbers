// App-wide settings. Values starting with EXPO_PUBLIC_ come from the .env file (see APP-SETUP.md).
export const APP_NAME = 'CrewHub';
export const APP_TAGLINE = 'Scheduling, travel, pay, time off & help desk';

export const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
export const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
/** Address of the CrewHub website, used for password setup links and admin-only tools. */
export const WEB_URL = (process.env.EXPO_PUBLIC_WEB_URL ?? '').replace(/\/+$/, '');

export const DASHBOARD_TRAVEL_DAYS = 21;
export const PAY_RECENT_DAYS = 45;
