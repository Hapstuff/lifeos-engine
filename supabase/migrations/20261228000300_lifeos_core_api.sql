begin;

create function public.lifeos_core_profile(p_token_hash text)
returns table (user_id uuid, display_name text, timezone text)
language sql stable security invoker
set search_path = ''
as $$
  select u.id, u.display_name, u.timezone
  from public.lifeos_telegram_session(p_token_hash) s
  join public.users u on u.id = s.user_id
$$;

-- Normalize legacy text without changing stored values on a read.
create function lifeos_private.core_timer_settings(p_account_id uuid)
returns table (rest_timer_enabled boolean, default_rest_sec integer)
language sql stable security invoker
set search_path = ''
as $$
  select
    coalesce(
      bool_or(
        case lower(btrim(s.setting_value)) when 'true' then true when 'false' then false end
      ) filter (where s.setting_key = 'rest_timer_enabled'),
      true
    ),
    coalesce(
      max(
        case when btrim(s.setting_value) ~ '^[0-9]{1,10}$' then
          case when btrim(s.setting_value)::bigint between 0 and 3600
            then btrim(s.setting_value)::integer end
        end
      ) filter (where s.setting_key = 'default_rest_sec'),
      120
    )
  from public.settings s
  where s.user_id = p_account_id
    and s.setting_key in ('rest_timer_enabled', 'default_rest_sec')
$$;

create function public.lifeos_core_get_settings(p_token_hash text)
returns table (rest_timer_enabled boolean, default_rest_sec integer)
language sql stable security invoker
set search_path = ''
as $$
  select prefs.rest_timer_enabled, prefs.default_rest_sec
  from public.lifeos_telegram_session(p_token_hash) s
  cross join lateral lifeos_private.core_timer_settings(s.user_id) prefs
$$;

create function public.lifeos_core_patch_settings(
  p_token_hash text, p_rest_timer_enabled boolean, p_default_rest_sec integer
)
returns table (rest_timer_enabled boolean, default_rest_sec integer)
language plpgsql volatile security invoker
set search_path = ''
as $$
declare
  account_id uuid;
  session_expiry timestamptz;
begin
  if (p_rest_timer_enabled is null and p_default_rest_sec is null)
     or p_default_rest_sec not between 0 and 3600 then
    raise exception 'Invalid timer settings patch' using errcode = '22023';
  end if;

  -- Order a settings write and a concurrent logout on the same session.
  select s.user_id, s.expires_at into account_id, session_expiry
  from lifeos_private.telegram_sessions s
  where s.token_hash = p_token_hash
    and s.revoked_at is null
    and s.expires_at > clock_timestamp()
  for share;
  if not found then return; end if;

  -- Serialize patches from multiple sessions for the same account. Each
  -- response includes both preferences after that patch has taken effect.
  perform 1 from public.users u where u.id = account_id for no key update;
  if session_expiry <= clock_timestamp() then return; end if;

  insert into public.settings (user_id, setting_key, setting_value)
  select account_id, patch.setting_key, patch.setting_value
  from (values
    ('rest_timer_enabled', p_rest_timer_enabled::text),
    ('default_rest_sec', p_default_rest_sec::text)
  ) as patch(setting_key, setting_value)
  where patch.setting_value is not null
  on conflict (user_id, setting_key) do update
  set setting_value = excluded.setting_value;

  return query select prefs.rest_timer_enabled, prefs.default_rest_sec
  from lifeos_private.core_timer_settings(account_id) prefs;
end
$$;

revoke all on function lifeos_private.core_timer_settings(uuid),
  public.lifeos_core_profile(text), public.lifeos_core_get_settings(text),
  public.lifeos_core_patch_settings(text, boolean, integer)
  from public, anon, authenticated, service_role;
grant execute on function lifeos_private.core_timer_settings(uuid),
  public.lifeos_core_profile(text), public.lifeos_core_get_settings(text),
  public.lifeos_core_patch_settings(text, boolean, integer) to service_role;

commit;
