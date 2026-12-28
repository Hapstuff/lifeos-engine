-- Run as the migration owner on a clean database after the INF.7 migration.
begin;

create function pg_temp.core_assert(result boolean, message text)
returns void language plpgsql as $$
begin
  if result is distinct from true then raise exception 'Assertion failed: %', message; end if;
end
$$;

create function pg_temp.core_expect_error(statement text, expected_state text)
returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'Expected SQLSTATE %', expected_state;
exception
  when others then
    if sqlstate <> expected_state then raise; end if;
end
$$;

insert into public.users (id, legacy_id, display_name, timezone) values
  ('00000000-0000-4000-8000-000000000701', 'CORE-FIXTURE-A', 'Synthetic A', 'Europe/Moscow'),
  ('00000000-0000-4000-8000-000000000702', 'CORE-FIXTURE-B', 'Synthetic B', 'UTC');
insert into public.settings (user_id, setting_key, setting_value) values
  ('00000000-0000-4000-8000-000000000701', 'rest_timer_enabled', ' FALSE '),
  ('00000000-0000-4000-8000-000000000701', 'default_rest_sec', '0090'),
  ('00000000-0000-4000-8000-000000000702', 'default_rest_sec', '9999999999'),
  ('00000000-0000-4000-8000-000000000702', 'rest_timer_enabled', 'malformed'),
  ('00000000-0000-4000-8000-000000000702', 'unrelated', 'preserve');
insert into lifeos_private.telegram_sessions (token_hash, user_id, created_at, expires_at, revoked_at) values
  (repeat('a', 64), '00000000-0000-4000-8000-000000000701', now() - interval '1 minute', now() + interval '59 minutes', null),
  (repeat('b', 64), '00000000-0000-4000-8000-000000000702', now() - interval '1 minute', now() + interval '59 minutes', null),
  (repeat('c', 64), '00000000-0000-4000-8000-000000000701', now() - interval '2 hours', now() - interval '1 hour', null),
  (repeat('d', 64), '00000000-0000-4000-8000-000000000701', now() - interval '1 minute', now() + interval '59 minutes', now());

set local role anon;
select pg_temp.core_expect_error($q$ select * from public.lifeos_core_profile(repeat('a', 64)) $q$, '42501');
select pg_temp.core_expect_error($q$ select * from public.lifeos_core_get_settings(repeat('a', 64)) $q$, '42501');
select pg_temp.core_expect_error($q$ select * from public.lifeos_core_patch_settings(repeat('a', 64), false, 1) $q$, '42501');
reset role;

set local role authenticated;
select pg_temp.core_expect_error($q$ select * from public.lifeos_core_profile(repeat('a', 64)) $q$, '42501');
select pg_temp.core_expect_error($q$ select * from public.lifeos_core_get_settings(repeat('a', 64)) $q$, '42501');
select pg_temp.core_expect_error($q$ select * from public.lifeos_core_patch_settings(repeat('a', 64), false, 1) $q$, '42501');
select pg_temp.core_expect_error($q$
  select * from lifeos_private.core_timer_settings('00000000-0000-4000-8000-000000000702')
$q$, '42501');
reset role;

set local role service_role;
select pg_temp.core_assert((
  select user_id = '00000000-0000-4000-8000-000000000701' and display_name = 'Synthetic A' and timezone = 'Europe/Moscow'
  from public.lifeos_core_profile(repeat('a', 64))
), 'profile belongs to the verified session owner');
select pg_temp.core_assert((
  select not rest_timer_enabled and default_rest_sec = 90
  from public.lifeos_core_get_settings(repeat('a', 64))
), 'legacy setting text is normalized');
select pg_temp.core_assert((
  select rest_timer_enabled and default_rest_sec = 120
  from public.lifeos_core_get_settings(repeat('b', 64))
), 'malformed legacy preferences use defaults');
select pg_temp.core_assert((
  select rest_timer_enabled and default_rest_sec = 0
  from public.lifeos_core_patch_settings(repeat('a', 64), true, 0)
), 'upsert returns both settings, including a zero value');
select pg_temp.core_assert((
  select not rest_timer_enabled and default_rest_sec = 0
  from public.lifeos_core_patch_settings(repeat('a', 64), false, null)
), 'partial update preserves the other setting');
select pg_temp.core_assert((
  select rest_timer_enabled and default_rest_sec = 120
  from public.lifeos_core_get_settings(repeat('b', 64))
), 'first owner patch cannot affect another owner');
select pg_temp.core_expect_error($q$ select * from public.lifeos_core_patch_settings(repeat('a', 64), true, 3601) $q$, '22023');
select pg_temp.core_expect_error($q$ select * from public.lifeos_core_patch_settings(repeat('a', 64), null, null) $q$, '22023');
select pg_temp.core_assert((
  select count(*) = 0 from public.lifeos_core_profile(repeat('c', 64))
), 'expired session cannot read profile');
select pg_temp.core_assert((
  select count(*) = 0 from public.lifeos_core_patch_settings(repeat('c', 64), true, 5)
), 'expired session cannot patch settings');
select pg_temp.core_assert((
  select count(*) = 0 from public.lifeos_core_get_settings(repeat('d', 64))
), 'revoked session cannot read settings');
select pg_temp.core_assert((
  select count(*) = 0 from public.lifeos_core_patch_settings(repeat('d', 64), true, 5)
), 'revoked session cannot patch settings');
select pg_temp.core_assert((
  select count(*) = 0 from public.lifeos_core_get_settings(repeat('f', 64))
), 'unknown session cannot read settings');
reset role;

select pg_temp.core_assert((
  select count(*) = 3 and bool_and(setting_value in ('9999999999', 'malformed', 'preserve'))
  from public.settings where user_id = '00000000-0000-4000-8000-000000000702'
), 'reading defaults does not rewrite legacy values or unrelated settings');
select pg_temp.core_assert((
  select count(*) = 2 and bool_and(setting_value in ('false', '0'))
  from public.settings where user_id = '00000000-0000-4000-8000-000000000701'
), 'rejected writes left settings intact');

rollback;
