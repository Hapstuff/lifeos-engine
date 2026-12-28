import { createServer } from 'node:http';
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from 'node:process';

const root = fileURLToPath(new URL('../', import.meta.url));
const contentTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.webp', 'image/webp']
]);

export async function createDevServer({ backendOrigin } = {}) {
  if (backendOrigin && !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(backendOrigin)) {
    throw new Error('LIFEOS_DEV_BACKEND_ORIGIN must use http://127.0.0.1 and an explicit port');
  }
  if (backendOrigin && Number(backendOrigin.split(':').at(-1)) > 65535) {
    throw new Error('Invalid local backend port');
  }
  const backendScript = backendOrigin && `<script>window.LIFEOS_LOCAL_BACKEND = ${JSON.stringify(backendOrigin)};</script>`;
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
      `default-src 'self'; connect-src ${backendOrigin || "'none'"}; ` +
      `script-src 'self' 'unsafe-inline'${backendOrigin ? ' https://telegram.org/js/telegram-web-app.js' : ''}; ` +
      "style-src 'self' 'unsafe-inline'; img-src 'self' data:; form-action 'none'; " +
      "base-uri 'none'; frame-ancestors 'none'; object-src 'none'");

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
      response.writeHead(200, {
        'Content-Type': contentTypes.get(extname(file)),
        'Content-Length': body.length
      }).end(request.method === 'HEAD' ? undefined : body);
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

  const server = await createDevServer({ backendOrigin: process.env.LIFEOS_DEV_BACKEND_ORIGIN });
  server.listen(port, '127.0.0.1', () => console.log(`LifeOS: http://127.0.0.1:${port}/`));
}
