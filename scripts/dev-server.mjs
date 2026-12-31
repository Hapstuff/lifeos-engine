import { createServer } from 'node:http';
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from 'node:process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';

const root = fileURLToPath(new URL('../', import.meta.url));
const compress = promisify(gzip);
const contentTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.webp', 'image/webp']
]);

const edgePath = /^\/functions\/v1\/(?:telegram-auth(?:\/logout)?|lifeos-(?:training|rpg|social)|lifeos-core\/(?:profile|settings|sleep|journey|export\/(?:preview|xlsx|ticket)))$/;
const exportFilePath = /^\/functions\/v1\/lifeos-core\/export\/file\/[A-Za-z0-9_-]{50,1000}\/lifeos-export\.xlsx$/;

async function proxyEdgeRequest(request, response, backendOrigin) {
  const headers = {};
  for (const key of ['authorization', 'content-type', 'origin']) {
    if (typeof request.headers[key] === 'string') headers[key] = request.headers[key];
  }
  try {
    const upstream = await fetch(backendOrigin + request.url, {
      method: request.method, headers, redirect: 'error', signal: AbortSignal.timeout(20000),
      ...(request.method === 'POST' || request.method === 'PATCH'
        ? { body: Readable.toWeb(request), duplex: 'half' } : {})
    });
    const responseHeaders = ['content-type', 'content-disposition', 'allow'];
    if (exportFilePath.test(request.url)) {
      responseHeaders.push(
        'access-control-allow-headers', 'access-control-allow-methods',
        'access-control-expose-headers', 'content-length', 'referrer-policy', 'vary'
      );
      if (request.headers.origin === 'https://web.telegram.org' && upstream.ok) {
        response.setHeader('Access-Control-Allow-Origin', 'https://web.telegram.org');
      }
    }
    for (const key of responseHeaders) {
      const value = upstream.headers.get(key);
      if (value) response.setHeader(key, value);
    }
    response.writeHead(upstream.status);
    if (upstream.body) await pipeline(upstream.body, response);
    else response.end();
  } catch {
    if (!response.headersSent) response.writeHead(502).end();
    else response.destroy();
  }
}

export async function createDevServer({ backendOrigin, proxyBackend = false } = {}) {
  if (proxyBackend && !backendOrigin) throw new Error('Backend proxy requires a local backend origin');
  if (backendOrigin && !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(backendOrigin)) {
    throw new Error('LIFEOS_DEV_BACKEND_ORIGIN must use http://127.0.0.1 and an explicit port');
  }
  if (backendOrigin && Number(backendOrigin.split(':').at(-1)) > 65535) {
    throw new Error('Invalid local backend port');
  }
  const clientOrigin = proxyBackend ? 'window.location.origin' : JSON.stringify(backendOrigin);
  const backendScript = backendOrigin && `<script>window.LIFEOS_LOCAL_BACKEND = ${clientOrigin};</script>`;
  const entries = await readdir(root, { withFileTypes: true });
  const routes = new Map([['/', 'index.html']]);
  for (const entry of entries) {
    if (entry.isFile() && /\.(html|css|js)$/.test(entry.name)) {
      routes.set('/' + entry.name, entry.name);
    }
  }
  for (const entry of await readdir(join(root, 'assets', 'exercises'), { withFileTypes: true })) {
    if (entry.isFile() && /^EX\d+\.webp$/.test(entry.name)) {
      const path = 'assets/exercises/' + entry.name;
      routes.set('/' + path, path);
    }
  }

  return createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy',
      `default-src 'self'; connect-src ${proxyBackend ? "'self'" : backendOrigin || "'none'"}; ` +
      `script-src 'self' 'unsafe-inline'${backendOrigin ? ' https://telegram.org/js/telegram-web-app.js' : ''}; ` +
      "style-src 'self' 'unsafe-inline'; img-src 'self' data:; form-action 'none'; " +
      `base-uri 'none'; frame-ancestors ${proxyBackend ? 'https://web.telegram.org' : "'none'"}; object-src 'none'`);

    const nativeDownload = exportFilePath.test(request.url);
    if (proxyBackend && (nativeDownload || edgePath.test(request.url))) {
      const methods = nativeDownload ? ['GET', 'HEAD', 'OPTIONS'] : ['GET', 'POST', 'PATCH'];
      if (!methods.includes(request.method)) {
        response.writeHead(405, { Allow: methods.join(', ') }).end();
        return;
      }
      await proxyEdgeRequest(request, response, backendOrigin);
      return;
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }

    const file = routes.get(request.url.split('?', 1)[0]);
    if (!file) {
      response.writeHead(404).end();
      return;
    }

    try {
      const source = await readFile(join(root, file));
      const body = backendScript && file === 'index.html'
        ? Buffer.from(source.toString().replace('<!-- LifeOS local backend configuration -->', backendScript))
        : source;
      const type = contentTypes.get(extname(file));
      const compressible = proxyBackend && type.startsWith('text/');
      if (compressible) response.setHeader('Vary', 'Accept-Encoding');
      const acceptsGzip = request.headers['accept-encoding']?.split(',').some(entry => {
        const [encoding, quality] = entry.trim().toLowerCase().split(';');
        return encoding.trim() === 'gzip' && (quality === undefined || !/^\s*q\s*=\s*0(?:\.0*)?\s*$/.test(quality));
      });
      const encoded = compressible && acceptsGzip ? await compress(body) : body;
      if (encoded !== body) response.setHeader('Content-Encoding', 'gzip');
      response.writeHead(200, {
        'Content-Type': type,
        'Content-Length': encoded.length
      }).end(request.method === 'HEAD' ? undefined : encoded);
    } catch (error) {
      console.error('Cannot read local asset', file, error.code);
      response.writeHead(500).end();
    }
  });
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    loadEnvFile(join(root, '.env'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const port = Number(process.env.LIFEOS_DEV_PORT ?? 4173);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('LIFEOS_DEV_PORT must be an integer from 1 through 65535');
  }

  const server = await createDevServer({
    backendOrigin: process.env.LIFEOS_DEV_BACKEND_ORIGIN,
    proxyBackend: process.env.LIFEOS_DEV_PROXY === '1'
  });
  server.listen(port, '127.0.0.1', () => console.log(`LifeOS: http://127.0.0.1:${port}/`));
}
