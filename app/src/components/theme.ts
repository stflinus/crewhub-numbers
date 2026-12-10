// Colors match Velocity Sales Tracker / CrewHub website dashboard surface.
export const C = {
  bg: '#f4f6f9',
  card: '#ffffff',
  text: '#0f172a',
  muted: '#64748b',
  line: '#e2e8f0',
  accent: '#3b82f6',
  accentDark: '#2563eb',
  accentSoft: 'rgba(59, 130, 246, 0.12)',
  navy: '#0f172a',
  green: '#10b981', greenBg: '#ecfdf5',
  red: '#ef4444', redBg: '#fef2f2',
  amber: '#f59e0b', amberBg: '#fffbeb',
  blueBg: '#eff6ff',
  greyBg: '#f1f5f9',
};
export type Tone = 'green' | 'red' | 'amber' | 'blue' | 'grey';
export const TONE: Record<Tone, { fg: string; bg: string }> = {
  green: { fg: C.green, bg: C.greenBg },
  red: { fg: C.red, bg: C.redBg },
  amber: { fg: C.amber, bg: C.amberBg },
  blue: { fg: C.accent, bg: C.blueBg },
  grey: { fg: '#475467', bg: C.greyBg },
};
