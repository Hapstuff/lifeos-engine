begin;

create table lifeos_private.sleep_log (
  user_id uuid not null references public.users(id),
  wake_day date not null,
  bed time not null,
  asleep time not null,
  wake time not null,
  timezone text not null,
  minutes integer not null check (minutes between 1 and 1500),
  latency_minutes integer not null check (latency_minutes between 0 and 1500),
  primary key (user_id, wake_day)
);

alter table lifeos_private.sleep_log enable row level security;
revoke all on lifeos_private.sleep_log from public, anon, authenticated, service_role;
grant select, insert, update on lifeos_private.sleep_log to service_role;

create function public.lifeos_sleep(p_token_hash text, p_day date, p_timezone text, p_entry jsonb)
returns table (payload jsonb)
language plpgsql volatile security invoker
set search_path = ''
as $$
declare
  account_id uuid;
  today date;
  target_day date;
  bed_time time;
  asleep_time time;
  wake_time time;
  asleep_day date;
  bed_day date;
  wake_at timestamptz;
  asleep_at timestamptz;
  bed_at timestamptz;
  elapsed integer;
  anchor date;
begin
  select s.user_id into account_id from public.lifeos_telegram_session(p_token_hash) s;
  if not found then return; end if;

  if not exists (select from pg_catalog.pg_timezone_names z where z.name = p_timezone) then
    return query select '{"invalid":true}'::jsonb;
    return;
  end if;
  today := (statement_timestamp() at time zone p_timezone)::date;
  target_day := coalesce(p_day, today);
  if target_day > today then
    return query select '{"invalid":true}'::jsonb;
    return;
  end if;

  if p_entry is not null then
    bed_time := (p_entry->>'bed')::time;
    asleep_time := (p_entry->>'asleep')::time;
    wake_time := (p_entry->>'wake')::time;
    asleep_day := target_day - (asleep_time > wake_time)::integer;
    bed_day := asleep_day - (bed_time > asleep_time)::integer;
    bed_at := (bed_day + bed_time) at time zone p_timezone;
    asleep_at := (asleep_day + asleep_time) at time zone p_timezone;
    wake_at := (target_day + wake_time) at time zone p_timezone;
    elapsed := extract(epoch from (wake_at - asleep_at)) / 60;

    if elapsed is null or elapsed <= 0 or wake_at > statement_timestamp() or bed_at > asleep_at
      or (target_day + wake_time) - (bed_day + bed_time) > interval '24 hours'
      or bed_at at time zone p_timezone <> bed_day + bed_time
      or asleep_at at time zone p_timezone <> asleep_day + asleep_time
      or wake_at at time zone p_timezone <> target_day + wake_time then
      return query select '{"invalid":true}'::jsonb;
      return;
    end if;

    insert into lifeos_private.sleep_log (user_id, wake_day, bed, asleep, wake, timezone, minutes, latency_minutes)
    values (account_id, target_day, bed_time, asleep_time, wake_time, p_timezone, elapsed,
      extract(epoch from (asleep_at - bed_at)) / 60)
    on conflict (user_id, wake_day) do update
      set bed = excluded.bed, asleep = excluded.asleep, wake = excluded.wake,
          timezone = excluded.timezone, minutes = excluded.minutes, latency_minutes = excluded.latency_minutes;
  end if;

  -- Keep yesterday's series visible until today's entry is recorded.
  anchor := case when exists (
    select from lifeos_private.sleep_log l where l.user_id = account_id and l.wake_day = today
  ) then today else today - 1 end;

  return query select jsonb_build_object(
    'today', today, 'date', target_day,
    'entry', (select jsonb_build_object('bed', left(l.bed::text, 5), 'asleep', left(l.asleep::text, 5),
      'wake', left(l.wake::text, 5), 'minutes', l.minutes, 'latencyMinutes', l.latency_minutes)
      from lifeos_private.sleep_log l where l.user_id = account_id and l.wake_day = target_day),
    'series', (select count(*) from (
      select l.wake_day, row_number() over (order by l.wake_day desc) as position
      from lifeos_private.sleep_log l
      where l.user_id = account_id and l.wake_day <= anchor and l.minutes >= 480
    ) qualified where anchor - qualified.wake_day = qualified.position - 1),
    'days', (select jsonb_agg(jsonb_build_object('date', today - n, 'minutes', l.minutes) order by n desc)
      from generate_series(0, 13) days(n)
      left join lifeos_private.sleep_log l on l.user_id = account_id and l.wake_day = today - n)
  );
end
$$;

revoke all on function public.lifeos_sleep(text, date, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.lifeos_sleep(text, date, text, jsonb) to service_role;

commit;
