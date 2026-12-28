export function createHttpContext(request: Request, allowedOrigin?: string) {
  const origin = request.headers.get('origin');
  const originAllowed = !origin || origin === allowedOrigin;
  const headers = new Headers({ 'cache-control': 'no-store', vary: 'Origin' });
  if (origin && originAllowed) headers.set('access-control-allow-origin', origin);

  function respond(status: number, body?: object): Response {
    if (body === undefined) return new Response(null, { status, headers });
    headers.set('content-type', 'application/json; charset=utf-8');
    return new Response(JSON.stringify(body), { status, headers });
  }

  function respondFile(body: ArrayBuffer, contentType: string, filename: string): Response {
    headers.set('content-type', contentType);
    headers.set('content-disposition', `attachment; filename="${filename}"`);
    headers.set('x-content-type-options', 'nosniff');
    return new Response(body, { headers });
  }

  function checkMethod(methods: readonly string[]): Response | null {
    const allowed = [...methods, 'OPTIONS'].join(', ');
    if (request.method === 'OPTIONS') {
      headers.set('access-control-allow-methods', allowed);
      headers.set('access-control-allow-headers', 'content-type, authorization, apikey, x-client-info');
      return respond(204);
    }
    if (methods.includes(request.method)) return null;
    headers.set('allow', allowed);
    return respond(405, { error: 'method_not_allowed' });
  }

  return { originAllowed, respond, respondFile, checkMethod };
}

export async function readJsonObject(request: Request, maxBodyBytes: number): Promise<Record<string, unknown> | null> {
  const mediaType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (mediaType !== 'application/json' || !request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let body = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBodyBytes) return null;
      body += decoder.decode(value, { stream: true });
    }
    const payload = JSON.parse(body + decoder.decode());
    return payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : null;
  } catch {
    return null;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
