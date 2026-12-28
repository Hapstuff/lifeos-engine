begin;

create function pg_temp.training_denied(command text)
returns void language plpgsql as $$
begin
  execute command;
  raise exception 'Expected insufficient privilege';
exception when insufficient_privilege then
  null;
end
$$;

set local role anon;
select pg_temp.training_denied($q$select public.lifeos_training(repeat('a',64), 'getPrograms', '{}', null)$q$);
reset role;

set local role authenticated;
select pg_temp.training_denied($q$select public.lifeos_training(repeat('a',64), 'getPrograms', '{}', null)$q$);
select pg_temp.training_denied($q$select * from lifeos_private.training_requests$q$);
select pg_temp.training_denied($q$select * from lifeos_private.training_completions$q$);
select pg_temp.training_denied($q$select lifeos_private.training_write(
  '00000000-0000-4000-8000-000000000801', 'createProgram', '{"name":"Forged"}')$q$);
reset role;

set local role service_role;
do $$
begin
  if public.lifeos_training(repeat('a',64), 'getTrainingStats', '{}', null)->>'status' <> '401' then
    raise exception 'Unknown session received analytics';
  end if;
  if public.lifeos_training(repeat('a',64), 'startFreeWorkout', '{}', null)->>'status' <> '400' then
    raise exception 'Mutation without request UUID was not rejected';
  end if;
end
$$;
reset role;

rollback;
