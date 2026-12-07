// Receipt upload. Deploy with JWT verification on.
// The signed-in person cannot write a receipt directly. This function checks the
// file signature and size, then stores the object with the service role.
import {
  RECEIPT_CONTENT_TYPE,
  RECEIPT_MAX_BYTES,
  RECEIPT_SIGN_IN,
  RECEIPT_TOO_LARGE,
  RECEIPT_TYPE,
  receiptKindFromBytes,
  receiptRejection,
  receiptStorageName,
} from '../_shared/receipt-file.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve: (handler: (request: Request) => Response | Promise<Response>) => void;
};

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-receipt-name',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

function receiptName(value: string | null): string {
  if (!value) return '';
  try {
    return decodeURIComponent(value).replace(/[\r\n]/g, '').slice(0, 200);
  } catch {
    return '';
  }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'This receipt could not be uploaded.' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const authorization = request.headers.get('Authorization') ?? '';
  if (!supabaseUrl || !anonKey || !serviceKey || !authorization.toLowerCase().startsWith('bearer ')) {
    return json({ error: RECEIPT_SIGN_IN }, 401);
  }

  const declared = Number(request.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > RECEIPT_MAX_BYTES) return json({ error: RECEIPT_TOO_LARGE }, 400);

  const userHeaders = { Authorization: authorization, apikey: anonKey };
  const meResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/app_me`, {
    method: 'POST',
    headers: { ...userHeaders, 'Content-Type': 'application/json' },
    body: '{}',
  });
  const mePayload: unknown = await meResponse.json().catch(() => null);
  const personId = typeof mePayload === 'string' ? mePayload : '';
  if (!meResponse.ok || !/^[0-9a-f-]{36}$/i.test(personId)) return json({ error: RECEIPT_SIGN_IN }, 401);

  const bytes = new Uint8Array(await request.arrayBuffer());
  const fileName = receiptName(request.headers.get('x-receipt-name'));
  const rejection = receiptRejection(fileName, bytes.byteLength, bytes);
  if (rejection) return json({ error: rejection }, 400);
  const kind = receiptKindFromBytes(bytes);
  if (!kind) return json({ error: RECEIPT_TYPE }, 400);

  const path = `${personId}/${globalThis.crypto.randomUUID()}-${receiptStorageName(fileName)}`;
  const encoded = path.split('/').map((segment) => encodeURIComponent(segment)).join('/');
  const stored = await fetch(`${supabaseUrl}/storage/v1/object/receipts/${encoded}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${serviceKey}`,
      apikey: serviceKey,
      'Content-Type': RECEIPT_CONTENT_TYPE[kind],
      'x-upsert': 'false',
    },
    body: bytes,
  });
  if (!stored.ok) {
    await stored.body?.cancel();
    return json({ error: 'This receipt could not be uploaded.' }, 400);
  }
  await stored.body?.cancel();
  return json({ path });
});
