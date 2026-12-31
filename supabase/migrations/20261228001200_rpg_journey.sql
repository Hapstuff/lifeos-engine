begin;

alter table public.xp_ledger drop constraint xp_ledger_source_module_check;
alter table public.xp_ledger add constraint xp_ledger_source_module_check
  check (source_module in ('training', 'streak', 'weekly_quest'));

create table lifeos_private.sleep_awards (
  user_id uuid not null references public.users(id),
  milestone integer not null check (milestone in (7, 14, 30)),
  earned_at timestamptz not null default now(),
  equipped boolean not null default false check (not equipped or milestone = 7),
  primary key (user_id, milestone)
);

create table lifeos_private.weekly_quests (
  user_id uuid not null references public.users(id),
  week_start date not null check (extract(isodow from week_start) = 1),
  path text not null check (path in ('strength', 'recovery')),
  earned_at timestamptz,
  primary key (user_id, week_start)
);

alter table lifeos_private.sleep_awards enable row level security;
alter table lifeos_private.weekly_quests enable row level security;
revoke all on lifeos_private.sleep_awards, lifeos_private.weekly_quests from public, anon, authenticated, service_role;
grant select, insert, update on lifeos_private.sleep_awards, lifeos_private.weekly_quests to service_role;

insert into lifeos_private.sleep_awards (user_id, milestone)
select l.user_id, m.target
from lifeos_private.sleep_log l cross join (values (7), (14), (30)) m(target)
where l.minutes >= 480 group by l.user_id, m.target having count(*) >= m.target;

create function lifeos_private.weekly_quest_progress(owner_id uuid, week date, zone text, choice text)
returns integer language sql stable set search_path = '' as $$
  select case choice when 'strength' then (
    select count(*)::integer from public.workouts w
    join public.program_days d on d.user_id = w.user_id and d.id = w.day_id
    join public.programs p on p.user_id = d.user_id and p.id = d.program_id
    where w.user_id = owner_id and w.status = 'completed' and p.status <> 'free'
      and w.finished_at >= (week::timestamp at time zone zone)
      and w.finished_at < ((week + 7)::timestamp at time zone zone)
  ) when 'recovery' then (
    select count(*)::integer from lifeos_private.sleep_log l
    where l.user_id = owner_id and l.minutes >= 480 and l.wake_day >= week and l.wake_day < week + 7
  ) else 0 end
$$;

create function lifeos_private.award_weekly_quest(owner_id uuid, event_at timestamptz, changed_path text)
returns void language plpgsql volatile set search_path = '' as $$
declare
  zone text;
  week date;
  awarded text;
begin
  select u.timezone into zone from public.users u where u.id = owner_id;
  week := lifeos_private.rpg_week((event_at at time zone zone)::date);
  update lifeos_private.weekly_quests q set earned_at = event_at
  where q.user_id = owner_id and q.week_start = week and q.earned_at is null
    and (changed_path is null or q.path = changed_path)
    and lifeos_private.weekly_quest_progress(owner_id, week, zone, q.path) >=
      case q.path when 'strength' then 2 else 4 end
  returning q.path into awarded;
  if awarded is not null then
    perform lifeos_private.rpg_add_xp(owner_id, 'weekly_quest', 'quest', week::text, 30,
      case awarded when 'strength' then 'Квест недели: Сила' else 'Квест недели: Восстановление' end, event_at);
  end if;
end
$$;

create function lifeos_private.journey_workout_completed()
returns trigger language plpgsql set search_path = '' as $$
begin
  perform lifeos_private.award_weekly_quest(new.user_id, new.finished_at, 'strength');
  return new;
end
$$;

create trigger journey_workout_completed after update of status on public.workouts
for each row when (old.status = 'active' and new.status = 'completed')
execute function lifeos_private.journey_workout_completed();

create function lifeos_private.journey_sleep_logged()
returns trigger language plpgsql set search_path = '' as $$
declare
  sleep_days bigint;
  current_week date;
begin
  if new.minutes < 480 then return new; end if;
  -- Serialize progression for this owner across workouts, sleep and quest choices.
  select lifeos_private.rpg_week((statement_timestamp() at time zone u.timezone)::date) into current_week
    from public.users u where u.id = new.user_id for no key update;
  select count(*) into sleep_days from lifeos_private.sleep_log l
    where l.user_id = new.user_id and l.minutes >= 480;
  insert into lifeos_private.sleep_awards (user_id, milestone)
    select new.user_id, m.target from (values (7), (14), (30)) m(target) where sleep_days >= m.target
    on conflict do nothing;
  if new.wake_day >= current_week and new.wake_day < current_week + 7 then
    perform lifeos_private.award_weekly_quest(new.user_id, statement_timestamp(), 'recovery');
  end if;
  return new;
end
$$;

create trigger journey_sleep_logged after insert or update of minutes on lifeos_private.sleep_log
for each row execute function lifeos_private.journey_sleep_logged();

create function lifeos_private.journey_receipt(owner_id uuid, workout uuid)
returns jsonb language sql stable set search_path = '' as $$
  with completed as (
    select w.id, w.finished_at, coalesce(w.legacy_id, w.id::text) as source
    from public.workouts w where w.user_id = owner_id and w.id = workout and w.status = 'completed'
  ), sets as (
    select coalesce(s.legacy_id, s.id::text) as source
    from completed w join public.workout_sets s on s.user_id = owner_id and s.workout_id = w.id
  ), xp as (
    select l.* from public.xp_ledger l cross join completed w
    where l.user_id = owner_id and (
      (l.source_module = 'training' and (
        (l.source_type = 'workout_completed' and l.source_id = w.source) or
        (l.source_type = 'good_set' and l.source_id in (select source from sets))
      )) or (
        l.source_module in ('training', 'weekly_quest') and l.source_type in ('quest', 'achievement')
        and l.earned_at = w.finished_at and not exists (
          select from public.workouts other
          where other.user_id = owner_id and other.id <> w.id and other.finished_at = w.finished_at
            and other.status = 'completed'
        )
      )
    )
  ), skills as (
    select l.skill_id, sum(l.xp_amount) as amount from public.skill_xp_ledger l cross join completed w
    where l.user_id = owner_id and l.source_module = 'training' and (
      (l.source_type in ('workout_completed', 'workout_duration') and l.source_id = w.source) or
      (l.source_type = 'good_set' and l.source_id in (select source from sets))
    ) group by l.skill_id
  ), totals as (
    select coalesce(sum(xp_amount), 0) as awarded,
      (select coalesce(sum(l.xp_amount), 0) from public.xp_ledger l
        where l.user_id = owner_id and l.earned_at <= w.finished_at) as at_finish
    from completed w left join xp on true group by w.finished_at
  )
  select jsonb_build_object('xp', t.awarded,
    'balance', lifeos_private.rpg_balance(owner_id),
    'levelBefore', before_award.level, 'levelAfter', after_award.level,
    'rewards', (select coalesce(jsonb_agg(jsonb_build_object('type', source_type, 'name', description, 'xp', xp_amount)
      order by source_type, id), '[]'::jsonb) from xp),
    'skills', (select coalesce(jsonb_agg(jsonb_build_object('name', s.name, 'xp', earned.amount,
      'levelBefore', before_skill.level, 'levelAfter', after_skill.level) order by s.sort_order, s.id), '[]'::jsonb)
      from skills earned join public.skills s on s.id = earned.skill_id
      cross join lateral (select coalesce(sum(l.xp_amount), 0) as amount from public.skill_xp_ledger l
        where l.user_id = owner_id and l.skill_id = s.id
          and l.earned_at <= (select finished_at from completed)) totals
      cross join lateral lifeos_private.rpg_level(greatest(totals.amount - earned.amount, 0), 25) before_skill
      cross join lateral lifeos_private.rpg_level(totals.amount, 25) after_skill))
  from totals t
  cross join lateral lifeos_private.rpg_level(greatest(t.at_finish - t.awarded, 0), 10) before_award
  cross join lateral lifeos_private.rpg_level(t.at_finish, 10) after_award
$$;

create function public.lifeos_journey(p_token_hash text, p_workout_id uuid, p_path text, p_equip boolean)
returns table (payload jsonb)
language plpgsql volatile security invoker set search_path = '' as $$
declare
  account_id uuid;
  zone text;
  week date;
  choice lifeos_private.weekly_quests;
begin
  select s.user_id, u.timezone into account_id, zone from public.lifeos_telegram_session(p_token_hash) s
    join public.users u on u.id = s.user_id;
  if not found then return; end if;
  if p_workout_id is not null then
    return query select jsonb_build_object('receipt', lifeos_private.journey_receipt(account_id, p_workout_id));
    return;
  end if;
  week := lifeos_private.rpg_week((statement_timestamp() at time zone zone)::date);
  if p_path is not null or p_equip is not null then
    perform 1 from public.users u where u.id = account_id for no key update;
  end if;
  if p_path is not null then
    insert into lifeos_private.weekly_quests (user_id, week_start, path)
      values (account_id, week, p_path) on conflict do nothing;
    perform lifeos_private.award_weekly_quest(account_id, statement_timestamp(), null);
  end if;
  if p_equip is not null then
    update lifeos_private.sleep_awards a set equipped = p_equip where a.user_id = account_id and a.milestone = 7;
  end if;
  select * into choice from lifeos_private.weekly_quests q where q.user_id = account_id and q.week_start = week;
  return query select jsonb_build_object(
    'sleepDays', (select count(*) from lifeos_private.sleep_log l where l.user_id = account_id and l.minutes >= 480),
    'sleepAwards', (select coalesce(jsonb_agg(a.milestone order by a.milestone), '[]'::jsonb)
      from lifeos_private.sleep_awards a where a.user_id = account_id),
    'title', (select case when a.equipped then 'Хранитель снов' end
      from lifeos_private.sleep_awards a where a.user_id = account_id and a.milestone = 7),
    'week', jsonb_build_object('start', week, 'end', week + 6, 'path', choice.path,
      'reward', 30, 'completed', choice.earned_at is not null,
      'progress', lifeos_private.weekly_quest_progress(account_id, week, zone, choice.path),
      'target', case choice.path when 'strength' then 2 when 'recovery' then 4 end)
  );
end
$$;

revoke all on function lifeos_private.weekly_quest_progress(uuid, date, text, text),
  lifeos_private.award_weekly_quest(uuid, timestamptz, text),
  lifeos_private.journey_workout_completed(), lifeos_private.journey_sleep_logged(),
  lifeos_private.journey_receipt(uuid, uuid), public.lifeos_journey(text, uuid, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function lifeos_private.weekly_quest_progress(uuid, date, text, text),
  lifeos_private.award_weekly_quest(uuid, timestamptz, text),
  lifeos_private.journey_workout_completed(), lifeos_private.journey_sleep_logged(),
  lifeos_private.journey_receipt(uuid, uuid), public.lifeos_journey(text, uuid, text, boolean) to service_role;

commit;
