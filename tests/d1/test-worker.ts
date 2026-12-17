import { handleApiRequest } from '../../backend/app.ts';
import type { Env } from '../../backend/types/env.ts';

/**
 * Batch A local test-only Worker entrypoint for workerd/Miniflare.
 * Scope limitation: validates handleApiRequest() directly inside workerd.
 * It does NOT validate production Cloudflare Pages routing, functions/api/v1/[[path]].ts
 * dispatch, static asset serving, SPA fallback, _headers, or Pages asset bindings.
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return handleApiRequest(request, env);
  },
};
