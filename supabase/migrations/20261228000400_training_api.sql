begin;

create table lifeos_private.training_requests (
  user_id uuid not null references public.users(id),
  request_id uuid not null,
  action text not null,
  payload jsonb not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id, request_id)
);

create table lifeos_private.training_completions (
  user_id uuid not null,
  workout_id uuid not null,
  result jsonb not null,
  primary key (user_id, workout_id),
  foreign key (user_id, workout_id) references public.workouts(user_id, id)
);

alter table lifeos_private.training_requests enable row level security;
alter table lifeos_private.training_completions enable row level security;
revoke all on lifeos_private.training_requests, lifeos_private.training_completions from public, anon, authenticated;
grant select, insert on lifeos_private.training_requests, lifeos_private.training_completions to service_role;

create function lifeos_private.training_sets(owner_id uuid, workout uuid)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(
    (to_jsonb(s) - array['id','user_id','legacy_id','day_id']) || jsonb_build_object('set_id', s.id)
    order by s.set_finished_at nulls first, s.set_number, s.id), '[]'::jsonb)
  from public.workout_sets s where s.user_id = owner_id and s.workout_id = workout
$$;

create function lifeos_private.training_day_exercises(owner_id uuid, day uuid)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(
    (to_jsonb(p) - array['id','user_id','archived_at','legacy_id'])
    || jsonb_build_object('plan_exercise_id', p.id, 'name', e.name, 'muscle_group', e.muscle_group,
      'equipment', e.equipment, 'tracking_type', e.tracking_type, 'load_basis', e.load_basis,
      'image_id', e.legacy_id, 'weight_step_kg', coalesce(r.weight_step_kg, 2.5))
    order by p.exercise_order, p.id), '[]'::jsonb)
  from public.program_exercises p
  join public.exercises e on e.id = p.exercise_id
  left join public.progression_rules r on r.id = p.rule_id
  where p.user_id = owner_id and p.day_id = day and p.archived_at is null
$$;

create function lifeos_private.training_state(owner_id uuid, workout uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'workout', (to_jsonb(w) - array['id','user_id','legacy_id']) || jsonb_build_object('workout_id', w.id),
    'mode', case when d.id is null or p.status = 'free' then 'free' else 'program' end,
    'day', (to_jsonb(d) - array['id','user_id','legacy_id','archived_at']) || jsonb_build_object('day_id', d.id),
    'exercises', lifeos_private.training_day_exercises(owner_id, w.day_id),
    'sets', lifeos_private.training_sets(owner_id, w.id))
  from public.workouts w
  left join public.program_days d on d.user_id = owner_id and d.id = w.day_id
  left join public.programs p on p.user_id = owner_id and p.id = d.program_id
  where w.user_id = owner_id and w.id = workout
$$;

create function lifeos_private.training_timer(owner_id uuid, set_uuid uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'setId', s.id, 'plannedRestSec', s.planned_rest_sec, 'elapsedSec', elapsed.seconds,
    'remainingSec', case when s.rest_ended_at is not null then 0 else greatest(0, s.planned_rest_sec - elapsed.seconds) end,
    'startedAt', s.set_finished_at, 'endsAt', s.set_finished_at + s.planned_rest_sec * interval '1 second',
    'status', case when s.rest_ended_at is not null then 'completed'
      when elapsed.seconds >= s.planned_rest_sec then 'expired' else 'running' end,
    'exerciseName', e.name, 'setNumber', s.set_number, 'actualRestSec', s.actual_rest_sec)
  from public.workout_sets s
  join public.workouts w on w.user_id = owner_id and w.id = s.workout_id and w.status = 'active'
  join public.exercises e on e.id = s.exercise_id
  cross join lateral (select greatest(0, floor(extract(epoch from
    (coalesce(s.rest_ended_at, statement_timestamp()) - s.set_finished_at)))) as seconds) elapsed
  where s.user_id = owner_id and s.id = set_uuid and s.set_finished_at is not null and s.planned_rest_sec is not null
$$;

create function lifeos_private.training_progression(owner_id uuid, workout uuid, day uuid)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  item record;
  outcome text;
  reason text;
  next_weight numeric;
  result jsonb := '[]'::jsonb;
begin
  if not exists (
    select 1 from public.program_days d
    join public.programs p on p.user_id = owner_id and p.id = d.program_id and p.status <> 'free'
    where d.user_id = owner_id and d.id = day
  ) then return result; end if;

  for item in
    select p.id, p.exercise_id, p.target_weight_kg, p.target_sets, p.rep_min, p.rep_max,
      r.weight_step_kg, count(s.id) as completed_sets,
      bool_and(s.weight_kg is not null and abs(s.weight_kg - p.target_weight_kg) < 0.0001) as same_weight,
      bool_and(s.technique_ok is true) as good_technique,
      bool_and(s.reps is not null and s.reps > 0) as valid_reps, min(s.reps) as lowest_reps
    from public.program_exercises p
    join public.exercises e on e.id = p.exercise_id and e.tracking_type = 'weight_reps'
    join public.progression_rules r on r.id = p.rule_id and r.method = 'double_progression'
    left join public.workout_sets s on s.user_id = owner_id and s.workout_id = workout
      and s.plan_exercise_id = p.id and s.set_type = 'working'
    where p.user_id = owner_id and p.day_id = day and p.archived_at is null
    group by p.id, r.weight_step_kg order by p.exercise_order
  loop
    outcome := 'keep';
    next_weight := item.target_weight_kg;
    reason := 'Продолжай работать с текущим весом';
    if item.target_weight_kg is null or coalesce(item.weight_step_kg, 0) <= 0
        or coalesce(item.rep_min, 0) < 1 or coalesce(item.rep_max, 0) < item.rep_min
        or coalesce(item.target_sets, 0) < 1 then
      outcome := 'review'; reason := 'Проверь параметры программы';
    elsif item.completed_sets < item.target_sets then
      reason := 'Выполнены не все подходы';
    elsif not item.same_weight then
      reason := 'Рабочие веса отличаются от плана';
    elsif not item.good_technique then
      reason := 'Сначала закрепи технику';
    elsif not item.valid_reps then
      outcome := 'review'; reason := 'Проверь результаты подходов';
    elsif item.lowest_reps < item.rep_min then
      outcome := 'review'; reason := 'Не достигнута нижняя граница повторений';
    elsif item.lowest_reps >= item.rep_max then
      if round(item.target_weight_kg + item.weight_step_kg, 2) > 1000 then
        outcome := 'review'; reason := 'Достигнут предел рабочего веса';
      else
        outcome := 'increase'; reason := 'Все подходы выполнены с хорошей техникой';
        next_weight := round(item.target_weight_kg + item.weight_step_kg, 2);
        update public.program_exercises set target_weight_kg = next_weight where id = item.id and user_id = owner_id;
      end if;
    end if;
    result := result || jsonb_build_array(jsonb_build_object(
      'planExerciseId', item.id, 'exerciseId', item.exercise_id, 'currentWeight', item.target_weight_kg,
      'nextWeight', next_weight, 'action', outcome, 'reason', reason,
      'completedSets', item.completed_sets, 'targetSets', item.target_sets));
  end loop;
  return result;
end
$$;

create function lifeos_private.training_write(owner_id uuid, action text, data jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  program public.programs;
  day public.program_days;
  plan public.program_exercises;
  exercise public.exercises;
  workout public.workouts;
  set_row public.workout_sets;
  neighbour public.program_exercises;
  rules_id uuid;
  position integer;
  reps_min integer;
  reps_max integer;
  planned_sets integer;
  rest_sec integer;
  weight numeric;
  step numeric;
  reps integer;
  rir numeric;
  finished timestamptz := clock_timestamp();
  options jsonb := coalesce(data->'options', '{}'::jsonb);
  result jsonb;
begin
  if action in ('renameProgram', 'archiveProgram',
      'renameProgramDay', 'deleteProgramDay', 'addExerciseToDay', 'editProgramExercise',
      'deleteProgramExercise', 'moveProgramExercise')
    and exists (select 1 from public.workouts w where w.user_id = owner_id and w.status = 'active') then
    raise exception 'Plan changes are unavailable during an active workout' using errcode = 'P0001';
  end if;

  if action in ('createProgram', 'renameProgram', 'createProgramDay', 'renameProgramDay')
      and (coalesce(char_length(btrim(data->>'name')), 0) not between 1 and 100
        or btrim(data->>'name') ~ '^[=+@-]' or btrim(data->>'name') ~ '[[:cntrl:]]') then
    raise exception 'Invalid name' using errcode = '22023';
  end if;
  if coalesce(char_length(data->>'notes'), 0) > 500 or coalesce(char_length(options->>'notes'), 0) > 500
    or data->>'notes' ~ '^[[:space:]]*[=+@-]' or options->>'notes' ~ '^[[:space:]]*[=+@-]' then
    raise exception 'Invalid notes' using errcode = '22023';
  end if;

  if action = 'createProgram' then
    insert into public.programs (user_id, name, status) values (owner_id, btrim(data->>'name'), 'active')
      returning * into program;
    return jsonb_build_object('program_id', program.id, 'name', program.name, 'status', program.status);
  end if;

  if action in ('renameProgram', 'archiveProgram', 'createProgramDay') then
    select * into strict program from public.programs p
    where p.user_id = owner_id and p.id = (data->>'programId')::uuid and p.status = 'active';
    if action = 'createProgramDay' then
      select coalesce(max(d.day_order), 0) + 1 into position from public.program_days d
        where d.user_id = owner_id and d.program_id = program.id;
      insert into public.program_days (user_id, program_id, day_order, name)
        values (owner_id, program.id, position, btrim(data->>'name')) returning * into day;
      return jsonb_build_object('day_id', day.id, 'program_id', program.id, 'day_order', position, 'name', day.name);
    end if;
    update public.programs p
      set name = case when action = 'renameProgram' then btrim(data->>'name') else p.name end,
          status = case when action = 'archiveProgram' then 'archived' else p.status end
      where p.id = program.id returning * into program;
    return jsonb_build_object('program_id', program.id, 'name', program.name, 'status', program.status);
  end if;

  if action in ('startWorkout', 'renameProgramDay', 'deleteProgramDay', 'addExerciseToDay',
      'editProgramExercise', 'deleteProgramExercise', 'moveProgramExercise') then
    select d.* into strict day from public.program_days d
    join public.programs p on p.id = d.program_id and p.user_id = owner_id and p.status = 'active'
    where d.user_id = owner_id and d.id = (data->>'dayId')::uuid and d.archived_at is null;
  end if;

  if action in ('renameProgramDay', 'deleteProgramDay') then
    update public.program_days d
      set name = case when action = 'renameProgramDay' then btrim(data->>'name') else d.name end,
          archived_at = case when action = 'deleteProgramDay' then finished else null end
      where d.id = day.id;
    return jsonb_build_object('day_id', day.id);
  end if;

  if action in ('startWorkout', 'startFreeWorkout') then
    select * into workout from public.workouts w where w.user_id = owner_id and w.status = 'active';
    if found then return lifeos_private.training_state(owner_id, workout.id); end if;
    if action = 'startFreeWorkout' then
      select * into program from public.programs p where p.user_id = owner_id and p.status = 'free' order by p.id limit 1;
      if not found then
        insert into public.programs (user_id, name, status)
          values (owner_id, 'Свободные тренировки', 'free') returning * into program;
      end if;
      select coalesce(max(d.day_order), 0) + 1 into position from public.program_days d
        where d.user_id = owner_id and d.program_id = program.id;
      insert into public.program_days (user_id, program_id, day_order, name)
        values (owner_id, program.id, position, 'Свободная тренировка') returning * into day;
    elsif not exists (
      select 1 from public.program_exercises p where p.user_id = owner_id and p.day_id = day.id and p.archived_at is null
    ) then
      raise exception 'Empty workout plan' using errcode = 'P0001';
    end if;
    insert into public.workouts (user_id, day_id, started_at, status)
      values (owner_id, day.id, finished, 'active') returning * into workout;
    return lifeos_private.training_state(owner_id, workout.id);
  end if;

  if action in ('addFreeExercise', 'removeFreeExercise', 'cancelFreeWorkout', 'logSet', 'finishWorkout', 'applyProgression') then
    select * into strict workout from public.workouts w
      where w.user_id = owner_id and w.id = (data->>'workoutId')::uuid;
    if action in ('finishWorkout', 'applyProgression') and workout.status = 'completed' then
      select c.result into strict result from lifeos_private.training_completions c
      where c.user_id = owner_id and c.workout_id = workout.id;
      return case when action = 'applyProgression' then result->'progression' else result end;
    end if;
    if workout.status <> 'active' or action = 'applyProgression' then
      raise exception 'Workout is unavailable for this action' using errcode = 'P0001';
    end if;
    if action in ('addFreeExercise', 'removeFreeExercise', 'cancelFreeWorkout') then
      select d.* into strict day from public.program_days d
      join public.programs p on p.id = d.program_id and p.user_id = owner_id and p.status = 'free'
      where d.user_id = owner_id and d.id = workout.day_id;
    end if;
  end if;

  if action in ('editProgramExercise', 'moveProgramExercise', 'deleteProgramExercise', 'removeFreeExercise', 'logSet') then
    select * into strict plan from public.program_exercises p
    where p.user_id = owner_id and p.id = (data->>'planExerciseId')::uuid
      and p.day_id = coalesce(day.id, workout.day_id) and p.archived_at is null;
  end if;

  if action in ('deleteProgramExercise', 'removeFreeExercise') then
    if action = 'removeFreeExercise' and exists (
      select 1 from public.workout_sets s where s.user_id = owner_id and s.workout_id = workout.id and s.plan_exercise_id = plan.id
    ) then raise exception 'Exercise has recorded sets' using errcode = 'P0001'; end if;
    update public.program_exercises set archived_at = finished where id = plan.id;
    return case when action = 'removeFreeExercise' then lifeos_private.training_state(owner_id, workout.id)
      else jsonb_build_object('plan_exercise_id', plan.id) end;
  end if;

  if action = 'moveProgramExercise' then
    if coalesce((data->>'delta')::integer, 0) not in (-1, 1) then
      raise exception 'Invalid move direction' using errcode = '22023';
    end if;
    select * into neighbour from public.program_exercises p
    where p.user_id = owner_id and p.day_id = day.id and p.archived_at is null
      and (p.exercise_order::bigint - plan.exercise_order) * (data->>'delta')::integer > 0
    order by abs(p.exercise_order::bigint - plan.exercise_order), p.id limit 1;
    if found then
      -- Temporarily remove one row from the partial unique ordering index.
      update public.program_exercises set archived_at = finished where id = plan.id;
      update public.program_exercises set exercise_order = plan.exercise_order where id = neighbour.id;
      update public.program_exercises set archived_at = null, exercise_order = neighbour.exercise_order where id = plan.id;
    end if;
    return jsonb_build_object('plan_exercise_id', plan.id);
  end if;

  if action in ('addExerciseToDay', 'editProgramExercise', 'addFreeExercise') then
    select * into strict exercise from public.exercises e
    where e.id = coalesce(plan.exercise_id, (data->>'exerciseId')::uuid);
    if action = 'addFreeExercise' and exists (
      select 1 from public.program_exercises p where p.user_id = owner_id and p.day_id = day.id
        and p.exercise_id = exercise.id and p.archived_at is null
    ) then return lifeos_private.training_state(owner_id, workout.id); end if;

    planned_sets := coalesce((options->>'sets')::integer, case when action = 'addFreeExercise' then 3 end);
    reps_min := coalesce((options->>'repMin')::integer, case when action = 'addFreeExercise' then 8 end);
    reps_max := coalesce((options->>'repMax')::integer, case when action = 'addFreeExercise' then 12 end);
    rest_sec := coalesce((options->>'rest')::integer, case when action = 'addFreeExercise' then exercise.default_rest_sec end);
    weight := case when exercise.tracking_type = 'weight_reps'
      then coalesce((options->>'weight')::numeric, case when action = 'addFreeExercise' then 0 end) else 0 end;
    step := coalesce((options->>'weightStep')::numeric, case when action = 'addFreeExercise' then 2.5 end);
    if not coalesce(planned_sets between 1 and 20 and rest_sec between 0 and 3600 and weight between 0 and 1000
      and (exercise.tracking_type not in ('reps','weight_reps') or
        (reps_min between 1 and 100 and reps_max between reps_min and 100))
      and (exercise.tracking_type <> 'weight_reps' or step between 0.1 and 100), false) then
      raise exception 'Invalid exercise options' using errcode = '22023';
    end if;
    if exercise.tracking_type not in ('reps','weight_reps') then reps_min := null; reps_max := null; end if;
    if exercise.tracking_type = 'weight_reps' and action <> 'addFreeExercise' then
      insert into public.progression_rules (method, weight_step_kg) values ('double_progression', step)
        returning id into rules_id;
    end if;
    if action = 'editProgramExercise' then
      update public.program_exercises set target_sets = planned_sets, rep_min = reps_min, rep_max = reps_max,
        target_weight_kg = weight, planned_rest_sec = rest_sec, rule_id = rules_id where id = plan.id;
    else
      select coalesce(max(p.exercise_order), 0) + 1 into position from public.program_exercises p
      where p.user_id = owner_id and p.day_id = day.id;
      insert into public.program_exercises
        (user_id, day_id, exercise_id, exercise_order, target_sets, rep_min, rep_max, target_weight_kg, planned_rest_sec, rule_id)
      values (owner_id, day.id, exercise.id, position, planned_sets, reps_min, reps_max, weight, rest_sec, rules_id)
        returning * into plan;
    end if;
    return case when action = 'addFreeExercise' then lifeos_private.training_state(owner_id, workout.id)
      else jsonb_build_object('plan_exercise_id', plan.id) end;
  end if;

  if action = 'logSet' then
    select * into strict exercise from public.exercises e where e.id = plan.exercise_id;
    reps := (options->>'reps')::integer;
    weight := case when exercise.tracking_type = 'weight_reps' then (options->>'weight')::numeric
      when exercise.tracking_type = 'reps' then 0 end;
    rir := nullif(options->>'rir', '')::integer;
    if not coalesce(options->>'type' in ('warmup','working') and jsonb_typeof(options->'techniqueOk') = 'boolean'
      and (rir is null or rir between 0 and 20)
      and (exercise.tracking_type not in ('reps','weight_reps') or (reps between 1 and 300 and weight between 0 and 1000))
      and (exercise.tracking_type not in ('time','distance_time') or (options->>'durationSec')::numeric between 0.001 and 86400)
      and (exercise.tracking_type <> 'distance_time' or (options->>'distanceM')::numeric between 0.001 and 1000000), false) then
      raise exception 'Invalid set options' using errcode = '22023';
    end if;
    update public.workout_sets s set rest_ended_at = finished,
      actual_rest_sec = greatest(0, floor(extract(epoch from finished - s.set_finished_at)))
      where s.user_id = owner_id and s.workout_id = workout.id and s.rest_ended_at is null and s.set_finished_at <= finished;
    select coalesce(max(s.set_number), 0) + 1 into position from public.workout_sets s
      where s.user_id = owner_id and s.workout_id = workout.id and s.plan_exercise_id = plan.id;
    insert into public.workout_sets (user_id, workout_id, day_id, exercise_id, plan_exercise_id, set_number, set_type,
      weight_kg, reps, rir, technique_ok, set_finished_at, duration_sec, distance_m, planned_rest_sec, notes)
    values (owner_id, workout.id, workout.day_id, exercise.id, plan.id, position, options->>'type', weight,
      case when exercise.tracking_type in ('reps','weight_reps') then reps end, rir, (options->>'techniqueOk')::boolean,
      finished, case when exercise.tracking_type in ('time','distance_time') then (options->>'durationSec')::numeric end,
      case when exercise.tracking_type = 'distance_time' then (options->>'distanceM')::numeric end, plan.planned_rest_sec, btrim(options->>'notes'));
    return lifeos_private.training_state(owner_id, workout.id);
  end if;

  if action in ('finishWorkout', 'cancelFreeWorkout') then
    if exists (
      select 1 from public.workout_sets s where s.user_id = owner_id and s.workout_id = workout.id and s.set_type = 'working'
    ) <> (action = 'finishWorkout') then raise exception 'Invalid workout completion state' using errcode = 'P0001'; end if;
    update public.workout_sets s set rest_ended_at = finished,
      actual_rest_sec = greatest(0, floor(extract(epoch from finished - s.set_finished_at)))
      where s.user_id = owner_id and s.workout_id = workout.id and s.rest_ended_at is null and s.set_finished_at <= finished;
    update public.workouts set finished_at = finished, notes = coalesce(btrim(data->>'notes'), notes),
      status = case when action = 'finishWorkout' then 'completed' else 'cancelled' end where id = workout.id;
    if action = 'cancelFreeWorkout' then return jsonb_build_object('workoutId', workout.id, 'status', 'cancelled'); end if;
    result := jsonb_build_object('workoutId', workout.id, 'status', 'completed', 'finishedAt', finished,
      'durationMin', round(extract(epoch from finished - workout.started_at) / 60),
      'progressionApplied', true, 'progression', lifeos_private.training_progression(owner_id, workout.id, workout.day_id));
    insert into lifeos_private.training_completions (user_id, workout_id, result) values (owner_id, workout.id, result);
    return result;
  end if;

  if action in ('adjustRestTimer','finishRestTimer') then
    select s.* into strict set_row from public.workout_sets s
    join public.workouts w on w.id = s.workout_id and w.user_id = owner_id and w.status = 'active'
    where s.user_id = owner_id and s.id = (data->>'setId')::uuid
      and s.set_finished_at is not null and s.planned_rest_sec is not null;
    if action = 'adjustRestTimer' then
      if set_row.rest_ended_at is not null then raise exception 'Rest already completed' using errcode = 'P0001'; end if;
      position := (data->>'deltaSeconds')::integer;
      if position is null or position not between -3600 and 3600 then raise exception 'Invalid rest adjustment' using errcode = '22023'; end if;
      update public.workout_sets set planned_rest_sec = greatest(0, least(3600, set_row.planned_rest_sec::bigint + position))
        where id = set_row.id;
    elsif set_row.rest_ended_at is null then
      finished := greatest(finished, set_row.set_finished_at);
      update public.workout_sets set rest_ended_at = finished,
        actual_rest_sec = floor(extract(epoch from finished - set_row.set_finished_at)) where id = set_row.id;
    end if;
    return lifeos_private.training_timer(owner_id, set_row.id);
  end if;

  raise exception 'Unknown training write' using errcode = '22023';
end
$$;

revoke all on function lifeos_private.training_sets(uuid, uuid),
  lifeos_private.training_day_exercises(uuid, uuid), lifeos_private.training_state(uuid, uuid),
  lifeos_private.training_timer(uuid, uuid), lifeos_private.training_progression(uuid, uuid, uuid),
  lifeos_private.training_write(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function lifeos_private.training_sets(uuid, uuid),
  lifeos_private.training_day_exercises(uuid, uuid), lifeos_private.training_state(uuid, uuid),
  lifeos_private.training_timer(uuid, uuid), lifeos_private.training_progression(uuid, uuid, uuid),
  lifeos_private.training_write(uuid, text, jsonb) to service_role;

commit;
