begin;

insert into public.users (id, display_name, timezone) values
  ('00000000-0000-4000-8000-000000000811', 'Analytics owner', 'UTC'),
  ('00000000-0000-4000-8000-000000000812', 'Other owner', 'UTC');
insert into public.exercises (id, name, muscle_group, equipment, tracking_type, default_rest_sec, load_basis) values
  ('00000000-0000-4000-8000-000000000821', 'Dumbbells', 'Задняя поверхность бедра', 'Dumbbells', 'weight_reps', 120, 'per_hand'),
  ('00000000-0000-4000-8000-000000000822', 'Run', 'Cardio', 'None', 'distance_time', 30, 'none');
insert into public.workouts (id, user_id, started_at, finished_at, status) values
  ('00000000-0000-4000-8000-000000000831','00000000-0000-4000-8000-000000000811', now()-interval '2 days', now()-interval '2 days'+interval '30 min', 'completed'),
  ('00000000-0000-4000-8000-000000000832','00000000-0000-4000-8000-000000000811', now()-interval '1 day', now()-interval '1 day'+interval '50 min', 'completed'),
  ('00000000-0000-4000-8000-000000000833','00000000-0000-4000-8000-000000000812', now()-interval '1 day', now()-interval '1 day'+interval '40 min', 'completed'),
  ('00000000-0000-4000-8000-000000000834','00000000-0000-4000-8000-000000000811', now()-interval '1 hour', now()-interval '40 min', 'cancelled'),
  ('00000000-0000-4000-8000-000000000835','00000000-0000-4000-8000-000000000811', now()-interval '8 days', now()-interval '6 days', 'completed');
insert into public.workout_sets (user_id, workout_id, exercise_id, set_number, set_type, weight_kg, reps, actual_rest_sec, duration_sec, distance_m) values
  ('00000000-0000-4000-8000-000000000811', '00000000-0000-4000-8000-000000000831','00000000-0000-4000-8000-000000000821',1,'working',10,10,60,null,null),
  ('00000000-0000-4000-8000-000000000811', '00000000-0000-4000-8000-000000000832','00000000-0000-4000-8000-000000000821',1,'warmup',100,20,600,null,null),
  ('00000000-0000-4000-8000-000000000811', '00000000-0000-4000-8000-000000000832','00000000-0000-4000-8000-000000000821',2,'working',20,8,120,null,null),
  ('00000000-0000-4000-8000-000000000811', '00000000-0000-4000-8000-000000000832','00000000-0000-4000-8000-000000000822',1,'working',null,null,null,600,2000),
  ('00000000-0000-4000-8000-000000000812', '00000000-0000-4000-8000-000000000833','00000000-0000-4000-8000-000000000821',1,'working',999,10,null,null,null),
  ('00000000-0000-4000-8000-000000000811', '00000000-0000-4000-8000-000000000834','00000000-0000-4000-8000-000000000821',1,'working',888,10,null,null,null);

do $$
declare
  owner uuid := '00000000-0000-4000-8000-000000000811';
  exercise uuid := '00000000-0000-4000-8000-000000000821';
  stats jsonb := lifeos_private.training_stats(owner, 7);
  groups jsonb := lifeos_private.training_groups(owner, 7);
  records jsonb := lifeos_private.training_records(owner);
  history jsonb := lifeos_private.training_history(owner, 7, 0, 1);
  progress jsonb := lifeos_private.training_exercise_progress(owner, exercise, 7);
begin
  if not stats @> '{"workouts":2,"workingSets":3,"totalReps":18,"volumeKg":520,"durationMin":80,"averageWorkoutMin":40,"averageRestSec":90,"trackedDurationSec":600,"distanceM":2000}' then
    raise exception 'Analytics totals mismatch: %', stats;
  end if;
  if not (groups->0) @> '{"muscleGroup":"Ноги","sets":2,"volumeKg":520}' then
    raise exception 'Incorrect muscle group aggregate: %', groups;
  end if;
  if not (records->0) @> '{"maxWeight":20,"repsAtMaxWeight":8,"maxReps":10,"estimated1RM":25.3}' then
    raise exception 'Personal record mismatch: %', records;
  end if;
  if not history @> '{"hasMore":true,"nextOffset":1,"total":3,"totals":{"workouts":3,"workingSets":3}}'
    or jsonb_array_length(history->'items') <> 1 then
    raise exception 'History page mismatch: %', history;
  end if;
  if not progress @> '{"workouts":2,"firstWeight":10,"currentWeight":20,"changeKg":10,"changePercent":100}' then
    raise exception 'Exercise progress mismatch: %', progress;
  end if;
  if lifeos_private.training_one_rm('weight_reps', 20, 13) is not null
    or lifeos_private.training_one_rm('weight_reps', 20, 1) <> 20 then
    raise exception '1RM rule mismatch';
  end if;
end
$$;

rollback;
