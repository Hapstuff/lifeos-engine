import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { strFromU8, unzipSync } from 'fflate';

const port = process.env.LIFEOS_INF13_PORT ?? '54321';
const token = process.env.LIFEOS_INF13_SYNTHETIC_TOKEN;
assert.match(port, /^[1-9]\d{0,4}$/);
assert.ok(Number(port) <= 65535, 'Invalid gateway port');
assert.ok(token?.startsWith('synthetic-inf13-'), 'Set LIFEOS_INF13_SYNTHETIC_TOKEN to a dedicated synthetic token');
const base = 'http://127.0.0.1:' + port + '/functions/v1/';
const allowedOrigin = 'http://127.0.0.1:4173';

async function request(path, { session, data, method = 'POST', status = 200, origin = allowedOrigin } = {}) {
  const headers = { origin };
  if (data !== undefined) headers['content-type'] = 'application/json';
  if (session) headers.authorization = 'Bearer ' + session;
  const response = await fetch(base + path, { method, headers, body: JSON.stringify(data),
    redirect: 'error', signal: AbortSignal.timeout(15000) })
    .catch(() => { throw new Error('Local gateway unreachable at ' + base); });
  assert.equal(response.status, status, path);
  return response;
}

function initData(id, name) {
  const data = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    query_id: randomBytes(12).toString('hex'),
    user: JSON.stringify({ id, first_name: name })
  };
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const canonical = Object.entries(data).map(([field, value]) => field + '=' + value).join('\n');
  const hash = createHmac('sha256', secret).update(canonical).digest('hex');
  return new URLSearchParams({ ...data, hash }).toString();
}

async function login(id, name) {
  const response = await request('telegram-auth', { data: { initData: initData(id, name) } });
  // Local Kong can replace the upstream CORS header with a wildcard.
  assert.ok([allowedOrigin, '*'].includes(response.headers.get('access-control-allow-origin')));
  const { token: session } = await response.json();
  assert.ok(typeof session === 'string' && session.length > 0, 'Missing LifeOS session');
  return session;
}

const account = 8_000_000_000_000 + randomBytes(4).readUInt32BE();
const denied = await request('telegram-auth', {
  data: { initData: initData(account, 'INF13 Synthetic A') },
  origin: 'https://example.invalid',
  status: 403
});
assert.equal((await denied.json()).error, 'origin_not_allowed');
const preflight = await fetch(base + 'lifeos-core/export/xlsx', {
  method: 'OPTIONS',
  headers: { origin: allowedOrigin, 'access-control-request-method': 'POST',
    'access-control-request-headers': 'authorization,content-type' },
  redirect: 'error',
  signal: AbortSignal.timeout(15000)
});
assert.ok(preflight.ok);
const allowedHeaders = preflight.headers.get('access-control-allow-headers')?.toLowerCase().split(/,\s*/) ?? [];
assert.ok(allowedHeaders.includes('authorization') && allowedHeaders.includes('content-type'));
const alice = await login(account, 'INF13 Synthetic A');
const bob = await login(account + 1, 'INF13 Synthetic B');
const profile = await request('lifeos-core/profile', { method: 'GET', session: alice });
assert.equal((await profile.json()).displayName, 'INF13 Synthetic A');
for (const [path, action, data] of [
  ['lifeos-training', 'getTrainingStats', { days: 0 }],
  ['lifeos-rpg', 'getXPBalance', {}],
  ['lifeos-social', 'getSocialHome', {}]
]) {
  const response = await request(path, { session: alice, data: { action, data } });
  assert.equal((await response.json()).ok, true, path);
}

const selection = { period: 'all', sheets: ['profile', 'workouts'] };
const preview = await request('lifeos-core/export/preview', { session: alice, data: selection });
assert.deepEqual((await preview.json()).sheets.map(sheet => sheet.rows), [1, 0]);
for (const [session, own, other] of [
  [alice, 'INF13 Synthetic A', 'INF13 Synthetic B'],
  [bob, 'INF13 Synthetic B', 'INF13 Synthetic A']
]) {
  const response = await request('lifeos-core/export/xlsx', { session, data: selection });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('content-type') ?? '', /spreadsheetml\.sheet/);
  assert.match(response.headers.get('content-disposition') ?? '', /lifeos-export\.xlsx/);
  const xlsx = unzipSync(new Uint8Array(await response.arrayBuffer()));
  const profileXml = strFromU8(xlsx['xl/worksheets/sheet1.xml']);
  assert.ok(profileXml.includes(own) && !profileXml.includes(other), 'Export contains unexpected account data');
  await request('telegram-auth/logout', { session, status: 204 });
  await request('lifeos-core/export/xlsx', { session, data: selection, status: 401 });
}

console.log('Local gateway: five Edge Functions, PostgREST RPC, XLSX isolation and session revocation passed.');
