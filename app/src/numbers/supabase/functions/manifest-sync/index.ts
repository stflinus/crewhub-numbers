// Monday manifest sync. Deploy: supabase functions deploy manifest-sync --no-verify-jwt
// JWT verification stays off because the database scheduler has no user token.
// CRON_SECRET is required. A missing or wrong x-cron-secret is refused.
// The admin manual sync stays on manifest-preview and is not accepted here.
// Bookings come from the master_manifest table unless MANIFEST_SOURCE=google.
// MANIFEST_SOURCE=development-master reads the Google Master tab, replaces
// master_manifest, then imports deals and publishes the report snapshot.
import {
  cronSecretMatches,
  manifestPreviewResultResponse,
  manifestSourceFromEnv,
  runManifestReportSync,
  type PreviewLogStage,
} from '../_shared/manifest-preview-request.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve: (handler: (request: Request) => Response | Promise<Response>) => void;
};

function logSync(stage: PreviewLogStage, summary?: string): void {
  if (stage === 'ready' && summary) {
    console.log(`manifest-sync ${summary}`);
    return;
  }
  console.error(`manifest-sync ${stage}`);
}

function jsonResponse(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') {
    return jsonResponse(405, 'method_not_allowed');
  }
  if (!cronSecretMatches(request.headers.get('x-cron-secret'), Deno.env.get('CRON_SECRET') ?? null)) {
    logSync('forbidden');
    return jsonResponse(403, 'forbidden');
  }
  return manifestPreviewResultResponse(
    await runManifestReportSync(
      {
        method: 'POST',
        authorization: null,
        supabaseUrl: Deno.env.get('SUPABASE_URL') ?? null,
        supabaseAnonKey: Deno.env.get('SUPABASE_ANON_KEY') ?? null,
        serviceRoleKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? null,
        serviceAccountJson: Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON') ?? null,
        fetchImpl: fetch,
        log: logSync,
        scheduler: true,
        manifestSource: manifestSourceFromEnv(Deno.env.get('MANIFEST_SOURCE')),
      },
      'schedule',
    ),
  );
});
