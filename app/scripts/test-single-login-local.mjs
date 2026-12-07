// Browser checks against a local database and PostgREST. This is not the fixture suite.
// It does not read or copy a hosted project. An empty database is not treated as migrated data.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { extname, resolve, sep } from 'node:path';
import { chromium, expect } from '@playwright/test';

const appRoot = resolve(import.meta.dirname, '..');
const repoRoot = resolve(appRoot, '..');
const build = resolve(appRoot, 'dist-local-login');
const proxyPort = 54321;
const postgrestPort = 54330;
const key = Buffer.from('phase3-local-hmac-key-32-bytes!!');
assert.equal(key.length, 32);
const jwk = JSON.stringify({
  kty: 'oct',
  alg: 'HS256',
  k: key.toString('base64url'),
});

function b64(value) {
  return Buffer.from(value).toString('base64url');
}
function tokenFor(id, email) {
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const header = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64(JSON.stringify({ role: 'authenticated', sub: id, exp: expires }));
  const body = `${header}.${payload}`;
  const signature = createHmac('sha256', key).update(body).digest('base64url');
  return {
    access_token: `${body}.${signature}`,
    refresh_token: `local-${id}`,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: expires,
    user: {
      id, email, aud: 'authenticated', role: 'authenticated',
      app_metadata: { provider: 'email' }, user_metadata: {}, created_at: new Date().toISOString(),
    },
  };
}
function subjectOf(header) {
  const token = (header ?? '').replace(/^Bearer\s+/i, '');
  const part = token.split('.')[1];
  if (!part) return null;
  return JSON.parse(Buffer.from(part, 'base64url').toString()).sub;
}

function docker(args, input) {
  let last = '';
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const result = spawnSync('docker', args, { input, encoding: 'utf8' });
    if (result.status === 0) return result.stdout;
    last = result.stderr || result.stdout || '';
    if (!/starting up|shutting down|No such file or directory|server closed the connection|terminated abnormally/.test(last)) break;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  }
  throw new Error(last || `docker ${args.join(' ')} failed`);
}

const containers = [];
function quietDocker(args) {
  spawnSync('docker', args, { stdio: 'ignore' });
}
async function stopAll() {
  for (const name of containers) quietDocker(['rm', '-f', name]);
  quietDocker(['network', 'rm', 'phase3net']);
}
quietDocker(['rm', '-f', 'crewhub-phase3-pg', 'crewhub-phase3-postgrest']);
quietDocker(['network', 'rm', 'phase3net']);
docker(['network', 'create', 'phase3net']);
docker(['run', '-d', '--name', 'crewhub-phase3-pg', '--network', 'phase3net', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', 'postgres:16']);
containers.push('crewhub-phase3-pg');
let databaseReady = false;
for (let attempt = 0; attempt < 40 && !databaseReady; attempt += 1) {
  const ready = spawnSync('docker', ['exec', 'crewhub-phase3-pg', 'psql', '-U', 'postgres', '-c', 'select 1'], { encoding: 'utf8' });
  databaseReady = ready.status === 0;
  if (!databaseReady) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
}
if (!databaseReady) throw new Error('local postgres did not become ready');

docker(['exec', 'crewhub-phase3-pg', 'psql', '-U', 'postgres', '-c', 'create database crewhub']);
const apply = (file) => docker(['exec', '-i', 'crewhub-phase3-pg', 'psql', '-U', 'postgres', '-d', 'crewhub', '-v', 'ON_ERROR_STOP=1', '--single-transaction'], readFileSync(file));
apply(resolve(repoRoot, 'tests/rls-stubs.sql'));
for (const name of [
  '20261124000001_schema.sql', '20261124000002_storage.sql', '20261124000003_grants.sql',
  '20261125000001_help_desk.sql', '20261202140000_extend_app_role.sql',
  '20261202140100_shared_foundation.sql', '20261202160000_numbers_on_shared_schema.sql',
]) apply(resolve(repoRoot, 'supabase/migrations', name));
for (const name of ['rls-tests.sql', 'help-desk-tests.sql', 'foundation-tests.sql', 'numbers-shared-tests.sql']) {
  const output = docker(['exec', '-i', 'crewhub-phase3-pg', 'psql', '-U', 'postgres', '-d', 'crewhub', '-v', 'ON_ERROR_STOP=1'], readFileSync(resolve(repoRoot, 'tests', name)));
  const failed = /failed\s*\n\s*-+\s*\n\s*\d+\s+\|\s+[1-9]/.test(output) || output.includes('| FAIL');
  if (failed) throw new Error(`${name} failed\n${output.slice(-1500)}`);
  console.log(`database ${name} completed`);
}

const ids = Object.fromEntries(docker(['exec', 'crewhub-phase3-pg', 'psql', '-U', 'postgres', '-d', 'crewhub', '-At', '-c',
  "select email || '=' || id from auth.users where email like 'n2-%@x.com'"])
  .trim().split('\n').filter(Boolean).map(line => line.split('=')));
for (const email of ['n2-rep@x.com', 'n2-lead@x.com', 'n2-admin@x.com', 'n2-support@x.com']) {
  assert.ok(ids[email], `missing local login ${email}`);
}

docker(['exec', 'crewhub-phase3-pg', 'psql', '-U', 'postgres', '-d', 'crewhub', '-c',
  "do $$ begin if not exists (select 1 from pg_roles where rolname = 'authenticator') then create role authenticator noinherit login password 'postgrest'; end if; end $$; grant anon, authenticated, service_role to authenticator;"]);
docker(['run', '-d', '--name', 'crewhub-phase3-postgrest', '--network', 'phase3net', '-p', `127.0.0.1:${postgrestPort}:3000`,
  '-e', 'PGRST_DB_URI=postgres://authenticator:postgrest@crewhub-phase3-pg:5432/crewhub',
  '-e', 'PGRST_DB_SCHEMAS=public', '-e', 'PGRST_DB_ANON_ROLE=anon', '-e', `PGRST_JWT_SECRET=${jwk}`,
  'postgrest/postgrest:v12.2.12']);
containers.push('crewhub-phase3-postgrest');

if (!process.env.SKIP_LOCAL_EXPORT) {
  const exported = spawnSync(process.execPath, ['node_modules/expo/bin/cli', 'export', '--platform', 'web', '--output-dir', build], {
    cwd: appRoot, stdio: 'inherit',
    env: { ...process.env, EXPO_NO_DOTENV: '1', EXPO_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${proxyPort}`, EXPO_PUBLIC_SUPABASE_ANON_KEY: 'local-anon-key', EXPO_PUBLIC_WEB_URL: '' },
  });
  assert.equal(exported.status, 0, 'Local web export failed');
}

const mime = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.ttf': 'font/ttf', '.png': 'image/png', '.ico': 'image/x-icon' };
function readBody(req) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => resolveBody(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
const proxy = createServer(async (req, res) => {
  try {
  const url = new URL(req.url, `http://127.0.0.1:${proxyPort}`);
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'authorization, apikey, content-type, prefer, accept, accept-profile, content-profile, x-client-info, range',
    'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
    'access-control-expose-headers': 'content-range',
  };
  if (url.pathname.startsWith('/auth/v1')) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...cors,
        'access-control-allow-headers': req.headers['access-control-request-headers'] || cors['access-control-allow-headers'],
        'access-control-allow-private-network': 'true',
      });
      res.end();
      return;
    }
    const body = await readBody(req);
    const json = (value, status = 200) => {
      res.writeHead(status, { ...cors, 'content-type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    if (url.pathname === '/auth/v1/token') {
      const posted = body.length ? JSON.parse(body.toString()) : {};
      if (posted.password && posted.password !== 'local-pass') return json({ error: 'invalid_grant', msg: 'Invalid login credentials' }, 400);
      const email = posted.email ?? Object.entries(ids).find(([, id]) => posted.refresh_token === `local-${id}`)?.[0];
      if (!email || !ids[email]) return json({ error: 'invalid_grant', msg: 'Invalid login credentials' }, 400);
      return json(tokenFor(ids[email], email));
    }
    if (url.pathname === '/auth/v1/logout') return json({});
    if (url.pathname === '/auth/v1/user') {
      const id = subjectOf(req.headers.authorization);
      const email = Object.entries(ids).find(([, value]) => value === id)?.[0] ?? 'local@x.com';
      return json(tokenFor(id, email).user);
    }
    return json({ error: 'unsupported' }, 404);
  }
  if (url.pathname.startsWith('/rest/v1')) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...cors,
        'access-control-allow-headers': req.headers['access-control-request-headers'] || cors['access-control-allow-headers'],
        'access-control-allow-private-network': 'true',
      });
      res.end();
      return;
    }
    const target = `http://127.0.0.1:${postgrestPort}${url.pathname.slice('/rest/v1'.length)}${url.search}`;
    const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req);
    const headers = { accept: req.headers.accept ?? 'application/json', authorization: req.headers.authorization ?? '' };
    if (req.headers.apikey) headers.apikey = req.headers.apikey;
    if (req.headers['content-type']) headers['content-type'] = req.headers['content-type'];
    if (req.headers.prefer) headers.prefer = req.headers.prefer;
    const upstream = await fetch(target, { method: req.method, headers, body });
    const payload = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(upstream.status, {
      ...cors,
      'content-type': upstream.headers.get('content-type') ?? 'application/json',
      'content-range': upstream.headers.get('content-range') ?? '',
    });
    res.end(payload);
    return;
  }
  let file = resolve(build, `.${url.pathname}`);
  if (!file.startsWith(build + sep)) file = resolve(build, 'index.html');
  try { if (!(await stat(file)).isFile()) throw new Error(); }
  catch { file = resolve(build, 'index.html'); }
  try {
    res.writeHead(200, { 'content-type': mime[extname(file)] || 'application/octet-stream' });
    res.end(await readFile(file));
  } catch { res.writeHead(404); res.end(); }
  } catch (proxyError) {
    console.error('proxy', req.method, req.url, proxyError);
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
      res.end('proxy error');
    }
  }
});
await new Promise(resolveListen => proxy.listen(proxyPort, '127.0.0.1', resolveListen));

const repToken = tokenFor(ids['n2-rep@x.com'], 'n2-rep@x.com').access_token;
let dealResponse;
for (let attempt = 0; attempt < 30; attempt += 1) {
  try {
    dealResponse = await fetch(`http://127.0.0.1:${proxyPort}/rest/v1/rpc/my_deals`, {
      method: 'POST', headers: { authorization: `Bearer ${repToken}`, 'content-type': 'application/json', accept: 'application/json' }, body: '{}',
    });
    if (dealResponse.status === 200) break;
  } catch { /* PostgREST is still opening its port. */ }
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
}
const deals = await dealResponse.json();
assert.equal(dealResponse.status, 200, JSON.stringify(deals));
assert.equal(deals[0]?.booking_id, 'B-PHASE2');
console.log('local PostgREST my_deals returned the linked rep deal');

const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
try {
  async function signIn(email) {
    await page.goto(`http://127.0.0.1:${proxyPort}/login`);
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Password', { exact: true }).fill('local-pass');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByText(/^Hi, /)).toBeVisible();
  }
  await signIn('n2-rep@x.com');
  await page.getByText('Open Numbers', { exact: true }).click();
  await expect(page.getByText('Employee ID N2-REP', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'My deals', exact: true }).click();
  await expect(page.getByText('Booking ID B-PHASE2', { exact: true })).toBeVisible();
  await page.goto(`http://127.0.0.1:${proxyPort}/numbers`);
  await page.getByRole('button', { name: 'Log out', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await page.goto(`http://127.0.0.1:${proxyPort}/numbers/my-deals`);
  await expect(page.getByText('Booking ID B-PHASE2')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();

  await signIn('n2-admin@x.com');
  await page.goto(`http://127.0.0.1:${proxyPort}/numbers/employees`);
  await expect(page.getByText(/Nora/)).toBeVisible();
  await page.goto(`http://127.0.0.1:${proxyPort}/numbers`);
  await page.getByRole('button', { name: 'Log out', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await signIn('n2-lead@x.com');
  await page.goto(`http://127.0.0.1:${proxyPort}/numbers/employees`);
  await expect(page.getByText(/Nora/)).toHaveCount(0);
  await expect(page.getByText('N2-REP', { exact: true })).toBeVisible();
  await page.goto(`http://127.0.0.1:${proxyPort}/numbers`);
  await page.getByRole('button', { name: 'Team deals', exact: true }).click();
  await expect(page.getByText('Booking ID B-PHASE2', { exact: true })).toBeVisible();
  await page.goto(`http://127.0.0.1:${proxyPort}/numbers`);
  await page.getByRole('button', { name: 'Log out', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();

  await signIn('n2-support@x.com');
  await page.getByText('Open Numbers', { exact: true }).click();
  await expect(page.getByText(/not linked to a Numbers employee id/)).toBeVisible();
  await expect(page.getByText('Support', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Back to CrewHub' }).click();
  await expect(page.getByText(/^Hi, /)).toBeVisible();
  await expect(page.getByText('Employee ID N2-REP')).toHaveCount(0);
  console.log('local authenticated browser checks passed');

  const webRoot = resolve(repoRoot, 'web');
  const webPort = 4173;
  const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], {
    cwd: webRoot,
    env: { ...process.env, VITE_SUPABASE_URL: `http://127.0.0.1:${proxyPort}`, VITE_SUPABASE_ANON_KEY: 'local-anon-key' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let viteLog = '';
  vite.stdout.on('data', (chunk) => { viteLog += chunk.toString(); });
  vite.stderr.on('data', (chunk) => { viteLog += chunk.toString(); });
  for (let attempt = 0; attempt < 40 && !/Local:/.test(viteLog); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (!/Local:/.test(viteLog)) {
    vite.kill();
    throw new Error(`local web server did not start\n${viteLog}`);
  }
  const admin = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const webRequests = [];
  admin.on('requestfailed', (request) => {
    webRequests.push(`${request.method()} ${request.url().split('?')[0]} ${request.failure()?.errorText ?? ''}`);
  });
  try {
    async function webSignIn(email) {
      await admin.goto(`http://127.0.0.1:${webPort}/`);
      await admin.getByLabel('Email', { exact: true }).fill(email);
      await admin.getByLabel('Password', { exact: true }).fill('local-pass');
      await admin.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(admin.getByRole('heading', { name: 'Staffing', exact: true })).toBeVisible();
    }
    await webSignIn('n2-admin@x.com');
    await expect(admin.getByText('Foundation Alpha', { exact: true })).toBeVisible();
    await admin.getByRole('link', { name: 'People', exact: true }).click();
    await expect(admin.getByRole('heading', { name: 'People', exact: true })).toBeVisible();
    await expect(admin.getByRole('button', { name: 'Add person', exact: true })).toBeVisible();
    await expect(admin.getByText('found-rep@x.com', { exact: true })).toBeVisible();
    await admin.goto(`http://127.0.0.1:${webPort}/teams`);
    await expect(admin.getByRole('heading', { name: 'Teams', exact: true })).toBeVisible();
    await expect(admin.getByRole('heading', { name: 'Foundation Alpha', exact: true })).toBeVisible();
    await admin.reload();
    await expect(admin.getByRole('heading', { name: 'Teams', exact: true })).toBeVisible();
    await admin.goBack();
    await expect(admin.getByRole('heading', { name: 'People', exact: true })).toBeVisible();
    await admin.goForward();
    await expect(admin.getByRole('heading', { name: 'Teams', exact: true })).toBeVisible();
    await admin.goto(`http://127.0.0.1:${webPort}/activity`);
    await expect(admin.getByRole('heading', { name: 'Activity', exact: true })).toBeVisible();
    await admin.goto(`http://127.0.0.1:${webPort}/pay`);
    await expect(admin.getByRole('heading', { name: 'My paystubs' })).toBeVisible();
    await expect(admin.getByRole('button', { name: 'Upload paystubs', exact: true })).toBeVisible();
    await admin.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(admin.getByRole('heading', { name: 'Sign in' })).toBeVisible();

    await webSignIn('n2-rep@x.com');
    for (const path of ['/people', '/teams', '/activity', '/errors']) {
      await admin.goto(`http://127.0.0.1:${webPort}${path}`);
      await expect(admin.getByRole('heading', { name: 'Staffing', exact: true })).toBeVisible();
      await expect(admin.getByRole('button', { name: 'Add person', exact: true })).toHaveCount(0);
    }
    await expect(admin.getByText('found-rep@x.com')).toHaveCount(0);
    await admin.goto(`http://127.0.0.1:${webPort}/pay`);
    await expect(admin.getByRole('heading', { name: 'My paystubs' })).toBeVisible();
    await expect(admin.getByRole('button', { name: 'Upload paystubs', exact: true })).toHaveCount(0);
    console.log('local web admin walkthrough passed');
  } catch (webError) {
    console.error(viteLog);
    console.error(webRequests.join('\n'));
    console.error(await admin.locator('body').innerText().catch(() => ''));
    throw webError;
  } finally {
    vite.kill();
    await admin.close();
  }
} catch (error) {
  console.error(await page.locator('body').innerText().catch(() => ''));
  throw error;
} finally {
  await browser.close();
  await new Promise(resolveClose => proxy.close(resolveClose));
  await stopAll();
}
