// App-wide settings. Change the name here (and in index.html, public/manifest.webmanifest).
export const APP_NAME = 'CrewHub';
export const APP_TAGLINE = 'Scheduling, travel, pay & time off';

/** Full address of a page in this app, e.g. appUrl('set-password'). */
export const appUrl = (path: string) => `${location.origin}${import.meta.env.BASE_URL}${path.replace(/^\//, '')}`;

export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string;
export const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
export const VAPID_PUBLIC_KEY = (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined) || '';

// How far ahead the dashboard looks for trips that need attention.
export const DASHBOARD_TRAVEL_DAYS = 21;
// How far back the Pay page shows documents by default.
export const PAY_RECENT_DAYS = 45;
