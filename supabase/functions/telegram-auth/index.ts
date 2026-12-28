import { createTelegramVerifier } from '../_shared/telegram-init-data.ts';
import { exchangeTelegramSession, readSessionToken, revokeLifeosSession } from '../_shared/lifeos-session.ts';
import { createHttpContext, readJsonObject } from '../_shared/http.ts';
import { createServiceRpc } from '../_shared/service-rpc.ts';
import type { Rpc } from '../_shared/service-rpc.ts';

type Options = { botToken: string; rpc: Rpc; allowedOrigin?: string };
const maxBodyBytes = 16384;

export async function createAuthHandler({ botToken, rpc, allowedOrigin }: Options) {
  const verify = await createTelegramVerifier(botToken);
  return async (request: Request): Promise<Response> => {
    const { originAllowed, respond: response, checkMethod } = createHttpContext(request, allowedOrigin);
    if (!originAllowed) return response(403, { error: 'origin_not_allowed' });

    const path = new URL(request.url).pathname;
    const login = /^\/(?:functions\/v1\/)?telegram-auth\/?$/.test(path);
    const logout = /^\/(?:functions\/v1\/)?telegram-auth\/logout\/?$/.test(path);
    if (!login && !logout) return response(404, { error: 'not_found' });
    const methodResponse = checkMethod(['POST']);
    if (methodResponse) return methodResponse;

    try {
      if (logout) {
        const token = readSessionToken(request);
        if (!token) return response(401, { error: 'invalid_session' });
        await revokeLifeosSession(rpc, token);
        return response(204);
      }

      const payload = await readJsonObject(request, maxBodyBytes);
      if (!payload || Object.keys(payload).length !== 1 || typeof payload.initData !== 'string') {
        return response(400, { error: 'invalid_request' });
      }
      const identity = await verify(payload.initData);
      if (!identity) return response(401, { error: 'invalid_init_data' });
      const session = await exchangeTelegramSession(rpc, identity);
      if (session.outcome === 'replayed') return response(409, { error: 'init_data_already_used' });
      if (session.outcome !== 'ok') return response(401, { error: 'invalid_init_data' });
      return response(200, {
        token: session.token,
        expiresAt: session.expiresAt,
        userId: session.userId
      });
    } catch {
      return response(503, { error: 'auth_unavailable' });
    }
  };
}

// Node imports the handler for isolated tests. Deno is the Edge runtime.
if (typeof Deno !== 'undefined') {
  const botToken = Deno.env.get('LIFEOS_TELEGRAM_BOT_TOKEN');
  const baseUrl = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const allowedOrigin = Deno.env.get('LIFEOS_AUTH_ORIGIN');
  if (!botToken || !baseUrl || !key) throw new Error('Telegram auth configuration is incomplete');
  Deno.serve(await createAuthHandler({ botToken, rpc: createServiceRpc(baseUrl, key), allowedOrigin }));
}
