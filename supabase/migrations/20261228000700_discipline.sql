begin;

create function lifeos_private.rpg_streak_rules()
returns table(id text,name text,target integer,xp integer,icon text)
language sql immutable set search_path = '' as $$
  values ('streak_1','Начало пути',1,25,'🔥'),('streak_4','Стабильность',4,100,'🔥'),
    ('streak_8','Железная дисциплина',8,250,'🛡️'),('streak_12','Несгибаемый',12,500,'🏅'),
    ('streak_26','Мастер дисциплины',26,1000,'🏆'),('streak_52','Легенда',52,2500,'👑')
$$;

create function lifeos_private.rpg_week(day date)
returns date language sql immutable strict set search_path = '' as $$
  select date_trunc('week',day::timestamp)::date
$$;

create function lifeos_private.rpg_set_goal(owner_id uuid, target integer, observed_at timestamptz)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  today date;
  effective date;
  result public.streak_goals;
begin
  if target is null or target not between 1 and 7 then
    raise exception 'Invalid weekly goal' using errcode = '22023';
  end if;
  select (observed_at at time zone u.timezone)::date into strict today from public.users u where u.id=owner_id;
  effective := lifeos_private.rpg_week(today);
  if today <> effective or exists(select 1 from public.streak_goals g where g.user_id=owner_id) then
    effective := effective + 7;
  end if;
  insert into public.streak_goals(user_id,weekly_target,effective_from,created_at)
  values (owner_id,target,effective,observed_at)
  on conflict (user_id,effective_from) do update set weekly_target=excluded.weekly_target
  returning * into result;
  return jsonb_build_object('goalId',result.id,'weeklyTarget',result.weekly_target,'effectiveFrom',result.effective_from);
end
$$;

create function lifeos_private.rpg_close_weeks(owner_id uuid, observed_at timestamptz)
returns void language plpgsql volatile set search_path = '' as $$
declare
  zone text;
  current_week date;
  week date;
  saved public.streak_weeks;
  goal public.streak_goals;
  workout_count integer;
  series integer := 0;
  award record;
begin
  select u.timezone into strict zone from public.users u where u.id=owner_id;
  current_week := lifeos_private.rpg_week((observed_at at time zone zone)::date);
  select * into saved from public.streak_weeks w where w.user_id=owner_id and w.week_start<current_week
    order by w.week_start desc limit 1;
  if found then
    week := saved.week_start + 7;
    series := saved.streak_after;
  else
    select min(g.effective_from) into week from public.streak_goals g where g.user_id=owner_id;
  end if;

  while week < current_week loop
    select * into strict goal from public.streak_goals g where g.user_id=owner_id and g.effective_from<=week
      order by g.effective_from desc limit 1;
    select count(*) into workout_count from public.workouts w where w.user_id=owner_id and w.status='completed'
      and w.finished_at >= (week::timestamp at time zone zone)
      and w.finished_at < ((week+7)::timestamp at time zone zone);
    series := case when workout_count>=goal.weekly_target then series+1 else 0 end;
    insert into public.streak_weeks (user_id,week_start,week_end,goal_id,weekly_target,completed_workouts,status,streak_after,closed_at)
    values (owner_id,week,week+6,goal.id,goal.weekly_target,workout_count,
      case when series>0 then 'success' else 'missed' end,series,observed_at);
    if series>0 then
      perform lifeos_private.rpg_add_skill_xp(owner_id,'SK003','streak','successful_week',to_char(week,'YYYY-MM-DD'),50,'Успешная неделя',observed_at);
      for award in
        select r.* from lifeos_private.rpg_streak_rules() r where r.target=series and not exists (
          select 1 from public.streak_weeks w where w.user_id=owner_id and w.week_start<week
            and w.status='success' and w.streak_after>=r.target
        )
      loop
        perform lifeos_private.rpg_add_xp(owner_id,'streak','achievement',award.id,award.xp,
          award.name||' — '||award.target||' нед.',observed_at);
      end loop;
    end if;
    week := week+7;
  end loop;
end
$$;

create function lifeos_private.rpg_streak_status(owner_id uuid, observed_at timestamptz)
returns jsonb language sql stable set search_path = '' as $$
  with context as (
    select u.timezone as zone,lifeos_private.rpg_week((observed_at at time zone u.timezone)::date) as week
    from public.users u where u.id=owner_id
  ), values_at as (
    select c.*,g.weekly_target,p.pending,
      (select count(*) from public.workouts w where w.user_id=owner_id and w.status='completed'
        and w.finished_at >= (c.week::timestamp at time zone c.zone) and w.finished_at <= observed_at) as actual,
      coalesce((select s.streak_after from public.streak_weeks s
        where s.user_id=owner_id and s.week_start=c.week-7),0) as closed,
      coalesce((select max(s.streak_after) from public.streak_weeks s where s.user_id=owner_id and s.week_start<c.week),0) as best
    from context c
    left join lateral (select weekly_target from public.streak_goals where user_id=owner_id and effective_from<=c.week
      order by effective_from desc limit 1) g on true
    left join lateral (select jsonb_build_object('weeklyTarget',weekly_target,'effectiveFrom',effective_from) as pending
      from public.streak_goals where user_id=owner_id and effective_from>c.week order by effective_from limit 1) p on true
  )
  select jsonb_build_object('timezone',zone,'weekStart',week,'weekEnd',week+6,'weeklyTarget',weekly_target,
    'completedWorkouts',actual,'closedStreak',closed,'goalMet',coalesce(actual>=weekly_target,false),
    'currentStreak',closed+case when actual>=weekly_target then 1 else 0 end,
    'bestStreak',greatest(best,closed+case when actual>=weekly_target then 1 else 0 end),'pendingGoal',pending)
  from values_at
$$;

create function lifeos_private.rpg_calendar(owner_id uuid, weeks integer, observed_at timestamptz)
returns jsonb language sql stable set search_path = '' as $$
  with context as (
    select u.timezone as zone,(observed_at at time zone u.timezone)::date as today
    from public.users u where u.id=owner_id
  ), bounds as (select *,lifeos_private.rpg_week(today) as current_week from context),
  counts as (
    select (w.finished_at at time zone b.zone)::date as day,count(*) as actual
    from bounds b join public.workouts w on w.user_id=owner_id and w.status='completed'
      and w.finished_at >= ((b.current_week-7*(weeks-1))::timestamp at time zone b.zone)
      and w.finished_at <= observed_at group by 1
  ), calendar as (
    select b.current_week-7*n as week,b.today,b.current_week from bounds b cross join generate_series(0,weeks-1) n
  ), items as (
    select c.week, jsonb_build_object('weekStart',c.week,'weekEnd',c.week+6,
      'weeklyTarget',coalesce(s.weekly_target,g.weekly_target),'completedWorkouts',coalesce(s.completed_workouts,d.actual),
      'status',coalesce(s.status,case when g.weekly_target is null then 'no_goal' when c.week=c.current_week
        then 'current' else 'pending' end),'streakAfter',s.streak_after,'days',d.days) as item
    from calendar c left join public.streak_weeks s on s.user_id=owner_id and s.week_start=c.week
    left join lateral (select weekly_target from public.streak_goals where user_id=owner_id and effective_from<=c.week
      order by effective_from desc limit 1) g on true
    cross join lateral (
      select coalesce(sum(coalesce(k.actual,0)),0) as actual,jsonb_agg(jsonb_build_object('date',c.week+i,
        'completedWorkouts',coalesce(k.actual,0),'isFuture',c.week+i>c.today) order by i) as days
      from generate_series(0,6) i left join counts k on k.day=c.week+i
    ) d
  )
  select jsonb_build_object('timezone',b.zone,'today',b.today,'weekStart',b.current_week,
    'weeks',coalesce((select jsonb_agg(i.item order by i.week) from items i),'[]'::jsonb)) from bounds b
$$;

create function lifeos_private.rpg_achievements(owner_id uuid, module text)
returns jsonb language sql stable set search_path = '' as $$
  with definitions as (
    select * from lifeos_private.rpg_training_rules() where module='training'
    union all select * from lifeos_private.rpg_streak_rules() where module='streak'
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'target',r.target,'count',r.target,
    'xp',r.xp,'icon',r.icon,'unlocked',a.earned is not null,'earnedAt',a.earned) order by r.target),'[]'::jsonb)
  from definitions r left join lateral (
    select min(l.earned_at) as earned from public.xp_ledger l where l.user_id=owner_id and l.source_module=module
      and l.source_type='achievement' and l.source_id=r.id
  ) a on true
$$;

create function lifeos_private.rpg_history(owner_id uuid, page_offset integer, page_size integer)
returns jsonb language sql stable set search_path = '' as $$
  with page as (
    select * from public.xp_ledger where user_id=owner_id
    order by earned_at desc,id offset page_offset limit page_size+1
  ), items as (
    select * from page order by earned_at desc,id limit page_size
  )
  select jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('xpId',coalesce(legacy_id,id::text),
    'module',source_module,'type',source_type,'sourceId',source_id,'xp',xp_amount,'description',description,
    'earnedAt',earned_at) order by earned_at desc,id),'[]'::jsonb),
    'nextOffset',page_offset+count(*),'hasMore',(select count(*)>page_size from page)) from items
$$;

create function lifeos_private.rpg_after_finish()
returns trigger language plpgsql volatile set search_path = '' as $$
begin
  -- The training RPC already holds this owner lock. Keep privileged writes
  -- through other entry points serialized with the RPG API as well.
  perform 1 from public.users u where u.id=new.user_id for no key update;
  perform lifeos_private.rpg_workout_rewards(new.user_id,new.id);
  perform lifeos_private.rpg_close_weeks(new.user_id,new.finished_at);
  return new;
end
$$;

create trigger lifeos_award_completed_workout
after update of status on public.workouts for each row
when (old.status='active' and new.status='completed')
execute function lifeos_private.rpg_after_finish();

create function public.lifeos_rpg(p_token_hash text,p_action text,p_data jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  owner_id uuid;
  expiry timestamptz;
  observed_at timestamptz;
  balance jsonb;
  skills jsonb;
  result jsonb;
  page_offset integer;
  page_size integer;
begin
  if p_action is null or p_data is null or jsonb_typeof(p_data)<>'object' or p_action not in (
    'getXPBalance','getXPHistory','getCharacterProfile','getSkillsProfile','getAttributesProfile','getRankProfile',
    'getDevelopmentProfile','getStreakStatus','getStreakCalendar','setStreakGoal'
  ) then return jsonb_build_object('status',400,'error','invalid_request'); end if;
  if p_action='getXPHistory' then
    page_offset := coalesce((p_data->>'offset')::integer,0);
    page_size := coalesce((p_data->>'limit')::integer,20);
    if page_offset not between 0 and 1000000 or page_size not between 1 and 50 then
      raise exception 'Invalid XP history page' using errcode='22023';
    end if;
  elsif p_action='getStreakCalendar' then
    page_size := coalesce((p_data->>'weeks')::integer,12);
    if page_size not between 1 and 52 then raise exception 'Invalid calendar period' using errcode='22023'; end if;
  end if;

  select s.user_id,s.expires_at into owner_id,expiry from lifeos_private.telegram_sessions s
  where s.token_hash=p_token_hash and s.revoked_at is null and s.expires_at>clock_timestamp() for share;
  if owner_id is null then return jsonb_build_object('status',401,'error','invalid_session'); end if;
  perform 1 from public.users u where u.id=owner_id for no key update;
  observed_at := clock_timestamp();
  if expiry<=observed_at then return jsonb_build_object('status',401,'error','invalid_session'); end if;

  perform lifeos_private.rpg_catalog();
  perform lifeos_private.rpg_close_weeks(owner_id,observed_at);

  case p_action
    when 'getStreakStatus' then result := lifeos_private.rpg_streak_status(owner_id,observed_at);
    when 'getStreakCalendar' then result := lifeos_private.rpg_calendar(owner_id,page_size,observed_at);
    when 'setStreakGoal' then result := lifeos_private.rpg_set_goal(owner_id,(p_data->>'weeklyTarget')::integer,observed_at);
    when 'getXPHistory' then result := lifeos_private.rpg_history(owner_id,page_offset,page_size);
    when 'getXPBalance' then result := lifeos_private.rpg_balance(owner_id);
    when 'getSkillsProfile' then result := lifeos_private.rpg_skills(owner_id);
    when 'getAttributesProfile' then result := lifeos_private.rpg_attributes(lifeos_private.rpg_skills(owner_id));
    when 'getRankProfile' then
      balance := lifeos_private.rpg_balance(owner_id);
      result := lifeos_private.rpg_rank((balance->>'totalXP')::bigint,(balance->>'level')::bigint);
    when 'getDevelopmentProfile' then
      balance := lifeos_private.rpg_balance(owner_id);
      skills := lifeos_private.rpg_skills(owner_id);
      result := jsonb_build_object('skills',skills,'attributes',lifeos_private.rpg_attributes(skills),
        'rank',lifeos_private.rpg_rank((balance->>'totalXP')::bigint,(balance->>'level')::bigint));
    when 'getCharacterProfile' then
      result := lifeos_private.rpg_balance(owner_id)||jsonb_build_object(
        'displayName',(select display_name from public.users where id=owner_id),
        'achievements',lifeos_private.rpg_achievements(owner_id,'training'),
        'streakAchievements',lifeos_private.rpg_achievements(owner_id,'streak'),
        'attributes',lifeos_private.rpg_attributes(lifeos_private.rpg_skills(owner_id)),
        'workouts',(select count(*) from public.workouts where user_id=owner_id and status='completed'),
        'workingSets',(select count(*) from lifeos_private.training_working_sets(owner_id,0)),
        'goodSets',(select count(*) from public.workout_sets s
          join public.workouts w on w.user_id=owner_id and w.id=s.workout_id and w.status='completed'
          where s.user_id=owner_id and s.set_type='working' and s.technique_ok is true));
  end case;
  return jsonb_build_object('status',200,'data',result);
exception when invalid_parameter_value or invalid_text_representation or numeric_value_out_of_range then
  return jsonb_build_object('status',400,'error','invalid_rpg_data');
end
$$;

revoke all on function lifeos_private.rpg_streak_rules(),lifeos_private.rpg_week(date),
  lifeos_private.rpg_set_goal(uuid,integer,timestamptz),lifeos_private.rpg_close_weeks(uuid,timestamptz),
  lifeos_private.rpg_streak_status(uuid,timestamptz),lifeos_private.rpg_calendar(uuid,integer,timestamptz),
  lifeos_private.rpg_achievements(uuid,text),lifeos_private.rpg_history(uuid,integer,integer),
  lifeos_private.rpg_after_finish(), public.lifeos_rpg(text,text,jsonb) from public,anon,authenticated;
grant execute on function lifeos_private.rpg_streak_rules(),lifeos_private.rpg_week(date),
  lifeos_private.rpg_set_goal(uuid,integer,timestamptz),lifeos_private.rpg_close_weeks(uuid,timestamptz),
  lifeos_private.rpg_streak_status(uuid,timestamptz),lifeos_private.rpg_calendar(uuid,integer,timestamptz),
  lifeos_private.rpg_achievements(uuid,text),lifeos_private.rpg_history(uuid,integer,integer),
  lifeos_private.rpg_after_finish(), public.lifeos_rpg(text,text,jsonb) to service_role;

commit;
