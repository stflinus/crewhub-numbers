import {
  dispatchManifestRequest,
  manifestPreviewPreflightResponse,
  manifestPreviewResultResponse,
  manifestSourceFromEnv,
  type PreviewLogStage,
} from '../_shared/manifest-preview-request.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve: (handler: (request: Request) => Response | Promise<Response>) => void;
};

function logPreview(stage: PreviewLogStage, summary?: string): void {
  if (stage === 'ready' && summary) {
    console.log(`manifest-preview ${summary}`);
    return;
  }
  console.error(`manifest-preview ${stage}`);
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return manifestPreviewPreflightResponse();
  }
  const bodyText = await request.text();
  return manifestPreviewResultResponse(
    await dispatchManifestRequest({
      method: request.method,
      authorization: request.headers.get('Authorization'),
      bodyText,
      supabaseUrl: Deno.env.get('SUPABASE_URL') ?? null,
      supabaseAnonKey: Deno.env.get('SUPABASE_ANON_KEY') ?? null,
      serviceRoleKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? null,
      serviceAccountJson: Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON') ?? null,
      fetchImpl: fetch,
      log: logPreview,
      manifestSource: manifestSourceFromEnv(Deno.env.get('MANIFEST_SOURCE')),
    }),
  );
});
