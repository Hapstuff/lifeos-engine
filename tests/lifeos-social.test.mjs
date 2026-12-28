import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { hashSessionToken } from '../supabase/functions/_shared/lifeos-session.ts';
import { createSocialHandler } from '../supabase/functions/lifeos-social/index.ts';

const origin = 'http://127.0.0.1:4173';
const tokenA = 'a'.repeat(43);
const tokenB = 'b'.repeat(43);
const users = ['00000000-0000-4000-8000-000000000961', '00000000-0000-4000-8000-000000000962'];

async function setup(t) {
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
  const path = new URL('../supabase/migrations/', import.meta.url);
  for (const migration of (await readdir(path)).filter(file => file.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(migration, path), 'utf8'));
  }
  return db;
}


test('social SQL enforces service access and filters private fields', async t => {
  const db = await setup(t);
  for (const file of ['social_api', 'social_privacy']) {
    await db.exec(await readFile(new URL(`../supabase/tests/${file}.test.sql`, import.meta.url), 'utf8'));
  }
  assert.equal((await db.query('select count(*)::int as n from public.users')).rows[0].n, 0);
});

test('social HTTP handles relationship cycles, retries, notifications and bidirectional blocks', async t => {
  const db = await setup(t);
  await db.query("insert into public.users(id,display_name,timezone) values ($1,'Athlete A','UTC'),($2,'Athlete B','UTC')", users);
  await db.query(`insert into lifeos_private.telegram_sessions(token_hash,user_id,created_at,expires_at)
    values ($1,$2,now(),now()+interval '1 hour'),($3,$4,now(),now()+interval '1 hour')`,
  [await hashSessionToken(tokenA), users[0], await hashSessionToken(tokenB), users[1]]);
  await db.exec('set role service_role');

  const handler = createSocialHandler({ allowedOrigin: origin, rpc: async (name, args) => {
    assert.equal(name, 'lifeos_social');
    try {
      return (await db.query('select public.lifeos_social($1,$2,$3,$4) as result', [
        args.p_token_hash, args.p_action, JSON.stringify(args.p_data), args.p_request_id
      ])).rows[0].result;
    } catch (error) {
      t.diagnostic(`${args.p_action}: ${error.code} ${error.message}`);
      throw error;
    }
  } });
  async function call(token, action, data = {}, status = 200, requestId) {
    const response = await handler(new Request('http://127.0.0.1/functions/v1/lifeos-social', {
      method: 'POST',
      headers: { origin, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ action, data, requestId })
    }));
    const result = await response.json();
    assert.equal(response.status, status, action + ': ' + JSON.stringify(result));
    return result.data;
  }
  const write = (token, action, data = {}, status = 200, key = randomUUID()) => call(token, action, data, status, key);
  const a = { publicId: (await call(tokenA, 'getSocialProfile')).publicId };
  const b = { publicId: (await call(tokenB, 'getSocialProfile')).publicId };
  assert.match(a.publicId, /^LOS-[A-F0-9]{12}$/);
  assert.equal((await call(tokenA, 'searchSocialUsers', { query: b.publicId.toLowerCase() }))[0].publicId, b.publicId);
  assert.equal((await call(tokenA, 'getSocialPrivacy')).show_rank, false);
  await call('z'.repeat(43), 'getSocialHome', {}, 401);
  await call(tokenA, 'getSocialHome', { userId: users[1] }, 400);
  await call(tokenA, 'sendFriendRequest', b, 400);
  await call(tokenA, 'getFriendSocialProfile', b, 404);

  await db.exec("reset role; alter table public.social_notifications add constraint test_abort_notice check (type <> 'friend_request'); set role service_role");
  const key = randomUUID();
  await write(tokenA, 'sendFriendRequest', b, 503, key);
  assert.deepEqual(await call(tokenA, 'getFriendRequests'), []);
  await db.exec('reset role; alter table public.social_notifications drop constraint test_abort_notice; set role service_role');
  const sent = await write(tokenA, 'sendFriendRequest', b, 200, key);
  assert.equal(sent.status, 'pending');
  assert.deepEqual(await write(tokenA, 'sendFriendRequest', b, 200, key), sent);
  await write(tokenA, 'blockSocialUser', b, 409, key);
  await write(tokenB, 'sendFriendRequest', a, 409);
  await write(tokenA, 'acceptFriendRequest', b, 409);

  assert.equal((await call(tokenB, 'getFriendRequests'))[0].direction, 'incoming');
  const first = await call(tokenB, 'getSocialNotifications', { limit: 1 });
  assert.equal(first.unread, 1);
  assert.equal(first.items.length, 1);
  assert.equal(first.hasMore, false);
  assert.deepEqual((await call(tokenB, 'getSocialNotifications', { offset: first.nextOffset })).items, []);
  const notice = { id: first.items[0].id };
  await write(tokenA, 'markSocialNotificationRead', notice, 404);
  assert.equal((await write(tokenB, 'markSocialNotificationRead', notice)).changed, 1);
  assert.equal((await write(tokenB, 'markSocialNotificationRead', notice)).changed, 0);
  await write(tokenB, 'declineFriendRequest', a);
  await write(tokenA, 'sendFriendRequest', b);
  const renewed = await call(tokenB, 'getSocialNotifications');
  assert.equal(renewed.items.length, 1);
  assert.notEqual(renewed.items[0].id, notice.id);
  await write(tokenB, 'acceptFriendRequest', a);
  assert.deepEqual(await call(tokenA, 'getSocialHome'), { friends: 1, incoming: 0, unread: 1 });
  assert.equal((await call(tokenA, 'getFriends'))[0].profile.publicId, b.publicId);
  assert.equal((await call(tokenA, 'getSocialNotifications')).items[0].type, 'friend_accepted');
  await call(tokenA, 'getFriendSocialProfile', b);
  await call(tokenA, 'getFriendComparison', { ...b, days: 7 });
  assert.equal((await write(tokenA, 'markAllSocialNotificationsRead')).changed, 1);
  await write(tokenA, 'removeFriend', b);
  await write(tokenA, 'sendFriendRequest', b);
  await write(tokenA, 'cancelFriendRequest', b);
  await write(tokenB, 'updateSocialPrivacy', { privacy: { discoverable: false, allow_friend_requests: false } });
  assert.deepEqual(await call(tokenA, 'searchSocialUsers', { query: b.publicId }), []);
  await write(tokenA, 'sendFriendRequest', b, 404);
  await write(tokenB, 'updateSocialPrivacy', { privacy: { discoverable: true, allow_friend_requests: true } });

  await write(tokenA, 'sendFriendRequest', b);
  await write(tokenB, 'acceptFriendRequest', a);
  await write(tokenA, 'blockSocialUser', b);
  await write(tokenB, 'blockSocialUser', a);
  assert.equal((await call(tokenA, 'getBlockedUsers'))[0].publicId, b.publicId);
  assert.deepEqual(await call(tokenB, 'getFriends'), []);
  assert.deepEqual((await call(tokenA, 'getSocialNotifications')).items, []);
  await call(tokenB, 'getFriendComparison', { ...a, days: 7 }, 404);
  await write(tokenA, 'unblockSocialUser', b);
  await write(tokenA, 'sendFriendRequest', b, 404);
  await write(tokenB, 'unblockSocialUser', a);
  assert.deepEqual(await call(tokenB, 'getFriends'), []);
  await write(tokenA, 'sendFriendRequest', b);
});
