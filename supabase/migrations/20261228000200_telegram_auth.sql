begin;

create table lifeos_private.telegram_auth_replays (
  init_hash text primary key check (init_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null
);

create table lifeos_private.telegram_sessions (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid not null references public.users(id),
  created_at timestamptz not null,
  expires_at timestamptz not null check (expires_at > created_at),
  revoked_at timestamptz check (revoked_at >= created_at)
);

create index telegram_auth_replays_expiry_idx on lifeos_private.telegram_auth_replays (expires_at);
create index telegram_sessions_expiry_idx on lifeos_private.telegram_sessions (expires_at);
create index telegram_sessions_user_idx on lifeos_private.telegram_sessions (user_id);

alter table lifeos_private.telegram_auth_replays enable row level security;
alter table lifeos_private.telegram_sessions enable row level security;
revoke all on lifeos_private.telegram_auth_replays, lifeos_private.telegram_sessions
  from public, anon, authenticated, service_role;
grant select, insert, delete on lifeos_private.telegram_auth_replays to service_role;
grant select, insert, update, delete on lifeos_private.telegram_sessions to service_role;

-- Only an Edge Function with server credentials calls this RPC after it
-- verifies the Telegram signature. All account and session writes are atomic.
create function public.lifeos_telegram_exchange(
  p_telegram_id text, p_display_name text, p_init_hash text, p_auth_date bigint, p_token_hash text
)
returns table (outcome text, user_id uuid, expires_at timestamptz)
language plpgsql volatile security invoker
set search_path = ''
as $$
declare
  checked_at timestamptz := statement_timestamp();
  checked_epoch bigint := floor(extract(epoch from checked_at))::bigint;
  session_expiry timestamptz := checked_at + interval '1 hour';
  account_id uuid;
begin
  if p_telegram_id is null or p_telegram_id !~ '^[1-9][0-9]{0,15}$'
     or p_display_name is null or char_length(btrim(p_display_name)) not between 1 and 128
     or p_init_hash is null or p_init_hash !~ '^[0-9a-f]{64}$'
     or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_auth_date is null then
    raise exception 'Invalid Telegram exchange parameters' using errcode = '22023';
  end if;

  if p_auth_date <= checked_epoch - 300 or p_auth_date > checked_epoch + 60 then
    return query select 'expired'::text, null::uuid, null::timestamptz;
    return;
  end if;

  insert into lifeos_private.telegram_auth_replays (init_hash, expires_at)
  values (p_init_hash, to_timestamp(p_auth_date + 300))
  on conflict (init_hash) do nothing;
  if not found then
    return query select 'replayed'::text, null::uuid, null::timestamptz;
    return;
  end if;

  -- Distinct, valid Telegram payloads for a new account may arrive together.
  -- Serialize account creation for this Telegram ID, including empty lookups.
  perform pg_advisory_xact_lock(hashtextextended('lifeos:telegram:' || p_telegram_id, 0));
  select i.user_id into account_id
  from lifeos_private.user_identities i
  where i.telegram_id = p_telegram_id;
  if account_id is null then
    insert into public.users (display_name, timezone)
    values (btrim(p_display_name), 'UTC')
    returning id into account_id;
    insert into lifeos_private.user_identities (user_id, telegram_id)
    values (account_id, p_telegram_id);
  end if;

  insert into lifeos_private.telegram_sessions (token_hash, user_id, created_at, expires_at)
  values (p_token_hash, account_id, checked_at, session_expiry);
  return query select 'ok'::text, account_id, session_expiry;
end
$$;

create function public.lifeos_telegram_session(p_token_hash text)
returns table (user_id uuid, expires_at timestamptz)
language sql stable security invoker
set search_path = ''
as $$
  select s.user_id, s.expires_at
  from lifeos_private.telegram_sessions s
  where s.token_hash = p_token_hash
    and s.revoked_at is null
    and s.expires_at > statement_timestamp()
$$;

create function public.lifeos_telegram_revoke(p_token_hash text)
returns void
language sql volatile security invoker
set search_path = ''
as $$
  update lifeos_private.telegram_sessions
  set revoked_at = statement_timestamp()
  where token_hash = p_token_hash
    and revoked_at is null
    and expires_at > statement_timestamp()
$$;

revoke all on function public.lifeos_telegram_exchange(text, text, text, bigint, text),
  public.lifeos_telegram_session(text), public.lifeos_telegram_revoke(text)
  from public, anon, authenticated, service_role;
grant execute on function public.lifeos_telegram_exchange(text, text, text, bigint, text),
  public.lifeos_telegram_session(text), public.lifeos_telegram_revoke(text) to service_role;

commit;
