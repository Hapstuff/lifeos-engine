import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { PGlite } from '@electric-sql/pglite';
import { exportSheets } from '../scripts/migration/export-sheets.mjs';
import { importSql } from '../scripts/migration/import-postgres.mjs';
import { reconciliationReport, reconciliationSql } from '../scripts/migration/reconcile-postgres.mjs';
import { headers, validateSnapshot } from '../scripts/migration/validate-snapshot.mjs';
import { createAuthHandler } from '../supabase/functions/telegram-auth/index.ts';
import { createCoreHandler } from '../supabase/functions/lifeos-core/index.ts';
import { createTrainingHandler } from '../supabase/functions/lifeos-training/index.ts';

const preview = 'http://127.0.0.1:4173';
const endpoint = 'http://127.0.0.1:54321';
const botToken = 'synthetic-inf14-token';
const date = '2026-01-05T10:00:00Z';
const name = 'Synthetic rehearsal account';
const telegramId = 900001401;

async function fixture(t) {
  const parent = await mkdtemp(join(tmpdir(), 'lifeos-inf14-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const dir = join(parent, 'snapshot');
  const source = {
    Users: [['USR-14', String(telegramId), name, 'UTC'], ['USR-15', '900001402', 'Second test account', 'UTC']],
    Settings: [['USR-14', 'default_rest_sec', 60]],
    Exercises: [['EX0001', 'Synthetic push up', 'chest', 'bodyweight', 'reps', 60, 'bodyweight']],
    Workouts: [['W-14', 'USR-14', '', date, '2026-01-05T10:10:00Z', 'completed']],
    XP_Ledger: [['XP-14', 'USR-14', 'training', 'workout_completed', 'W-14', 'training:14', 30, '', date, date]]
  };
  await exportSheets({
    spreadsheetId: 'synthetic-inf14', token: 'synthetic-sheets-token', dir,
    fetcher: async url => Response.json({
      spreadsheetId: 'synthetic-inf14',
      valueRanges: url.searchParams.getAll('ranges').map(quoted => {
        const sheet = quoted.slice(1, -1);
        return { range: `${quoted}!A1:Z50`, majorDimension: 'ROWS',
          values: [headers[sheet].split(' '), ...(source[sheet] ?? [])] };
      })
    })
  });
  return validateSnapshot(dir);
}

async function database(t, snapshot, backup) {
  const db = new PGlite(backup ? { loadDataDir: backup } : {});
  t.after(() => db.close());
  if (backup) return db;
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
  `);
  const root = new URL('../supabase/migrations/', import.meta.url);
  for (const filename of (await readdir(root)).filter(name => name.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(filename, root), 'utf8'));
  }
  await db.exec(importSql(snapshot.tables));
  return db;
}

async function reconcile(db, snapshot) {
  const results = await db.exec(reconciliationSql(snapshot.tables));
  return reconciliationReport(snapshot.report, results.flatMap(result =>
    result.rows.map(row => row.jsonb_build_object)));
}

function initData() {
  const data = {
    auth_date: String(Math.floor(Date.now() / 1000)), query_id: randomUUID(),
    user: JSON.stringify({ id: telegramId, first_name: name })
  };
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const canonical = Object.entries(data).map(([field, value]) => field + '=' + value).join('\n');
  const hash = createHmac('sha256', secret).update(canonical).digest('hex');
  return new URLSearchParams({ ...data, hash }).toString();
}

async function clients(db, snapshot) {
  const statements = {
    lifeos_telegram_exchange: 'select * from public.lifeos_telegram_exchange($1,$2,$3,$4,$5)',
    lifeos_core_profile: 'select * from public.lifeos_core_profile($1)',
    lifeos_core_get_settings: 'select * from public.lifeos_core_get_settings($1)',
    lifeos_training: 'select public.lifeos_training($1,$2,$3,$4) as result'
  };
  const rpc = (name, args) => db.transaction(async tx => {
    await tx.exec('set local role service_role');
    const { rows } = await tx.query(statements[name], Object.values(args));
    return Object.hasOwn(rows[0] ?? {}, 'result') ? rows[0].result : JSON.parse(JSON.stringify(rows));
  });
  const options = { rpc, allowedOrigin: preview };
  const handlers = new Map([
    ['telegram-auth', await createAuthHandler({ ...options, botToken })],
    ['lifeos-core', createCoreHandler(options)],
    ['lifeos-training', createTrainingHandler(options)]
  ]);

  const root = new URL('../', import.meta.url);
  const scripts = await Promise.all(['backend-client.js', 'app.js'].map(file =>
    readFile(new URL(file, root), 'utf8')));
  const legacyCalls = [];
  const legacyUser = snapshot.tables.find(row => row.table === 'users').records[0];
  const legacyWorkouts = snapshot.tables.find(row => row.table === 'workouts').records
    .filter(row => row.user_id === legacyUser.id && row.status === 'completed');
  let active = 'legacy';
  let frozen = false;
  let fault = false;
  function vm(backendOrigin) {
    const context = createContext({
      window: { LIFEOS_LOCAL_BACKEND: backendOrigin, Telegram: { WebApp: { initData: initData() } } },
      document: { addEventListener() {} }, console, crypto, AbortController, setTimeout, clearTimeout,
      fetch: async (target, options) => {
        const url = new URL(target);
        if (!backendOrigin) {
          // Local fixture for the legacy response contract. Never fetch the URL.
          const { action } = JSON.parse(options.body);
          legacyCalls.push(action);
          assert.equal(action, 'getProfile');
          return Response.json({ ok: true,
            data: { displayName: legacyUser.display_name, stats: { workouts: legacyWorkouts.length } } });
        }
        assert.equal(url.origin, endpoint);
        const handler = handlers.get(url.pathname.split('/')[3]);
        assert.ok(handler);
        if (fault) return Response.json({ error: 'synthetic_backend_failure' }, { status: 503 });
        return handler(new Request(target, { ...options, headers: { ...options.headers, origin: preview } }));
      }
    });
    for (const script of scripts) runInContext(script, context);
    return runInContext('api', context);
  }
  const legacy = vm(undefined);
  const current = vm(endpoint);
  return {
    select(target) { active = target; },
    freeze() { frozen = true; },
    simulateFailure() { fault = true; },
    get legacyCalls() { return [...legacyCalls]; },
    async call(action, data) {
      if (frozen && ['startFreeWorkout', 'finishWorkout', 'logSet', 'addFreeExercise'].includes(action)) {
        throw new Error('Writes paused for recovery');
      }
      return (active === 'legacy' ? legacy : current)(action, data);
    }
  };
}

test('reconciliation distinguishes missing, extra and changed rows and per-owner XP drift', async t => {
  const snapshot = await fixture(t);
  const db = await database(t, snapshot);
  assert.equal((await reconcile(db, snapshot)).matches, true);
  await db.exec(`
    delete from public.settings where setting_key='default_rest_sec';
    update public.users set timezone='Europe/Moscow' where legacy_id='USR-14';
    insert into public.exercises(name,muscle_group,equipment,tracking_type,default_rest_sec,load_basis)
    values ('Extra test exercise','chest','none','reps',60,'bodyweight');
    update public.xp_ledger set xp_amount=35 where legacy_id='XP-14';
  `);
  const result = await reconcile(db, snapshot);
  const byTable = Object.fromEntries(result.tables.map(row => [row.table, row]));
  assert.equal(result.matches, false);
  assert.equal(byTable.settings.missing, 1);
  assert.equal(byTable.exercises.extra, 1);
  assert.deepEqual(byTable.users.examples[0].fields, ['timezone']);
  assert.deepEqual(byTable.xp_ledger.examples[0].fields, ['xp_amount']);
  assert.deepEqual(result.ledgers.find(row => row.ledger === 'xp_ledger').examples.map(row =>
    [row.expected, row.actual]), [['30', '35']]);
  assert.doesNotMatch(JSON.stringify(result), /Europe\/Moscow|Extra test exercise|Synthetic rehearsal account/);
});

test('cutover reads from the new runtime and a pre-write rollback returns to the legacy fixture', async t => {
  const snapshot = await fixture(t);
  const db = await database(t, snapshot);
  const app = await clients(db, snapshot);
  assert.equal((await app.call('getProfile')).stats.workouts, 1);
  app.select('new');
  assert.equal((await app.call('getProfile')).displayName, name);
  assert.equal((await app.call('getTrainingHistory', { days: 0 })).items.length, 1);
  const reconciled = await reconcile(db, snapshot);
  assert.equal(reconciled.matches, true);
  assert.equal(reconciled.ledgers.find(row => row.ledger === 'xp_ledger').actual, '30');
  const stored = await db.query('select count(*)::int as n from lifeos_private.telegram_sessions');
  assert.equal(stored.rows[0].n, 1);
  app.simulateFailure();
  await assert.rejects(app.call('getProfile'), /временно недоступен/);
  app.freeze();
  app.select('legacy');
  assert.equal((await app.call('getProfile')).displayName, name);
  assert.deepEqual(app.legacyCalls, ['getProfile', 'getProfile']);
  assert.equal((await reconcile(db, snapshot)).matches, true);
});

test('post-write rollback preserves new writes in a recovery copy and restores a separate baseline', async t => {
  const snapshot = await fixture(t);
  const db = await database(t, snapshot);
  const backup = await db.dumpDataDir();
  const app = await clients(db, snapshot);
  app.select('new');
  const state = await app.call('startFreeWorkout');
  const exercise = snapshot.tables.find(row => row.table === 'exercises').records[0].id;
  const workoutId = state.workout.workout_id;
  const plan = await app.call('addFreeExercise', { workoutId, exerciseId: exercise });
  await app.call('logSet', {
    workoutId, planExerciseId: plan.exercises[0].plan_exercise_id,
    options: { type: 'working', techniqueOk: true, reps: 12 }
  });
  await app.call('finishWorkout', { workoutId });
  app.simulateFailure();
  await assert.rejects(app.call('getProfile'), /временно недоступен/);
  app.freeze();
  await assert.rejects(app.call('startFreeWorkout'), /Writes paused/);

  const recovery = await database(t, snapshot, await db.dumpDataDir());
  const drift = await reconcile(recovery, snapshot);
  assert.equal(drift.matches, false);
  assert.equal(drift.tables.find(row => row.table === 'workouts').extra, 1);
  assert.equal(drift.tables.find(row => row.table === 'workout_sets').extra, 1);
  const xp = drift.ledgers.find(row => row.ledger === 'xp_ledger');
  assert.equal(xp.expected, '30');
  assert.ok(BigInt(xp.actual) > 30n);
  assert.equal(xp.ownersWithDrift, 1);

  const restored = await database(t, snapshot, backup);
  assert.equal((await reconcile(restored, snapshot)).matches, true);
  assert.equal((await restored.query('select id from public.workouts where id=$1', [workoutId])).rows.length, 0);
  assert.equal((await recovery.query('select id from public.workouts where id=$1', [workoutId])).rows.length, 1);
  // Recovery copy remains independent. No write replay to the legacy fixture.
  app.select('legacy');
  assert.equal((await app.call('getProfile')).stats.workouts, 1);
});
