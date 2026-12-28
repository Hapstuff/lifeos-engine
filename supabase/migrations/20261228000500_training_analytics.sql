begin;

create index workouts_analytics_started_idx on public.workouts (user_id, started_at desc, id)
  where status = 'completed';
create index workout_sets_history_exercise_idx on public.workout_sets (user_id, exercise_id, workout_id)
  where set_type = 'working';
create index workout_sets_previous_plan_idx on public.workout_sets (user_id, plan_exercise_id, workout_id)
  where set_type = 'working';

create function lifeos_private.training_volume(tracking_type text, load_basis text, weight numeric, reps integer)
returns numeric language sql immutable set search_path = '' as $$
  select case when tracking_type = 'weight_reps'
    then coalesce(weight, 0) * coalesce(reps, 0) * case when load_basis = 'per_hand' then 2 else 1 end
    else 0 end
$$;

create function lifeos_private.training_one_rm(tracking_type text, weight numeric, reps integer)
returns numeric language sql immutable set search_path = '' as $$
  select case when tracking_type = 'weight_reps' and weight > 0 and reps between 1 and 12 then
    case when reps = 1 then weight else round(weight * (1 + reps::numeric / 30), 1) end
  end
$$;

create function lifeos_private.training_working_sets(owner_id uuid, days integer)
returns table (
  workout_id uuid, finished_at timestamptz, exercise_id uuid, exercise_name text, tracking_type text, load_basis text,
  muscle_group text, set_id uuid, weight_kg numeric, reps integer, actual_rest_sec numeric,
  duration_sec numeric, distance_m numeric, set_finished_at timestamptz
)
language sql stable set search_path = '' as $$
  select w.id, w.finished_at, e.id, e.name, e.tracking_type, e.load_basis,
    case when e.muscle_group = 'Задняя поверхность бедра' then 'Ноги' else coalesce(nullif(e.muscle_group, ''), 'Другое') end,
    s.id, s.weight_kg, s.reps, s.actual_rest_sec, s.duration_sec, s.distance_m, s.set_finished_at
  from public.workouts w
  join public.workout_sets s on s.user_id = owner_id and s.workout_id = w.id and s.set_type = 'working'
  join public.exercises e on e.id = s.exercise_id
  where w.user_id = owner_id and w.status = 'completed'
    and (days = 0 or w.started_at >= statement_timestamp() - days * interval '24 hours')
$$;

create function lifeos_private.training_stats(owner_id uuid, days integer)
returns jsonb language sql stable set search_path = '' as $$
  with workouts as (
    select count(*) as count, coalesce(sum(extract(epoch from finished_at - started_at)) / 60, 0) as minutes
    from public.workouts where user_id = owner_id and status = 'completed'
      and (days = 0 or started_at >= statement_timestamp() - days * interval '24 hours')
  ), sets as (
    select count(*) as count, coalesce(sum(reps), 0) as reps,
      coalesce(sum(lifeos_private.training_volume(tracking_type, load_basis, weight_kg, reps)), 0) as volume,
      round(avg(actual_rest_sec)) as rest,
      coalesce(sum(duration_sec), 0) as elapsed, coalesce(sum(distance_m), 0) as distance
    from lifeos_private.training_working_sets(owner_id, days)
  )
  select jsonb_build_object('periodDays', days, 'workouts', w.count, 'workingSets', s.count,
    'totalReps', s.reps, 'volumeKg', round(s.volume, 2), 'durationMin', round(w.minutes),
    'averageWorkoutMin', coalesce(round(w.minutes / nullif(w.count, 0)), 0), 'averageRestSec', s.rest,
    'trackedDurationSec', s.elapsed, 'distanceM', s.distance)
  from workouts w cross join sets s
$$;

create function lifeos_private.training_groups(owner_id uuid, days integer)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('muscleGroup', muscle_group, 'sets', sets,
    'reps', reps, 'volumeKg', volume) order by sets desc, muscle_group), '[]'::jsonb)
  from (
    select muscle_group, count(*) as sets, coalesce(sum(reps), 0) as reps,
      round(sum(lifeos_private.training_volume(tracking_type, load_basis, weight_kg, reps)), 2) as volume
    from lifeos_private.training_working_sets(owner_id, days) group by muscle_group
  ) by_group
$$;

create function lifeos_private.training_records(owner_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  with working as materialized (
    select * from lifeos_private.training_working_sets(owner_id, 0)
  ), records as (
    select exercise_id, max(exercise_name) as name, max(load_basis) as basis,
      coalesce(max(reps), 0) as max_reps, max(duration_sec) as duration, max(distance_m) as distance,
      max(lifeos_private.training_one_rm(tracking_type, weight_kg, reps)) as one_rm
    from working group by exercise_id
  ), strongest as (
    select distinct on (exercise_id) exercise_id, weight_kg, reps, set_finished_at
    from working where tracking_type = 'weight_reps'
    order by exercise_id, weight_kg desc nulls last, reps desc nulls last, set_finished_at desc nulls last, set_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('exerciseId', r.exercise_id, 'exerciseName', r.name,
    'loadBasis', r.basis, 'maxWeight', s.weight_kg, 'repsAtMaxWeight', coalesce(s.reps, 0),
    'maxReps', r.max_reps, 'estimated1RM', r.one_rm, 'recordDate', s.set_finished_at,
    'maxDurationSec', r.duration, 'maxDistanceM', r.distance)
    order by r.name, r.exercise_id), '[]'::jsonb)
  from records r left join strongest s on s.exercise_id = r.exercise_id
$$;

create function lifeos_private.training_new_records(owner_id uuid, workout uuid)
returns jsonb language sql stable set search_path = '' as $$
  with current_workout as (
    select id, finished_at from public.workouts where user_id = owner_id and id = workout and status = 'completed'
  ), current_values as (
    select e.id, e.name, e.tracking_type, max(case when e.tracking_type = 'weight_reps'
      then s.weight_kg else s.reps end) as value
    from public.workout_sets s join public.exercises e on e.id = s.exercise_id
    where s.user_id = owner_id and s.workout_id = workout and s.set_type = 'working' and s.technique_ok
      and e.tracking_type in ('weight_reps', 'reps')
    group by e.id
  ), earlier_values as (
    select c.id, max(case when c.tracking_type = 'weight_reps' then s.weight_kg else s.reps end) as value
    from current_workout selected cross join current_values c
    join public.workout_sets s on s.user_id = owner_id and s.exercise_id = c.id and s.set_type = 'working' and s.technique_ok
    join public.workouts w on w.user_id = owner_id and w.id = s.workout_id and w.status = 'completed'
    where (w.finished_at, w.id) < (selected.finished_at, selected.id)
    group by c.id
  )
  select coalesce(jsonb_agg(jsonb_build_object('name', c.name, 'type',
    case when c.tracking_type = 'weight_reps' then 'weight' else 'reps' end,
    'previous', e.value, 'value', c.value) order by c.name, c.id), '[]'::jsonb)
  from current_values c join earlier_values e on e.id = c.id where c.value > e.value
$$;

create function lifeos_private.training_workout_summary(owner_id uuid, workout uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'workoutId', w.id, 'name', coalesce(d.name, 'Тренировка'), 'programName', coalesce(p.name, ''),
    'startedAt', w.started_at, 'finishedAt', w.finished_at, 'durationMin', round(extract(epoch from w.finished_at - w.started_at) / 60),
    'status', w.status, 'notes', w.notes, 'totalSets', counts.total_sets, 'workingSets', counts.work_sets,
    'exerciseCount', counts.exercise_count, 'totalReps', counts.reps, 'volumeKg', counts.volume,
    'averageRestSec', counts.average_rest, 'totalRestSec', counts.total_rest)
  from public.workouts w
  left join public.program_days d on d.user_id = owner_id and d.id = w.day_id
  left join public.programs p on p.user_id = owner_id and p.id = d.program_id
  cross join lateral (
    select count(*) as total_sets, count(*) filter (where s.set_type = 'working') as work_sets,
      count(distinct coalesce(s.plan_exercise_id, s.exercise_id)) as exercise_count,
      coalesce(sum(s.reps) filter (where s.set_type = 'working'), 0) as reps,
      round(coalesce(sum(lifeos_private.training_volume(e.tracking_type, e.load_basis, s.weight_kg, s.reps))
        filter (where s.set_type = 'working'), 0), 2) as volume,
      round(avg(s.actual_rest_sec)) as average_rest, coalesce(sum(s.actual_rest_sec), 0) as total_rest
    from public.workout_sets s join public.exercises e on e.id = s.exercise_id
    where s.user_id = owner_id and s.workout_id = w.id
  ) counts
  where w.user_id = owner_id and w.id = workout and w.status = 'completed'
$$;

create function lifeos_private.training_history(owner_id uuid, days integer, page_offset integer, page_size integer)
returns jsonb language sql stable set search_path = '' as $$
  with matched as materialized (
    select w.id, w.finished_at, round(extract(epoch from w.finished_at - w.started_at) / 60) as minutes
    from public.workouts w
    where w.user_id = owner_id and w.status = 'completed'
      and (days = 0 or w.finished_at >= statement_timestamp() - days * interval '24 hours')
  ), page as (
    select id, finished_at from matched order by finished_at desc, id offset page_offset limit page_size
  ), sets as (
    select s.workout_id, count(*) as count, coalesce(sum(s.reps), 0) as reps,
      round(sum(lifeos_private.training_volume(e.tracking_type, e.load_basis, s.weight_kg, s.reps)), 2) as volume
    from matched w join public.workout_sets s on s.user_id = owner_id and s.workout_id = w.id and s.set_type = 'working'
    join public.exercises e on e.id = s.exercise_id group by s.workout_id
  ), totals as (
    select count(*) as total, coalesce(sum(s.count), 0) as sets, coalesce(sum(s.reps), 0) as reps,
      coalesce(sum(s.volume), 0) as volume, coalesce(sum(w.minutes), 0) as minutes
    from matched w left join sets s on s.workout_id = w.id
  )
  select jsonb_build_object('items', coalesce((select jsonb_agg(
      lifeos_private.training_workout_summary(owner_id, id) order by finished_at desc, id) from page), '[]'::jsonb),
    'offset', page_offset, 'limit', page_size, 'hasMore', page_offset::bigint + page_size < total,
    'days', days, 'total', total, 'nextOffset', page_offset + page_size,
    'totals', jsonb_build_object('workouts', total, 'workingSets', sets, 'totalReps', reps,
      'volumeKg', volume, 'durationMin', minutes))
  from totals
$$;

create function lifeos_private.training_history_exercises(owner_id uuid, workout uuid)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('exerciseId', exercise_id, 'name', name,
    'loadBasis', load_basis, 'volumeKg', volume, 'sets', sets) order by first_set, group_id), '[]'::jsonb)
  from (
    select coalesce(s.plan_exercise_id, s.exercise_id) as group_id, e.id as exercise_id, e.name, e.load_basis,
      min(s.set_finished_at) as first_set, round(coalesce(sum(
        lifeos_private.training_volume(e.tracking_type, e.load_basis, s.weight_kg, s.reps))
        filter (where s.set_type = 'working'), 0), 2) as volume,
      jsonb_agg(jsonb_build_object('setId', s.id, 'number', s.set_number, 'type', s.set_type,
        'weight', coalesce(s.weight_kg, 0), 'reps', coalesce(s.reps, 0), 'rir', s.rir,
        'techniqueOk', s.technique_ok is true, 'plannedRestSec', s.planned_rest_sec,
        'actualRestSec', s.actual_rest_sec, 'finishedAt', s.set_finished_at, 'notes', coalesce(s.notes, ''),
        'durationSec', s.duration_sec, 'distanceM', s.distance_m) order by s.set_number, s.id) as sets
    from public.workout_sets s join public.exercises e on e.id = s.exercise_id
    where s.user_id = owner_id and s.workout_id = workout group by group_id, e.id
  ) by_exercise
$$;

create function lifeos_private.training_exercise_progress(owner_id uuid, exercise uuid, days integer)
returns jsonb language sql stable set search_path = '' as $$
  with points as (
    select w.workout_id, session.started_at as started_at, coalesce(max(w.weight_kg), 0) as weight,
      coalesce(max(w.reps), 0) as max_reps, coalesce(sum(w.reps), 0) as reps,
      count(*) as sets, sum(w.duration_sec) as duration, sum(w.distance_m) as distance,
      max(lifeos_private.training_one_rm(w.tracking_type, w.weight_kg, w.reps)) as one_rm,
      round(sum(lifeos_private.training_volume(w.tracking_type, w.load_basis, w.weight_kg, w.reps)), 2) as volume
    from lifeos_private.training_working_sets(owner_id, days) w
    join public.workouts session on session.user_id = owner_id and session.id = w.workout_id
    where w.exercise_id = exercise group by w.workout_id, session.started_at
  ), bounds as (
    select (select weight from points order by started_at, workout_id limit 1) as first_weight,
      (select weight from points order by started_at desc, workout_id desc limit 1) as last_weight
  )
  select jsonb_build_object('exerciseId', e.id, 'exerciseName', e.name, 'loadBasis', e.load_basis,
    'workouts', (select count(*) from points), 'firstWeight', b.first_weight, 'currentWeight', b.last_weight,
    'message', case when count(p.workout_id) < 2 then 'Недостаточно данных' end,
    'changeKg', case when count(p.workout_id) >= 2 then round(b.last_weight - b.first_weight, 2) end,
    'changePercent', case when count(p.workout_id) >= 2 then round((b.last_weight - b.first_weight) * 100 / nullif(b.first_weight, 0), 2) end,
    'history', coalesce(jsonb_agg(jsonb_build_object('workoutId', p.workout_id, 'date', p.started_at,
      'maxWeight', p.weight, 'maxReps', p.max_reps, 'totalReps', p.reps, 'sets', p.sets, 'estimated1RM', p.one_rm, 'volumeKg', p.volume,
      'durationSec', p.duration, 'distanceM', p.distance) order by p.started_at, p.workout_id)
      filter (where p.workout_id is not null), '[]'::jsonb))
  from public.exercises e cross join bounds b left join points p on true
  where e.id = exercise group by e.id, b.first_weight, b.last_weight
$$;

create function lifeos_private.training_previous(owner_id uuid, plan uuid)
returns jsonb language sql stable set search_path = '' as $$
  with selected as (
    select p.id, p.exercise_id, program.status = 'free' as free
    from public.program_exercises p
    join public.program_days d on d.user_id = owner_id and d.id = p.day_id
    join public.programs program on program.user_id = owner_id and program.id = d.program_id
    where p.user_id = owner_id and p.id = plan
  ), found as (
    select w.id, w.finished_at from public.workouts w
    where w.user_id = owner_id and w.status = 'completed'
      and exists (select 1 from public.workout_sets s cross join selected p
        where s.user_id = owner_id and s.workout_id = w.id and s.set_type = 'working'
          and case when p.free then s.exercise_id = p.exercise_id else s.plan_exercise_id = p.id end)
    order by w.finished_at desc, w.id limit 1
  )
  select jsonb_build_object('workoutId', w.id, 'date', w.finished_at, 'sets',
    jsonb_agg(jsonb_build_object('weight', s.weight_kg, 'reps', s.reps, 'rir', s.rir, 'techniqueOk', s.technique_ok,
      'durationSec', s.duration_sec, 'distanceM', s.distance_m) order by s.set_number, s.id))
  from found w cross join selected p join public.workout_sets s
    on s.user_id = owner_id and s.set_type = 'working'
      and case when p.free then s.exercise_id = p.exercise_id else s.plan_exercise_id = p.id end
  where s.workout_id = w.id group by w.id, w.finished_at
$$;

create function lifeos_private.training_read(owner_id uuid, action text, data jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  result jsonb;
  workout uuid;
  days integer := coalesce((data->>'days')::integer,
    case when action = 'getTrainingHistory' or action = 'getWorkoutHistory' then 0
      when action = 'getExerciseProgress' or action = 'getExerciseHistory' then 90 else 7 end);
  page_offset integer := coalesce((data->>'offset')::integer, 0);
  page_size integer := coalesce((data->>'limit')::integer, case when action = 'getExercises' then 100 else 20 end);
begin
  if days not between 0 and 3650 or page_offset not between 0 and 1000000
    or page_size not between 1 and (case when action = 'getExercises' then 200 else 50 end)
    or char_length(coalesce(data->>'query', '')) > 100 then
    raise exception 'Invalid training read parameters' using errcode = '22023';
  end if;

  case action
    when 'getExercises' then
      select coalesce(jsonb_agg((to_jsonb(e) - 'id') ||
        jsonb_build_object('exercise_id', e.id, 'image_id', e.legacy_id) order by e.name, e.id), '[]'::jsonb)
      into result from (
        select * from public.exercises
        where strpos(lower(name || ' ' || muscle_group || ' ' || equipment), lower(coalesce(data->>'query',''))) > 0
        order by name, id offset page_offset limit page_size
      ) e;
    when 'getPrograms' then
      select coalesce(jsonb_agg(jsonb_build_object('program_id', id, 'name', name, 'status', status) order by name, id), '[]'::jsonb)
      into result from public.programs where user_id = owner_id and status = 'active';
    when 'getProgram' then
      select jsonb_build_object('program', jsonb_build_object('program_id', p.id, 'name', p.name, 'status', p.status),
        'days', coalesce((select jsonb_agg(
          jsonb_build_object('day_id', d.id, 'program_id', d.program_id, 'day_order', d.day_order, 'name', d.name,
            'exercises', lifeos_private.training_day_exercises(owner_id, d.id)) order by d.day_order, d.id)
          from public.program_days d where d.user_id = owner_id and d.program_id = p.id and d.archived_at is null), '[]'::jsonb))
      into strict result from public.programs p where p.user_id = owner_id and p.id = (data->>'programId')::uuid and p.status = 'active';
    when 'getActiveWorkout' then
      select (to_jsonb(w) - array['id','legacy_id','user_id']) || jsonb_build_object('workout_id', w.id)
      into result from public.workouts w where w.user_id = owner_id and w.status = 'active';
    when 'getWorkoutState' then
      result := lifeos_private.training_state(owner_id, (data->>'workoutId')::uuid);
      if result is null then raise no_data_found; end if;
    when 'getRestTimer' then
      result := lifeos_private.training_timer(owner_id, (data->>'setId')::uuid);
      if result is null then raise no_data_found; end if;
    when 'getActiveRestTimer' then
      select case when s.rest_ended_at is null then lifeos_private.training_timer(owner_id, s.id) end
      into result from public.workout_sets s
      join public.workouts w on w.user_id = owner_id and w.id = s.workout_id and w.status = 'active'
      where s.user_id = owner_id
      order by s.set_finished_at desc nulls last, s.id limit 1;
    when 'getPreviousResults' then
      result := lifeos_private.training_previous(owner_id, (data->>'planExerciseId')::uuid);
    when 'getTrainingHistory', 'getWorkoutHistory' then
      result := lifeos_private.training_history(owner_id, days, page_offset, page_size);
    when 'getTrainingHistoryDetails' then
      workout := (data->>'workoutId')::uuid;
      result := lifeos_private.training_workout_summary(owner_id, workout);
      if result is null then raise no_data_found; end if;
      result := result || jsonb_build_object('exercises', lifeos_private.training_history_exercises(owner_id, workout));
    when 'getTrainingStats' then
      result := lifeos_private.training_stats(owner_id, days);
    when 'getMuscleGroupStats' then
      result := lifeos_private.training_groups(owner_id, days);
    when 'getPersonalRecords' then
      result := lifeos_private.training_records(owner_id);
    when 'getWeeklyReport' then
      result := jsonb_build_object('generatedAt', statement_timestamp(), 'stats', lifeos_private.training_stats(owner_id, 7),
        'muscleGroups', lifeos_private.training_groups(owner_id, 7), 'personalRecords', lifeos_private.training_records(owner_id));
    when 'getExerciseProgress', 'getExerciseHistory' then
      result := lifeos_private.training_exercise_progress(owner_id, (data->>'exerciseId')::uuid, days);
      if result is null then raise no_data_found; end if;
    when 'getBodyMetrics' then
      select coalesce(jsonb_agg(to_jsonb(m) - array['user_id','legacy_id'] order by m.measured_at desc, m.id), '[]'::jsonb)
      into result from (
        select * from public.body_metrics where user_id = owner_id
        order by measured_at desc, id offset page_offset limit page_size
      ) m;
    else raise exception 'Unknown training read' using errcode = '22023';
  end case;
  return result;
end
$$;

create function public.lifeos_training(p_token_hash text, p_action text, p_data jsonb, p_request_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  owner_id uuid;
  session_expiry timestamptz;
  saved lifeos_private.training_requests;
  result jsonb;
  writing boolean := p_action in (
    'createProgram','renameProgram','archiveProgram','createProgramDay','renameProgramDay','deleteProgramDay',
    'addExerciseToDay','editProgramExercise','deleteProgramExercise','moveProgramExercise','startWorkout','startFreeWorkout',
    'addFreeExercise','removeFreeExercise','cancelFreeWorkout','logSet','finishWorkout','applyProgression','adjustRestTimer','finishRestTimer'
  );
begin
  if p_action is null or p_data is null or jsonb_typeof(p_data) <> 'object'
    or (writing and p_request_id is null) or (not writing and p_request_id is not null) then
    return jsonb_build_object('status', 400, 'error', 'invalid_request');
  end if;

  if writing then
    select s.user_id, s.expires_at into owner_id, session_expiry from lifeos_private.telegram_sessions s
    where s.token_hash = p_token_hash and s.revoked_at is null and s.expires_at > clock_timestamp() for share;
    if owner_id is null then return jsonb_build_object('status', 401, 'error', 'invalid_session'); end if;
    perform 1 from public.users u where u.id = owner_id for no key update;
    if session_expiry <= clock_timestamp() then return jsonb_build_object('status', 401, 'error', 'invalid_session'); end if;

    select r.* into saved from lifeos_private.training_requests r
    where r.user_id = owner_id and r.request_id = p_request_id;
    if found then
      if saved.action <> p_action or saved.payload <> p_data then
        return jsonb_build_object('status', 409, 'error', 'request_id_reused');
      end if;
      return jsonb_build_object('status', 200, 'data', saved.result);
    end if;
    result := lifeos_private.training_write(owner_id, p_action, p_data);
    if p_action = 'finishWorkout' then
      result := result || jsonb_build_object('summary', lifeos_private.training_workout_summary(owner_id, (p_data->>'workoutId')::uuid)
        || jsonb_build_object('records', lifeos_private.training_new_records(owner_id, (p_data->>'workoutId')::uuid)));
    end if;
    insert into lifeos_private.training_requests(user_id, request_id, action, payload, result)
      values (owner_id, p_request_id, p_action, p_data, coalesce(result, 'null'::jsonb));
  else
    select s.user_id into owner_id from public.lifeos_telegram_session(p_token_hash) s;
    if owner_id is null then return jsonb_build_object('status', 401, 'error', 'invalid_session'); end if;
    result := lifeos_private.training_read(owner_id, p_action, p_data);
  end if;
  return jsonb_build_object('status', 200, 'data', result);
exception
  when no_data_found then return jsonb_build_object('status', 404, 'error', 'training_resource_not_found');
  when invalid_parameter_value or invalid_text_representation or numeric_value_out_of_range or check_violation then
    return jsonb_build_object('status', 400, 'error', 'invalid_training_data');
  when raise_exception or unique_violation then
    return jsonb_build_object('status', 409, 'error', 'training_state_conflict');
end
$$;

revoke all on function lifeos_private.training_volume(text, text, numeric, integer),
  lifeos_private.training_one_rm(text, numeric, integer), lifeos_private.training_working_sets(uuid, integer),
  lifeos_private.training_stats(uuid, integer), lifeos_private.training_groups(uuid, integer),
  lifeos_private.training_records(uuid), lifeos_private.training_new_records(uuid, uuid), lifeos_private.training_workout_summary(uuid, uuid),
  lifeos_private.training_history(uuid, integer, integer, integer), lifeos_private.training_history_exercises(uuid, uuid),
  lifeos_private.training_exercise_progress(uuid, uuid, integer),
  lifeos_private.training_previous(uuid, uuid), lifeos_private.training_read(uuid, text, jsonb),
  public.lifeos_training(text, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function lifeos_private.training_volume(text, text, numeric, integer),
  lifeos_private.training_one_rm(text, numeric, integer), lifeos_private.training_working_sets(uuid, integer),
  lifeos_private.training_stats(uuid, integer), lifeos_private.training_groups(uuid, integer),
  lifeos_private.training_records(uuid), lifeos_private.training_new_records(uuid, uuid), lifeos_private.training_workout_summary(uuid, uuid),
  lifeos_private.training_history(uuid, integer, integer, integer), lifeos_private.training_history_exercises(uuid, uuid),
  lifeos_private.training_exercise_progress(uuid, uuid, integer),
  lifeos_private.training_previous(uuid, uuid), lifeos_private.training_read(uuid, text, jsonb),
  public.lifeos_training(text, text, jsonb, uuid) to service_role;

commit;
