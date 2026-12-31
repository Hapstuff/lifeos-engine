-- Run as the migration owner on a clean database after applying the migration.
begin;

create function pg_temp.assert_true(result boolean, message text)
returns void language plpgsql as $$
begin
  if result is distinct from true then
    raise exception 'Assertion failed: %', message;
  end if;
end
$$;

create function pg_temp.expect_error(statement text, expected_state text)
returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'Expected SQLSTATE % for %', expected_state, statement;
exception
  when others then
    if sqlstate <> expected_state then raise; end if;
end
$$;

insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000000101'),
  ('00000000-0000-4000-8000-000000000102'),
  ('00000000-0000-4000-8000-000000000103');
insert into public.users (id, legacy_id, display_name, timezone) values
  ('00000000-0000-4000-8000-000000000001', 'USR-test-a', 'Alex', 'Europe/Moscow'),
  ('00000000-0000-4000-8000-000000000002', 'USR-test-b', 'Blair', 'UTC');
insert into lifeos_private.user_identities (user_id, auth_user_id, telegram_id) values
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', '900000001'),
  ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000102', '900000002');
insert into public.settings (user_id, setting_key, setting_value) values
  ('00000000-0000-4000-8000-000000000001', 'units', 'metric'),
  ('00000000-0000-4000-8000-000000000002', 'units', 'metric');
insert into public.social_profiles (user_id, public_id, display_name) values
  ('00000000-0000-4000-8000-000000000001', 'TEST-A', 'Alex'),
  ('00000000-0000-4000-8000-000000000002', 'TEST-B', 'Blair');
insert into public.social_privacy (user_id, discoverable) values
  ('00000000-0000-4000-8000-000000000001', true),
  ('00000000-0000-4000-8000-000000000002', false);
insert into public.exercises (id, name, muscle_group, equipment, tracking_type, default_rest_sec, load_basis)
values ('00000000-0000-4000-8000-000000000010', 'Synthetic squat', 'legs', 'barbell', 'weight_reps', 60, 'total');
insert into public.programs (id, user_id, name, status) values
  ('00000000-0000-4000-8000-000000000020', '00000000-0000-4000-8000-000000000001', 'Synthetic archive', 'archived');
insert into public.program_days (id, user_id, program_id, day_order, name, archived_at)
values ('00000000-0000-4000-8000-000000000030', '00000000-0000-4000-8000-000000000001',
        '00000000-0000-4000-8000-000000000020', 0, 'Archived day', '2026-01-12');
insert into public.program_exercises (id, user_id, day_id, exercise_id, exercise_order, archived_at)
values ('00000000-0000-4000-8000-000000000040', '00000000-0000-4000-8000-000000000001',
        '00000000-0000-4000-8000-000000000030', '00000000-0000-4000-8000-000000000010', 0, '2026-01-12');
insert into public.workouts (id, user_id, day_id, started_at, finished_at, status) values
  ('00000000-0000-4000-8000-000000000050', '00000000-0000-4000-8000-000000000001',
   '00000000-0000-4000-8000-000000000030', '2026-01-05 10:00Z', '2026-01-05 11:00Z', 'completed'),
  ('00000000-0000-4000-8000-000000000051', '00000000-0000-4000-8000-000000000002',
   null, '2026-01-05 10:00Z', null, 'active');
insert into public.workout_sets (user_id, workout_id, day_id, exercise_id, plan_exercise_id, set_number, set_type, reps)
values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000050',
        '00000000-0000-4000-8000-000000000030', '00000000-0000-4000-8000-000000000010',
        '00000000-0000-4000-8000-000000000040', 1, 'working', 8);
insert into public.body_metrics (user_id, measured_at, waist_cm)
values ('00000000-0000-4000-8000-000000000001', '2026-01-05 10:00Z', 80);
insert into public.xp_ledger (user_id, source_module, source_type, source_id, event_key, xp_amount, earned_at)
values ('00000000-0000-4000-8000-000000000001', 'training', 'workout_completed',
        'WKT-test-a', 'workout:test-a', 30, '2026-01-05 11:00Z');
insert into public.streak_goals (id, user_id, weekly_target, effective_from)
values ('00000000-0000-4000-8000-000000000060', '00000000-0000-4000-8000-000000000001', 1, '2026-01-05');
insert into public.streak_weeks (
  user_id, week_start, week_end, goal_id, weekly_target, completed_workouts, status, streak_after, closed_at
) values (
  '00000000-0000-4000-8000-000000000001', '2026-01-05', '2026-01-11',
  '00000000-0000-4000-8000-000000000060', 1, 1, 'success', 1, '2026-01-12'
);

select pg_temp.assert_true(not exists (
  select 1 from pg_tables
  where schemaname in ('public', 'lifeos_private') and tablename ilike '%finance%'
), 'finance tables absent');
select pg_temp.assert_true((
  select count(*) filter (where schemaname <> 'lifeos_private'
    or tablename not in ('sleep_log', 'sleep_awards', 'weekly_quests')) = 23
    and bool_and(rowsecurity)
  from pg_tables where schemaname in ('public', 'lifeos_private')
    and not (schemaname = 'lifeos_private' and tablename in (
      'telegram_auth_replays', 'telegram_sessions', 'training_requests', 'training_completions', 'social_requests'
    ))
), 'all 23 core application tables and any journal and journey tables have RLS');
select pg_temp.expect_error($q$
  insert into public.xp_ledger (user_id, source_module, source_type, source_id, event_key, xp_amount, earned_at)
  select user_id, source_module, source_type, source_id, event_key, xp_amount, earned_at from public.xp_ledger
$q$, '23505');
select pg_temp.expect_error($q$
  insert into public.xp_ledger (user_id, source_module, source_type, source_id, event_key, xp_amount, earned_at)
  select user_id, 'finance', source_type, source_id, 'rejected-finance', xp_amount, earned_at from public.xp_ledger
$q$, '23514');
select pg_temp.expect_error($q$
  insert into public.attributes (attribute_key, name, base_value, sort_order) values ('CAP', 'Blocked', 1, 1)
$q$, '23514');
select pg_temp.expect_error($q$
  insert into public.skills (legacy_id, name, attribute_key, source_module, sort_order)
  values ('SK004', 'Blocked', 'STR', 'training', 1)
$q$, '23514');
select pg_temp.expect_error($q$
  insert into public.workout_sets (user_id, workout_id, exercise_id, set_number, set_type)
  values ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000050',
          '00000000-0000-4000-8000-000000000010', 1, 'working')
$q$, '23503');
select pg_temp.expect_error($q$ delete from public.program_days $q$, '23503');
select pg_temp.expect_error($q$ update public.workout_sets set weight_kg = 'NaN' $q$, '23514');
select pg_temp.expect_error($q$ update public.workouts set status = 'unknown' $q$, '23514');
select pg_temp.expect_error($q$
  insert into public.workouts (user_id, started_at, status)
  values ('00000000-0000-4000-8000-000000000002', now(), 'active')
$q$, '23505');
select pg_temp.expect_error($q$
  insert into public.streak_weeks (
    user_id, week_start, week_end, goal_id, weekly_target, completed_workouts, status, streak_after, closed_at
  ) select user_id, week_start, week_end, goal_id, weekly_target, completed_workouts, status, streak_after, closed_at
    from public.streak_weeks
$q$, '23505');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000101', true);
select pg_temp.assert_true((select count(*) = 1 and min(display_name) = 'Alex' from public.users), 'owner user row');
select pg_temp.assert_true((select count(*) = 1 from public.workout_sets), 'owner archived-plan workout sets');
select pg_temp.assert_true((select sum(xp_amount) = 30 from public.xp_ledger), 'owner XP');
select pg_temp.assert_true((select count(*) = 1 from public.exercises), 'catalog visible to mapped user');
select pg_temp.assert_true((select count(*) = 0 from public.lookup_social_profile('TEST-B')), 'hidden profile');
select pg_temp.assert_true((select count(*) = 1 from public.lookup_social_profile('TEST-A')), 'own profile');
select pg_temp.expect_error('select * from lifeos_private.user_identities', '42501');
select pg_temp.expect_error('select * from public.friendships', '42501');
select pg_temp.expect_error('select * from public.social_notifications', '42501');
select pg_temp.expect_error('select * from public.social_blocks', '42501');
select pg_temp.expect_error('delete from public.xp_ledger', '42501');
select pg_temp.expect_error($q$
  insert into public.xp_ledger (user_id, source_module, source_type, source_id, event_key, xp_amount, earned_at)
  values ('00000000-0000-4000-8000-000000000001', 'training', 'manual', 'fake', 'forged', 99, now())
$q$, '42501');
select pg_temp.expect_error('update public.workouts set notes = null', '42501');
update public.settings set setting_value = 'imperial' where setting_key = 'units';
select pg_temp.assert_true((select setting_value = 'imperial' from public.settings), 'owner settings update');
select pg_temp.expect_error($q$
  insert into public.settings values ('00000000-0000-4000-8000-000000000002', 'foreign', 'blocked')
$q$, '42501');
select pg_temp.expect_error($q$
  update public.settings set user_id = '00000000-0000-4000-8000-000000000002'
$q$, '42501');
reset role;

insert into public.friendships (requester_id, recipient_id, status, accepted_at) values
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', 'accepted', now());
select pg_temp.expect_error($q$
  insert into public.friendships (requester_id, recipient_id, status)
  values ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001', 'pending')
$q$, '23505');
set local role authenticated;
select pg_temp.assert_true((select count(*) = 1 from public.lookup_social_profile('TEST-B')), 'friend can view hidden profile');
select pg_temp.assert_true((
  select to_jsonb(p) ?& array['public_id', 'display_name', 'bio', 'avatar_key']
     and not (to_jsonb(p) ?| array['user_id', 'telegram_id', 'auth_user_id'])
  from public.lookup_social_profile('TEST-B') p
), 'public lookup excludes private IDs');
reset role;

insert into public.social_blocks (blocker_id, blocked_id) values
  ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001');
set local role authenticated;
select pg_temp.assert_true((select count(*) = 0 from public.lookup_social_profile('TEST-B')), 'blocked direction');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000102', true);
select pg_temp.assert_true((select count(*) = 0 from public.lookup_social_profile('TEST-A')), 'blocking direction');
select pg_temp.assert_true((select count(*) = 0 from public.body_metrics), 'other user health private');
select pg_temp.assert_true((select count(*) = 0 from public.workout_sets), 'other user sets private');
select pg_temp.assert_true((select count(*) = 0 from public.xp_ledger), 'other user XP private');
select pg_temp.assert_true((select setting_value = 'metric' from public.settings), 'other user setting unchanged');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000103', true);
select pg_temp.assert_true((select count(*) = 0 from public.users), 'unmapped user has no rows');
select pg_temp.assert_true((select count(*) = 0 from public.lookup_social_profile('TEST-A')), 'unmapped user cannot look up profile');
reset role;

set local role anon;
select pg_temp.expect_error('select * from public.users', '42501');
select pg_temp.expect_error('select * from public.exercises', '42501');
select pg_temp.expect_error($q$ select * from public.lookup_social_profile('TEST-A') $q$, '42501');
reset role;

rollback;
