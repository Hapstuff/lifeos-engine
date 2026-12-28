-- Run as the migration owner after the core and Telegram auth migrations.
begin;

create function pg_temp.auth_assert(result boolean, message text)
returns void language plpgsql as $$
begin
  if result is distinct from true then raise exception 'Assertion failed: %', message; end if;
end
$$;

create function pg_temp.auth_expect_error(statement text, expected_state text)
returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'Expected SQLSTATE %', expected_state;
exception
  when others then
    if sqlstate <> expected_state then raise; end if;
end
$$;

insert into public.users (id, legacy_id, display_name, timezone)
values ('00000000-0000-4000-8000-000000000123', 'AUTH-EXISTING-SYNTHETIC', 'Existing', 'Europe/Moscow');
insert into lifeos_private.user_identities (user_id, telegram_id)
values ('00000000-0000-4000-8000-000000000123', '9000000123');

set local role anon;
select pg_temp.auth_expect_error($q$
  select * from public.lifeos_telegram_exchange('9000000000', 'Synthetic', repeat('a', 64), 0, repeat('b', 64))
$q$, '42501');
select pg_temp.auth_expect_error($q$ select * from public.lifeos_telegram_session(repeat('b', 64)) $q$, '42501');
select pg_temp.auth_expect_error('select * from lifeos_private.telegram_auth_replays', '42501');
reset role;

set local role authenticated;
select pg_temp.auth_expect_error('select * from lifeos_private.telegram_sessions', '42501');
select pg_temp.auth_expect_error($q$ select public.lifeos_telegram_revoke(repeat('b', 64)) $q$, '42501');
select pg_temp.auth_expect_error($q$
  select * from public.lifeos_telegram_exchange('9000000000', 'Synthetic', repeat('a', 64), 0, repeat('b', 64))
$q$, '42501');
reset role;

set local role service_role;
select pg_temp.auth_assert((
  select outcome = 'ok'
     and user_id = '00000000-0000-4000-8000-000000000123'
     and expires_at > now() + interval '59 minutes'
  from public.lifeos_telegram_exchange('9000000123', 'Replacement', repeat('a', 64),
    floor(extract(epoch from now()))::bigint, repeat('b', 64))
), 'existing Telegram user links to the same LifeOS account');

select pg_temp.auth_assert((
  select outcome = 'replayed' and user_id is null and expires_at is null
  from public.lifeos_telegram_exchange('9000000123', 'Replacement', repeat('a', 64),
    floor(extract(epoch from now()))::bigint, repeat('c', 64))
), 'a verified payload grants only one session');

select pg_temp.auth_assert((
  select outcome = 'expired'
  from public.lifeos_telegram_exchange('9000000123', 'Synthetic', repeat('d', 64),
    floor(extract(epoch from now()))::bigint - 301, repeat('e', 64))
), 'stale verified payload is also rejected in SQL');

select pg_temp.auth_expect_error($q$
  select * from public.lifeos_telegram_exchange('9000000456', 'Conflicting session', repeat('f', 64),
    floor(extract(epoch from now()))::bigint, repeat('b', 64))
$q$, '23505');
select pg_temp.auth_assert((
  select not exists (select 1 from lifeos_private.telegram_auth_replays where init_hash = repeat('f', 64))
     and not exists (select 1 from lifeos_private.user_identities where telegram_id = '9000000456')
), 'session insert conflict rolls back account and replay reservation');

select pg_temp.auth_assert((
  select count(*) = 1 from public.lifeos_telegram_session(repeat('b', 64))
), 'session resolves before revocation');
select public.lifeos_telegram_revoke(repeat('b', 64));
select pg_temp.auth_assert((
  select count(*) = 0 from public.lifeos_telegram_session(repeat('b', 64))
), 'revoked session is unusable');

insert into lifeos_private.telegram_sessions (token_hash, user_id, created_at, expires_at)
values (repeat('0', 64), '00000000-0000-4000-8000-000000000123',
  now() - interval '2 hours', now() - interval '1 hour');
select pg_temp.auth_assert((
  select count(*) = 0 from public.lifeos_telegram_session(repeat('0', 64))
), 'expired session is unusable');
reset role;

select pg_temp.auth_assert((
  select legacy_id = 'AUTH-EXISTING-SYNTHETIC' and display_name = 'Existing' and timezone = 'Europe/Moscow'
  from public.users where id = '00000000-0000-4000-8000-000000000123'
), 'existing profile and timezone survive Telegram sign-in');

rollback;
