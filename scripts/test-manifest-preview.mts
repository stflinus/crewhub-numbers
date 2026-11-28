import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import fs from 'node:fs';

import {
  createServiceAccountAssertion,
  readServiceAccount,
} from '../supabase/functions/_shared/google-access-token.ts';
import { interpretManifestPreview } from '../supabase/functions/_shared/interpret-manifest-preview.ts';
import {
  canPreviewManifest,
  rolesFromCurrentEmployee,
  runManifestPreview,
  type PreviewLogStage,
} from '../supabase/functions/_shared/manifest-preview-request.ts';
import {
  findVerifiedManifestSheet,
  manifestValuesUrl,
  MANIFEST_SHEET_ID,
  MANIFEST_SPREADSHEET_ID,
  MANIFEST_TAB,
} from '../supabase/functions/_shared/manifest-source.ts';
import {
  parseManifestGrid,
  previewLogSummary,
  type ManifestRecord,
} from '../supabase/functions/_shared/parse-manifest-sheet.ts';

const header = [
  'Booking ID',
  'First Name',
  'Last Name',
  'Email',
  '',
  'Cell',
  'Location',
  'Time',
  'Resort Name',
  'Caller Name',
  'Team',
  'Booking Date',
  'CONF/CXL',
  'SHOW',
  'SALESMAN',
  'AMOUNT',
  'POP/NQ REASON',
  'NOTES',
];

function row(cells: Record<number, unknown> = {}): unknown[] {
  const values = Array.from({ length: 18 }, () => '');
  for (const [index, value] of Object.entries(cells)) {
    values[Number(index)] = value as string;
  }
  return values;
}

const grid = [
  row({ 2: 'Opening' }),
  row({ 0: '00123', 1: 'SecretName', 2: 'One', 4: 'raw-e', 12: 'CXL', 13: 'pop', 15: '$1,200.00', 17: 'keep me', 18: 'ignore-me' }),
  [],
  ['Booking ID', 'Wednesday 3PM'],
  header,
  row({ 0: '00123', 1: 'SecretName', 2: 'Two', 13: 'YES', 15: '4500' }),
  ['', '', 'Beach Resort', 'Presenter Lee'],
  ['', 'Thursday 11AM'],
  header.map((label) => label.toLowerCase()),
  row({ 0: 'A-100', 13: 'maybe-later', 15: '' }),
  ['', 'Wednesday 7PM'],
  ['', 'Thursday 3PM'],
  ['', 'Wednesday 3 PM'],
];

const parsed = parseManifestGrid(grid);
const records = parsed.entries.filter((entry): entry is ManifestRecord => entry.kind === 'record');

assert.deepEqual(
  records.map((record) => [record.bookingId, record.lastName]),
  [
    ['00123', 'One'],
    ['00123', 'Two'],
    ['A-100', ''],
  ],
);
assert.deepEqual(
  records.map((record) => record.sourceRow),
  [2, 6, 10],
);
assert.equal(records[0] === records[1], false);
assert.equal(records[0]?.sectionLabel, null);
assert.equal(records[1]?.sectionLabel, 'Wednesday 3PM');
assert.equal(records[2]?.sectionLabel, 'Thursday 11AM');
assert.deepEqual(
  records.map((record) => record.showCode),
  ['pop', 'YES', 'maybe-later'],
);
assert.equal(records[0]?.salePrice, '$1,200.00');
assert.equal(records[1]?.salePrice, '4500');
assert.equal(records[2]?.salePrice, '');
assert.equal(records[0]?.confCxl, 'CXL');
assert.equal(records[0]?.columnE, 'raw-e');
assert.equal(records[0]?.firstName, 'SecretName');
assert.equal(JSON.stringify(records).includes('ignore-me'), false);
assert.equal(JSON.stringify(records).includes('paymentStatus'), false);
assert.equal(JSON.stringify(records).includes('officeStatus'), false);
assert.equal(JSON.stringify(records).includes('deed'), false);
assert.equal('employeeId' in (records[0] ?? {}), false);

const sessions = parsed.entries.filter((entry) => entry.kind === 'session');
assert.deepEqual(
  sessions.map((entry) => (entry.kind === 'session' ? `${entry.sourceRow}:${entry.label}` : '')),
  ['4:Wednesday 3PM', '8:Thursday 11AM', '11:Wednesday 7PM', '12:Thursday 3PM'],
);
const headings = parsed.entries.filter((entry) => entry.kind === 'heading');
assert.deepEqual(
  headings.map((entry) => (entry.kind === 'heading' ? `${entry.sourceRow}:${entry.text}` : '')),
  ['1:Opening', '7:Beach Resort · Presenter Lee', '13:Wednesday 3 PM'],
);
assert.deepEqual(parsed.counts, {
  headerRows: 2,
  blankRows: 1,
  sessionRows: 4,
  headingRows: 3,
  records: 3,
});
assert.equal(previewLogSummary(parsed.counts).includes('SecretName'), false);
assert.equal(previewLogSummary(parsed.counts).includes('00123'), false);

const numeric = parseManifestGrid([row({ 0: 12345, 13: 'NQ' })]);
const numericRecord = numeric.entries.find((entry) => entry.kind === 'record');
assert.equal(numericRecord?.kind === 'record' && numericRecord.bookingId, '12345');
assert.equal(numericRecord?.kind === 'record' && numericRecord.showCode, 'NQ');

const parserSource = fs.readFileSync(
  new URL('../supabase/functions/_shared/parse-manifest-sheet.ts', import.meta.url),
  'utf8',
);
assert.equal(/\b(99|100|169|170|252|253)\b/.test(parserSource), false);

assert.equal(canPreviewManifest(['admin']), true);
assert.equal(canPreviewManifest(['admin', 'rep']), true);
assert.equal(canPreviewManifest(['final_approver']), false);
assert.equal(canPreviewManifest(['rep']), false);
assert.equal(canPreviewManifest(['support']), false);
assert.equal(canPreviewManifest(['team_lead']), false);
assert.equal(canPreviewManifest([]), false);
assert.equal(canPreviewManifest(null), false);

assert.deepEqual(rolesFromCurrentEmployee([{ roles: ['admin'], given_name: 'SecretName' }]), ['admin']);
assert.equal(rolesFromCurrentEmployee([]), null);
assert.equal(rolesFromCurrentEmployee([{ roles: 'admin' }]), null);
assert.equal(rolesFromCurrentEmployee([{ roles: ['admin'] }, { roles: ['rep'] }]), null);

assert.equal(findVerifiedManifestSheet([{ sheetId: MANIFEST_SHEET_ID, title: MANIFEST_TAB }])?.title, MANIFEST_TAB);
assert.equal(
  findVerifiedManifestSheet([
    { sheetId: MANIFEST_SHEET_ID, title: 'Master Copy' },
    { sheetId: 1, title: MANIFEST_TAB },
  ]),
  null,
);
const valuesUrl = manifestValuesUrl();
assert.equal(valuesUrl.includes(MANIFEST_SPREADSHEET_ID), true);
assert.equal(valuesUrl.includes('FORMATTED_VALUE'), true);
assert.equal(valuesUrl.includes('A1%3AR1000'), true);
assert.equal(valuesUrl.includes(encodeURIComponent(`'${MANIFEST_TAB}'!A1:R1000`)), true);
assert.equal(valuesUrl.includes('Master'), false);
assert.equal(valuesUrl.includes('batchUpdate'), false);

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const account = readServiceAccount(JSON.stringify({ client_email: 'preview@example.com', private_key: pem }));
assert.ok(account);
assert.equal(readServiceAccount('{}'), null);
assert.equal(readServiceAccount('not-json'), null);

const assertion = await createServiceAccountAssertion(account, 1_700_000_000_000);
assert.ok(assertion);
assert.equal(assertion.includes('BEGIN PRIVATE KEY'), false);
const [encodedHeader, encodedPayload, encodedSignature] = assertion.split('.');
assert.ok(encodedHeader && encodedPayload && encodedSignature);
const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString()) as {
  iss: string;
  scope: string;
  aud: string;
  iat: number;
  exp: number;
};
assert.equal(payload.iss, 'preview@example.com');
assert.equal(payload.scope, 'https://www.googleapis.com/auth/spreadsheets.readonly');
assert.equal(payload.aud, 'https://oauth2.googleapis.com/token');
assert.equal(payload.exp, payload.iat + 3600);
const headerPart = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString()) as { alg: string };
assert.equal(headerPart.alg, 'RS256');
const verified = verify(
  'RSA-SHA256',
  Buffer.from(`${encodedHeader}.${encodedPayload}`),
  publicKey,
  Buffer.from(encodedSignature, 'base64url'),
);
assert.equal(verified, true);

type Call = { method: string; url: string; body: string; authorization: string };

function harness(options: {
  roles?: readonly string[] | null;
  rpcStatus?: number;
  serviceAccountJson?: string | null;
  metadata?: unknown;
  metadataStatus?: number;
  values?: unknown;
  valuesStatus?: number;
  valuesBody?: string;
  tokenStatus?: number;
  tokenBody?: unknown;
  throwOnGoogle?: boolean;
}) {
  const calls: Call[] = [];
  const logs: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? init.body : '';
    const authorization = new Headers(init?.headers).get('Authorization') ?? '';
    calls.push({ method, url, body, authorization });
    if (url.includes('sheets.googleapis.com') && options.throwOnGoogle) {
      throw new Error('SecretName leaked from sheets');
    }
    if (url.endsWith('/rest/v1/rpc/current_employee')) {
      if ((options.rpcStatus ?? 200) !== 200) {
        return new Response('nope', { status: options.rpcStatus ?? 500 });
      }
      const roles = options.roles ?? ['admin'];
      return Response.json([{ roles, given_name: 'SecretName' }]);
    }
    if (url.includes('oauth2.googleapis.com')) {
      if ((options.tokenStatus ?? 200) !== 200) {
        return new Response(options.valuesBody ?? 'SECRET-DUMP', { status: options.tokenStatus ?? 400 });
      }
      return Response.json(options.tokenBody ?? { access_token: 'ya29.test' });
    }
    if (url.includes('/values/')) {
      if ((options.valuesStatus ?? 200) !== 200) {
        return new Response(options.valuesBody ?? 'LEAKED-CELL', { status: options.valuesStatus ?? 403 });
      }
      return Response.json(options.values ?? { values: grid });
    }
    if ((options.metadataStatus ?? 200) !== 200) {
      return new Response('metadata failed', { status: options.metadataStatus ?? 500 });
    }
    return Response.json(
      options.metadata ?? {
        sheets: [
          { properties: { sheetId: 1, title: 'Master Copy' } },
          { properties: { sheetId: MANIFEST_SHEET_ID, title: MANIFEST_TAB } },
        ],
      },
    );
  };
  return {
    calls,
    logs,
    run(method = 'POST', authorization: string | null = 'Bearer user-token', serviceAccountJson = options.serviceAccountJson) {
      return runManifestPreview({
        method,
        authorization,
        supabaseUrl: 'https://example.supabase.co',
        supabaseAnonKey: 'anon-key',
        serviceAccountJson: serviceAccountJson === undefined ? JSON.stringify({ client_email: 'preview@example.com', private_key: pem }) : serviceAccountJson,
        fetchImpl,
        log(stage: PreviewLogStage, summary?: string) {
          logs.push(summary ? `${stage} ${summary}` : stage);
        },
        nowMs: 1_700_000_000_000,
      });
    },
  };
}

const getRequest = harness({});
const methodResult = await getRequest.run('GET');
assert.equal(methodResult.status, 405);
assert.equal(getRequest.calls.length, 0);

const signedOut = harness({});
const signedOutResult = await signedOut.run('POST', null);
assert.equal(signedOutResult.status, 401);
assert.equal(signedOut.calls.length, 0);

for (const roles of [['rep'], ['team_lead'], ['support'], ['final_approver'], []] as const) {
  const refused = harness({ roles });
  const result = await refused.run();
  assert.equal(result.status, 403);
  assert.equal(result.body && 'error' in result.body && result.body.error, 'admin_required');
  assert.equal(refused.calls.some((call) => call.url.includes('googleapis.com')), false);
  assert.equal(JSON.stringify(result.body).includes('SecretName'), false);
  assert.equal(refused.logs.join(' ').includes('SecretName'), false);
}

const missingCredential = harness({ serviceAccountJson: '  ' });
const missingResult = await missingCredential.run();
assert.equal(missingResult.status, 503);
assert.equal(missingCredential.calls.some((call) => call.url.includes('googleapis.com')), false);

const mismatch = harness({
  metadata: {
    sheets: [
      { properties: { sheetId: MANIFEST_SHEET_ID, title: 'Master Copy' } },
      { properties: { sheetId: 1, title: MANIFEST_TAB } },
    ],
  },
});
const mismatchResult = await mismatch.run();
assert.equal(mismatchResult.status, 502);
assert.equal(mismatch.calls.some((call) => call.url.includes('/values/')), false);
assert.equal(JSON.stringify(mismatchResult.body).includes('SecretName'), false);

const leakedValues = harness({ valuesStatus: 403, valuesBody: 'LEAKED-CELL' });
const leakedResult = await leakedValues.run();
assert.equal(leakedResult.status, 502);
assert.equal(JSON.stringify(leakedResult.body).includes('LEAKED-CELL'), false);
assert.equal(leakedValues.logs.join(' ').includes('LEAKED-CELL'), false);

const thrown = harness({ throwOnGoogle: true });
const thrownResult = await thrown.run();
assert.equal(thrownResult.status, 500);
assert.equal(JSON.stringify(thrownResult.body).includes('SecretName'), false);
assert.equal(thrown.logs.join(' '), 'failed');

const ready = harness({});
const readyResult = await ready.run();
assert.equal(readyResult.status, 200);
assert.equal(ready.calls[0]?.url, 'https://example.supabase.co/rest/v1/rpc/current_employee');
assert.equal(ready.calls[0]?.method, 'POST');
assert.equal(ready.calls[0]?.body, '{}');
assert.equal(ready.calls[0]?.authorization, 'Bearer user-token');
assert.equal(ready.calls[1]?.url, 'https://oauth2.googleapis.com/token');
assert.equal(ready.calls[1]?.body.includes('BEGIN PRIVATE KEY'), false);
assert.equal(
  decodeURIComponent(ready.calls[1]?.body ?? '').includes('urn:ietf:params:oauth:grant-type:jwt-bearer'),
  true,
);
assert.equal(ready.calls[2]?.method, 'GET');
assert.equal(ready.calls[2]?.authorization, 'Bearer ya29.test');
assert.equal(ready.calls[3]?.method, 'GET');
assert.equal(ready.calls[3]?.url.includes('/values/'), true);
assert.equal(ready.calls[3]?.url.includes('Master'), false);
assert.equal(ready.logs.some((line) => line.startsWith('ready records=3')), true);
assert.equal(ready.logs.join(' ').includes('SecretName'), false);
assert.equal(ready.logs.join(' ').includes('BEGIN PRIVATE KEY'), false);
if (!('entries' in readyResult.body)) {
  assert.fail('expected preview entries');
}
assert.equal(JSON.stringify(readyResult.body).includes('BEGIN PRIVATE KEY'), false);
const interpreted = interpretManifestPreview(readyResult.body);
assert.equal(interpreted.status, 'ready');
if (interpreted.status === 'ready') {
  assert.equal(interpreted.preview.entries.filter((entry) => entry.kind === 'record').length, 3);
}
assert.equal(interpretManifestPreview({ ...readyResult.body, spreadsheetId: 'other-sheet' }).status, 'invalid');
assert.equal(
  interpretManifestPreview({
    ...readyResult.body,
    entries: [{ kind: 'record', paymentStatus: 'Paid in Full', sourceRow: 2, bookingId: '00123' }],
  }).status,
  'invalid',
);

for (const relativePath of [
  'lib/load-manifest-preview.ts',
  'components/manifest-preview.tsx',
  'app/(app)/manifest-preview.tsx',
]) {
  const source = fs.readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8');
  assert.equal(source.includes('GOOGLE_SERVICE_ACCOUNT'), false);
  assert.equal(source.includes('private_key'), false);
  assert.equal(source.includes('console.log'), false);
}

console.log('manifest_preview_checks_passed');
