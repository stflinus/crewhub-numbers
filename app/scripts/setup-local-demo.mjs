// Copies the shared public connection into this demo. Never edits a source project
// and never points Numbers at a second database.
import { existsSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const options = { '--crewhub': resolve(app, '../../crewhub-app/app') };
for (let i = 2; i < process.argv.length; i += 2) {
  const flag = process.argv[i];
  const value = process.argv[i + 1];
  if (flag === '--numbers') {
    console.log('Ignoring --numbers. Numbers now uses the shared CrewHub database, and hosted Numbers rows are not copied.');
    continue;
  }
  if (!(flag in options) || !value) {
    throw new Error('Usage: npm run setup:demo -- [--crewhub /path/to/crewhub-app/app]');
  }
  options[flag] = resolve(value);
}

function load(folder) {
  const values = {};
  for (const name of ['.env', '.env.local']) {
    const path = resolve(folder, name);
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const match = /^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
      if (!match) continue;
      let value = match[2];
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      else value = value.replace(/\s+#.*$/, '').trim();
      values[match[1]] = value;
    }
  }
  return values;
}

const existing = load(app);
const operations = load(options['--crewhub']);
const updates = {};
for (const key of ['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY', 'EXPO_PUBLIC_WEB_URL']) {
  if (!existing[key] && operations[key]) updates[key] = operations[key];
}

const destination = resolve(app, '.env.local');
let contents = existsSync(destination) ? readFileSync(destination, 'utf8') : '';
contents = contents
  .split(/\r?\n/)
  .filter((line) => !/^\s*(?:export\s+)?EXPO_PUBLIC_NUMBERS_SUPABASE_(URL|PUBLISHABLE_KEY)\s*=/.test(line))
  .join('\n');
for (const [key, value] of Object.entries(updates)) {
  const line = `${key}=${JSON.stringify(value)}`;
  const pattern = new RegExp(`^(?:export\\s+)?${key}\\s*=.*$`, 'm');
  contents = pattern.test(contents) ? contents.replace(pattern, () => line) : `${contents}${contents && !contents.endsWith('\n') ? '\n' : ''}${line}\n`;
}
if (contents && !contents.endsWith('\n')) contents += '\n';
if (existsSync(destination) && readFileSync(destination, 'utf8') !== contents) {
  const backup = `${destination}.backup-${Date.now()}`;
  copyFileSync(destination, backup);
  console.log('Backed up the previous demo configuration.');
}
writeFileSync(destination, contents, { mode: 0o600 });
const combined = { ...existing, ...updates };
delete combined.EXPO_PUBLIC_NUMBERS_SUPABASE_URL;
delete combined.EXPO_PUBLIC_NUMBERS_SUPABASE_PUBLISHABLE_KEY;
if (!combined.EXPO_PUBLIC_SUPABASE_URL || !combined.EXPO_PUBLIC_SUPABASE_ANON_KEY) {
  console.error('The shared Supabase URL and anon key are still needed. Put them in app/.env.local.');
  process.exit(1);
}
console.log('Shared public connection is ready. Numbers uses that same project and the same sign-in.');
console.log('Hosted Numbers records are not migrated by this command. Link existing people explicitly before expecting their deals.');
console.log('Next, run npm start -- --go --clear.');
