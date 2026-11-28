import { fetchGoogleAccessToken, readServiceAccount } from './google-access-token.ts';
import {
  findVerifiedManifestSheet,
  manifestMetadataUrl,
  manifestValuesUrl,
  MANIFEST_RANGE,
  MANIFEST_SHEET_ID,
  MANIFEST_SPREADSHEET_ID,
  MANIFEST_TAB,
  rowsFromValues,
  sheetsFromMetadata,
} from './manifest-source.ts';
import { parseManifestGrid, previewLogSummary, type ManifestGridPreview } from './parse-manifest-sheet.ts';

export type PreviewLogStage =
  | 'method-not-allowed'
  | 'unauthorized'
  | 'forbidden'
  | 'missing-google-credentials'
  | 'google-token-failed'
  | 'google-metadata-failed'
  | 'sheet-mismatch'
  | 'google-values-failed'
  | 'failed'
  | 'ready';

export type ManifestPreviewSuccess = {
  spreadsheetId: typeof MANIFEST_SPREADSHEET_ID;
  tab: typeof MANIFEST_TAB;
  sheetId: typeof MANIFEST_SHEET_ID;
  range: typeof MANIFEST_RANGE;
  counts: ManifestGridPreview['counts'];
  entries: ManifestGridPreview['entries'];
};

export type ManifestPreviewResult = {
  status: number;
  body: { error: string } | ManifestPreviewSuccess;
};

function failure(status: number, error: string): ManifestPreviewResult {
  return { status, body: { error } };
}

export function rolesFromCurrentEmployee(data: unknown): readonly string[] | null {
  if (!Array.isArray(data) || data.length !== 1) {
    return null;
  }
  const row = data[0];
  if (!row || typeof row !== 'object') {
    return null;
  }
  const roles = (row as { roles?: unknown }).roles;
  if (!Array.isArray(roles) || !roles.every((role) => typeof role === 'string')) {
    return null;
  }
  return roles;
}

export function canPreviewManifest(roles: readonly string[] | null): boolean {
  return roles?.includes('admin') ?? false;
}

async function readVerifiedGrid(
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<{ ok: true; rows: unknown[][] } | { ok: false; stage: PreviewLogStage }> {
  const metadataResponse = await fetchImpl(manifestMetadataUrl(), {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!metadataResponse.ok) {
    return { ok: false, stage: 'google-metadata-failed' };
  }
  let metadata: unknown;
  try {
    metadata = await metadataResponse.json();
  } catch {
    return { ok: false, stage: 'google-metadata-failed' };
  }
  if (!findVerifiedManifestSheet(sheetsFromMetadata(metadata))) {
    return { ok: false, stage: 'sheet-mismatch' };
  }

  const valuesResponse = await fetchImpl(manifestValuesUrl(), {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!valuesResponse.ok) {
    return { ok: false, stage: 'google-values-failed' };
  }
  try {
    const rows = rowsFromValues(await valuesResponse.json());
    if (!rows) {
      return { ok: false, stage: 'google-values-failed' };
    }
    return { ok: true, rows };
  } catch {
    return { ok: false, stage: 'google-values-failed' };
  }
}

async function callerRoles(
  authorization: string,
  supabaseUrl: string,
  supabaseAnonKey: string,
  fetchImpl: typeof fetch,
): Promise<readonly string[] | null> {
  const response = await fetchImpl(`${supabaseUrl}/rest/v1/rpc/current_employee`, {
    method: 'POST',
    headers: {
      apikey: supabaseAnonKey,
      Authorization: authorization,
      'Content-Type': 'application/json',
    },
    body: '{}',
  });
  if (!response.ok) {
    return null;
  }
  try {
    return rolesFromCurrentEmployee(await response.json());
  } catch {
    return null;
  }
}

export async function runManifestPreview(input: {
  method: string;
  authorization: string | null;
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
  serviceAccountJson: string | null;
  fetchImpl: typeof fetch;
  log: (stage: PreviewLogStage, summary?: string) => void;
  nowMs?: number;
}): Promise<ManifestPreviewResult> {
  try {
    if (input.method !== 'POST') {
      input.log('method-not-allowed');
      return failure(405, 'method_not_allowed');
    }
    if (!input.authorization?.startsWith('Bearer ') || input.authorization.trim() === 'Bearer') {
      input.log('unauthorized');
      return failure(401, 'sign_in_required');
    }
    if (!input.supabaseUrl || !input.supabaseAnonKey) {
      input.log('failed');
      return failure(500, 'manifest_preview_failed');
    }

    const roles = await callerRoles(
      input.authorization,
      input.supabaseUrl,
      input.supabaseAnonKey,
      input.fetchImpl,
    );
    if (!canPreviewManifest(roles)) {
      input.log('forbidden');
      return failure(403, 'admin_required');
    }
    if (!input.serviceAccountJson?.trim()) {
      input.log('missing-google-credentials');
      return failure(503, 'google_credentials_missing');
    }
    const account = readServiceAccount(input.serviceAccountJson);
    if (!account) {
      input.log('google-token-failed');
      return failure(502, 'google_read_failed');
    }
    const accessToken = await fetchGoogleAccessToken(
      account,
      input.fetchImpl,
      input.nowMs ?? Date.now(),
    );
    if (!accessToken) {
      input.log('google-token-failed');
      return failure(502, 'google_read_failed');
    }
    const grid = await readVerifiedGrid(accessToken, input.fetchImpl);
    if (!grid.ok) {
      input.log(grid.stage);
      return failure(502, 'google_read_failed');
    }
    const preview = parseManifestGrid(grid.rows);
    input.log('ready', previewLogSummary(preview.counts));
    return {
      status: 200,
      body: {
        spreadsheetId: MANIFEST_SPREADSHEET_ID,
        tab: MANIFEST_TAB,
        sheetId: MANIFEST_SHEET_ID,
        range: MANIFEST_RANGE,
        counts: preview.counts,
        entries: preview.entries,
      },
    };
  } catch {
    input.log('failed');
    return failure(500, 'manifest_preview_failed');
  }
}
