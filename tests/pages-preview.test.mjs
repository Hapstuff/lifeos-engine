import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onRequest } from '../functions/functions/v1/[[path]].js';

const origin = 'https://lifeos-example.pages.dev';
const newRef = 'abcdefghijklmnopqrst';
const env = { LIFEOS_PREVIEW_SUPABASE_REF: newRef };
const request = (path, options) => new Request(origin + path, options);

test('Pages relay rejects unrelated routes and the existing LifeOS dev project', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected upstream request'));
  for (const path of ['/functions/v1/rest/v1/users', '/functions/v1/lifeos-core/profile?x=1']) {
    assert.equal((await onRequest({ request: request(path), env })).status, 404);
  }
  for (const ref of [undefined, 'pmknhdoefgtieotnwwjo', 'example.com']) {
    const blocked = await onRequest({
      request: request('/functions/v1/lifeos-core/profile'), env: { LIFEOS_PREVIEW_SUPABASE_REF: ref }
    });
    assert.equal(blocked.status, 503);
  }
  assert.equal(upstream.mock.callCount(), 0);
});

test('Pages relay forwards the signed request and streams the Excel download', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, `https://${newRef}.supabase.co/functions/v1/lifeos-core/export/xlsx`);
    assert.equal(options.headers.get('origin'), origin);
    assert.equal(options.headers.get('authorization'), 'Bearer synthetic');
    assert.equal(options.headers.get('cookie'), null);
    assert.equal(await new Response(options.body).text(), '{}');
    assert.equal(options.redirect, 'error');
    return new Response(new Uint8Array([0x50, 0x4b]), {
      headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'content-disposition': 'attachment; filename="lifeos-export.xlsx"' }
    });
  });
  const result = await onRequest({ env, request: request('/functions/v1/lifeos-core/export/xlsx', {
    method: 'POST', headers: { origin, authorization: 'Bearer synthetic', cookie: 'private=1' }, body: '{}'
  }) });
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.match(result.headers.get('content-disposition'), /lifeos-export\.xlsx/);
  assert.deepEqual([...new Uint8Array(await result.arrayBuffer())], [0x50, 0x4b]);
});

test('Pages relay exposes only the native XLSX file route to Telegram Web', async t => {
  const telegram = 'https://web.telegram.org';
  const file = '/functions/v1/lifeos-core/export/file/' + 'a'.repeat(75) + '/lifeos-export.xlsx';
  const fetcher = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, `https://${newRef}.supabase.co${file}`);
    assert.equal(options.headers.get('origin'), telegram);
    assert.equal(options.headers.get('authorization'), null);
    return new Response(null, { headers: {
      'access-control-allow-origin': '*',
      'access-control-expose-headers': 'Content-Disposition',
      'content-disposition': 'attachment; filename="lifeos-export.xlsx"',
      'referrer-policy': 'no-referrer'
    } });
  });
  for (const method of ['GET', 'HEAD', 'OPTIONS']) {
    const result = await onRequest({ env, request: request(file, { method, headers: { origin: telegram } }) });
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('access-control-allow-origin'), telegram);
    assert.equal(result.headers.get('referrer-policy'), 'no-referrer');
  }
  assert.equal((await onRequest({ env, request: request(file, { method: 'POST' }) })).status, 405);
  assert.equal((await onRequest({ env, request: request(file + '?token=wrong') })).status, 404);
  assert.equal(fetcher.mock.callCount(), 3);
});
