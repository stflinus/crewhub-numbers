import { GOOGLE_READONLY_SCOPE, GOOGLE_TOKEN_URL } from './manifest-source.ts';

export type ServiceAccount = {
  clientEmail: string;
  privateKey: string;
};

export function readServiceAccount(json: string): ServiceAccount | null {
  try {
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }
    const clientEmail = (parsed as { client_email?: unknown }).client_email;
    const privateKey = (parsed as { private_key?: unknown }).private_key;
    if (typeof clientEmail !== 'string' || clientEmail.trim() === '') {
      return null;
    }
    if (typeof privateKey !== 'string' || !privateKey.includes('PRIVATE KEY')) {
      return null;
    }
    return { clientEmail: clientEmail.trim(), privateKey };
  } catch {
    return null;
  }
}

function pemToBytes(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function base64UrlJson(value: unknown): string {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)));
}

export async function createServiceAccountAssertion(
  account: ServiceAccount,
  nowMs: number,
): Promise<string | null> {
  try {
    const key = await crypto.subtle.importKey(
      'pkcs8',
      pemToBytes(account.privateKey),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const issuedAt = Math.floor(nowMs / 1000);
    const header = base64UrlJson({ alg: 'RS256', typ: 'JWT' });
    const payload = base64UrlJson({
      iss: account.clientEmail,
      scope: GOOGLE_READONLY_SCOPE,
      aud: GOOGLE_TOKEN_URL,
      iat: issuedAt,
      exp: issuedAt + 3600,
    });
    const unsigned = `${header}.${payload}`;
    const signature = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      key,
      new TextEncoder().encode(unsigned),
    );
    return `${unsigned}.${base64Url(new Uint8Array(signature))}`;
  } catch {
    return null;
  }
}

export async function fetchGoogleAccessToken(
  account: ServiceAccount,
  fetchImpl: typeof fetch,
  nowMs: number,
): Promise<string | null> {
  const assertion = await createServiceAccountAssertion(account, nowMs);
  if (!assertion) {
    return null;
  }
  const response = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${encodeURIComponent(assertion)}`,
  });
  if (!response.ok) {
    return null;
  }
  try {
    const payload: unknown = await response.json();
    const token =
      payload && typeof payload === 'object'
        ? (payload as { access_token?: unknown }).access_token
        : null;
    return typeof token === 'string' && token !== '' ? token : null;
  } catch {
    return null;
  }
}
