import { createHttpContext, readJsonObject } from '../_shared/http.ts';
import { hashSessionToken, readSessionToken } from '../_shared/lifeos-session.ts';
import { createServiceRpc } from '../_shared/service-rpc.ts';
import type { Rpc } from '../_shared/service-rpc.ts';
import { trainingRequest } from './validation.ts';

type Options = { rpc: Rpc; allowedOrigin?: string };

export function createTrainingHandler({ rpc, allowedOrigin }: Options) {
  return async (request: Request): Promise<Response> => {
    const { originAllowed, respond, checkMethod } = createHttpContext(request, allowedOrigin);
    if (!originAllowed) return respond(403, { error: 'origin_not_allowed' });
    const url = new URL(request.url);
    if (!/^\/(?:functions\/v1\/)?lifeos-training\/?$/.test(url.pathname)) {
      return respond(404, { error: 'not_found' });
    }
    const methodResponse = checkMethod(['POST']);
    if (methodResponse) return methodResponse;
    if (url.search) return respond(400, { error: 'invalid_request' });

    const token = readSessionToken(request);
    if (!token) return respond(401, { error: 'invalid_session' });
    try {
      const input = trainingRequest(await readJsonObject(request, 16384));
      if (!input) return respond(400, { error: 'invalid_request' });
      const result = await rpc('lifeos_training', {
        p_token_hash: await hashSessionToken(token),
        p_action: input.action,
        p_data: input.data,
        p_request_id: input.requestId
      }) as { status?: number; data?: unknown; error?: string } | null;
      if (result?.status === 200 && Object.hasOwn(result, 'data')) {
        return respond(200, { ok: true, data: result.data });
      }
      if (result && typeof result.status === 'number' && [400, 401, 404, 409].includes(result.status) &&
          typeof result.error === 'string') {
        return respond(result.status, { ok: false, error: result.error });
      }
      return respond(503, { error: 'training_unavailable' });
    } catch {
      return respond(503, { error: 'training_unavailable' });
    }
  };
}

if (typeof Deno !== 'undefined') {
  const baseUrl = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const allowedOrigin = Deno.env.get('LIFEOS_AUTH_ORIGIN');
  if (!baseUrl || !key) throw new Error('Training backend configuration is incomplete');
  Deno.serve(createTrainingHandler({ rpc: createServiceRpc(baseUrl, key), allowedOrigin }));
}
