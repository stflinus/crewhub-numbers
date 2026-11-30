import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import fs from 'node:fs';

import { attendedSalesmanTokens } from '../lib/manifest-preview-summary.ts';

import {
  createServiceAccountAssertion,
  readServiceAccount,
} from '../supabase/functions/_shared/google-access-token.ts';
import { interpretManifestPreview } from '../supabase/functions/_shared/interpret-manifest-preview.ts';
import {
  canPreviewManifest,
  classifyManifestBody,
  dispatchManifestRequest,
  readManifestImportAction,
  readManifestPaySave,
  resolveWrittenBooking,
  rolesFromCurrentEmployee,
  runManifestPreview,
  serveManifestPreview,
  type PreviewLogStage,
} from '../supabase/functions/_shared/manifest-preview-request.ts';
import {
  findVerifiedManifestSheet,
  manifestValuesUrl,
  matchVerifiedShows,
  showDatesFromTitle,
  tabCoverage,
  VERIFIED_MANIFEST_SHOWS,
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
assert.deepEqual(parsed.outsideColumnRows, [2]);
assert.equal(parsed.teamLeadCell, '');
const leadGrid = Array.from({ length: 12 }, () => row());
leadGrid[11] = row({ 4: ' Shane ' });
assert.equal(parseManifestGrid(leadGrid).teamLeadCell, 'Shane');
assert.equal(parseManifestGrid(leadGrid.slice(0, 11)).teamLeadCell, null);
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
const valuesUrl = manifestValuesUrl('A1:R1000');
assert.equal(valuesUrl.includes(MANIFEST_SPREADSHEET_ID), true);
assert.equal(valuesUrl.includes('FORMATTED_VALUE'), true);
assert.equal(valuesUrl.includes('A1%3AR1000'), true);
assert.equal(valuesUrl.includes(encodeURIComponent(`'${MANIFEST_TAB}'!A1:R1000`)), true);
assert.equal(valuesUrl.includes('Master'), false);
assert.equal(valuesUrl.includes('batchUpdate'), false);
assert.equal(tabCoverage(1500, 26).complete, true);
assert.equal(tabCoverage(1500, 26).requestedRange, 'A1:Z1500');
assert.equal(tabCoverage(null, null).complete, false);
assert.equal(tabCoverage(null, null).requestedRange, 'A1:R1000');
assert.equal(tabCoverage(1000, 18).requestedRows >= 1000, true);
assert.equal(tabCoverage(1000, 18).requestedColumns >= 18, true);
assert.deepEqual(showDatesFromTitle('FL 11/18-11/19', 2026), { showStart: '2026-11-18', showEnd: '2026-11-19' });
assert.deepEqual(showDatesFromTitle('TX 11/11-11/12', 2026), { showStart: '2026-11-11', showEnd: '2026-11-12' });
assert.deepEqual(
  VERIFIED_MANIFEST_SHOWS.map((show) => show.sheetId),
  [388144267, 545821852],
);
assert.equal(
  matchVerifiedShows([{ sheetId: 388144267, title: 'Master Copy', rowCount: null, columnCount: null }]).matched.length,
  0,
);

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

function allowedHeader(response: Response, name: string): string {
  return response.headers.get(name) ?? '';
}

const preflightProbe = harness({});
let preflightRan = false;
const preflight = await serveManifestPreview('OPTIONS', async () => {
  preflightRan = true;
  return preflightProbe.run('OPTIONS');
});
assert.equal(preflightRan, false);
assert.equal(preflightProbe.calls.length, 0);
assert.equal(preflightProbe.logs.length, 0);
assert.equal(preflight.status, 204);
assert.equal(await preflight.text(), '');
assert.equal(allowedHeader(preflight, 'access-control-allow-origin'), '*');
assert.equal(allowedHeader(preflight, 'access-control-allow-methods'), 'POST, OPTIONS');
assert.deepEqual(
  allowedHeader(preflight, 'access-control-allow-headers').split(',').map((part) => part.trim()),
  ['apikey', 'authorization', 'content-type', 'x-client-info'],
);

const authorizedPreview = harness({});
const authorizedResponse = await serveManifestPreview('POST', () => authorizedPreview.run());
assert.equal(authorizedResponse.status, 200);
assert.equal(allowedHeader(authorizedResponse, 'access-control-allow-origin'), '*');
assert.equal(allowedHeader(authorizedResponse, 'content-type'), 'application/json');
assert.equal(authorizedPreview.calls.some((call) => call.url.includes('oauth2.googleapis.com')), true);
assert.equal(
  authorizedPreview.calls.filter((call) => call.url.includes('sheets.googleapis.com')).every((call) => call.method === 'GET'),
  true,
);

const unauthorizedPreview = harness({});
const unauthorizedResponse = await serveManifestPreview('POST', () => unauthorizedPreview.run('POST', null));
assert.equal(unauthorizedResponse.status, 401);
assert.equal(allowedHeader(unauthorizedResponse, 'access-control-allow-origin'), '*');
assert.equal(allowedHeader(unauthorizedResponse, 'access-control-allow-methods'), 'POST, OPTIONS');
assert.deepEqual(await unauthorizedResponse.json(), { error: 'sign_in_required' });
assert.equal(unauthorizedPreview.calls.length, 0);

const forbiddenPreview = harness({ roles: ['rep'] });
const forbiddenResponse = await serveManifestPreview('POST', () => forbiddenPreview.run());
assert.equal(forbiddenResponse.status, 403);
assert.equal(allowedHeader(forbiddenResponse, 'access-control-allow-origin'), '*');
assert.deepEqual(await forbiddenResponse.json(), { error: 'admin_required' });
assert.equal(forbiddenPreview.calls.some((call) => call.url.includes('googleapis.com')), false);

const methodResponse = await serveManifestPreview('GET', () => harness({}).run('GET'));
assert.equal(methodResponse.status, 405);
assert.equal(allowedHeader(methodResponse, 'access-control-allow-origin'), '*');

const functionSource = fs.readFileSync(
  new URL('../supabase/functions/manifest-preview/index.ts', import.meta.url),
  'utf8',
);
const preflightCall = functionSource.indexOf('manifestPreviewPreflightResponse');
const previewCall = functionSource.indexOf('dispatchManifestRequest({');
assert.equal(preflightCall >= 0 && previewCall > preflightCall, true);
assert.equal(functionSource.includes('request.text()'), true);
assert.equal(functionSource.includes('--no-verify-jwt'), false);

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
const fullTab = harness({
  metadata: {
    sheets: [
      {
        properties: {
          sheetId: MANIFEST_SHEET_ID,
          title: MANIFEST_TAB,
          gridProperties: { rowCount: 1500, columnCount: 26 },
        },
      },
    ],
  },
});
const fullTabResult = await fullTab.run();
assert.equal(fullTabResult.status, 200);
assert.equal(fullTab.calls.some((call) => decodeURIComponent(call.url).includes('A1:Z1500')), true);
assert.equal(fullTab.calls.some((call) => call.url.includes('A1:R1000')), false);
if (!('coverage' in fullTabResult.body)) {
  assert.fail('expected tab coverage');
}
assert.equal(fullTabResult.body.coverage.complete, true);
assert.equal(fullTabResult.body.coverage.gridRows, 1500);
assert.equal(fullTabResult.body.coverage.gridColumns, 26);
const bothShows = harness({
  metadata: {
    sheets: [
      {
        properties: {
          sheetId: 388144267,
          title: 'FL 11/18-11/19',
          gridProperties: { rowCount: 40, columnCount: 18 },
        },
      },
      {
        properties: {
          sheetId: 545821852,
          title: 'TX 11/11-11/12',
          gridProperties: { rowCount: 20, columnCount: 18 },
        },
      },
    ],
  },
});
const bothResult = await bothShows.run();
assert.equal(bothResult.status, 200);
const valueCalls = bothShows.calls.filter((call) => call.url.includes('/values/')).map((call) => decodeURIComponent(call.url));
assert.equal(valueCalls.some((url) => url.includes("'FL 11/18-11/19'!A1:R40")), true);
assert.equal(valueCalls.some((url) => url.includes("'TX 11/11-11/12'!A1:R20")), true);
if (!('missingShows' in bothResult.body)) {
  assert.fail('expected missing shows');
}
assert.equal(bothResult.body.missingShows.length, 0);
if (!('shows' in bothResult.body)) {
  assert.fail('expected shows');
}
assert.deepEqual(
  bothResult.body.shows.map((show) => [show.tab, show.showStart, show.showEnd]),
  [
    ['FL 11/18-11/19', '2026-11-18', '2026-11-19'],
    ['TX 11/11-11/12', '2026-11-11', '2026-11-12'],
  ],
);
assert.equal(ready.logs.join(' ').includes('SecretName'), false);
assert.equal(ready.logs.join(' ').includes('BEGIN PRIVATE KEY'), false);
if (!('entries' in readyResult.body)) {
  assert.fail('expected preview entries');
}
assert.equal(JSON.stringify(readyResult.body).includes('BEGIN PRIVATE KEY'), false);
const interpreted = interpretManifestPreview(readyResult.body);
assert.equal(interpreted.status, 'ready');
if (interpreted.status === 'ready') {
  assert.equal(interpreted.preview.teamLeadCell, '');
}
const withoutLead = { ...readyResult.body } as { teamLeadCell?: unknown; shows?: unknown; missingShows?: unknown };
delete withoutLead.teamLeadCell;
delete withoutLead.shows;
delete withoutLead.missingShows;
const omittedLead = interpretManifestPreview(withoutLead);
assert.equal(omittedLead.status, 'ready');
if (omittedLead.status === 'ready') {
  assert.equal(omittedLead.preview.teamLeadCell, null);
}
const invalidLead = interpretManifestPreview({
  ...readyResult.body,
  shows:
    'shows' in readyResult.body
      ? readyResult.body.shows.map((show, index) => (index === 0 ? { ...show, teamLeadCell: 12 } : show))
      : [],
});
assert.equal(invalidLead.status, 'ready');
if (invalidLead.status === 'ready') {
  assert.equal(invalidLead.preview.teamLeadCell, null);
  assert.equal(invalidLead.preview.entries.filter((entry) => entry.kind === 'record').length, 3);
}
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
  'lib/manifest-preview-summary.ts',
  'components/manifest-preview.tsx',
  'app/(app)/manifest-preview.tsx',
]) {
  const source = fs.readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8');
  assert.equal(source.includes('GOOGLE_SERVICE_ACCOUNT'), false);
  assert.equal(source.includes('private_key'), false);
  assert.equal(source.includes('console.log'), false);
}

function attendedRecord(showCode: string, salesman: string): ManifestRecord {
  return {
    kind: 'record',
    sourceRow: 2,
    sectionLabel: null,
    bookingId: 'B-1',
    firstName: '',
    lastName: '',
    email: '',
    columnE: '',
    cell: '',
    location: '',
    time: '',
    resortName: '',
    callerName: '',
    team: '',
    bookingDate: '',
    confCxl: '',
    showCode,
    salesman,
    salePrice: '',
    popNqReason: '',
    notes: '',
  };
}

assert.deepEqual(
  attendedSalesmanTokens([
    attendedRecord('YES', ' Pat / Sam '),
    attendedRecord('POP', 'Sam\\Ada'),
    attendedRecord('NQ', 'Ada & Pat'),
    attendedRecord('CXL', 'Skipped'),
    attendedRecord('yes', 'Lower'),
    attendedRecord('YES', '  /  '),
    { kind: 'session', sourceRow: 1, label: 'Wednesday 3PM' },
  ]),
  ['Pat', 'Sam', 'Ada'],
);

const previewUi = fs.readFileSync(new URL('../components/manifest-preview.tsx', import.meta.url), 'utf8');
assert.equal(previewUi.includes('attendedSalesmanTokens'), true);
assert.equal(previewUi.includes('loadManifestPreview'), true);
assert.equal(previewUi.includes('Row counts'), true);
assert.equal(previewUi.includes('Salesman tokens'), true);
assert.equal(previewUi.includes('YES, POP, and NQ'), true);
assert.equal(previewUi.includes('apply_tour_import'), false);
for (const contactLabel of ['Email', 'Cell', 'firstName', 'lastName', 'bookingId', 'Location', 'Caller']) {
  assert.equal(previewUi.includes(contactLabel), false);
}
const previewScreen = fs.readFileSync(new URL('../app/(app)/manifest-preview.tsx', import.meta.url), 'utf8');
assert.equal(previewScreen.includes('href="/"'), true);
assert.equal(previewScreen.includes('components/manifest-preview'), false);
assert.equal(previewScreen.includes('screen="manifest-preview"'), false);
const previewLoad = fs.readFileSync(new URL('../lib/load-manifest-preview.ts', import.meta.url), 'utf8');
assert.equal(previewLoad.includes("functions.invoke('manifest-preview'"), true);
assert.equal(previewLoad.includes('body: {}'), true);

const paySaveClient = fs.readFileSync(new URL('../lib/set-manifest-pay-inputs.ts', import.meta.url), 'utf8');
assert.equal(paySaveClient.includes("functions.invoke('manifest-preview'"), true);
assert.equal(paySaveClient.includes('rpc('), false);
for (const forbidden of ['salePrice', 'showCode', 'salesmanText', 'salesman', 'category']) {
  assert.equal(paySaveClient.includes(forbidden), false);
}

function payInputs(extra: Record<string, unknown> = {}) {
  return {
    spreadsheetId: MANIFEST_SPREADSHEET_ID,
    sheetId: 388144267,
    showName: 'FL 11/18-11/19',
    bookingId: 'FL-100',
    paidOffCount: 0,
    mortgagedCount: 1,
    creditCardPreauthorization: false,
    checkOvernightedBeforeFriday: false,
    rescissionCleared: false,
    ...extra,
  };
}

const floridaValues = {
  values: [
    header,
    row({ 0: 'FL-100', 13: 'YES', 14: 'Shane / Roger', 15: '$6,400.00' }),
    row({ 0: 'FL-220', 13: 'YES', 14: 'Shane', 15: '2200' }),
  ],
};
const duplicateValues = {
  values: [
    header,
    row({ 0: 'FL-100', 13: 'YES', 14: 'Shane / Roger', 15: '$6,400.00' }),
    row({ 0: 'FL-100', 13: 'NQ', 14: 'Taylor', 15: '1.00' }),
  ],
};

assert.equal(readManifestPaySave(payInputs({ salePrice: '1.00', showCode: 'NQ', salesmanText: 'Taylor' })).ok, false);
assert.equal(classifyManifestBody('{}').status, 'preview');
assert.equal(classifyManifestBody(JSON.stringify(payInputs())).status, 'save');
assert.equal(resolveWrittenBooking([], 'FL-100').status, 'missing');
assert.equal(
  resolveWrittenBooking(
    [
      { kind: 'record', bookingId: 'FL-100', showCode: 'YES', salesman: 'Shane / Roger', salePrice: '$6,400.00' },
      { kind: 'record', bookingId: 'FL-100', showCode: 'NQ', salesman: 'Taylor', salePrice: '1.00' },
    ],
    'FL-100',
  ).status,
  'duplicate',
);
const resolved = resolveWrittenBooking(
  [{ kind: 'record', bookingId: 'FL-100', showCode: 'YES', salesman: ' Shane / Roger ', salePrice: '$6,400.00' }],
  'FL-100',
);
assert.deepEqual(resolved, { status: 'ready', showCode: 'YES', salesman: 'Shane / Roger', salePrice: '6400.00' });

function saveHarness(values: unknown, roles: readonly string[] = ['admin']) {
  const calls: Call[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? init.body : '';
    const authorization = new Headers(init?.headers).get('Authorization') ?? '';
    calls.push({ method, url, body, authorization });
    if (url.endsWith('/rest/v1/rpc/current_employee')) {
      return Response.json([{ roles }]);
    }
    if (url.endsWith('/rest/v1/rpc/set_manifest_pay_inputs')) {
      return Response.json([{ manifest_id: '99999999-9999-4999-8999-999999999999' }]);
    }
    if (url.includes('oauth2.googleapis.com')) {
      return Response.json({ access_token: 'ya29.test' });
    }
    if (url.includes('/values/')) {
      return Response.json(values);
    }
    return Response.json({
      sheets: [
        {
          properties: {
            sheetId: 388144267,
            title: 'FL 11/18-11/19',
            gridProperties: { rowCount: 40, columnCount: 18 },
          },
        },
      ],
    });
  };
  return {
    calls,
    run(body: unknown) {
      return dispatchManifestRequest({
        method: 'POST',
        authorization: 'Bearer user-token',
        bodyText: JSON.stringify(body),
        supabaseUrl: 'https://example.supabase.co',
        supabaseAnonKey: 'anon-key',
        serviceRoleKey: 'service-role-key',
        serviceAccountJson: JSON.stringify({ client_email: 'preview@example.com', private_key: pem }),
        fetchImpl,
        log() {},
        nowMs: 1_700_000_000_000,
      });
    },
  };
}

const tampered = saveHarness(floridaValues);
const tamperedResult = await tampered.run(payInputs({ salePrice: '1.00', showCode: 'NQ', salesman: 'Taylor' }));
assert.equal(tamperedResult.status, 400);
assert.equal(tamperedResult.body && 'error' in tamperedResult.body && tamperedResult.body.error, 'invalid_pay_inputs');
assert.equal(tampered.calls.length, 0);

const saved = saveHarness(floridaValues);
const savedResult = await saved.run(payInputs());
assert.equal(savedResult.status, 200);
assert.deepEqual(savedResult.body, { manifestId: '99999999-9999-4999-8999-999999999999' });
assert.equal(saved.calls.filter((call) => call.url.includes('sheets.googleapis.com')).every((call) => call.method === 'GET'), true);
assert.equal(saved.calls[0]?.authorization, 'Bearer user-token');
const storedCall = saved.calls.find((call) => call.url.endsWith('/rest/v1/rpc/set_manifest_pay_inputs'));
assert.equal(storedCall?.authorization, 'Bearer service-role-key');
const storedBody = JSON.parse(storedCall?.body ?? '{}') as Record<string, unknown>;
assert.equal(storedBody.sale_price, '6400.00');
assert.equal(storedBody.show_code, 'YES');
assert.equal(storedBody.salesman_text, 'Shane / Roger');
assert.equal(storedBody.booking_id, 'FL-100');
assert.equal(JSON.stringify(storedBody).includes('Taylor'), false);
assert.equal(JSON.stringify(storedBody).includes('1.00'), false);
assert.equal(JSON.stringify(storedBody).includes('NQ'), false);

const absent = saveHarness(floridaValues);
const absentResult = await absent.run(payInputs({ bookingId: 'FL-404' }));
assert.equal(absentResult.status, 422);
assert.equal(absentResult.body && 'error' in absentResult.body && absentResult.body.error, 'booking_not_found');
assert.equal(absent.calls.some((call) => call.url.includes('set_manifest_pay_inputs')), false);

const duplicate = saveHarness(duplicateValues);
const duplicateResult = await duplicate.run(payInputs());
assert.equal(duplicateResult.status, 422);
assert.equal(duplicateResult.body && 'error' in duplicateResult.body && duplicateResult.body.error, 'booking_duplicate');
assert.equal(duplicate.calls.some((call) => call.url.includes('set_manifest_pay_inputs')), false);

const supportSave = saveHarness(floridaValues, ['support']);
const supportResult = await supportSave.run(payInputs());
assert.equal(supportResult.status, 403);
assert.equal(supportSave.calls.some((call) => call.url.includes('googleapis.com')), false);
assert.equal(supportSave.calls.some((call) => call.url.includes('set_manifest_pay_inputs')), false);

const importClient = fs.readFileSync(new URL('../lib/import-manifest-deals.ts', import.meta.url), 'utf8');
assert.equal(importClient.includes("action: 'import-written-deals'"), true);
assert.equal(importClient.includes('salePrice'), false);
assert.equal(importClient.includes('salesman'), false);
assert.equal(readManifestImportAction({ action: 'import-written-deals' }), true);
assert.equal(readManifestImportAction({ action: 'import-written-deals', salePrice: '1.00' }), false);
assert.equal(classifyManifestBody(JSON.stringify({ action: 'import-written-deals', salesman: 'Taylor' })).status, 'invalid');

function importHarness(florida: unknown, texas: unknown, roles: readonly string[] = ['admin']) {
  const calls: Call[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? init.body : '';
    const authorization = new Headers(init?.headers).get('Authorization') ?? '';
    calls.push({ method, url, body, authorization });
    if (url.endsWith('/rest/v1/rpc/current_employee')) {
      return Response.json([{ roles }]);
    }
    if (url.endsWith('/rest/v1/rpc/import_verified_manifest_deals')) {
      const payload = JSON.parse(body) as { payload?: { shows?: { sheetId?: number; records?: unknown[] }[] } };
      const shows = payload.payload?.shows ?? [];
      return Response.json(
        shows.map((show) => ({
          sheet_id: show.sheetId,
          deal_count: show.records?.length ?? 0,
          sale_cents: show.sheetId === 388144267 ? 640000 : 0,
        })),
      );
    }
    if (url.includes('oauth2.googleapis.com')) {
      return Response.json({ access_token: 'ya29.test' });
    }
    if (url.includes('/values/')) {
      const decoded = decodeURIComponent(url);
      return Response.json(decoded.includes('TX 11/11-11/12') ? texas : florida);
    }
    return Response.json({
      sheets: [
        {
          properties: {
            sheetId: 388144267,
            title: 'FL 11/18-11/19',
            gridProperties: { rowCount: 40, columnCount: 18 },
          },
        },
        {
          properties: {
            sheetId: 545821852,
            title: 'TX 11/11-11/12',
            gridProperties: { rowCount: 20, columnCount: 18 },
          },
        },
      ],
    });
  };
  return {
    calls,
    run(body: unknown) {
      return dispatchManifestRequest({
        method: 'POST',
        authorization: 'Bearer user-token',
        bodyText: JSON.stringify(body),
        supabaseUrl: 'https://example.supabase.co',
        supabaseAnonKey: 'anon-key',
        serviceRoleKey: 'service-role-key',
        serviceAccountJson: JSON.stringify({ client_email: 'preview@example.com', private_key: pem }),
        fetchImpl,
        log() {},
        nowMs: 1_700_000_000_000,
      });
    },
  };
}

const floridaWritten = {
  values: [
    header,
    row({ 0: 'FL-100', 1: 'Pat', 2: 'Client', 13: 'YES', 14: 'Shane / Roger', 15: '$6,400.00' }),
    row({ 0: 'FL-CONF', 13: 'CONF', 14: 'Taylor', 15: '1.00' }),
  ],
};
const texasEmpty = { values: [header] };
const floridaDuplicate = {
  values: [
    header,
    row({ 0: 'FL-100', 13: 'YES', 14: 'Shane / Roger', 15: '$6,400.00' }),
    row({ 0: 'FL-100', 13: 'NQ', 14: 'Taylor', 15: '1.00' }),
  ],
};

const tamperedImport = importHarness(floridaWritten, texasEmpty);
const tamperedImportResult = await tamperedImport.run({ action: 'import-written-deals', salePrice: '1.00', showCode: 'NQ', salesman: 'Taylor' });
assert.equal(tamperedImportResult.status, 400);
assert.equal(tamperedImport.calls.length, 0);

const imported = importHarness(floridaWritten, texasEmpty);
const importedResult = await imported.run({ action: 'import-written-deals' });
assert.equal(importedResult.status, 200);
assert.deepEqual(importedResult.body, { dealCount: 1, saleCents: 640000 });
assert.equal(imported.calls.filter((call) => call.url.includes('sheets.googleapis.com')).every((call) => call.method === 'GET'), true);
const importCall = imported.calls.find((call) => call.url.endsWith('/rest/v1/rpc/import_verified_manifest_deals'));
assert.equal(importCall?.authorization, 'Bearer service-role-key');
const importBody = JSON.parse(importCall?.body ?? '{}') as {
  payload?: { shows?: { records?: { salePrice?: string; salesman?: string; showCode?: string }[] }[] };
};
const importedRecord = importBody.payload?.shows?.[0]?.records?.[0];
assert.equal(importedRecord?.salePrice, '6400.00');
assert.equal(importedRecord?.showCode, 'YES');
assert.equal(importedRecord?.salesman, 'Shane / Roger');
assert.equal(JSON.stringify(importBody).includes('Taylor'), false);
assert.equal(JSON.stringify(importBody).includes('1.00'), false);

const duplicateImport = importHarness(floridaDuplicate, texasEmpty);
const duplicateImportResult = await duplicateImport.run({ action: 'import-written-deals' });
assert.equal(duplicateImportResult.status, 422);
assert.equal(duplicateImportResult.body && 'error' in duplicateImportResult.body && duplicateImportResult.body.error, 'booking_duplicate');
assert.equal(duplicateImport.calls.some((call) => call.url.includes('import_verified_manifest_deals')), false);

const supportImport = importHarness(floridaWritten, texasEmpty, ['support']);
const supportImportResult = await supportImport.run({ action: 'import-written-deals' });
assert.equal(supportImportResult.status, 403);
assert.equal(supportImport.calls.some((call) => call.url.includes('googleapis.com')), false);

console.log('manifest_preview_checks_passed');
