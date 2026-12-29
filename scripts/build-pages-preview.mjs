import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'dist', 'lifeos-preview');
await mkdir(join(output, 'assets', 'exercises'), { recursive: true });

for (const file of await readdir(root, { withFileTypes: true })) {
  if (file.isFile() && /\.(css|js)$/.test(file.name)) {
    await copyFile(join(root, file.name), join(output, file.name));
  }
}
const assets = join('assets', 'exercises');
for (const file of await readdir(join(root, assets))) {
  if (/^EX\d+\.webp$/.test(file)) {
    await copyFile(join(root, assets, file), join(output, assets, file));
  }
}

const index = await readFile(join(root, 'index.html'), 'utf8');
const marker = '<!-- LifeOS local backend configuration -->';
if (!index.includes(marker)) throw new Error('Missing backend configuration marker');
await writeFile(join(output, 'index.html'), index.replace(marker,
  '<script>window.LIFEOS_LOCAL_BACKEND = window.location.origin;</script>'));
await writeFile(join(output, '404.html'), '<!doctype html><meta charset="utf-8"><title>404</title><p>Страница не найдена.</p>');

await writeFile(join(output, '_headers'), `/*
  Cache-Control: no-store
  X-Content-Type-Options: nosniff
  Content-Security-Policy: default-src 'self'; connect-src 'self'; script-src 'self' 'unsafe-inline' https://telegram.org/js/telegram-web-app.js; style-src 'self' 'unsafe-inline'; img-src 'self' data:; form-action 'none'; base-uri 'none'; frame-ancestors https://web.telegram.org; object-src 'none'
`);
await writeFile(join(output, '_routes.json'), JSON.stringify({
  version: 1, include: ['/functions/v1', '/functions/v1/*'], exclude: []
}));
