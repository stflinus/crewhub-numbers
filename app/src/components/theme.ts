// Colors match the CrewHub website.
export const C = {
  bg: '#f4f6f9',
  card: '#ffffff',
  text: '#101828',
  muted: '#667085',
  line: '#e3e8ef',
  accent: '#1e6fd9',
  accentDark: '#1257b0',
  navy: '#0f2742',
  green: '#067647', greenBg: '#ecfdf3',
  red: '#b42318', redBg: '#fef3f2',
  amber: '#b54708', amberBg: '#fffaeb',
  blueBg: '#eff5ff',
  greyBg: '#f2f4f7',
};
export type Tone = 'green' | 'red' | 'amber' | 'blue' | 'grey';
export const TONE: Record<Tone, { fg: string; bg: string }> = {
  green: { fg: C.green, bg: C.greenBg },
  red: { fg: C.red, bg: C.redBg },
  amber: { fg: C.amber, bg: C.amberBg },
  blue: { fg: C.accent, bg: C.blueBg },
  grey: { fg: '#475467', bg: C.greyBg },
};
