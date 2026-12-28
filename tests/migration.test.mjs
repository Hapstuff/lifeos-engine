import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { exportSheets } from '../scripts/migration/export-sheets.mjs';
import { importSql, localTarget } from '../scripts/migration/import-postgres.mjs';
import { headers, validateSnapshot } from '../scripts/migration/validate-snapshot.mjs';

const start = '2026-01-05T10:00:00Z';
const finish = '2026-01-05T11:00:00Z';
const closed = '2026-01-12T10:00:00Z';

function fixture() {
  return {
    Users: [['USR-1', '900000001', "Тест O'Neil; --", 'Europe/Moscow'], ['USR-2', '900000002', 'Тест 2', 'UTC']],
    Settings: [['USR-1', 'rest_timer_enabled', false], ['USR-1', 'finance_mode', 'exclude me']],
    Exercises: [['EX0001', 'Test squat', 'legs', 'barbell', 'weight_reps', 60, 'total']],
    Progression: [['PR-1', 'step', 2.5, 3]],
    Programs: [['P-1', 'USR-1', 'Program', 'archived']],
    Program_Days: [['D-1', 'P-1', 0, 'Archived day']],
    Program_Exercises: [['PE-1', 'D-1', 'EX0001', 0, 3, 5, 8, 20, 60, 'PR-1']],
    Workouts: [
      ['W-1', 'USR-1', 'D-1', start, finish, 'completed'],
      ['W-2', 'USR-2', '', start, '', 'active']
    ],
    Sets: [[
      'SET-1', 'W-1', 'EX0001', 'PE-1', 1, 'working', 20, 8, '', '', 0, true,
      start, finish, 60, 120, closed, 'Synthetic note'
    ]],
    Body_Metrics: [['M-1', 'USR-1', start, 70, 80]],
    Attributes: [['STR', 'Сила', '', 1, '', '', 1], ['CAP', 'Капитал', '', 1, '', '', 2]],
    Skills: [
      ['SK001', 'Тренировки', '', 'STR', 'training', '', '', true, 1],
      ['SK004', 'Финансовая грамотность', '', 'CAP', 'finance', '', '', false, 2]
    ],
    Ranks: [['E', 'Новичок', 1, '', '', '', 0]],
    XP_Ledger: [
      ['XP-1', 'USR-1', 'training', 'workout_completed', 'W-1', 'workout:1', 30, '', finish, finish],
      ['XP-2', 'USR-1', 'streak', 'achievement', 'streak_1', 'streak:1', 25, '', closed, closed]
    ],
    Skill_XP_Ledger: [
      ['SXP-1', 'USR-1', 'SK001', 'training', 'good_set', 'SET-1', 'skill:1', 5, '', finish, finish],
      ['SXP-2', 'USR-1', 'SK004', 'training', 'old', 'old', 'excluded:1', 15, '', finish, finish]
    ],
    Streak_Goals: [['SG-1', 'USR-1', 1, 46027, start]],
    Streak_Weeks: [['SW-1', 'USR-1', '2026-01-05', '2026-01-11', 'SG-1', 1, 1, 'success', 1, closed]],
    Social_Profiles: [['USR-1', 'TEST-001', 'Тест 1', '', '', start, start]],
    Social_Privacy: [['USR-1', true, true, true, true, true, true, true, true, false, false, start]],
    Friendships: [['F-1', 'legacy-pair', 'USR-1', 'USR-2', 'accepted', start, finish, finish]],
    Social_Blocks: [['B-1', 'USR-2', 'USR-1', closed]],
    Social_Notifications: [['N-1', 'USR-2', 'USR-1', 'friend_request', 'F-1', 'notify:1', false, start, '']],
    Finance_Transactions: [['never requested']]
  };
}

async function snapshot(t, rows) {
  const tmp = await mkdtemp(join(tmpdir(), 'lifeos-migration-test-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const dir = join(tmp, 'snapshot');
  const manifest = await exportSheets({
    spreadsheetId: 'synthetic-sheet', token: 'test-token', dir,
    fetcher: async (url, options) => {
      assert.equal(url.origin, 'https://sheets.googleapis.com');
      assert.equal(options.headers.Authorization, 'Bearer test-token');
      const ranges = url.searchParams.getAll('ranges');
      assert.deepEqual(ranges, Object.keys(headers).map(name => `'${name}'`));
      assert.equal(url.searchParams.get('valueRenderOption'), 'UNFORMATTED_VALUE');
      return Response.json({
        spreadsheetId: 'synthetic-sheet',
        valueRanges: ranges.map(quoted => {
          const sheet = quoted.slice(1, -1);
          return {
            range: `${quoted}!A1:Z50`, majorDimension: 'ROWS',
            values: [headers[sheet].split(' '), ...(rows[sheet] ?? [])]
          };
        })
      });
    }
  });
  return { dir, manifest };
}

async function cleanDatabase(t) {
  const db = new PGlite();
  t.after(() => db.close());
  const version = (await db.query('show server_version')).rows[0].server_version;
  assert.match(version, /^17\./);
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
  `);
  const migration = new URL('../supabase/migrations/20261228000100_lifeos_core.sql', import.meta.url);
  await db.exec(await readFile(migration, 'utf8'));
  return db;
}

test('Sheets snapshot imports into a clean PostgreSQL 17 and retries exactly', async t => {
  const { dir, manifest } = await snapshot(t, fixture());
  assert.deepEqual(manifest.excluded, { Attributes: 1, Skills: 1, Settings: 1, Skill_XP_Ledger: 1 });
  assert.equal(Object.keys(manifest.sheets).length, 22);
  assert.doesNotMatch(await readFile(join(dir, 'Skills.json'), 'utf8'), /SK004|finance|Капитал/i);
  const { tables, report } = await validateSnapshot(dir);
  assert.equal(Object.keys(report.targetRows).length, 23);
  assert.equal(report.targetRows.workouts, 2);
  assert.equal(report.targetRows.workout_sets, 1);
  const db = await cleanDatabase(t);
  const sql = importSql(tables);
  await db.exec(sql);
  const before = await db.query(`
    select u.id, u.display_name, u.timezone, i.telegram_id, i.auth_user_id,
           sum(x.xp_amount)::int as xp, min(x.created_at) as xp_created
    from public.users u join lifeos_private.user_identities i on i.user_id = u.id
    join public.xp_ledger x on x.user_id = u.id
    where u.legacy_id = 'USR-1'
    group by u.id, i.telegram_id, i.auth_user_id
  `);
  assert.equal(before.rows[0].xp, 55);
  assert.equal(before.rows[0].display_name, "Тест O'Neil; --");
  assert.equal(before.rows[0].telegram_id, '900000001');
  assert.equal(before.rows[0].timezone, 'Europe/Moscow');
  assert.equal(before.rows[0].auth_user_id, null);
  const history = await db.query(`
    select w.legacy_id, p.legacy_id as plan, p.archived_at is not null as archived, s.reps
    from public.workout_sets s join public.workouts w on w.id = s.workout_id
    join public.program_exercises p on p.id = s.plan_exercise_id
  `);
  assert.deepEqual(history.rows, [{ legacy_id: 'W-1', plan: 'PE-1', archived: true, reps: 8 }]);
  const social = await db.query(`
    select p.public_id, v.show_skills, f.status, n.is_read
    from public.social_profiles p join public.social_privacy v on v.user_id = p.user_id
    join public.friendships f on f.requester_id = p.user_id
    join public.social_notifications n on n.user_id = f.recipient_id
  `);
  assert.deepEqual(social.rows, [{ public_id: 'TEST-001', show_skills: false, status: 'accepted', is_read: false }]);
  assert.equal((await db.query('select effective_from::text from public.streak_goals')).rows[0].effective_from, '2026-01-05');
  assert.equal((await db.query('select sum(xp_amount)::int as total from public.skill_xp_ledger')).rows[0].total, 5);

  const counts = await db.query(`
    select (select count(*)::int from public.users) as users,
           (select count(*)::int from public.xp_ledger) as events,
           (select count(*)::int from public.skill_xp_ledger) as skill_events
  `);
  await db.exec(importSql((await validateSnapshot(dir)).tables));
  assert.deepEqual((await db.query(`
    select (select count(*)::int from public.users) as users,
           (select count(*)::int from public.xp_ledger) as events,
           (select count(*)::int from public.skill_xp_ledger) as skill_events
  `)).rows, counts.rows);
  assert.deepEqual((await db.query("select id from public.users where legacy_id = 'USR-1'")).rows[0].id, before.rows[0].id);
  assert.equal((await db.query("select count(*)::int as n from pg_tables where schemaname = 'public' and tablename ilike '%finance%'")).rows[0].n, 0);
});

test('preflight rejects broken references, duplicate XP, finance XP, and changed snapshots', async t => {
  const broken = fixture();
  broken.Sets[0][1] = 'W-missing';
  await assert.rejects(validateSnapshot((await snapshot(t, broken)).dir), /Sets row 2.*Workouts not found/);
  const duplicate = fixture();
  duplicate.XP_Ledger.push(['XP-3', ...duplicate.XP_Ledger[0].slice(1)]);
  await assert.rejects(validateSnapshot((await snapshot(t, duplicate)).dir), /event_key: duplicate key/);
  const financial = fixture();
  financial.XP_Ledger.push(['XP-3', 'USR-1', 'finance', 'event', 'ex-3', 'legacy:3', 99, '', finish, finish]);
  const blocked = await snapshot(t, financial);
  assert.equal(blocked.manifest.excluded.XP_Ledger, 1);
  assert.doesNotMatch(await readFile(join(blocked.dir, 'XP_Ledger.json'), 'utf8'), /legacy:3/);
  await assert.rejects(validateSnapshot(blocked.dir), /Historical Finance XP/);
  const changed = await snapshot(t, fixture());
  await writeFile(join(changed.dir, 'Users.json'), '{}');
  await assert.rejects(validateSnapshot(changed.dir), /checksum mismatch/);
});

test('a late conflict and a SQL constraint failure roll back earlier inserts', async t => {
  const { dir } = await snapshot(t, fixture());
  const { tables } = await validateSnapshot(dir);
  const db = await cleanDatabase(t);
  await db.exec("insert into public.ranks (rank_id, name, min_level, sort_order) values ('E', 'Conflicting rank', 1, 0)");
  await assert.rejects(db.exec(importSql(tables)), /Snapshot conflict in public.ranks/);
  await db.exec('rollback;');
  assert.deepEqual((await db.query(`
    select (select count(*)::int from public.users) as users,
           (select count(*)::int from public.workouts) as workouts,
           (select name from public.ranks where rank_id = 'E') as rank
  `)).rows, [{ users: 0, workouts: 0, rank: 'Conflicting rank' }]);

  await db.exec("delete from public.ranks where rank_id = 'E'");
  const invalid = fixture();
  invalid.Sets[0][4] = -1;
  const checked = await validateSnapshot((await snapshot(t, invalid)).dir);
  await assert.rejects(db.exec(importSql(checked.tables)), error => error.code === '23514');
  await db.exec('rollback;');
  assert.equal((await db.query('select count(*)::int as n from public.users')).rows[0].n, 0);
});

test('CLI target ignores ambient PostgreSQL connection settings', () => {
  const target = localTarget({
    LIFEOS_MIGRATION_PORT: '54322', LIFEOS_MIGRATION_USER: 'postgres',
    LIFEOS_MIGRATION_PASSWORD: 'synthetic-password', PGHOST: 'foreign-host',
    PGHOSTADDR: '203.0.113.1', PGDATABASE: 'production', PGSERVICE: 'production', PGOPTIONS: 'foreign'
  });
  assert.ok(target.args.includes('--host=127.0.0.1'));
  assert.ok(target.args.includes('--dbname=lifeos_migration_test'));
  assert.ok(target.args.includes('--set=ON_ERROR_STOP=1'));
  assert.deepEqual(Object.keys(target.clientEnv).filter(key => key.startsWith('PG')).sort(), [
    'PGCLIENTENCODING', 'PGPASSWORD'
  ]);
});
