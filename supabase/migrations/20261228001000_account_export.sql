begin;

create function public.lifeos_account_export(p_token_hash text, p_period text, p_from date, p_to date, p_sheets jsonb)
returns table (payload jsonb)
language sql stable security invoker
set search_path = ''
as $$
  with account as (
    select u.id, u.display_name, u.created_at, coalesce(tz.name, 'UTC') as timezone
    from public.lifeos_telegram_session(p_token_hash) s
    join public.users u on u.id = s.user_id
    left join pg_catalog.pg_timezone_names tz on tz.name = u.timezone
  ), bounds as (
    select a.*, (statement_timestamp() at time zone a.timezone)::date as today
    from account a
  ), period as (
    select b.*, case p_period when 'custom' then p_from when 'all' then null
      else today - case p_period when 'week' then 6 when 'month' then 29
        when 'quarter' then 89 when 'year' then 364 end end as first_day,
      case p_period when 'custom' then p_to else today end as last_day
    from bounds b
  ), workouts as (
    select w.id, w.day_id, w.started_at, w.finished_at, w.status, w.notes,
      (w.started_at at time zone p.timezone)::date as local_day
    from period p join public.workouts w on w.user_id = p.id
    where w.started_at < ((p.last_day + 1)::timestamp at time zone p.timezone)
      and (p.first_day is null or w.started_at >= (p.first_day::timestamp at time zone p.timezone))
  ), sets as (
    select s.workout_id, w.local_day, w.status, s.exercise_id, e.name, e.tracking_type, e.load_basis,
      s.id, s.set_number, s.set_type, s.weight_kg, s.reps, s.duration_sec, s.distance_m, s.rir,
      s.technique_ok, s.planned_rest_sec, s.actual_rest_sec, s.set_finished_at, s.notes
    from period p join public.workout_sets s on s.user_id = p.id
    join workouts w on w.id = s.workout_id
    join public.exercises e on e.id = s.exercise_id
  ), xp as (
    select l.id, l.source_module, l.source_type, l.source_id, l.xp_amount, l.description, l.earned_at
    from period p join public.xp_ledger l on l.user_id = p.id
    where (l.earned_at at time zone p.timezone)::date <= p.last_day
      and (p.first_day is null or (l.earned_at at time zone p.timezone)::date >= p.first_day)
  )
  select jsonb_build_object('timezone', p.timezone,
    'period', jsonb_build_object('from', p.first_day, 'to', p.last_day),
    'sheets', (select jsonb_object_agg(sheet, rows) from (
      select sheet, case sheet
        when 'profile' then jsonb_build_array(jsonb_build_array(p.display_name, p.timezone, p.created_at))
        when 'summary' then (select jsonb_build_array(jsonb_build_array(
          (select count(*) from workouts where status = 'completed'), count(*), coalesce(sum(reps), 0),
          coalesce(sum(lifeos_private.training_volume(tracking_type, load_basis, weight_kg, reps)), 0),
          (select coalesce(sum(xp_amount), 0) from xp)))
          from sets where status = 'completed' and set_type = 'working')
        when 'workouts' then (select jsonb_agg(row) from (
          select jsonb_build_array(w.id, w.local_day, w.started_at, w.finished_at, pr.name, d.name, w.status, w.notes) as row
          from workouts w left join public.program_days d on d.user_id = p.id and d.id = w.day_id
          left join public.programs pr on pr.user_id = p.id and pr.id = d.program_id
          order by w.started_at, w.id limit 5001) r)
        when 'sets' then (select jsonb_agg(row) from (
          select jsonb_build_array(workout_id, local_day, name, set_number, set_type, weight_kg, load_basis, reps,
            duration_sec, distance_m, rir, technique_ok, planned_rest_sec, actual_rest_sec, set_finished_at, notes) as row
          from sets order by local_day, workout_id, set_finished_at, set_number, id limit 5001) r)
        when 'programs' then (select jsonb_agg(row) from (
          select jsonb_build_array(pr.name, pr.status, d.name, d.day_order, e.name, pe.exercise_order,
            pe.target_sets, pe.rep_min, pe.rep_max, pe.target_weight_kg, pe.planned_rest_sec,
            d.archived_at, pe.archived_at) as row
          from public.programs pr
          left join public.program_days d on d.user_id = p.id and d.program_id = pr.id
          left join public.program_exercises pe on pe.user_id = p.id and pe.day_id = d.id
          left join public.exercises e on e.id = pe.exercise_id
          where pr.user_id = p.id order by pr.name, pr.id, d.day_order, d.id, pe.exercise_order, pe.id limit 5001) r)
        when 'records' then (select jsonb_agg(row) from (
          select jsonb_build_array(name, load_basis, max(weight_kg), max(reps), max(duration_sec), max(distance_m),
            max(lifeos_private.training_one_rm(tracking_type, weight_kg, reps))) as row
          from sets where status = 'completed' and set_type = 'working'
          group by exercise_id, name, load_basis order by name, exercise_id limit 5001) r)
        when 'progress' then (select jsonb_agg(row) from (
          select jsonb_build_array(local_day, name, load_basis, count(*), max(weight_kg), sum(reps),
            sum(lifeos_private.training_volume(tracking_type, load_basis, weight_kg, reps))) as row
          from sets where status = 'completed' and set_type = 'working'
          group by local_day, exercise_id, name, load_basis order by local_day, name, exercise_id limit 5001) r)
        when 'attendance' then (select jsonb_agg(row) from (
          select jsonb_build_array(local_day, count(*)) as row
          from workouts where status = 'completed' group by local_day order by local_day limit 5001) r)
        when 'xp' then (select jsonb_agg(row) from (
          select jsonb_build_array(earned_at, source_module, source_type, xp_amount, description) as row
          from xp order by earned_at, id limit 5001) r)
        when 'achievements' then (select jsonb_agg(row) from (
          select jsonb_build_array(earned_at, source_module, source_id, description, xp_amount) as row
          from xp where source_type = 'achievement' order by earned_at, id limit 5001) r)
        when 'body' then (select jsonb_agg(row) from (
          select jsonb_build_array(m.measured_at, m.body_weight_kg, m.waist_cm, m.notes) as row
          from public.body_metrics m where m.user_id = p.id
            and (m.measured_at at time zone p.timezone)::date <= p.last_day
            and (p.first_day is null or (m.measured_at at time zone p.timezone)::date >= p.first_day)
          order by m.measured_at, m.id limit 5001) r)
      end as rows from jsonb_array_elements_text(p_sheets) requested(sheet)
    ) selected))
  from period p
$$;

revoke all on function public.lifeos_account_export(text, text, date, date, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.lifeos_account_export(text, text, date, date, jsonb) to service_role;

commit;
