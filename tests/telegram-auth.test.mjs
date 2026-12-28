import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createTelegramVerifier } from '../supabase/functions/_shared/telegram-init-data.ts';
import { hashSessionToken, resolveLifeosSession } from '../supabase/functions/_shared/lifeos-session.ts';
import { createAuthHandler } from '../supabase/functions/telegram-auth/index.ts';

const fakeBotToken = 'synthetic-lifeos-bot-token';
const origin = 'http://127.0.0.1:4173';
const endpoint = 'http://127.0.0.1/functions/v1/telegram-auth';
const existingId = '00000000-0000-4000-8000-000000000123';

function signedInitData({ user = { id: 9000000123, first_name: 'Тест & + =' },
  time = Math.floor(Date.now() / 1000), query = 'synthetic-query', token = fakeBotToken } = {}) {
  const fields = { user: JSON.stringify(user), query_id: query, auth_date: String(time), signature: 'optional-synthetic-field' };
  const text = Object.keys(fields).sort().map(key => `${key}=${fields[key]}`).join('\n');
  const key = createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = createHmac('sha256', key).update(text).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}

function post(payload, requestOrigin = origin) {
  return new Request(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: requestOrigin },
    body: JSON.stringify(payload)
  });
}

test('Telegram verification authenticates canonical values and rejects malformed or stale inputs', async () => {
  const verify = await createTelegramVerifier(fakeBotToken);
  const time = 1790000000;
  const initData = signedInitData({ time });
  const valid = await verify(initData, time * 1000);
  assert.equal(valid?.telegramId, '9000000123');
  assert.equal(valid?.displayName, 'Тест & + =');
  assert.equal(valid?.authDate, time);
  assert.deepEqual(await verify(initData.split('&').reverse().join('&').replaceAll('+', '%20'), time * 1000), valid);
  assert.ok(await verify(signedInitData({ time: time + 60 }), time * 1000));
  assert.ok(await verify(signedInitData({ time: time - 299 }), time * 1000));

  const altered = new URLSearchParams(initData);
  altered.set('user', JSON.stringify({ id: 9000000999, first_name: 'Forged' }));
  for (const invalid of [
    altered.toString(),
    initData + '&user=x',
    initData + '&%68ash=x',
    initData + '&bad=%ZZ',
    initData + '&query_id=%0Auser%3Dforged',
    signedInitData({ time, token: 'different-test-bot' }),
    signedInitData({ time: time - 300 }),
    signedInitData({ time: time + 61 }),
    signedInitData({ time, user: { id: '9000000123', first_name: 'String ID' } }),
    signedInitData({ time, user: { id: 2 ** 52, first_name: 'Out of bounds' } })
  ]) {
    assert.equal(await verify(invalid, time * 1000), null);
  }
});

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
  for (const file of [
    '../supabase/migrations/20261228000100_lifeos_core.sql',
    '../supabase/migrations/20261228000200_telegram_auth.sql'
  ]) await db.exec(await readFile(new URL(file, import.meta.url), 'utf8'));
  return db;
}

test('both schema and Telegram SQL privilege suites pass in a clean PostgreSQL 17', async t => {
  const db = await setupDatabase(t);
  for (const file of ['lifeos_schema.test.sql', 'telegram_auth.test.sql']) {
    await db.exec(await readFile(new URL(`../supabase/tests/${file}`, import.meta.url), 'utf8'));
  }
  const remaining = await db.query(`
    select (select count(*)::integer from public.users) as users,
           (select count(*)::integer from lifeos_private.telegram_sessions) as sessions,
           (select count(*)::integer from lifeos_private.telegram_auth_replays) as replays
  `);
  assert.deepEqual(remaining.rows, [{ users: 0, sessions: 0, replays: 0 }]);
});

test('HTTP handler exchanges a signed initData for one opaque session and revokes it', async t => {
  const db = await setupDatabase(t);
  await db.exec(`
    insert into public.users (id, legacy_id, display_name, timezone)
    values ('${existingId}', 'AUTH-EXISTING-SYNTHETIC', 'Existing', 'Europe/Moscow');
    insert into lifeos_private.user_identities (user_id, telegram_id)
    values ('${existingId}', '9000000123');
    set role service_role;
  `);
  const queries = {
    lifeos_telegram_exchange: 'select * from public.lifeos_telegram_exchange($1,$2,$3,$4,$5)',
    lifeos_telegram_session: 'select * from public.lifeos_telegram_session($1)',
    lifeos_telegram_revoke: 'select public.lifeos_telegram_revoke($1)'
  };
  let calls = 0;
  const rpc = async (name, parameters) => {
    calls++;
    const { rows } = await db.query(queries[name], Object.values(parameters));
    // PostgREST encodes timestamptz as JSON text; PGlite returns Date objects.
    return JSON.parse(JSON.stringify(rows));
  };
  const handler = await createAuthHandler({ botToken: fakeBotToken, rpc, allowedOrigin: origin });

  const invalid = await handler(post({ initData: signedInitData({ token: 'wrong-token' }) }));
  assert.equal(invalid.status, 401);
  assert.deepEqual(await invalid.json(), { error: 'invalid_init_data' });
  assert.equal((await handler(post({ initData: signedInitData(), user_id: existingId }))).status, 400);
  assert.equal((await handler(post({ initData: 'x'.repeat(17000) }))).status, 400);
  assert.equal((await handler(post({ initData: signedInitData() }, 'https://other.invalid'))).status, 403);
  assert.equal((await handler(new Request(endpoint))).status, 405);
  const preflight = await handler(new Request(endpoint, { method: 'OPTIONS', headers: { origin } }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  assert.equal(calls, 0);

  const initData = signedInitData();
  const results = await Promise.all([handler(post({ initData })), handler(post({ initData }))]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  const issued = results.find(result => result.status === 200);
  assert.equal(issued.headers.get('cache-control'), 'no-store');
  const session = await issued.json();
  assert.equal(session.userId, existingId);
  assert.match(session.token, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(Date.parse(session.expiresAt) > Date.now() + 59 * 60000);
  assert.equal((await resolveLifeosSession(rpc, session.token)).user_id, existingId);
  const stored = await db.query('select token_hash from lifeos_private.telegram_sessions');
  assert.deepEqual(stored.rows, [{ token_hash: await hashSessionToken(session.token) }]);
  assert.equal(await resolveLifeosSession(rpc, 'A'.repeat(43)), null);

  const newcomer = { id: 9000000456, first_name: 'Synthetic newcomer' };
  const newResponses = await Promise.all(['new-1', 'new-2'].map(query =>
    handler(post({ initData: signedInitData({ user: newcomer, query }) }))));
  assert.ok(newResponses.every(result => result.status === 200));
  const [first, second] = await Promise.all(newResponses.map(result => result.json()));
  assert.equal(first.userId, second.userId);
  assert.notEqual(first.token, second.token);
  assert.equal((await db.query('select count(*)::int as n from public.users')).rows[0].n, 2);

  const logout = () => handler(new Request(endpoint + '/logout', {
    method: 'POST', headers: { authorization: `Bearer ${session.token}`, origin }
  }));
  assert.equal((await logout()).status, 204);
  assert.equal((await logout()).status, 204);
  assert.equal(await resolveLifeosSession(rpc, session.token), null);
});

test('backend failure never returns internal details to the client', async () => {
  const handler = await createAuthHandler({
    botToken: fakeBotToken, allowedOrigin: origin,
    rpc: () => { throw new Error('test internal detail'); }
  });
  const response = await handler(post({ initData: signedInitData() }));
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'auth_unavailable' });
});
