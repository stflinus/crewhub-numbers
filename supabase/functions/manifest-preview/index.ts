import { runManifestPreview, type PreviewLogStage } from '../_shared/manifest-preview-request.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve: (handler: (request: Request) => Response | Promise<Response>) => void;
};

const jsonHeaders = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};

function logPreview(stage: PreviewLogStage, summary?: string): void {
  if (stage === 'ready' && summary) {
    console.log(`manifest-preview ${summary}`);
    return;
  }
  console.error(`manifest-preview ${stage}`);
}

Deno.serve(async (request) => {
  const result = await runManifestPreview({
    method: request.method,
    authorization: request.headers.get('Authorization'),
    supabaseUrl: Deno.env.get('SUPABASE_URL') ?? null,
    supabaseAnonKey: Deno.env.get('SUPABASE_ANON_KEY') ?? null,
    serviceAccountJson: Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON') ?? null,
    fetchImpl: fetch,
    log: logPreview,
  });
  return new Response(JSON.stringify(result.body), {
    status: result.status,
    headers: jsonHeaders,
  });
});
