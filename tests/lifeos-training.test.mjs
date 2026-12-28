import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { hashSessionToken } from '../supabase/functions/_shared/lifeos-session.ts';
import { createTrainingHandler } from '../supabase/functions/lifeos-training/index.ts';

const origin = 'http://127.0.0.1:4173';
const endpoint = 'http://127.0.0.1/functions/v1/lifeos-training';
const ownerA = '00000000-0000-4000-8000-000000000801';
const ownerB = '00000000-0000-4000-8000-000000000802';
const dumbbells = '00000000-0000-4000-8000-000000000805';
const running = '00000000-0000-4000-8000-000000000806';
const tokenA = 'a'.repeat(43);
const tokenB = 'b'.repeat(43);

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

function request(payload, token = tokenA) {
  return new Request(endpoint, { method: 'POST',
    headers: { origin, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(payload) });
}

test('training and analytics SQL suites pass on clean PostgreSQL 17', async t => {
  const db = await setup(t);
  for (const file of ['lifeos_schema', 'telegram_auth', 'lifeos_core_api', 'training_api', 'training_analytics']) {
    await db.exec(await readFile(new URL(`../supabase/tests/${file}.test.sql`, import.meta.url), 'utf8'));
  }
  assert.deepEqual((await db.query('select count(*)::int as n from public.workouts')).rows, [{ n: 0 }]);
});

test('training API handles a program, workout, timer, progression and isolated history', async t => {
  const db = await setup(t);
  await db.query("insert into public.users(id, display_name, timezone) values ($1,'A','UTC'),($2,'B','UTC')", [ownerA, ownerB]);
  await db.query(`insert into public.exercises(id,legacy_id,name,muscle_group,equipment,tracking_type,default_rest_sec,load_basis)
    values ($1,'EX0001','Dumbbells','Ноги','Dumbbells','weight_reps',120,'per_hand'),
           ($2,'EX0002','Running','Cardio','None','distance_time',30,'none')`, [dumbbells, running]);
  await db.query(`insert into lifeos_private.telegram_sessions(token_hash,user_id,created_at,expires_at)
    values ($1,$2,now(),now()+interval '1 hour'),($3,$4,now(),now()+interval '1 hour')`,
  [await hashSessionToken(tokenA), ownerA, await hashSessionToken(tokenB), ownerB]);
  await db.exec('set role service_role');
  const handler = createTrainingHandler({ allowedOrigin: origin, rpc: async (name, args) => {
    assert.equal(name, 'lifeos_training');
    try {
      const result = await db.query('select public.lifeos_training($1,$2,$3,$4) as result', [
        args.p_token_hash, args.p_action, JSON.stringify(args.p_data), args.p_request_id
      ]);
      return result.rows[0].result;
    } catch (error) {
      t.diagnostic(`${args.p_action}: ${error.code} ${error.message}`);
      throw error;
    }
  } });
  async function call(action, data = {}, { token = tokenA, requestId, status = 200 } = {}) {
    const response = await handler(request({ action, data, ...(requestId ? { requestId } : {}) }, token));
    const result = await response.json();
    assert.equal(response.status, status, action + ': ' + JSON.stringify(result));
    return status === 200 ? result.data : result.error;
  }
  const write = (action, data, opts = {}) => call(action, data, { requestId: randomUUID(), ...opts });

  const catalogue = await call('getExercises', { query: 'dumb', limit: 1 });
  assert.deepEqual(catalogue.map(row => [row.exercise_id, row.image_id]), [[dumbbells, 'EX0001']]);
  const program = await write('createProgram', { name: 'Training plan' });
  const day = await write('createProgramDay', { programId: program.program_id, name: 'Day one' });
  await write('renameProgram', { programId: program.program_id, name: 'Renamed plan' });
  await write('renameProgramDay', { dayId: day.day_id, name: 'Renamed day' });
  const options = { sets: 2, repMin: 6, repMax: 8, rest: 120, weight: 20, weightStep: 2.5 };
  const plan = await write('addExerciseToDay', { dayId: day.day_id, exerciseId: dumbbells, options });
  const cardio = await write('addExerciseToDay', { dayId: day.day_id, exerciseId: running, options: { sets: 1, rest: 30 } });
  await write('moveProgramExercise', { dayId: day.day_id, planExerciseId: cardio.plan_exercise_id, delta: -1 });
  await write('editProgramExercise', { dayId: day.day_id, planExerciseId: plan.plan_exercise_id, options });
  const details = await call('getProgram', { programId: program.program_id });
  assert.equal(details.program.name, 'Renamed plan');
  assert.equal(details.days[0].name, 'Renamed day');
  assert.deepEqual(details.days[0].exercises.map(row => row.plan_exercise_id), [cardio.plan_exercise_id, plan.plan_exercise_id]);
  await call('getProgram', { programId: program.program_id }, { token: tokenB, status: 404 });
  await write('startWorkout', { dayId: day.day_id }, { token: tokenB, status: 404 });

  const active = await write('startWorkout', { dayId: day.day_id });
  const workoutId = active.workout.workout_id;
  assert.equal((await write('startFreeWorkout')).workout.workout_id, workoutId);
  assert.equal((await call('getActiveWorkout')).workout_id, workoutId);
  await write('archiveProgram', { programId: program.program_id }, { status: 409 });
  await write('finishWorkout', { workoutId }, { status: 409 });
  await call('getWorkoutState', { workoutId }, { token: tokenB, status: 404 });
  const setOptions = { type: 'working', techniqueOk: true, weight: 20, reps: 8, rir: 0 };
  const setInput = { workoutId, planExerciseId: plan.plan_exercise_id, options: setOptions };
  await write('logSet', { ...setInput, options: { ...setOptions, reps: 0 } }, { status: 400 });
  const retryKey = randomUUID();
  const first = await write('logSet', setInput, { requestId: retryKey });
  assert.equal(first.sets.length, 1);
  assert.deepEqual(await write('logSet', setInput, { requestId: retryKey }), first);
  assert.equal(await write('logSet', { ...setInput, options: { ...setOptions, reps: 9 } },
    { requestId: retryKey, status: 409 }), 'request_id_reused');
  const setId = first.sets[0].set_id;
  assert.equal((await call('getActiveRestTimer')).setId, setId);
  assert.equal((await call('getRestTimer', { setId })).plannedRestSec, 120);
  await write('adjustRestTimer', { setId, deltaSeconds: 30 }, { token: tokenB, status: 404 });
  const adjustment = randomUUID();
  assert.equal((await write('adjustRestTimer', { setId, deltaSeconds: 30 }, { requestId: adjustment })).plannedRestSec, 150);
  assert.equal((await write('adjustRestTimer', { setId, deltaSeconds: 30 }, { requestId: adjustment })).plannedRestSec, 150);
  assert.equal((await write('finishRestTimer', { setId })).status, 'completed');
  await write('logSet', setInput);
  await write('logSet', { workoutId, planExerciseId: cardio.plan_exercise_id,
    options: { type: 'working', techniqueOk: true, durationSec: 600, distanceM: 2000 } });

  const finish = await write('finishWorkout', { workoutId, notes: 'Completed' });
  assert.equal(finish.progression[0].nextWeight, 22.5);
  assert.equal(finish.summary.volumeKg, 640);
  assert.equal((await write('finishWorkout', { workoutId })).progression[0].nextWeight, 22.5);
  assert.deepEqual(await write('applyProgression', { workoutId }), finish.progression);
  const updated = await call('getProgram', { programId: program.program_id });
  assert.equal(updated.days[0].exercises.find(row => row.plan_exercise_id === plan.plan_exercise_id).target_weight_kg, 22.5);
  const previous = await call('getPreviousResults', { planExerciseId: plan.plan_exercise_id });
  assert.equal(previous.sets.length, 2);
  assert.equal(previous.sets[0].rir, 0);

  await write('deleteProgramExercise', { dayId: day.day_id, planExerciseId: cardio.plan_exercise_id });
  await write('deleteProgramDay', { dayId: day.day_id });
  await write('archiveProgram', { programId: program.program_id });
  assert.deepEqual(await call('getPrograms'), []);
  const history = await call('getTrainingHistory', { days: 7, limit: 1 });
  assert.equal(history.items[0].workoutId, workoutId);
  assert.equal(history.totals.workingSets, 3);
  assert.equal((await call('getTrainingHistoryDetails', { workoutId })).exercises.length, 2);
  await call('getTrainingHistoryDetails', { workoutId }, { token: tokenB, status: 404 });
  assert.deepEqual((await call('getTrainingHistory', {}, { token: tokenB })).items, []);

  const report = await call('getWeeklyReport');
  assert.equal(report.stats.volumeKg, 640);
  assert.equal(report.stats.distanceM, 2000);
  assert.equal((await call('getExerciseHistory', { exerciseId: dumbbells })).history[0].estimated1RM, 25.3);
  assert.equal((await call('getTrainingStats', {}, { token: tokenB })).workouts, 0);
  assert.equal((await db.query('select sum(xp_amount)::int as xp from public.xp_ledger')).rows[0].xp, 106);

  const free = await write('startFreeWorkout');
  const freeId = free.workout.workout_id;
  const added = await write('addFreeExercise', { workoutId: freeId, exerciseId: dumbbells });
  assert.equal(added.mode, 'free');
  const freePlan = added.exercises[0].plan_exercise_id;
  assert.equal((await call('getPreviousResults', { planExerciseId: freePlan })).workoutId, workoutId);
  assert.equal((await write('addFreeExercise', { workoutId: freeId, exerciseId: dumbbells })).exercises.length, 1);
  assert.equal((await write('removeFreeExercise', { workoutId: freeId, planExerciseId: freePlan })).exercises.length, 0);
  assert.equal((await write('cancelFreeWorkout', { workoutId: freeId })).status, 'cancelled');
  assert.equal(await call('getActiveWorkout'), null);

  const secondFree = await write('startFreeWorkout');
  const secondFreeId = secondFree.workout.workout_id;
  const freeExercise = await write('addFreeExercise', { workoutId: secondFreeId, exerciseId: dumbbells });
  await write('logSet', { workoutId: secondFreeId, planExerciseId: freeExercise.exercises[0].plan_exercise_id,
    options: { ...setOptions, weight: 25 } });
  await write('cancelFreeWorkout', { workoutId: secondFreeId }, { status: 409 });
  const freeFinish = await write('finishWorkout', { workoutId: secondFreeId });
  assert.deepEqual(freeFinish.progression, []);
  assert.deepEqual(freeFinish.summary.records, [{ name: 'Dumbbells', type: 'weight', previous: 20, value: 25 }]);
  assert.equal((await call('getWorkoutHistory', { limit: 1 })).hasMore, true);
});

test('training HTTP rejects spoofed owners, undeclared actions and writes without request UUID', async () => {
  const handler = createTrainingHandler({ allowedOrigin: origin, rpc: () => { throw new Error('test internal error'); } });
  for (const payload of [
    { action: 'startFreeWorkout' },
    { action: 'getActiveWorkout', data: { userId: ownerB } },
    { action: 'getTrainingStats', requestId: randomUUID() },
    { action: '__proto__' },
    { action: 'financeGetAnalytics' }
  ]) assert.equal((await handler(request(payload))).status, 400);
  const failure = await handler(request({ action: 'getActiveWorkout' }));
  assert.equal(failure.status, 503);
  assert.deepEqual(await failure.json(), { error: 'training_unavailable' });
});
