import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createCoreHandler } from '../supabase/functions/lifeos-core/index.ts';
import { createAuthHandler } from '../supabase/functions/telegram-auth/index.ts';
import { hashSessionToken } from '../supabase/functions/_shared/lifeos-session.ts';

const fakeBotToken = 'synthetic-inf7-bot-token';
const origin = 'http://127.0.0.1:4173';
const gateway = 'http://127.0.0.1/functions/v1/';

async function setupDatabase(t) {
  const db = new PGlite();
  t.after(() => db.close());
  assert.match((await db.query('show server_version')).rows[0].server_version, /^17\./);
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  `);
  const migrations = ['20261228000100_lifeos_core', '20261228000200_telegram_auth', '20261228000300_lifeos_core_api'];
  for (const migration of migrations) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${migration}.sql`, import.meta.url), 'utf8'));
  }
  return db;
}

function initData(id, name) {
  const data = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    query_id: `synthetic-core-${id}`,
    user: JSON.stringify({ id, first_name: name })
  };
  const key = createHmac('sha256', 'WebAppData').update(fakeBotToken).digest();
  const canonical = Object.entries(data).map(([field, value]) => `${field}=${value}`).join('\n');
  const hash = createHmac('sha256', key).update(canonical).digest('hex');
  return new URLSearchParams({ ...data, hash }).toString();
}

function request(path, { method = 'GET', token, body, requestOrigin = origin } = {}) {
  return new Request(gateway + path, {
    method,
    headers: {
      origin: requestOrigin,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' })
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

test('Core SQL tests pass with all migrations on a clean PostgreSQL 17', async t => {
  const db = await setupDatabase(t);
  for (const file of ['lifeos_schema.test.sql', 'telegram_auth.test.sql', 'lifeos_core_api.test.sql']) {
    await db.exec(await readFile(new URL(`../supabase/tests/${file}`, import.meta.url), 'utf8'));
  }
  const { rows } = await db.query('select count(*)::int as users from public.users');
  assert.deepEqual(rows, [{ users: 0 }]);
});

test('Core HTTP uses real session and settings RPCs and keeps two owners isolated', async t => {
  const db = await setupDatabase(t);
  await db.exec('set role service_role');
  const queries = {
    lifeos_telegram_exchange: 'select * from public.lifeos_telegram_exchange($1,$2,$3,$4,$5)',
    lifeos_telegram_revoke: 'select public.lifeos_telegram_revoke($1)',
    lifeos_core_profile: 'select * from public.lifeos_core_profile($1)',
    lifeos_core_get_settings: 'select * from public.lifeos_core_get_settings($1)',
    lifeos_core_patch_settings: 'select * from public.lifeos_core_patch_settings($1,$2,$3)'
  };
  let calls = 0;
  const rpc = async (name, parameters) => {
    calls++;
    const result = await db.query(queries[name], Object.values(parameters));
    return JSON.parse(JSON.stringify(result.rows));
  };
  const auth = await createAuthHandler({ rpc, botToken: fakeBotToken, allowedOrigin: origin });
  const core = createCoreHandler({ rpc, allowedOrigin: origin });
  async function login(id, name) {
    const response = await auth(request('telegram-auth', { method: 'POST', body: { initData: initData(id, name) } }));
    assert.equal(response.status, 200);
    return response.json();
  }
  const alice = await login(9000000701, 'Synthetic A');
  const bob = await login(9000000702, 'Synthetic B');
  const get = (path, token) => core(request(`lifeos-core/${path}`, { token }));
  const patch = (token, body) => core(request('lifeos-core/settings', { method: 'PATCH', token, body }));

  const profile = await get('profile', alice.token);
  assert.equal(profile.status, 200);
  assert.equal(profile.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await profile.json(), { userId: alice.userId, displayName: 'Synthetic A', timezone: 'UTC' });
  assert.deepEqual(await (await get('profile', bob.token)).json(),
    { userId: bob.userId, displayName: 'Synthetic B', timezone: 'UTC' });
  assert.deepEqual(await (await get('settings', alice.token)).json(), { restTimerEnabled: true, defaultRestSec: 120 });
  assert.equal((await db.query('select count(*)::int as n from public.settings')).rows[0].n, 0);

  const invalidCallCount = calls;
  for (const invalid of [{}, [], { defaultRestSec: 1.2 }, { defaultRestSec: '120' }, { defaultRestSec: -1 },
    { defaultRestSec: 3601 }, { restTimerEnabled: 0 }, { restTimerEnabled: null }, { defaultRestSec: null },
    { defaultRestSec: 0, userId: bob.userId }, { setting_value: 'x'.repeat(1024) }]) {
    assert.equal((await patch(alice.token, invalid)).status, 400);
  }
  assert.equal((await get(`profile?user_id=${bob.userId}`, alice.token)).status, 400);
  assert.equal((await get('profile', undefined)).status, 401);
  assert.equal(calls, invalidCallCount);
  assert.equal((await get('settings', 'x'.repeat(43))).status, 401);

  assert.deepEqual(await (await patch(alice.token, { restTimerEnabled: false })).json(),
    { restTimerEnabled: false, defaultRestSec: 120 });
  assert.deepEqual(await (await patch(alice.token, { defaultRestSec: 0 })).json(),
    { restTimerEnabled: false, defaultRestSec: 0 });
  assert.deepEqual(await (await patch(alice.token, { defaultRestSec: 3600 })).json(),
    { restTimerEnabled: false, defaultRestSec: 3600 });
  assert.deepEqual(await (await get('settings', bob.token)).json(), { restTimerEnabled: true, defaultRestSec: 120 });

  const logout = await auth(request('telegram-auth/logout', { method: 'POST', token: alice.token }));
  assert.equal(logout.status, 204);
  assert.equal((await get('profile', alice.token)).status, 401);
  assert.equal((await patch(alice.token, { defaultRestSec: 12 })).status, 401);
  await db.query(`
    update lifeos_private.telegram_sessions
    set created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour'
    where token_hash = $1
  `, [await hashSessionToken(bob.token)]);
  assert.equal((await get('settings', bob.token)).status, 401);
  assert.equal((await patch(bob.token, { restTimerEnabled: false })).status, 401);

  const { rows } = await db.query('select user_id, setting_key, setting_value from public.settings order by setting_key');
  assert.deepEqual(rows, [
    { user_id: alice.userId, setting_key: 'default_rest_sec', setting_value: '3600' },
    { user_id: alice.userId, setting_key: 'rest_timer_enabled', setting_value: 'false' }
  ]);
});

test('Core HTTP handles CORS, methods and backend failure without exposing details', async () => {
  const core = createCoreHandler({
    allowedOrigin: origin,
    rpc: () => { throw new Error('test internal detail'); }
  });
  const preflight = await core(request('lifeos-core/settings', { method: 'OPTIONS' }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  assert.equal(preflight.headers.get('access-control-allow-methods'), 'GET, PATCH, OPTIONS');
  assert.equal((await core(request('lifeos-core/profile', { method: 'PATCH' }))).status, 405);
  assert.equal((await core(request('lifeos-core/unknown'))).status, 404);
  assert.equal((await core(request('lifeos-core/settings', { requestOrigin: 'https://other.invalid' }))).status, 403);
  const failed = await core(request('lifeos-core/profile', { token: 'a'.repeat(43) }));
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { error: 'core_unavailable' });
});
