const routes = new Map([
  ['telegram-auth', ['POST']],
  ['telegram-auth/logout', ['POST']],
  ['lifeos-core/profile', ['GET']],
  ['lifeos-core/settings', ['GET', 'PATCH']],
  ['lifeos-core/export/preview', ['POST']],
  ['lifeos-core/export/xlsx', ['POST']],
  ['lifeos-training', ['POST']],
  ['lifeos-rpg', ['POST']],
  ['lifeos-social', ['POST']]
]);

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const methods = routes.get(url.pathname.slice('/functions/v1/'.length));
  const respond = (status, headers) => new Response(null, {
    status, headers: { 'cache-control': 'no-store', ...headers }
  });

  if (!methods || url.search) return respond(404);
  if (!methods.includes(request.method)) return respond(405, { allow: methods.join(', ') });

  const ref = env.LIFEOS_PREVIEW_SUPABASE_REF;
  if (!/^[a-z]{20}$/.test(ref ?? '') || ref === 'pmknhdoefgtieotnwwjo') return respond(503);

  const headers = new Headers();
  for (const key of ['authorization', 'content-type', 'origin']) {
    const value = request.headers.get(key);
    if (value) headers.set(key, value);
  }

  try {
    const upstream = await fetch(`https://${ref}.supabase.co${url.pathname}`, {
      method: request.method, headers, body: request.body,
      redirect: 'error', signal: AbortSignal.timeout(20000)
    });
    const output = new Headers({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    for (const key of ['allow', 'content-disposition', 'content-type']) {
      const value = upstream.headers.get(key);
      if (value) output.set(key, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers: output });
  } catch {
    return respond(502);
  }
}
