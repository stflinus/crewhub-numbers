// Local stand-in for the Supabase HTTP API (test use only). Implements the subset
// of the REST, Auth, Storage and Functions endpoints that CrewHub calls, running
// every query as the caller's database role with their claims, so the real
// row-level security rules from the migration decide what each user gets.
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Pool, types } = require('pg');
types.setTypeParser(1082, (v) => v); // dates stay 'YYYY-MM-DD', like Supabase

const SECRET = 'local-test-secret';
const PORT = 54321;
const FILES = path.join(__dirname, 'files');
fs.mkdirSync(FILES, { recursive: true });
const pool = new Pool({ host: '/tmp', port: 5433, user: 'postgres', database: 'e2e' });

const b64u = (b) => Buffer.from(b).toString('base64url');
function sign(payload) {
  const h = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const p = b64u(JSON.stringify(payload));
  return `${h}.${p}.${crypto.createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`;
}
function verify(tok) {
  const [h, p, s] = (tok || '').split('.');
  if (!s) return null;
  if (crypto.createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url') !== s) return null;
  return JSON.parse(Buffer.from(p, 'base64url').toString());
}
const ANON = sign({ role: 'anon', iss: 'local' });
console.log('ANON_KEY=' + ANON);

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,HEAD,OPTIONS',
  'Access-Control-Expose-Headers': 'Content-Range, Content-Type',
};
function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...cors, 'Content-Type': 'application/json', ...headers });
  res.end(body === undefined ? '' : typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
const pgErr = (e) => ({ status: e.code === '42501' ? 403 : e.code === '23505' ? 409 : 400, body: { code: e.code, message: e.message, details: e.detail ?? null, hint: null } });

function claimsFrom(req) {
  const tok = (req.headers.authorization || '').replace(/^Bearer /, '') || req.headers.apikey;
  return verify(tok) || { role: 'anon' };
}

async function asUser(claims, fn) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    await c.query(`set local role ${claims.role === 'service_role' ? 'service_role' : claims.role === 'authenticated' ? 'authenticated' : 'anon'}`);
    const out = await fn(c);
    await c.query('commit');
    return out;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

const q = (id) => '"' + id.replace(/"/g, '""') + '"';

// ---------------- PostgREST-style filters ----------------
function parseFilters(params, values) {
  const where = [];
  const op = (col, expr) => {
    const m = expr.match(/^(not\.)?(eq|neq|gt|gte|lt|lte|like|ilike|is|in)\.(.*)$/s);
    if (!m) throw Object.assign(new Error('bad filter ' + expr), { code: 'PGRST100' });
    const [, not, o, v] = m;
    let sql;
    if (o === 'is') sql = `${q(col)} is ${v === 'null' ? 'null' : v === 'true' ? 'true' : 'false'}`;
    else if (o === 'in') {
      values.push(v.replace(/^\(|\)$/g, '').split(',').map((s) => s.replace(/^"|"$/g, '')));
      sql = `${q(col)}::text = any($${values.length}::text[])`;
    } else {
      values.push(o.endsWith('like') ? v.replace(/\*/g, '%') : v);
      const sym = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'like', ilike: 'ilike' }[o];
      sql = `${q(col)}${o.endsWith('like') ? '::text' : ''} ${sym} $${values.length}`;
    }
    return not ? `not (${sql})` : sql;
  };
  for (const [k, v] of params) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue;
    if (k === 'or') {
      const parts = v.replace(/^\(|\)$/g, '').split(',').map((p) => {
        const i = p.indexOf('.');
        return op(p.slice(0, i), p.slice(i + 1));
      });
      where.push(`(${parts.join(' or ')})`);
    } else where.push(op(k, v));
  }
  return where.length ? ' where ' + where.join(' and ') : '';
}
function orderBy(params) {
  const o = params.get('order');
  if (!o) return '';
  return ' order by ' + o.split(',').map((p) => {
    const [c, dir, nulls] = p.split('.');
    return `${q(c)} ${dir === 'desc' ? 'desc' : 'asc'}${nulls === 'nullsfirst' ? ' nulls first' : nulls === 'nullslast' ? ' nulls last' : ''}`;
  }).join(', ');
}
function project(rows, params) {
  const sel = params.get('select');
  if (!sel || sel === '*') return rows;
  const cols = sel.split(',');
  return rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c]])));
}
const pkCache = {};
async function pkOf(c, table) {
  if (pkCache[table]) return pkCache[table];
  const r = await c.query(`select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
    where i.indrelid = ('public.' || $1)::regclass and i.indisprimary`, [table]);
  return (pkCache[table] = r.rows.map((x) => x.attname));
}

async function rest(req, res, url, body) {
  const claims = claimsFrom(req);
  const parts = url.pathname.replace('/rest/v1/', '').split('/');
  const params = url.searchParams;
  const prefer = req.headers.prefer || '';
  const single = (req.headers.accept || '').includes('vnd.pgrst.object');
  const values = [];
  try {
    if (parts[0] === 'rpc') {
      const args = body ? JSON.parse(body) : {};
      const keys = Object.keys(args);
      const vals = keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]));
      const sql = `select ${q(parts[1])}(${keys.map((k, i) => `${q(k)} => $${i + 1}`).join(', ')}) as r`;
      const r = await asUser(claims, (c) => c.query(sql, vals));
      return send(res, 200, JSON.stringify(r.rows[0].r ?? null));
    }
    const table = q(parts[0]);
    if (req.method === 'GET' || req.method === 'HEAD') {
      const where = parseFilters(params, values);
      const lim = params.get('limit') ? ` limit ${Number(params.get('limit'))}` : '';
      const r = await asUser(claims, async (c) => {
        const rows = await c.query(`select * from public.${table}${where}${orderBy(params)}${lim}`, values);
        const count = prefer.includes('count=exact') ? (await c.query(`select count(*)::int n from public.${table}${where}`, values)).rows[0].n : null;
        return { rows: rows.rows, count };
      });
      const headers = r.count !== null ? { 'Content-Range': `0-${Math.max(r.rows.length - 1, 0)}/${r.count}` } : {};
      if (req.method === 'HEAD') return send(res, 200, undefined, headers);
      const out = project(r.rows, params);
      if (single) return out.length === 1 ? send(res, 200, out[0], headers) : send(res, 406, { code: 'PGRST116', message: `JSON object requested, multiple (or no) rows returned (${out.length})` });
      return send(res, 200, out, headers);
    }
    if (req.method === 'POST') {
      const data = JSON.parse(body);
      const rows = Array.isArray(data) ? data : [data];
      const r = await asUser(claims, async (c) => {
        const out = [];
        const upsert = prefer.includes('resolution=merge-duplicates');
        const conflict = params.get('on_conflict') ? params.get('on_conflict').split(',') : upsert ? await pkOf(c, parts[0]) : null;
        for (const row of rows) {
          const cols = Object.keys(row);
          const vals = cols.map((k) => (row[k] !== null && typeof row[k] === 'object' && !Array.isArray(row[k]) ? JSON.stringify(row[k]) : row[k]));
          let sql = `insert into public.${table} (${cols.map(q).join(',')}) values (${cols.map((_, i) => '$' + (i + 1)).join(',')})`;
          if (upsert) sql += ` on conflict (${conflict.map(q).join(',')}) do update set ${cols.map((k) => `${q(k)} = excluded.${q(k)}`).join(', ')}`;
          out.push(...(await c.query(sql + ' returning *', vals)).rows);
        }
        return out;
      });
      const out = project(r, params);
      if (!prefer.includes('return=representation')) return send(res, 201, '');
      return single ? send(res, 201, out[0]) : send(res, 201, out);
    }
    if (req.method === 'PATCH') {
      const data = JSON.parse(body);
      const cols = Object.keys(data).filter((k) => data[k] !== undefined);
      cols.forEach((k) => values.push(data[k] !== null && typeof data[k] === 'object' ? JSON.stringify(data[k]) : data[k]));
      const where = parseFilters(params, values);
      const r = await asUser(claims, (c) => c.query(`update public.${table} set ${cols.map((k, i) => `${q(k)} = $${i + 1}`).join(', ')}${where} returning *`, values));
      const out = project(r.rows, params);
      if (!prefer.includes('return=representation')) return send(res, 204, '');
      return single ? (out.length === 1 ? send(res, 200, out[0]) : send(res, 406, { code: 'PGRST116', message: 'no rows' })) : send(res, 200, out);
    }
    if (req.method === 'DELETE') {
      const where = parseFilters(params, values);
      const r = await asUser(claims, (c) => c.query(`delete from public.${table}${where} returning *`, values));
      return prefer.includes('return=representation') ? send(res, 200, r.rows) : send(res, 204, '');
    }
  } catch (e) {
    const { status, body: b } = pgErr(e);
    return send(res, status, b);
  }
}

// ---------------- Auth ----------------
const userObj = (u) => ({ id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, app_metadata: { provider: 'email' }, user_metadata: {}, created_at: new Date().toISOString() });
function session(u) {
  const now = Math.floor(Date.now() / 1000);
  const access_token = sign({ sub: u.id, email: u.email, role: 'authenticated', aud: 'authenticated', exp: now + 3600, iat: now });
  return { access_token, token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: 'r.' + u.id, user: userObj(u) };
}
async function auth(req, res, url, body) {
  const p = url.pathname.replace('/auth/v1/', '');
  const j = body ? JSON.parse(body) : {};
  if (p === 'token') {
    const grant = url.searchParams.get('grant_type');
    let r;
    if (grant === 'password') r = await pool.query('select * from auth.users where lower(email) = lower($1) and pw = $2', [j.email, j.password]);
    else r = await pool.query('select * from auth.users where id::text = $1', [String(j.refresh_token || '').slice(2)]);
    if (!r.rows[0] || r.rows[0].banned) return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials', msg: 'Invalid login credentials', code: 'invalid_credentials' });
    return send(res, 200, session(r.rows[0]));
  }
  const claims = claimsFrom(req);
  if (p === 'user') {
    if (!claims.sub) return send(res, 401, { msg: 'not signed in' });
    const r = await pool.query('select * from auth.users where id = $1', [claims.sub]);
    if (req.method === 'PUT' && j.password) await pool.query('update auth.users set pw = $1 where id = $2', [j.password, claims.sub]);
    return send(res, 200, userObj(r.rows[0]));
  }
  if (p === 'logout') return send(res, 204, '');
  if (p === 'recover') return send(res, 200, {});
  return send(res, 404, { msg: 'not found' });
}

// ---------------- Storage ----------------
function multipartFile(buf, ctype) {
  const m = /boundary=(.+)$/.exec(ctype || '');
  if (!m) return buf;
  const boundary = Buffer.from('--' + m[1]);
  let start = 0;
  while ((start = buf.indexOf(boundary, start)) !== -1) {
    const next = buf.indexOf(boundary, start + boundary.length);
    if (next === -1) break;
    const part = buf.subarray(start + boundary.length + 2, next - 2);
    const headEnd = part.indexOf('\r\n\r\n');
    const head = part.subarray(0, headEnd).toString();
    if (/filename=/.test(head) || /name=""/.test(head)) return part.subarray(headEnd + 4);
    start = next;
  }
  return buf;
}
async function storage(req, res, url, raw) {
  const claims = claimsFrom(req);
  const rest = decodeURIComponent(url.pathname.replace('/storage/v1/object/', '').replace(/^authenticated\//, ''));
  const slash = rest.indexOf('/');
  const bucket = slash === -1 ? rest : rest.slice(0, slash);
  const name = slash === -1 ? '' : rest.slice(slash + 1);
  try {
    if (req.method === 'POST' || req.method === 'PUT') {
      await asUser(claims, (c) => c.query('insert into storage.objects (bucket_id, name) values ($1, $2)', [bucket, name]));
      const file = path.join(FILES, bucket, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, multipartFile(raw, req.headers['content-type']));
      return send(res, 200, { Key: `${bucket}/${name}`, Id: crypto.randomUUID() });
    }
    if (req.method === 'GET') {
      const r = await asUser(claims, (c) => c.query('select 1 from storage.objects where bucket_id = $1 and name = $2', [bucket, name]));
      if (!r.rowCount) return send(res, 400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
      const ext = path.extname(name).toLowerCase();
      return send(res, 200, fs.readFileSync(path.join(FILES, bucket, name)), { 'Content-Type': ext === '.pdf' ? 'application/pdf' : 'application/octet-stream' });
    }
    if (req.method === 'DELETE') {
      const { prefixes } = JSON.parse(raw.toString() || '{}');
      const r = await asUser(claims, (c) => c.query('delete from storage.objects where bucket_id = $1 and name = any($2) returning name', [bucket, prefixes || []]));
      for (const row of r.rows) fs.rmSync(path.join(FILES, bucket, row.name), { force: true });
      return send(res, 200, r.rows);
    }
  } catch (e) {
    return send(res, 400, { statusCode: '403', error: 'Unauthorized', message: e.message });
  }
}

// ---------------- Functions (manage-account) ----------------
async function functions(req, res, url, body) {
  const claims = claimsFrom(req);
  const { action, personId } = JSON.parse(body || '{}');
  try {
    const isAdmin = (await asUser(claims, (c) => c.query('select public.app_is_admin() a'))).rows[0].a;
    if (!isAdmin) return send(res, 403, { error: 'Only an administrator can do this.' });
    const svc = { role: 'service_role' };
    const p = (await asUser(svc, (c) => c.query('select * from public.people where id = $1', [personId]))).rows[0];
    if (action === 'invite') {
      if (!p.user_id) {
        const u = await pool.query(`insert into auth.users (email, pw) values ($1, 'Welcome12345') returning id`, [p.email]);
        await asUser(svc, (c) => c.query(`update public.people set user_id = $1, account_status = 'invited' where id = $2`, [u.rows[0].id, personId]));
      }
      return send(res, 200, { ok: true, message: `Setup email sent to ${p.email}` });
    }
    if (action === 'disable' || action === 'enable') {
      if (p.user_id) await pool.query('update auth.users set banned = $1 where id = $2', [action === 'disable', p.user_id]);
      await asUser(svc, (c) => c.query('update public.people set account_status = $1 where id = $2', [action === 'disable' ? 'disabled' : 'active', personId]));
      return send(res, 200, { ok: true, message: `Account ${action}d` });
    }
    if (action === 'delete') {
      await asUser(svc, (c) => c.query('delete from public.people where id = $1', [personId]));
      return send(res, 200, { ok: true, message: 'Deleted' });
    }
  } catch (e) {
    return send(res, 500, { error: e.message });
  }
}

http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', async () => {
    const raw = Buffer.concat(chunks);
    const url = new URL(req.url, `http://localhost:${PORT}`);
    if (req.method === 'OPTIONS') return send(res, 204, '');
    try {
      if (url.pathname.startsWith('/rest/v1/')) return await rest(req, res, url, raw.toString());
      if (url.pathname.startsWith('/auth/v1/')) return await auth(req, res, url, raw.toString());
      if (url.pathname.startsWith('/storage/v1/object')) return await storage(req, res, url, raw);
      if (url.pathname.startsWith('/functions/v1/')) return await functions(req, res, url, raw.toString());
      send(res, 404, { message: 'not found' });
    } catch (e) {
      console.error(e);
      send(res, 500, { message: e.message });
    }
  });
}).listen(PORT, () => console.log('mock supabase on', PORT));
