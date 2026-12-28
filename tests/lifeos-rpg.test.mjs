import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { hashSessionToken } from '../supabase/functions/_shared/lifeos-session.ts';
import { createRpgHandler } from '../supabase/functions/lifeos-rpg/index.ts';
import { createTrainingHandler } from '../supabase/functions/lifeos-training/index.ts';

const origin = 'http://127.0.0.1:4173';
const tokenA = 'a'.repeat(43);
const tokenB = 'b'.repeat(43);
const users = ['00000000-0000-4000-8000-000000000961', '00000000-0000-4000-8000-000000000962'];
const exercise = '00000000-0000-4000-8000-000000000963';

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

function request(path, payload, token = tokenA) {
  return new Request(`http://127.0.0.1/functions/v1/${path}`, { method: 'POST',
    headers: { origin, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(payload) });
}

test('RPG and discipline SQL preserve imported events, local-week rules and legacy thresholds', async t => {
  const db = await setup(t);
  for (const file of ['rpg_progression', 'discipline']) {
    await db.exec(await readFile(new URL(`../supabase/tests/${file}.test.sql`, import.meta.url), 'utf8'));
  }
  assert.deepEqual((await db.query('select count(*)::int as n from public.xp_ledger')).rows, [{ n: 0 }]);
});

test('training completion and RPG HTTP share atomic ledger state and isolate users', async t => {
  const db = await setup(t);
  await db.query("insert into public.users(id,display_name,timezone) values ($1,'Athlete A','UTC'),($2,'Athlete B','UTC')", users);
  await db.query(`insert into public.exercises(id,name,muscle_group,equipment,tracking_type,default_rest_sec,load_basis)
    values ($1,'Synthetic push up','Test','None','reps',60,'bodyweight')`, [exercise]);
  await db.query(`insert into lifeos_private.telegram_sessions(token_hash,user_id,created_at,expires_at)
    values ($1,$2,now(),now()+interval '1 hour'),($3,$4,now(),now()+interval '1 hour')`,
  [await hashSessionToken(tokenA), users[0], await hashSessionToken(tokenB), users[1]]);
  await db.exec('set role service_role');

  const rpc = async (name, args) => {
    try {
      const params = [args.p_token_hash, args.p_action, JSON.stringify(args.p_data)];
      const sql = name === 'lifeos_rpg' ? 'select public.lifeos_rpg($1,$2,$3) as result' :
        'select public.lifeos_training($1,$2,$3,$4) as result';
      if (name === 'lifeos_training') params.push(args.p_request_id);
      return (await db.query(sql, params)).rows[0].result;
    } catch (error) {
      t.diagnostic(`${args.p_action}: ${error.code} ${error.message}`);
      throw error;
    }
  };
  const rpg = createRpgHandler({ rpc, allowedOrigin: origin });
  const training = createTrainingHandler({ rpc, allowedOrigin: origin });
  async function call(handler, path, payload, token, status = 200) {
    const response = await handler(request(path, payload, token));
    const result = await response.json();
    assert.equal(response.status, status, payload.action + ': ' + JSON.stringify(result));
    return result.data;
  }
  const write = (action, data = {}, requestId = randomUUID(), status = 200) =>
    call(training, 'lifeos-training', { action, data, requestId }, tokenA, status);
  const read = (action, data = {}, token = tokenA, status = 200) =>
    call(rpg, 'lifeos-rpg', { action, data }, token, status);

  const workout = (await write('startFreeWorkout')).workout.workout_id;
  const plan = (await write('addFreeExercise', { workoutId: workout, exerciseId: exercise })).exercises[0].plan_exercise_id;
  await write('logSet', { workoutId: workout, planExerciseId: plan, options: { type: 'working', techniqueOk: true, reps: 12 } });

  // Force a failure in the XP insert. The same mutation can be retried after
  // the fault is removed because state and the request record roll back.
  await db.exec(`reset role; alter table public.xp_ledger add constraint test_abort_reward check (xp_amount<>30); set role service_role;`);
  const finishKey = randomUUID();
  await write('finishWorkout', { workoutId: workout }, finishKey, 400);
  assert.deepEqual((await db.query('select status from public.workouts where id=$1', [workout])).rows, [{ status: 'active' }]);
  assert.equal((await read('getXPBalance')).totalXP, 0);
  await db.exec('reset role; alter table public.xp_ledger drop constraint test_abort_reward; set role service_role;');

  const finished = await write('finishWorkout', { workoutId: workout }, finishKey);
  assert.deepEqual(await write('finishWorkout', { workoutId: workout }, finishKey), finished);
  await write('finishWorkout', { workoutId: workout });
  const profile = await read('getCharacterProfile');
  assert.equal(profile.totalXP, 102);
  assert.equal(profile.level, 2);
  assert.equal(profile.achievements[0].unlocked, true);
  assert.equal(profile.goodSets, 1);
  const development = await read('getDevelopmentProfile');
  assert.equal(development.rank.currentRank.id, 'E');
  assert.equal(development.skills.find(s => s.skill_id === 'SK001').totalXP, 5);
  assert.equal(development.skills.find(s => s.skill_id === 'SK003').totalXP, 20);
  assert.equal(development.attributes.length, 5);
  const first = await read('getXPHistory', { limit: 2 });
  assert.equal(first.items.length, 2);
  assert.equal(first.hasMore, true);
  const second = await read('getXPHistory', { limit: 2, offset: first.nextOffset });
  assert.equal(second.items.length, 2);
  assert.equal(second.hasMore, false);
  assert.equal(new Set([...first.items, ...second.items].map(x => x.xpId)).size, 4);

  const goal = await read('setStreakGoal', { weeklyTarget: 1 });
  assert.equal(goal.weeklyTarget, 1);
  assert.equal((await read('getStreakCalendar', { weeks: 1 })).weeks[0].days.length, 7);
  assert.equal((await read('getCharacterProfile', {}, tokenB)).totalXP, 0);
  assert.deepEqual((await read('getXPHistory', {}, tokenB)).items, []);
  assert.equal((await read('getStreakStatus', {}, tokenB)).weeklyTarget, null);
  await read('getXPBalance', {}, 'x'.repeat(43), 401);
});

test('RPG HTTP rejects owner injection and client-supplied awards before the database', async () => {
  let calls = 0;
  const handler = createRpgHandler({ allowedOrigin: origin, rpc: async () => { calls++; throw Error('internal fixture'); } });
  for (const payload of [
    { action: 'awardXP', data: { xp: 100 } },
    { action: 'getXPBalance', data: { userId: users[1] } },
    { action: 'getXPHistory', data: { limit: 51 } },
    { action: 'getStreakCalendar', data: { weeks: 0 } },
    { action: 'setStreakGoal', data: { weeklyTarget: 0 } },
    { action: 'setStreakGoal', data: { weeklyTarget: '2' } }
  ]) assert.equal((await handler(request('lifeos-rpg', payload))).status, 400);
  assert.equal(calls, 0);
  const failed = await handler(request('lifeos-rpg', { action: 'getXPBalance' }));
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { error: 'rpg_unavailable' });
});
