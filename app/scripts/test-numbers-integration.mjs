// Fixture browser checks for one shared session. This file never contacts a hosted project.
// Local database checks live in test-single-login-local.mjs.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { chromium, expect } from '@playwright/test';

const build = resolve('dist-integration');
let servedBuild = build;
if (!process.env.SKIP_INTEGRATION_BUILD) {
  const result = spawnSync(process.execPath, ['node_modules/expo/bin/cli', 'export', '--platform', 'web', '--output-dir', build], {
    stdio: 'inherit',
    env: {
      ...process.env,
      EXPO_NO_DOTENV: '1',
      EXPO_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
      EXPO_PUBLIC_SUPABASE_ANON_KEY: 'local-integration-test-key',
      EXPO_PUBLIC_WEB_URL: '',
    },
  });
  assert.equal(result.status, 0, 'Web export failed');
}
const mime = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.ttf': 'font/ttf', '.png': 'image/png', '.ico': 'image/x-icon' };
const server = createServer(async (req, res) => {
  let file = resolve(servedBuild, '.' + new URL(req.url, 'http://localhost').pathname);
  if (!file.startsWith(servedBuild + sep)) file = resolve(servedBuild, 'index.html');
  try { if (!(await stat(file)).isFile()) throw new Error(); }
  catch { file = resolve(servedBuild, 'index.html'); }
  try {
    res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream');
    res.end(await readFile(file));
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, args: ['--no-sandbox'] });
let passed = 0;

const adminId = '11111111-1111-4111-8111-111111111111';
const repId = '22222222-2222-4222-8222-222222222222';
const leadId = '33333333-3333-4333-8333-333333333333';
const accounts = {
  [adminId]: { id: adminId, full_name: 'Fixture Administrator', email: 'admin@example.test', role: 'admin', roles: ['admin'], employee_code: 'FIXTURE-USER', given_name: 'Fixture', family_name: 'User', booking: 'FIXTURE-BOOKING' },
  [repId]: { id: repId, full_name: 'Riley Rep', email: 'riley@example.test', role: 'rep', roles: ['rep'], employee_code: 'RILEY-REP', given_name: 'Riley', family_name: 'Rep', booking: 'RILEY-BOOKING' },
  [leadId]: { id: leadId, full_name: 'Logan Lead', email: 'logan@example.test', role: 'team_lead', roles: ['team_lead'], employee_code: 'LOGAN-LEAD', given_name: 'Logan', family_name: 'Lead', booking: 'TEAM-BOOKING' },
};

function session(id) {
  const account = accounts[id];
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const enc = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  return {
    access_token: `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc({ sub: id, exp: expires, role: 'authenticated' })}.fixture`,
    refresh_token: `fixture-refresh-${id}`, token_type: 'bearer', expires_in: 3600, expires_at: expires,
    user: { id, email: account.email, aud: 'authenticated', role: 'authenticated', app_metadata: { provider: 'email' }, user_metadata: {}, created_at: new Date().toISOString() },
  };
}

function subjectOf(req) {
  const header = req.headers().authorization ?? '';
  const token = header.replace(/^Bearer\s+/i, '');
  const part = token.split('.')[1];
  if (!part) return null;
  try { return JSON.parse(Buffer.from(part, 'base64url').toString()).sub; }
  catch { return null; }
}

function profile(account) {
  return {
    id: account.id, user_id: account.id, full_name: account.full_name, email: account.email, role: account.role,
    roles: account.roles, employee_code: account.employee_code, team_id: null, staff_status: 'active',
    account_status: 'active', created_at: new Date().toISOString(),
  };
}

function deal(account, full) {
  const row = {
    deal_id: account.id, booking_id: account.booking, show_name: 'Fixture show', show_code: 'YES',
    client_given_name: 'Sample', client_family_name: 'Client', client_email: 'sample@example.test', client_cell: '',
    sale_price: '1200.00', confirmed_status: 'canceled', appointment_conf_cxl: 'CONF', call_center_team: '',
    road_teams: 'North', assignee_ids: account.employee_code, assignee_names: full && account.role === 'admin' ? 'Fixture User' : null,
  };
  if (!full) return row;
  return {
    ...row,
    location_text: 'Hall', appointment_time: '10:00', resort_name: 'Resort', caller_name: 'Caller',
    booking_date: '2026-01-01', source_notes: 'source', road_team_list: [],
    assignee_list: account.role === 'admin'
      ? [{ employee_id: account.employee_code, source_name: 'LINKED TOKEN' }]
      : [{ employee_id: account.employee_code }],
    pop_nq_reason: '',
    manifest_show_code: 'YES',
    manifest_pop_nq_reason: '',
    manifest_sale_price: '1200.00',
    correction_status: null,
    correction_change_reason: null,
  };
}

async function scenario(name, run, options = {}) {
  const { signedIn = adminId, missingProfile = false, missingMigration = false, profileNetwork = false, staleNumbers = false } = options;
  const notes = [];
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const errors = [];
  const requests = [];
  await context.addInitScript(({ stored, stale }) => {
    if (sessionStorage.getItem('fixture-sessions-seeded')) return;
    localStorage.removeItem('sb-127-auth-token');
    if (stale) localStorage.setItem('crewhub-numbers-session', JSON.stringify(stale));
    if (stored) localStorage.setItem('crewhub-session', JSON.stringify(stored));
    sessionStorage.setItem('fixture-sessions-seeded', '1');
  }, { stored: signedIn ? session(signedIn) : null, stale: staleNumbers ? session(repId) : null });
  await context.route(/^http:\/\/127\.0\.0\.1:54321\//, async route => {
    const req = route.request();
    const url = new URL(req.url());
    requests.push({ path: url.pathname + url.search, method: req.method() });
    const json = (body, status = 200) => route.fulfill({
      status, contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-range': '0-0/0' },
      body: JSON.stringify(body),
    });
    if (req.method() === 'OPTIONS') return json({});
    const subject = subjectOf(req);
    const account = accounts[subject] ?? null;
    if (url.pathname === '/auth/v1/token') {
      const body = req.postDataJSON() ?? {};
      if (body.password === 'wrong') return json({ error: 'invalid_grant', msg: 'Invalid login credentials' }, 400);
      const email = String(body.email ?? '');
      const id = email.startsWith('riley') ? repId : email.startsWith('logan') ? leadId : adminId;
      return json(session(id));
    }
    if (url.pathname === '/auth/v1/logout') return json({});
    if (url.pathname === '/auth/v1/user') return json(account ? session(account.id).user : {});
    if (url.pathname.endsWith('/link_my_account')) return json(account?.id ?? null);
    if (url.pathname.endsWith('/rpc/my_profile')) {
      if (missingMigration) return json({ code: 'PGRST202', message: 'Could not find the function public.my_profile in the schema cache' }, 404);
      return json(account ? [profile(account)] : []);
    }
    if (url.pathname.endsWith('/current_employee')) {
      if (profileNetwork) return json({ message: 'Failed to fetch' }, 503);
      if (missingProfile || !account) return json([]);
      return json([{ id: account.id, employee_id: account.employee_code, given_name: account.given_name, family_name: account.family_name, roles: account.roles }]);
    }
    if (url.pathname.endsWith('/employee_directory')) {
      const names = account?.role === 'admin';
      return json([{ employee_id: 'FIXTURE-OTHER', given_name: names ? 'Private' : null, family_name: names ? 'Name' : null }]);
    }
    if (url.pathname.endsWith('/functions/v1/manifest-preview')) {
      return json({ message: 'The manifest credential is not configured.' }, 503);
    }
    if (url.pathname.endsWith('/deal_notes') || url.pathname.endsWith('/add_deal_note')) {
      const body = req.postDataJSON() ?? {};
      if (!account) return json({ message: 'permission denied' }, 401);
      if (url.pathname.endsWith('/add_deal_note')) {
        notes.push({
          note_id: `note-${notes.length + 1}`,
          deal_id: String(body.target_deal ?? ''),
          note_text: String(body.note_body ?? ''),
          created_at: '2026-01-02T00:00:00.000Z',
          author_employee_id: account.employee_code,
          author_name: 'Fixture User',
        });
      }
      const dealId = String(body.target_deal ?? account.id);
      const rows = notes.filter((note) => note.deal_id === dealId).map((note) => ({
        ...note,
        author_name: account.role === 'admin' ? note.author_name : null,
      }));
      return json(url.pathname.endsWith('/add_deal_note') ? rows.slice(-1) : rows);
    }
    if (url.pathname.endsWith('/my_deals') || url.pathname.endsWith('/team_deals') || url.pathname.endsWith('/all_deals')) {
      return json(account ? [deal(account, url.pathname.endsWith('/all_deals'))] : []);
    }
    if (url.pathname === '/rest/v1/people' && /email|\*/.test(url.search)) {
      return json({ code: '42501', message: 'permission denied for column email' }, 401);
    }
    if (url.pathname === '/rest/v1/people') return json(Object.values(accounts).map(profile));
    return json([]);
  });
  const page = await context.newPage();
  page.on('pageerror', err => errors.push(err.message));
  try {
    await run(page, requests);
    assert.deepEqual(errors, [], `${name}: browser runtime errors`);
    console.log(`PASS ${name}`);
    passed++;
  } catch (err) {
    console.error((await page.locator('body').innerText().catch(() => '')).slice(0, 2000));
    throw err;
  } finally { await context.close(); }
}

try {
  await scenario('One login opens Numbers and a deal without a second sign-in', async (page, requests) => {
    await page.goto(origin);
    await expect(page.getByText('Hi, Fixture')).toBeVisible();
    await page.getByText('Open Numbers', { exact: true }).click();
    await expect(page.getByText('Employee ID FIXTURE-USER', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'All deals', exact: true }).click();
    await expect(page.getByText('Booking ID FIXTURE-BOOKING', { exact: true })).toBeVisible();
    assert.equal(requests.some(request => request.path.includes('54322')), false);
  });

  await scenario('Rep directory hides legal names and blocks All deals', async (page, requests) => {
    await page.goto(`${origin}/numbers/employees`);
    await expect(page.getByText('FIXTURE-OTHER', { exact: true })).toBeVisible();
    await expect(page.getByText('Private Name', { exact: true })).toHaveCount(0);
    await page.goto(`${origin}/numbers/all-deals`);
    await expect(page).toHaveURL(/\/numbers\/?$/);
    await expect(page.getByText('Employee ID RILEY-REP')).toBeVisible();
    assert.equal(requests.some(request => request.path.endsWith('/all_deals')), false);
  }, { signedIn: repId });

  await scenario('Team lead inherits rep navigation and still hides legal names', async page => {
    await page.goto(`${origin}/numbers`);
    await expect(page.getByRole('button', { name: 'My deals', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Team deals', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Employees', exact: true }).click();
    await expect(page.getByText('Private Name', { exact: true })).toHaveCount(0);
    await page.goto(`${origin}/numbers`);
    await page.getByRole('button', { name: 'Team deals', exact: true }).click();
    await expect(page.getByText('Booking ID TEAM-BOOKING', { exact: true })).toBeVisible();
  }, { signedIn: leadId });

  await scenario('Numbers pay stays separate from pay documents', async page => {
    await page.goto(`${origin}/numbers/pay`);
    await expect(page.getByText('Approved statement', { exact: true })).toBeVisible();
    await expect(page.getByText('My paystubs', { exact: true })).toHaveCount(0);
    await page.goto(`${origin}/pay`);
    await expect(page.getByText('My paystubs', { exact: true })).toBeVisible();
    await expect(page.getByText('Approved statement', { exact: true })).toHaveCount(0);
  });

  await scenario('Sign-out blocks Numbers and operations, including a direct link and reload', async page => {
    await page.goto(`${origin}/numbers`);
    await page.getByRole('button', { name: 'Log out', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await expect(page.getByText('Employee ID FIXTURE-USER')).toHaveCount(0);
    await page.goto(`${origin}/numbers/pay`);
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText('Booking ID FIXTURE-BOOKING')).toHaveCount(0);
    await expect(page.getByText('My paystubs')).toHaveCount(0);
    await page.goto(`${origin}/pay`);
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  });

  await scenario('Account switching does not keep the previous user visible', async page => {
    await page.goto(`${origin}/numbers/all-deals`);
    await expect(page.getByText('Booking ID FIXTURE-BOOKING', { exact: true })).toBeVisible();
    await page.goto(`${origin}/numbers`);
    await page.getByRole('button', { name: 'Log out', exact: true }).click();
    await page.getByLabel('Email', { exact: true }).fill('riley@example.test');
    await page.getByLabel('Password', { exact: true }).fill('fixture-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByText('Hi, Riley')).toBeVisible();
    await expect(page.getByText('Hi, Fixture')).toHaveCount(0);
    await page.getByText('Open Numbers', { exact: true }).click();
    await expect(page.getByText('Employee ID RILEY-REP', { exact: true })).toBeVisible();
    await expect(page.getByText('FIXTURE-USER')).toHaveCount(0);
    await expect(page.getByText('Booking ID FIXTURE-BOOKING')).toHaveCount(0);
  });

  await scenario('A missing employee code explains the setup and leaves scheduling available', async page => {
    await page.goto(origin);
    await expect(page.getByText('Hi, Fixture')).toBeVisible();
    await page.getByText('Open Numbers', { exact: true }).click();
    await expect(page.getByText(/not linked to a Numbers employee id/)).toBeVisible();
    await expect(page.getByText('Employee ID FIXTURE-USER')).toHaveCount(0);
    await page.getByRole('link', { name: 'Back to CrewHub' }).click();
    await expect(page.getByText('Hi, Fixture')).toBeVisible();
  }, { missingProfile: true });

  await scenario('A missing shared migration is a setup error and does not read people another way', async (page, requests) => {
    await page.goto(origin);
    await expect(page.getByText(/missing the shared account migrations/)).toBeVisible();
    assert.equal(requests.some(request => request.path.includes('/rest/v1/people')), false);
  }, { missingMigration: true });

  await scenario('A profile network failure does not show a previous employee', async page => {
    await page.goto(`${origin}/numbers`);
    await expect(page.getByText('Could not load your profile. Check your connection and try again.', { exact: true })).toBeVisible();
    await expect(page.getByText('Employee ID FIXTURE-USER')).toHaveCount(0);
  }, { profileNetwork: true });

  await scenario('An old Numbers session is not restored', async (page, requests) => {
    await page.goto(`${origin}/numbers`);
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await expect(page.getByText('Employee ID RILEY-REP')).toHaveCount(0);
    assert.equal(requests.some(request => request.path.endsWith('/current_employee')), false);
  }, { signedIn: null, staleNumbers: true });

  await scenario('Wrong password stays on the shared sign-in', async page => {
    await page.goto(`${origin}/login`);
    await page.getByLabel('Email', { exact: true }).fill('admin@example.test');
    await page.getByLabel('Password', { exact: true }).fill('wrong');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByText('Wrong email or password.', { exact: true })).toBeVisible();
  }, { signedIn: null });

  await scenario('A deal note loads and an authorized note can be added', async page => {
    await page.goto(`${origin}/numbers/all-deals`);
    await expect(page.getByText('Booking ID FIXTURE-BOOKING', { exact: true })).toBeVisible();
    await expect(page.getByText('No notes yet.', { exact: true })).toBeVisible();
    await page.getByLabel('Deal note', { exact: true }).fill('Authorized follow-up');
    await page.getByRole('button', { name: 'Add note', exact: true }).click();
    await expect(page.getByText('Authorized follow-up', { exact: true })).toBeVisible();
  });

  await scenario('A missing saved report does not show a fabricated report', async page => {
    await page.goto(`${origin}/numbers/reports`);
    await expect(page.getByText('The saved report could not be shown.', { exact: true })).toBeVisible();
    await expect(page.getByText(/\$\d/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Sync manifest', exact: true }).click();
    await expect(page.getByText('The manifest sync did not finish. The last saved report is unchanged.', { exact: true })).toBeVisible();
    await expect(page.getByText(/\$\d/)).toHaveCount(0);
  });

  await scenario('Admin commission preparation stays unfinished and separate from final approval', async page => {
    await page.goto(`${origin}/numbers/pay`);
    await expect(page.getByText('Commission preparation', { exact: true })).toBeVisible();
    await expect(page.getByText('Commission first approval is not on this screen yet. Reimbursement first approval is on Expenses. Neither one is final approval.', { exact: true })).toBeVisible();
    await expect(page.getByText('Commission final approval is not on this screen yet. Reimbursement final approval is on Expenses. Final approval stays separate from admin.', { exact: true })).toHaveCount(0);
    await page.goto(`${origin}/numbers/employees`);
    await expect(page.getByText(/Private/).first()).toBeVisible();
  });

  const unconfiguredBuild = resolve('dist-unconfigured');
  if (!process.env.SKIP_INTEGRATION_BUILD) {
    const result = spawnSync(process.execPath, ['node_modules/expo/bin/cli', 'export', '--platform', 'web', '--output-dir', unconfiguredBuild], {
      stdio: 'inherit',
      env: {
        ...process.env, EXPO_NO_DOTENV: '1',
        EXPO_PUBLIC_SUPABASE_URL: '', EXPO_PUBLIC_SUPABASE_ANON_KEY: '',
        EXPO_PUBLIC_WEB_URL: '',
      },
    });
    assert.equal(result.status, 0, 'Unconfigured export failed');
  }
  servedBuild = unconfiguredBuild;
  await scenario('Missing connection settings stay on one setup message and send no API requests', async (page, requests) => {
    await page.goto(origin);
    await expect(page.getByText("CrewHub isn't connected yet", { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(page.getByText('Open Numbers', { exact: true })).toHaveCount(0);
    await page.goto(`${origin}/numbers`);
    await expect(page.getByText(/isn't connected yet/).first()).toBeVisible();
    assert.equal(requests.length, 0);
  }, { signedIn: null });

  console.log(`${passed} fixture browser scenarios passed (local fixtures only).`);
} finally {
  await browser.close();
  await new Promise(resolveClose => server.close(resolveClose));
}
