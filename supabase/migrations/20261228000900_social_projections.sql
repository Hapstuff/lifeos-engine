begin;

create function lifeos_private.social_friend(owner_id uuid,target_public_id text)
returns table(friend_id uuid,profile jsonb,flags jsonb,zone text)
language sql stable set search_path = '' as $$
  select p.user_id,lifeos_private.social_profile_view(p),lifeos_private.social_flags(p.user_id),u.timezone
  from public.social_profiles p join public.users u on u.id=p.user_id
  where p.public_id=target_public_id and p.user_id<>owner_id
    and (lifeos_private.social_pair(owner_id,p.user_id)).status='accepted'
    and not lifeos_private.social_blocked(owner_id,p.user_id)
$$;

create function lifeos_private.social_activity(owner_id uuid,zone text,weeks integer,observed_at timestamptz)
returns jsonb language sql stable set search_path = '' as $$
  with today as (select (observed_at at time zone zone)::date as day),
  bounds as (select day,lifeos_private.rpg_week(day)-7*(weeks-1) as first_day from today),
  workouts as materialized (
    select (w.finished_at at time zone zone)::date as day from public.workouts w
    where w.user_id=owner_id and w.status='completed' and w.finished_at<=observed_at
  ), counts as (select day,count(*) as count from workouts group by day)
  select jsonb_build_object('today',b.day,'from',b.first_day,'totalWorkouts',(select count(*) from workouts),
    'lastWorkoutDate',(select max(day) from workouts),'days',(
      select jsonb_agg(jsonb_build_object('date',b.first_day+i,'count',coalesce(c.count,0)) order by i)
      from generate_series(0,b.day-b.first_day) i left join counts c on c.day=b.first_day+i
    )) from bounds b
$$;

create function lifeos_private.social_history(owner_id uuid,zone text,page_offset integer,page_size integer,observed_at timestamptz)
returns jsonb language sql stable set search_path = '' as $$
  with page as (
    select w.id,w.finished_at from public.workouts w
    where w.user_id=owner_id and w.status='completed' and w.finished_at<=observed_at
    order by w.finished_at desc,w.id offset page_offset limit page_size
  ), total as (
    select count(*) as count from public.workouts w
    where w.user_id=owner_id and w.status='completed' and w.finished_at<=observed_at
  ), groups as (
    select s.workout_id,e.id,e.name,e.load_basis,coalesce(e.legacy_id,e.id::text) as exercise_key,
      jsonb_agg(jsonb_build_object('number',s.set_number,'type',s.set_type,'weightKg',s.weight_kg,
        'reps',s.reps,'durationSec',s.duration_sec,'distanceM',s.distance_m) order by s.set_number,s.id) as sets
    from page w join public.workout_sets s on s.user_id=owner_id and s.workout_id=w.id
    join public.exercises e on e.id=s.exercise_id group by s.workout_id,e.id
  ), items as (
    select p.id,p.finished_at,jsonb_build_object('date',(p.finished_at at time zone zone)::date,'exercises',coalesce(
      jsonb_agg(jsonb_build_object('exerciseId',g.exercise_key,'name',g.name,'loadBasis',g.load_basis,'sets',g.sets)
        order by g.name,g.id) filter(where g.id is not null),'[]'::jsonb)) as data
    from page p left join groups g on g.workout_id=p.id group by p.id,p.finished_at
  )
  select jsonb_build_object('items',coalesce((select jsonb_agg(i.data order by i.finished_at desc,i.id) from items i),'[]'::jsonb),
    'total',t.count,'nextOffset', page_offset+(select count(*) from items),
    'hasMore',page_offset+(select count(*) from items)<t.count) from total t
$$;

create function lifeos_private.social_records(owner_id uuid,observed_at timestamptz)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('exerciseId',exercise_key,'name',name,'loadBasis',basis,
    'trackingType',tracking,'maxWeightKg',weight,'maxReps',reps,'estimated1RM',one_rm)
    order by name,exercise_key),'[]'::jsonb)
  from (
    select coalesce(e.legacy_id,e.id::text) as exercise_key,e.name,e.load_basis as basis,e.tracking_type as tracking,
      max(s.weight_kg) filter(where e.tracking_type='weight_reps') as weight,max(s.reps) as reps,
      max(case when e.tracking_type='weight_reps' and s.reps between 1 and 12 then
        case when s.reps=1 then s.weight_kg else round(s.weight_kg*(1+s.reps::numeric/30),2) end end) as one_rm
    from public.workouts w
    join public.workout_sets s on s.user_id=owner_id and s.workout_id=w.id
    join public.exercises e on e.id=s.exercise_id
    where w.user_id=owner_id and w.status='completed' and w.finished_at<=observed_at
      and s.set_type='working' and s.technique_ok is true and s.reps>0
      and (e.tracking_type='reps' or (e.tracking_type='weight_reps' and s.weight_kg is not null))
    group by e.id
  ) by_exercise
$$;

-- A social read can project missing closed weeks without materializing them
-- or granting XP to the person whose profile is viewed.
create function lifeos_private.social_streak(owner_id uuid,zone text,observed_at timestamptz)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  current_week date := lifeos_private.rpg_week((observed_at at time zone zone)::date);
  week date;
  actual bigint;
  goal integer;
  series integer := 0;
  best integer := 0;
  last_date date;
begin
  select max(w.week_start),coalesce(max(w.streak_after),0) into last_date,best
  from public.streak_weeks w where w.user_id=owner_id and w.week_start<current_week;
  if last_date is not null then
    select streak_after into series from public.streak_weeks where user_id=owner_id and week_start=last_date;
    week := last_date+7;
  else
    select min(effective_from) into week from public.streak_goals where user_id=owner_id;
  end if;

  while week<=current_week loop
    select weekly_target into goal from public.streak_goals where user_id=owner_id and effective_from<=week
      order by effective_from desc limit 1;
    select count(*) into actual from public.workouts where user_id=owner_id and status='completed'
      and finished_at >= (week::timestamp at time zone zone)
      and finished_at < ((week+7)::timestamp at time zone zone) and finished_at<=observed_at;
    if actual>=goal then series := series+1;
    elsif week<current_week then series := 0; end if;
    best := greatest(best,series);
    week := week+7;
  end loop;
  return jsonb_build_object('currentStreak',series,'bestStreak',best);
end
$$;

create function lifeos_private.social_achievements(owner_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('module',module,'id',source,'name',name)
    order by module,source),'[]'::jsonb)
  from (
    select distinct l.source_module as module,l.source_id as source,coalesce(l.description,l.source_id) as name
    from public.xp_ledger l where l.user_id=owner_id and l.source_type='achievement'
  ) achievements
$$;

create function lifeos_private.social_friend_profile(owner_id uuid,target_public_id text,options jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  access record;
  balance jsonb;
  skills jsonb;
  rank jsonb;
  result jsonb;
  visibility jsonb;
  page_offset integer := coalesce((options->>'offset')::integer,0);
  page_size integer := coalesce((options->>'limit')::integer,20);
  weeks integer := coalesce((options->>'weeks')::integer,12);
  observed_at timestamptz := statement_timestamp();
begin
  if page_offset not between 0 and 1000000 or page_size not between 1 and 50 or weeks not between 1 and 52 then
    raise exception 'Invalid friend profile page' using errcode='22023';
  end if;
  select * into strict access from lifeos_private.social_friend(owner_id,target_public_id);
  visibility := access.flags-array['discoverable','allow_friend_requests'];
  result := jsonb_build_object('profile',access.profile,'visibility',visibility,'xp',null,'achievements',null,
    'streak',null,'activity',null,'history',null,'records',null,'skills',null,'attributes',null,'rank',null);
  if visibility->'show_xp'='true'::jsonb or visibility->'show_rank'='true'::jsonb then
    balance := lifeos_private.rpg_balance(access.friend_id);
  end if;
  if visibility->'show_xp'='true'::jsonb then
    result := result||jsonb_build_object('xp',jsonb_build_object('totalXP',balance->'totalXP','level',balance->'level',
      'currentXP',balance->'currentXP','requiredXP',balance->'requiredXP'));
  end if;
  if visibility->'show_achievements'='true'::jsonb then
    result := result||jsonb_build_object('achievements',lifeos_private.social_achievements(access.friend_id));
  end if;
  if visibility->'show_streak'='true'::jsonb then
    result := result||jsonb_build_object('streak',lifeos_private.social_streak(access.friend_id,access.zone,observed_at));
  end if;
  if visibility->'show_activity'='true'::jsonb then
    result := result||jsonb_build_object('activity',lifeos_private.social_activity(access.friend_id,access.zone,weeks,observed_at));
  end if;
  if visibility->'show_workout_history'='true'::jsonb then
    result := result||jsonb_build_object('history',lifeos_private.social_history(access.friend_id,access.zone,page_offset,page_size,observed_at));
  end if;
  if visibility->'show_records'='true'::jsonb then
    result := result||jsonb_build_object('records',lifeos_private.social_records(access.friend_id,observed_at));
  end if;
  if visibility->'show_skills'='true'::jsonb then
    skills := lifeos_private.rpg_skills(access.friend_id);
    result := result||jsonb_build_object(
      'skills',(select coalesce(jsonb_agg(jsonb_build_object('name',s->'name','level',s->'level',
        'currentXP',s->'currentXP','requiredXP',s->'requiredXP') order by position),'[]'::jsonb)
        from jsonb_array_elements(skills) with ordinality as x(s,position) where s->'is_active'='true'::jsonb),
      'attributes',(select coalesce(jsonb_agg(jsonb_build_object('key',a->'key','name',a->'name','value',a->'value')
        order by position),'[]'::jsonb)
        from jsonb_array_elements(lifeos_private.rpg_attributes(skills)) with ordinality as x(a,position)));
  end if;
  if visibility->'show_rank'='true'::jsonb then
    rank := lifeos_private.rpg_rank((balance->>'totalXP')::bigint,(balance->>'level')::bigint)->'currentRank';
    if rank is not null then
      result := result||jsonb_build_object('rank',jsonb_build_object('id',rank->'id','name',rank->'name'));
    end if;
  end if;
  return result;
end
$$;

create function lifeos_private.social_compare_pair(mine numeric,friend numeric)
returns jsonb language sql immutable strict set search_path = '' as $$
  select jsonb_build_object('mine',mine,'friend',friend,
    'leader',case when mine=friend then 'tie' when mine>friend then 'mine' else 'friend' end)
$$;

create function lifeos_private.social_comparison(owner_id uuid,target_public_id text,days integer)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  access record;
  mine jsonb;
  other jsonb;
  metrics jsonb := '{}'::jsonb;
  result jsonb;
  records jsonb;
  owner_zone text;
  today date;
  from_day date;
  mine_count bigint;
  other_count bigint;
  observed_at timestamptz := statement_timestamp();
begin
  if days is null or days not in (7,30,90,365) then
    raise exception 'Invalid comparison period' using errcode='22023';
  end if;
  select * into strict access from lifeos_private.social_friend(owner_id,target_public_id);
  result := jsonb_build_object('profile',access.profile,'days',days);
  if access.flags->'show_xp'='true'::jsonb then
    mine := lifeos_private.rpg_balance(owner_id);
    other := lifeos_private.rpg_balance(access.friend_id);
    metrics := metrics||jsonb_build_object('level',lifeos_private.social_compare_pair((mine->>'level')::numeric,(other->>'level')::numeric),
      'xp',lifeos_private.social_compare_pair((mine->>'totalXP')::numeric,(other->>'totalXP')::numeric));
  end if;
  if access.flags->'show_achievements'='true'::jsonb then
    metrics := metrics||jsonb_build_object('achievements',lifeos_private.social_compare_pair(
      jsonb_array_length(lifeos_private.social_achievements(owner_id)),
      jsonb_array_length(lifeos_private.social_achievements(access.friend_id))));
  end if;
  if access.flags->'show_activity'='true'::jsonb or access.flags->'show_streak'='true'::jsonb then
    select timezone into owner_zone from public.users where id=owner_id;
  end if;
  if access.flags->'show_activity'='true'::jsonb then
    today := (observed_at at time zone owner_zone)::date;
    from_day := today+1-days;
    select count(*) filter(where user_id=owner_id),count(*) filter(where user_id=access.friend_id)
    into mine_count,other_count from public.workouts
    where user_id in (owner_id,access.friend_id) and status='completed'
      and finished_at >= (from_day::timestamp at time zone owner_zone) and finished_at<=observed_at;
    metrics := metrics||jsonb_build_object('workouts',lifeos_private.social_compare_pair(mine_count,other_count));
    result := result||jsonb_build_object('from',from_day,'to',today);
  end if;
  if access.flags->'show_streak'='true'::jsonb then
    mine := lifeos_private.social_streak(owner_id,owner_zone,observed_at);
    other := lifeos_private.social_streak(access.friend_id,access.zone,observed_at);
    metrics := metrics||jsonb_build_object(
      'currentStreak',lifeos_private.social_compare_pair((mine->>'currentStreak')::numeric,(other->>'currentStreak')::numeric),
      'bestStreak',lifeos_private.social_compare_pair((mine->>'bestStreak')::numeric,(other->>'bestStreak')::numeric));
  end if;
  if access.flags->'show_records'='true'::jsonb then
    select coalesce(jsonb_agg(jsonb_build_object('exerciseId',b->'exerciseId','name',b->'name','loadBasis',b->'loadBasis',
      'weight',lifeos_private.social_compare_pair((a->>'maxWeightKg')::numeric,(b->>'maxWeightKg')::numeric),
      'reps',lifeos_private.social_compare_pair((a->>'maxReps')::numeric,(b->>'maxReps')::numeric),
      'estimated1RM',lifeos_private.social_compare_pair((a->>'estimated1RM')::numeric,(b->>'estimated1RM')::numeric))
      order by b->>'name',b->>'exerciseId'),'[]'::jsonb) into records
    from jsonb_array_elements(lifeos_private.social_records(owner_id,observed_at)) a
    join jsonb_array_elements(lifeos_private.social_records(access.friend_id,observed_at)) b
      on a->'exerciseId'=b->'exerciseId' and a->'loadBasis'=b->'loadBasis' and a->'trackingType'=b->'trackingType';
  end if;
  return result||jsonb_build_object('metrics',metrics,'records',records);
end
$$;

create function public.lifeos_social(p_token_hash text,p_action text,p_data jsonb,p_request_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  owner_id uuid;
  target uuid;
  expiry timestamptz;
  saved lifeos_private.social_requests;
  result jsonb;
  paired boolean := p_action in ('sendFriendRequest','acceptFriendRequest','declineFriendRequest','cancelFriendRequest',
    'removeFriend','blockSocialUser','unblockSocialUser');
  writing boolean := paired or p_action in ('updateSocialPrivacy','markSocialNotificationRead','markAllSocialNotificationsRead');
begin
  if p_action is null or p_data is null or jsonb_typeof(p_data)<>'object'
    or (writing and p_request_id is null) or (not writing and p_request_id is not null) then
    return jsonb_build_object('status',400,'error','invalid_request');
  end if;

  if writing or p_action='getSocialProfile' then
    select s.user_id,s.expires_at into owner_id,expiry from lifeos_private.telegram_sessions s
    where s.token_hash=p_token_hash and s.revoked_at is null and s.expires_at>clock_timestamp() for share;
    if owner_id is null then return jsonb_build_object('status',401,'error','invalid_session'); end if;
    if paired then
      select p.user_id into strict target from public.social_profiles p
      where p.public_id=p_data->>'publicId' and p.user_id<>owner_id;
    end if;
    -- Lock both participants in a consistent order, including when a pair
    -- has no friendship row yet. Privacy updates use the same owner lock.
    perform 1 from public.users u where u.id in (owner_id,target) order by u.id for no key update;
    if expiry<=clock_timestamp() then return jsonb_build_object('status',401,'error','invalid_session'); end if;

    if p_action='getSocialProfile' then
      result := lifeos_private.social_own_profile(owner_id);
    else
      select * into saved from lifeos_private.social_requests where user_id=owner_id and request_id=p_request_id;
      if found then
        if saved.action<>p_action or saved.payload<>p_data then
          return jsonb_build_object('status',409,'error','request_id_reused');
        end if;
        if paired and p_action not in ('blockSocialUser','unblockSocialUser') and lifeos_private.social_blocked(owner_id,target)
          then raise no_data_found; end if;
        return jsonb_build_object('status',200,'data',saved.result);
      end if;
      if paired then
        perform lifeos_private.social_own_profile(owner_id);
        result := lifeos_private.social_change(owner_id,target,p_action);
      elsif p_action='updateSocialPrivacy' then
        result := lifeos_private.social_update_flags(owner_id,p_data->'privacy');
      elsif p_action='markAllSocialNotificationsRead' then
        result := lifeos_private.social_mark_read(owner_id,null);
      else
        if p_data->>'id' is null then raise exception 'Notification ID required' using errcode='22023'; end if;
        result := lifeos_private.social_mark_read(owner_id,(p_data->>'id')::uuid);
      end if;
      insert into lifeos_private.social_requests(user_id,request_id,action,payload,result)
      values (owner_id,p_request_id,p_action,p_data,result);
    end if;
  else
    select s.user_id into owner_id from public.lifeos_telegram_session(p_token_hash) s;
    if owner_id is null then return jsonb_build_object('status',401,'error','invalid_session'); end if;
    if p_action='getFriendSocialProfile' then
      result := lifeos_private.social_friend_profile(owner_id,p_data->>'publicId',p_data);
    elsif p_action='getFriendComparison' then
      result := lifeos_private.social_comparison(owner_id,p_data->>'publicId',coalesce((p_data->>'days')::integer,30));
    else
      result := lifeos_private.social_read(owner_id,p_action,p_data);
    end if;
  end if;
  return jsonb_build_object('status',200,'data',result);
exception
  when no_data_found then return jsonb_build_object('status',404,'error','social_resource_not_found');
  when invalid_parameter_value or invalid_text_representation or numeric_value_out_of_range then
    return jsonb_build_object('status',400,'error','invalid_social_data');
  when raise_exception or unique_violation then
    return jsonb_build_object('status',409,'error','social_state_conflict');
end
$$;

revoke all on function lifeos_private.social_friend(uuid,text),lifeos_private.social_activity(uuid,text,integer,timestamptz),
  lifeos_private.social_history(uuid,text,integer,integer,timestamptz),lifeos_private.social_records(uuid,timestamptz),
  lifeos_private.social_streak(uuid,text,timestamptz),lifeos_private.social_achievements(uuid),
  lifeos_private.social_friend_profile(uuid,text,jsonb),lifeos_private.social_compare_pair(numeric,numeric),
  lifeos_private.social_comparison(uuid,text,integer),public.lifeos_social(text,text,jsonb,uuid) from public,anon,authenticated;
grant execute on function lifeos_private.social_friend(uuid,text),lifeos_private.social_activity(uuid,text,integer,timestamptz),
  lifeos_private.social_history(uuid,text,integer,integer,timestamptz),lifeos_private.social_records(uuid,timestamptz),
  lifeos_private.social_streak(uuid,text,timestamptz),lifeos_private.social_achievements(uuid),
  lifeos_private.social_friend_profile(uuid,text,jsonb),lifeos_private.social_compare_pair(numeric,numeric),
  lifeos_private.social_comparison(uuid,text,integer),public.lifeos_social(text,text,jsonb,uuid) to service_role;

commit;
