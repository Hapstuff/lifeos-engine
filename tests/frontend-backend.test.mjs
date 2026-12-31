import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { strFromU8, unzipSync } from 'fflate';
import { PGlite } from '@electric-sql/pglite';
import { createDevServer } from '../scripts/dev-server.mjs';
import { createAuthHandler } from '../supabase/functions/telegram-auth/index.ts';
import { createCoreHandler } from '../supabase/functions/lifeos-core/index.ts';
import { createExportTickets } from '../supabase/functions/lifeos-core/export-tickets.ts';
import { createTrainingHandler } from '../supabase/functions/lifeos-training/index.ts';
import { createRpgHandler } from '../supabase/functions/lifeos-rpg/index.ts';
import { createSocialHandler } from '../supabase/functions/lifeos-social/index.ts';

const botToken = 'synthetic-lifeos-frontend-token';
const exercise = '00000000-0000-4000-8000-000000000111';

function initData(id, name) {
  const values = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id, first_name: name }) };
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = createHmac('sha256', secret).update(Object.entries(values).map(pair => pair.join('=')).join('\n')).digest('hex');
  return new URLSearchParams({ ...values, hash }).toString();
}

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('existing frontend connects to all five handlers through local HTTP and a clean PostgreSQL database', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql as 'select null::uuid';
  `);
  const migrations = new URL('../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(migrations)).filter(file => file.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(file, migrations), 'utf8'));
  }
  await db.query(`insert into public.exercises(id,legacy_id,name,muscle_group,equipment,tracking_type,default_rest_sec,load_basis)
    values ($1,'EX0001','Synthetic push up','Test','None','reps',60,'bodyweight')`, [exercise]);
  await db.exec(`insert into public.exercises(name,muscle_group,equipment,tracking_type,default_rest_sec,load_basis)
    select 'Synthetic movement '||n,'Test','None','reps',60,'bodyweight' from generate_series(1,201) n;
    set role service_role;`);

  const routes = new Map();
  const events = [];
  let frontendOrigin;
  let loseLogResponse = true;
  const backendOrigin = await listen(t, createServer(async (req, res) => {
    try {
      const match = /^\/functions\/v1\/([^/]+)/.exec(req.url);
      const handler = routes.get(match?.[1]);
      if (!handler) return res.writeHead(404).end();
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = chunks.length ? Buffer.concat(chunks).toString() : undefined;
      const payload = body ? JSON.parse(body) : undefined;
      events.push({ path: req.url, method: req.method, action: payload?.action, requestId: payload?.requestId });
      const result = await handler(new Request(backendOrigin + req.url, { method: req.method, headers: req.headers, body }));
      if (payload?.action === 'logSet' && result.ok && loseLogResponse) {
        loseLogResponse = false;
        req.socket.destroy();
        return;
      }
      res.writeHead(result.status, Object.fromEntries(result.headers));
      res.end(Buffer.from(await result.arrayBuffer()));
    } catch (error) {
      t.diagnostic(error.message);
      res.writeHead(500).end();
    }
  }));
  frontendOrigin = await listen(t, await createDevServer({ backendOrigin }));
  const queries = {
    lifeos_telegram_exchange: 'select * from public.lifeos_telegram_exchange($1,$2,$3,$4,$5)',
    lifeos_telegram_revoke: 'select public.lifeos_telegram_revoke($1)',
    lifeos_core_profile: 'select * from public.lifeos_core_profile($1)',
    lifeos_core_get_settings: 'select * from public.lifeos_core_get_settings($1)',
    lifeos_core_patch_settings: 'select * from public.lifeos_core_patch_settings($1,$2,$3)',
    lifeos_account_export: 'select * from public.lifeos_account_export($1,$2,$3,$4,$5)',
    lifeos_sleep: 'select * from public.lifeos_sleep($1,$2,$3,$4)',
    lifeos_journey: 'select * from public.lifeos_journey($1,$2,$3,$4)',
    lifeos_training: 'select public.lifeos_training($1,$2,$3,$4) as result',
    lifeos_rpg: 'select public.lifeos_rpg($1,$2,$3) as result',
    lifeos_social: 'select public.lifeos_social($1,$2,$3,$4) as result'
  };
  const rpc = async (name, args) => {
    const params = Object.values(args);
    if (name === 'lifeos_account_export') params[4] = JSON.stringify(args.p_sheets);
    const { rows } = await db.query(queries[name], params);
    return Object.hasOwn(rows[0] ?? {}, 'result') ? rows[0].result : JSON.parse(JSON.stringify(rows));
  };
  const options = { rpc, allowedOrigin: frontendOrigin };
  routes.set('telegram-auth', await createAuthHandler({ ...options, botToken }));
  const exportTicketKey = '21'.repeat(32);
  routes.set('lifeos-core', createCoreHandler({ ...options, exportTicketKey }));
  routes.set('lifeos-training', createTrainingHandler(options));
  routes.set('lifeos-rpg', createRpgHandler(options));
  routes.set('lifeos-social', createSocialHandler(options));
  const preflight = await fetch(backendOrigin + '/functions/v1/lifeos-training', {
    method: 'OPTIONS',
    headers: { origin: frontendOrigin, 'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization,content-type' }
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), frontendOrigin);
  assert.match(preflight.headers.get('access-control-allow-headers'), /authorization/);

  const page = await fetch(frontendOrigin);
  assert.ok(page.headers.get('content-security-policy').includes(`connect-src ${backendOrigin}`));
  const html = await page.text();
  const config = html.match(/<script>(window\.LIFEOS_LOCAL_BACKEND = .*?;)<\/script>/)?.[1];
  assert.ok(config);
  const scripts = await Promise.all(['backend-client.js', 'app.js', 'journey.js', 'workout.js', 'analytics.js', 'rest-timer.js'].map(async file => {
    const response = await fetch(frontendOrigin + '/' + file);
    assert.ok(response.ok);
    return response.text();
  }));
  const makeClient = (id, name) => {
    const calls = [];
    const elements = new Map();
    const node = () => ({
      children: [], style: {}, classList: { add() {} },
      append(...children) { this.children.push(...children); },
      appendChild(child) { this.append(child); },
      replaceChildren() { this.children = []; },
      get text() { return [this.textContent, ...this.children.map(child => child.text)].join(' '); }
    });
    const window = { Telegram: { WebApp: { initData: initData(id, name) } } };
    const context = createContext({
      window, console, crypto, AbortController, setTimeout, clearTimeout, TypeError,
      document: { addEventListener() {}, querySelectorAll: () => [], createElement: node, getElementById(id) {
        if (!elements.has(id)) elements.set(id, node());
        return elements.get(id);
      } },
      fetch: (url, options) => {
        calls.push(url);
        assert.equal(new URL(url).origin, backendOrigin);
        return fetch(url, { ...options, headers: { ...options.headers, origin: frontendOrigin } });
      }
    });
    for (const script of [config, ...scripts]) runInContext(script, context);
    runInContext('activateRestTimer = timer => { RestTimer.timer = timer; }; hideRestTimer = () => {};', context);
    return { calls, context, elements, api: runInContext('api', context) };
  };

  const a = makeClient(9000001001, 'Athlete A');
  const b = makeClient(9000001002, 'Athlete B');
  const [user, initial] = await Promise.all([a.api('auth'), a.api('getProfile')]);
  assert.equal(user.displayName, 'Athlete A');
  assert.equal(initial.stats.workouts, 0);
  assert.equal(events.filter(event => event.path === '/functions/v1/telegram-auth').length, 1);
  const secondUser = await b.api('auth');
  assert.equal(secondUser.displayName, 'Athlete B');
  assert.equal((await a.api('getJourney', { path: 'strength' })).week.path, 'strength');
  assert.equal((await a.api('getJourney', { path: 'recovery' })).week.path, 'strength');
  assert.equal((await b.api('getJourney', { equip: true })).title, null);

  const sleep = { timezone: 'UTC' };
  const { rows: sleepGrants } = await db.query(`select
    has_table_privilege('authenticated', 'lifeos_private.sleep_log', 'select') as direct_read,
    has_function_privilege('authenticated', 'public.lifeos_sleep(text,date,text,jsonb)', 'execute') as direct_rpc`);
  assert.deepEqual(sleepGrants, [{ direct_read: false, direct_rpc: false }]);
  const { today } = await a.api('sleepLog', sleep);
  const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
  const twoDaysAgo = new Date(Date.parse(today) - 2 * 86400000).toISOString().slice(0, 10);
  const entry = { bed: '22:30', asleep: '23:00', wake: '07:00' };
  const firstNight = await a.api('sleepLog', { ...sleep, date: twoDaysAgo, entry });
  assert.equal(firstNight.entry.minutes, 480);
  assert.equal(firstNight.entry.latencyMinutes, 30);
  assert.equal(firstNight.series, 0);
  const secondNight = await a.api('sleepLog', { ...sleep, date: yesterday, entry });
  assert.equal(secondNight.series, 2);
  assert.deepEqual(secondNight.days.slice(-3).map(day => day.minutes), [480, 480, null]);
  const otherAccount = await b.api('sleepLog', { ...sleep, date: yesterday });
  assert.equal(otherAccount.entry, null);
  assert.equal(otherAccount.series, 0);
  const shorter = await a.api('sleepLog', { ...sleep, date: yesterday, entry: { ...entry, wake: '06:59' } });
  assert.equal(shorter.entry.minutes, 479);
  assert.equal(shorter.series, 0);
  const dst = await a.api('sleepLog', { timezone: 'America/New_York', date: '2024-03-10', entry });
  assert.equal(dst.entry.minutes, 420);
  for (const invalid of [
    { ...sleep, date: '2026-02-30', entry },
    { ...sleep, date: yesterday, entry: { ...entry, wake: '23:00' } },
    { ...sleep, date: yesterday, entry: { ...entry, wake: '24:00' } },
    { ...sleep, date: yesterday, entry, userId: 'other' }
  ]) {
    await assert.rejects(a.api('sleepLog', invalid), error => error.status === 400);
  }
  assert.deepEqual(await a.api('getRestSettings'), { restTimerEnabled: true, defaultRestSec: 120 });
  assert.deepEqual(await a.api('updateRestSettings', { defaultRestSec: 75 }), { restTimerEnabled: true, defaultRestSec: 75 });
  assert.equal((await b.api('getRestSettings')).defaultRestSec, 120);
  const catalog = await a.api('getExercises');
  assert.equal(catalog.length, 202);
  assert.equal(catalog.find(item => item.exercise_id === exercise).image_id, 'EX0001');

  const program = await a.api('createProgram', { name: 'Synthetic Program' });
  const day = await a.api('createProgramDay', { programId: program.program_id, name: 'Synthetic Day' });
  await a.api('addExerciseToDay', { dayId: day.day_id, exerciseId: exercise, options: { sets: 1, repMin: 8, repMax: 12, rest: 75 } });
  assert.equal((await a.api('getProgram', { programId: program.program_id })).days.length, 1);
  const state = await a.api('startWorkout', { dayId: day.day_id });
  const workoutId = state.workout.workout_id;
  const planExerciseId = state.exercises[0].plan_exercise_id;
  const beforeLog = events.length;
  const logged = await a.api('logSet', { workoutId, planExerciseId, options: { type: 'working', techniqueOk: true, reps: 12 } });
  assert.equal(logged.sets.length, 1);
  assert.equal(logged.sets[0].technique_ok, true);
  assert.equal(runInContext('RestTimer.timer.setId', a.context), logged.sets[0].set_id);
  assert.deepEqual(events.slice(beforeLog).map(event => event.action), ['logSet', 'logSet']);
  const writes = events.filter(event => event.action === 'logSet');
  assert.equal(writes.length, 2);
  assert.equal(writes[0].requestId, writes[1].requestId);
  const timer = await a.api('getActiveRestTimer');
  assert.equal(timer.plannedRestSec, 75);
  await a.api('adjustRestTimer', { setId: timer.setId, deltaSeconds: 15 });
  const finished = await a.api('finishWorkout', { workoutId });
  runInContext('renderWorkoutSummary', a.context)(finished);
  assert.match(a.elements.get('workout-summary-content').text, /Тренировка завершена/);
  assert.match(a.elements.get('workout-summary-content').text, /Начисления в журнале опыта/);
  assert.equal((await a.api('getProfile')).stats.workingSets, 1);
  assert.equal((await a.api('getTrainingHistory', { days: 0 })).items[0].workoutId, workoutId);
  assert.equal((await a.api('getTrainingHistoryDetails', { workoutId })).exercises[0].sets[0].reps, 12);
  assert.equal((await a.api('getWeeklyReport')).stats.workingSets, 1);
  assert.equal((await a.api('getExerciseProgress', { exerciseId: exercise })).history[0].maxReps, 12);
  const analytics = await runInContext('loadAnalyticsData(30, document.getElementById("analytics-content"))', a.context);
  assert.equal(analytics.totals.workingSets, 1);
  assert.equal(analytics.details[0].exercises[0].sets[0].reps, 12);
  assert.equal((await a.api('getCharacterProfile')).totalXP, 102);
  assert.equal((await a.api('getXPHistory')).items.length, 4);
  const { receipt } = await a.api('getJourney', { workoutId });
  assert.equal(receipt.xp, 102);
  assert.deepEqual(receipt.skills.map(skill => skill.xp), [5, 20]);
  assert.equal(receipt.levelAfter, 2);
  const receiptCard = runInContext('document.getElementById("test-receipt")', a.context);
  runInContext('renderWorkoutReceipt', a.context)(receiptCard, { receipt });
  assert.match(receiptCard.text, /Новый уровень: 2/);
  assert.match(receiptCard.text, /\+5 Skill XP/);
  assert.match(receiptCard.text, /До уровня 3/);
  assert.equal((await b.api('getJourney', { workoutId })).receipt, null);
  assert.equal((await a.api('getJourney')).week.progress, 1);
  assert.equal((await a.api('getStreakCalendar', { weeks: 1 })).weeks[0].days.length, 7);
  assert.equal((await b.api('getCharacterProfile')).totalXP, 0);
  await assert.rejects(b.api('getTrainingHistoryDetails', { workoutId }), /Запись недоступна/);

  const own = { publicId: (await a.api('getSocialProfile')).publicId };
  const friend = { publicId: (await b.api('getSocialProfile')).publicId };
  await a.api('sendFriendRequest', friend);
  assert.equal((await b.api('getSocialNotifications')).unread, 1);
  await b.api('acceptFriendRequest', own);
  assert.equal((await a.api('getFriends'))[0].profile.publicId, friend.publicId);
  await b.api('updateSocialPrivacy', { privacy: { show_xp: false } });
  assert.equal((await a.api('getFriendSocialProfile', friend)).xp, null);

  await db.query('update public.workouts set notes=$1 where id=$2', ['=1+1 <тест> &', workoutId]);
  const selection = { period: 'all', sheets: ['profile', 'summary', 'workouts', 'sets', 'programs', 'records',
    'progress', 'attendance', 'xp', 'achievements', 'body'] };
  const previewA = await a.api('getExportPreview', selection);
  const previewB = await b.api('getExportPreview', selection);
  assert.deepEqual(previewA.sheets.map(sheet => sheet.rows), [1, 1, 1, 1, 1, 1, 1, 1, 4, 1, 0]);
  assert.deepEqual(previewB.sheets.map(sheet => sheet.rows), [1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const blob = await a.api('downloadAccountXlsx', selection);
  assert.equal(blob.type, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const workbook = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  assert.equal(Object.keys(workbook).length, 15);
  assert.match(strFromU8(workbook['xl/worksheets/sheet1.xml']), /Athlete A/);
  const workouts = strFromU8(workbook['xl/worksheets/sheet3.xml']);
  assert.match(workouts, /t="inlineStr"[^]*=1\+1 &lt;тест&gt; &amp;/);
  assert.doesNotMatch(workouts, /<f[ >]|Athlete B/);
  assert.match(strFromU8(workbook['xl/worksheets/sheet4.xml']), /<v>12<\/v>/);
  const webOrigin = 'https://web.telegram.org';
  const { path } = await a.api('getAccountXlsxTicket', selection);
  const ticketUrl = backendOrigin + path;
  const head = await fetch(ticketUrl, { method: 'HEAD', headers: { origin: webOrigin } });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  const nativeDownload = await fetch(ticketUrl, { headers: { origin: webOrigin } });
  assert.equal(nativeDownload.status, 200);
  assert.equal(nativeDownload.headers.get('access-control-allow-origin'), webOrigin);
  assert.equal(nativeDownload.headers.get('cache-control'), 'no-store');
  assert.match(nativeDownload.headers.get('content-disposition'), /lifeos-export\.xlsx/);
  const nativeWorkbook = unzipSync(new Uint8Array(await nativeDownload.arrayBuffer()));
  assert.deepEqual(nativeWorkbook, workbook);
  assert.equal((await fetch(ticketUrl, { headers: { origin: 'https://other.invalid' } })).status, 403);
  const damaged = path.replace(/\/file\/([A-Za-z0-9_-])/, (_, char) => '/file/' + (char === 'A' ? 'B' : 'A'));
  assert.equal((await fetch(backendOrigin + damaged)).status, 404);
  const expired = await createExportTickets(exportTicketKey).issue('a'.repeat(64), selection, Date.now() - 180000);
  const expiredPath = `/functions/v1/lifeos-core/export/file/${expired}/lifeos-export.xlsx`;
  assert.equal((await fetch(backendOrigin + expiredPath)).status, 404);
  for (const invalid of [{ ...selection, userId: user.userId }, { ...selection, sheets: ['finance'] },
    { ...selection, sheets: ['xp', 'xp'] }, { ...selection, period: 'custom', from: '2026-02-30', to: '2026-03-01' }]) {
    await assert.rejects(a.api('getExportPreview', invalid), error => error.status === 400);
  }
  assert.equal((await db.query(`select has_function_privilege('authenticated',
    'public.lifeos_account_export(text,text,date,date,jsonb)', 'execute') as granted`)).rows[0].granted, false);
  await db.query(`insert into public.body_metrics (user_id, measured_at, body_weight_kg)
    select $1, now() - n * interval '1 minute', 70 from generate_series(1,5001) n`, [user.userId]);
  await assert.rejects(a.api('downloadAccountXlsx', { period: 'all', sheets: ['body'] }), error => error.status === 413);
  assert.equal((await b.api('getExportPreview', { period: 'all', sheets: ['body'] })).sheets[0].rows, 0);
  const dated = { period: 'custom', sheets: ['workouts'], from: previewA.period.to, to: previewA.period.to };
  assert.equal((await a.api('getExportPreview', dated)).sheets[0].rows, 1);
  assert.equal((await a.api('getExportPreview', { ...dated, from: '2000-01-01', to: '2000-01-01' })).sheets[0].rows, 0);

  // Insert completed training fixtures through the same status transition as the API.
  const { rows: [followup] } = await db.query(`insert into public.workouts (user_id, day_id, started_at, status)
    values ($1,$2,now()-interval '25 minutes','active') returning id`, [user.userId, day.day_id]);
  const uncheckedSet = await a.api('logSet', { workoutId: followup.id, planExerciseId,
    options: { type: 'working', techniqueOk: false, reps: 12 } });
  assert.equal(uncheckedSet.sets[0].technique_ok, false);
  await db.query(`update public.workouts set status='completed', finished_at=clock_timestamp()
    where user_id=$1 and status='active'`, [user.userId]);
  await a.api('getJourney', { path: 'strength' });
  const strength = (await a.api('getJourney')).week;
  assert.equal(strength.completed, true);
  assert.equal(strength.progress, 2);
  const questCard = runInContext('document.getElementById("test-weekly-quest")', a.context);
  runInContext('renderWeeklyPath', a.context)(questCard, { week: strength });
  assert.match(questCard.text, /Выполнено · \+30 XP/);
  const questAwards = async id => (await db.query(`select xp_amount from public.xp_ledger
    where user_id=$1 and source_module='weekly_quest'`, [id])).rows;
  assert.deepEqual(await questAwards(user.userId), [{ xp_amount: 30 }]);

  const recoveryWeek = (await b.api('getJourney')).week.start;
  await db.query(`insert into lifeos_private.weekly_quests(user_id,week_start,path)
    values ($1,$2::date - 7,'recovery')`, [secondUser.userId, recoveryWeek]);
  await db.query(`insert into lifeos_private.sleep_log
    (user_id,wake_day,bed,asleep,wake,timezone,minutes,latency_minutes)
    select $1, $2::date - n, '22:30', '23:00', '07:00', 'UTC', 480, 30
    from generate_series(1,30) n`, [secondUser.userId, recoveryWeek]);
  assert.deepEqual(await questAwards(secondUser.userId), []);
  await db.query(`select lifeos_private.award_weekly_quest($1,($2::date - 1)::timestamp at time zone 'UTC','recovery')`,
    [secondUser.userId, recoveryWeek]);
  assert.deepEqual(await questAwards(secondUser.userId), [{ xp_amount: 30 }]);
  const wellness = await b.api('getJourney', { equip: true });
  assert.deepEqual(wellness.sleepAwards, [7, 14, 30]);
  assert.equal(wellness.sleepDays, 30);
  assert.equal(wellness.title, 'Хранитель снов');
  const sleepAwardsCard = runInContext('document.getElementById("test-sleep-awards")', b.context);
  runInContext('renderSleepAwards', b.context)(sleepAwardsCard, wellness);
  assert.match(sleepAwardsCard.text, /Хранитель снов · Получено.*Снять звание/);
  assert.equal((await b.api('getCharacterProfile')).totalXP, 30);
  assert.deepEqual((await a.api('getJourney')).sleepAwards, []);
  assert.equal((await b.api('getJourney', { equip: false })).title, null);

  await db.query("update lifeos_private.telegram_sessions set expires_at=now()-interval '1 second', created_at=now()-interval '2 hours' where user_id=$1", [user.userId]);
  assert.equal((await fetch(ticketUrl)).status, 404);
  await assert.rejects(a.api('getProfile'), /заново открой Mini App/);
  const callCount = a.calls.length;
  await assert.rejects(a.api('getProfile'), /заново открой Mini App/);
  await assert.rejects(a.api('downloadAccountXlsx', selection), /заново открой Mini App/);
  assert.equal(a.calls.length, callCount);
  const otherTicket = await b.api('getAccountXlsxTicket', { period: 'all', sheets: ['profile'] });
  await b.api('logout');
  assert.equal((await fetch(backendOrigin + otherTicket.path)).status, 404);
  await assert.rejects(b.api('getSocialHome'), /заново открой Mini App/);
});
