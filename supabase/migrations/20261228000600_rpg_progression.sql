begin;

create index xp_ledger_source_idx on public.xp_ledger (user_id, source_module, source_type, source_id);
create index skill_xp_ledger_source_idx on public.skill_xp_ledger (user_id, skill_id, source_module, source_type, source_id);

-- Fill missing defaults when the RPG module is first used. The INF.5 import
-- can still run against a clean migrated database and preserve its catalog.
create function lifeos_private.rpg_catalog()
returns void language plpgsql volatile set search_path = '' as $$
begin
  insert into public.attributes (attribute_key, name, description, base_value, icon_key, color, sort_order)
  values ('STR','Сила','Физическая сила',1,'dumbbell','#ef4444',1),
    ('END','Выносливость','Физическая активность',1,'heart-pulse','#22c55e',2),
    ('DIS','Дисциплина','Регулярность',1,'flame','#f97316',3),
    ('INT','Интеллект','Обучение',1,'brain','#3b82f6',4),
    ('MAS','Мастерство','Практическое развитие',1,'hammer','#a855f7',6)
  on conflict (attribute_key) do nothing;

  insert into public.skills (legacy_id, name, description, attribute_key, source_module, icon_key, color, is_active, sort_order)
  values ('SK001','Силовые тренировки','Качественные силовые подходы','STR','training','dumbbell','#ef4444',true,1),
    ('SK002','Выносливость','Продолжительность тренировок','END','training','heart-pulse','#22c55e',true,2),
    ('SK003','Дисциплина','Регулярные тренировки','DIS','training','flame','#f97316',true,3),
    ('SK005','Целеполагание','Будущий модуль','DIS','goals','target','#f97316',false,5),
    ('SK006','Управление привычками','Будущий модуль','DIS','habits','check-circle','#f97316',false,6),
    ('SK007','Восстановление','Будущий модуль','END','health','heart','#4ade80',false,7)
  on conflict (legacy_id) do nothing;

  insert into public.ranks (rank_id, name, min_level, description, icon_key, color, sort_order)
  select id, name, level, name, 'shield', color, position
  from (values ('E','Новичок',1,'#9ca3af',1), ('D','Ученик',5,'#22c55e',2),
    ('C','Искатель',10,'#38bdf8',3), ('B','Специалист',20,'#818cf8',4),
    ('A','Эксперт',35,'#c084fc',5), ('S','Мастер',50,'#eab308',6),
    ('SS','Грандмастер',75,'#fb923c',7), ('SSS','Легенда',100,'#f43f5e',8)
  ) r(id,name,level,color,position)
  on conflict (rank_id) do nothing;
end
$$;

create function lifeos_private.rpg_training_rules()
returns table (id text, name text, target integer, xp integer, icon text)
language sql immutable set search_path = '' as $$
  values ('first','Первый шаг',1,50,'🏅'), ('ten','Дисциплина',10,100,'🔥'),
    ('twentyfive','Атлет',25,200,'🏆'), ('fifty','Ветеран',50,350,'⚔️'), ('hundred','Элита',100,500,'👑')
$$;

create function lifeos_private.rpg_quest_rules()
returns table (id text, period text, name text, metric text, target integer, xp integer)
language sql immutable set search_path = '' as $$
  values ('daily_workout','daily','День атлета','workouts',1,20),
    ('daily_technique','daily','Качественная работа','goodSets',5,15),
    ('weekly_workouts','weekly','Стабильность','workouts',3,75),
    ('weekly_technique','weekly','Техника прежде всего','goodSets',20,50),
    ('weekly_duration','weekly','Активная неделя','durationMin',120,40),
    ('monthly_workouts','monthly','Марафон развития','workouts',15,200),
    ('monthly_technique','monthly','Мастер техники','goodSets',100,150)
$$;

create function lifeos_private.rpg_add_xp(owner_id uuid, module text, kind text, source text,
    amount integer, label text, awarded_at timestamptz)
returns void language sql volatile set search_path = '' as $$
  insert into public.xp_ledger (user_id, source_module, source_type, source_id, event_key, xp_amount, description, earned_at)
  select u.id, module, kind, source, array_to_json(array[coalesce(u.legacy_id,u.id::text),module,kind,source])::text,
    amount, label, awarded_at
  from public.users u
  where u.id = owner_id and amount > 0 and not exists (
    select 1 from public.xp_ledger l where l.user_id = owner_id
      and l.source_module = module and l.source_type = kind and l.source_id = source
  )
  on conflict (user_id,event_key) do nothing
$$;

create function lifeos_private.rpg_add_skill_xp(owner_id uuid, skill_code text, module text, kind text, source text,
    amount integer, label text, awarded_at timestamptz)
returns void language sql volatile set search_path = '' as $$
  insert into public.skill_xp_ledger (user_id, skill_id, source_module, source_type, source_id, event_key, xp_amount, description, earned_at)
  select u.id, s.id, module, kind, source,
    array_to_json(array[coalesce(u.legacy_id,u.id::text),skill_code,module,kind,source])::text,
    amount, label, awarded_at
  from public.users u cross join public.skills s
  where u.id = owner_id and s.legacy_id = skill_code and s.is_active and amount > 0 and not exists (
    select 1 from public.skill_xp_ledger l where l.user_id = owner_id and l.skill_id = s.id
      and l.source_module = module and l.source_type = kind and l.source_id = source
  )
  on conflict (user_id,event_key) do nothing
$$;

create function lifeos_private.rpg_workout_rewards(owner_id uuid, workout uuid)
returns void language plpgsql volatile set search_path = '' as $$
declare
  completed public.workouts;
  zone text;
  local_day date;
  workout_key text;
  good_sets integer;
  workout_minutes integer;
  item record;
begin
  select * into strict completed from public.workouts w
  where w.user_id = owner_id and w.id = workout and w.status = 'completed';
  select u.timezone into strict zone from public.users u where u.id = owner_id;
  local_day := (completed.finished_at at time zone zone)::date;
  workout_key := coalesce(completed.legacy_id, completed.id::text);
  workout_minutes := floor(extract(epoch from completed.finished_at - completed.started_at) / 60);
  perform lifeos_private.rpg_catalog();
  perform lifeos_private.rpg_add_xp(owner_id,'training','workout_completed',workout_key,30,'Тренировка завершена',completed.finished_at);
  perform lifeos_private.rpg_add_skill_xp(owner_id,'SK003','training','workout_completed',workout_key,20,'Завершённая тренировка',completed.finished_at);
  perform lifeos_private.rpg_add_skill_xp(owner_id,'SK002','training','workout_duration',workout_key,workout_minutes,'Минуты тренировки',completed.finished_at);
  good_sets := 0;
  for item in
    select coalesce(s.legacy_id,s.id::text) as source, e.tracking_type from public.workout_sets s
    join public.exercises e on e.id = s.exercise_id
    where s.user_id = owner_id and s.workout_id = workout and s.set_type = 'working' and s.technique_ok is true
  loop
    good_sets := good_sets + 1;
    perform lifeos_private.rpg_add_xp(owner_id,'training','good_set',item.source,2,'Качественный рабочий подход',completed.finished_at);
    if item.tracking_type in ('weight_reps','reps') then
      perform lifeos_private.rpg_add_skill_xp(owner_id,'SK001','training','good_set',item.source,5,'Качественный силовой подход',completed.finished_at);
    end if;
  end loop;

  for item in
    select r.* from lifeos_private.rpg_training_rules() r
    where r.target = (select count(*) from public.workouts w where w.user_id = owner_id and w.status = 'completed'
      and w.finished_at <= completed.finished_at)
  loop
    perform lifeos_private.rpg_add_xp(owner_id,'training','achievement',item.id,item.xp,item.name,completed.finished_at);
  end loop;

  -- Award only a threshold crossed by this workout, not an earlier
  -- achievement missing from an imported ledger.
  for item in
    with periods as (
      select * from (values
        ('daily',local_day,local_day+1,to_char(local_day,'YYYY-MM-DD')),
        ('weekly',date_trunc('week',local_day::timestamp)::date,date_trunc('week',local_day::timestamp)::date+7,
          to_char(date_trunc('week',local_day::timestamp),'YYYY-MM-DD')),
        ('monthly',date_trunc('month',local_day::timestamp)::date,
          (date_trunc('month',local_day::timestamp)+interval '1 month')::date,to_char(local_day,'YYYY-MM'))
      ) p(period,starts,ends,period_key)
    ), scores as (
      select p.period,p.period_key,count(w.id) as workouts,coalesce(sum(s.count),0) as good,
        coalesce(sum(round(extract(epoch from w.finished_at-w.started_at)/60)),0) as minutes
      from periods p join public.workouts w on w.user_id = owner_id and w.status = 'completed'
        and w.finished_at >= (p.starts::timestamp at time zone zone)
        and w.finished_at < (p.ends::timestamp at time zone zone) and w.finished_at <= completed.finished_at
      cross join lateral (
        select count(*) as count from public.workout_sets s
        where s.user_id = owner_id and s.workout_id = w.id and s.set_type = 'working' and s.technique_ok is true
      ) s group by p.period,p.period_key
    )
    select r.*,s.period_key from lifeos_private.rpg_quest_rules() r join scores s on s.period = r.period
    cross join lateral (select case r.metric when 'workouts' then s.workouts
      when 'goodSets' then s.good else s.minutes end as value,
      case r.metric when 'workouts' then 1 when 'goodSets' then good_sets
        else round(extract(epoch from completed.finished_at-completed.started_at)/60) end as added) m
    where m.value >= r.target and m.value - m.added < r.target
  loop
    perform lifeos_private.rpg_add_xp(owner_id,'training','quest',item.id||':'||item.period_key,
      item.xp,item.name,completed.finished_at);
  end loop;
end
$$;

create function lifeos_private.rpg_threshold(level bigint, step integer)
returns numeric language sql immutable strict set search_path = '' as $$
  select 100::numeric * (level-1) + step::numeric * (level-1) * (level-2) / 2
$$;

create function lifeos_private.rpg_level(total bigint, step integer)
returns table(level bigint, current_xp bigint, required_xp bigint)
language sql immutable strict set search_path = '' as $$
  with approximate as (
    select 1 + floor((sqrt((200-step)::numeric^2 + 8::numeric*step*total)-(200-step))/(2*step))::bigint as level
  ), exact as (
    select max(g) as level from approximate a cross join lateral generate_series(greatest(1,a.level-1),a.level+1) g
    where lifeos_private.rpg_threshold(g,step) <= total
  )
  select level,(total-lifeos_private.rpg_threshold(level,step))::bigint,100+step*(level-1) from exact
$$;

create function lifeos_private.rpg_balance(owner_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  with totals as (
    select coalesce(sum(l.xp_amount),0) as total, coalesce(sum(l.xp_amount)
      filter(where l.source_module='training' and l.source_type in ('workout_completed','good_set')),0) as training,
      coalesce(sum(l.xp_amount) filter(where l.source_module='training' and l.source_type='achievement'),0) as achievements,
      coalesce(sum(l.xp_amount) filter(where l.source_type='quest'),0) as quests,
      coalesce(sum(l.xp_amount) filter(where l.source_module='streak'),0) as streak,
      count(*) filter(where l.source_type='quest') as completed_quests
    from public.xp_ledger l where l.user_id = owner_id
  )
  select jsonb_build_object('totalXP',t.total,'level',p.level,'currentXP',p.current_xp,'requiredXP',p.required_xp,
    'percent',p.current_xp::numeric*100/p.required_xp,'trainingXP',t.training,'achievementXP',t.achievements,
    'questXP',t.quests,'streakXP',t.streak,'otherXP',t.total-t.training-t.achievements-t.quests,
    'completedQuests',t.completed_quests)
  from totals t cross join lateral lifeos_private.rpg_level(t.total,10) p
$$;

create function lifeos_private.rpg_skills(owner_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  with totals as (select skill_id,sum(xp_amount) as xp from public.skill_xp_ledger where user_id=owner_id group by skill_id)
  select coalesce(jsonb_agg(
    (to_jsonb(s)-array['id','legacy_id']) || jsonb_build_object('skill_id',coalesce(s.legacy_id,s.id::text),
      'totalXP',case when s.is_active then coalesce(t.xp,0) else 0 end,
      'level',case when s.is_active then p.level end,'currentXP',case when s.is_active then p.current_xp end,
      'requiredXP',case when s.is_active then p.required_xp end)
    order by s.sort_order,s.id),'[]'::jsonb)
  from public.skills s left join totals t on t.skill_id=s.id
  cross join lateral lifeos_private.rpg_level(coalesce(t.xp,0),25) p
$$;

create function lifeos_private.rpg_attributes(skills jsonb)
returns jsonb language sql stable set search_path = '' as $$
  with bonuses as (
    select s->>'attribute_key' as key, sum((s->>'level')::bigint-1) as bonus,
      jsonb_agg(jsonb_build_object('skillId',s->>'skill_id','name',s->>'name','level',s->'level',
        'bonus',(s->>'level')::bigint-1) order by position) as skills
    from jsonb_array_elements(skills) with ordinality as x(s,position)
    where s->'is_active'='true'::jsonb group by s->>'attribute_key'
  )
  select coalesce(jsonb_agg(jsonb_build_object('key',a.attribute_key,'name',a.name,'description',a.description,'iconKey',a.icon_key,
    'color',a.color,'baseValue',a.base_value,'bonus',coalesce(b.bonus,0),'value',a.base_value+coalesce(b.bonus,0),
    'skills',coalesce(b.skills,'[]'::jsonb)) order by a.sort_order,a.attribute_key),'[]'::jsonb)
  from public.attributes a left join bonuses b on b.key=a.attribute_key
$$;

create function lifeos_private.rpg_rank(total bigint, level bigint)
returns jsonb language sql stable set search_path = '' as $$
  with ranks as (
    select r.min_level, lifeos_private.rpg_threshold(r.min_level,10) as threshold,
      jsonb_build_object('id',r.rank_id,'name',r.name,'minLevel',r.min_level,'description',r.description,
        'iconKey',r.icon_key,'color',r.color,'minXP',lifeos_private.rpg_threshold(r.min_level,10)) as data
    from public.ranks r
  ), current_rank as (select * from ranks where min_level <= level order by min_level desc limit 1),
  next_rank as (select * from ranks where min_level > level order by min_level limit 1)
  select jsonb_build_object('level',level,'totalXP',total,'currentRank',c.data,'nextRank',n.data,
    'isMaxRank',n.min_level is null,'levelsRemaining',coalesce(n.min_level-level,0),
    'xpRemaining',coalesce(n.threshold-total,0),'progressPercent',
    coalesce(trunc((total-c.threshold)*100/nullif(n.threshold-c.threshold,0),2),100),
    'ranks',(select jsonb_agg(r.data||jsonb_build_object('status',case when r.min_level<c.min_level then 'achieved'
      when r.min_level=c.min_level then 'current' else 'locked' end) order by r.min_level) from ranks r))
  from current_rank c left join next_rank n on true
$$;

revoke all on function lifeos_private.rpg_catalog(),
  lifeos_private.rpg_training_rules(),lifeos_private.rpg_quest_rules(),
  lifeos_private.rpg_add_xp(uuid,text,text,text,integer,text,timestamptz),
  lifeos_private.rpg_add_skill_xp(uuid,text,text,text,text,integer,text,timestamptz),
  lifeos_private.rpg_workout_rewards(uuid,uuid),lifeos_private.rpg_threshold(bigint,integer),
  lifeos_private.rpg_level(bigint,integer),lifeos_private.rpg_balance(uuid),lifeos_private.rpg_skills(uuid),
  lifeos_private.rpg_attributes(jsonb),lifeos_private.rpg_rank(bigint,bigint) from public,anon,authenticated;
grant execute on function lifeos_private.rpg_catalog(),
  lifeos_private.rpg_training_rules(),lifeos_private.rpg_quest_rules(),
  lifeos_private.rpg_add_xp(uuid,text,text,text,integer,text,timestamptz),
  lifeos_private.rpg_add_skill_xp(uuid,text,text,text,text,integer,text,timestamptz),
  lifeos_private.rpg_workout_rewards(uuid,uuid),lifeos_private.rpg_threshold(bigint,integer),
  lifeos_private.rpg_level(bigint,integer),lifeos_private.rpg_balance(uuid),lifeos_private.rpg_skills(uuid),
  lifeos_private.rpg_attributes(jsonb),lifeos_private.rpg_rank(bigint,bigint) to service_role;

commit;
