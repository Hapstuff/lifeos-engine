begin;

insert into public.users (id,legacy_id,display_name,timezone) values
  ('00000000-0000-4000-8000-000000000911','RPG-FIXTURE-A','Synthetic athlete','UTC'),
  ('00000000-0000-4000-8000-000000000912','RPG-FIXTURE-B','Imported athlete','UTC'),
  ('00000000-0000-4000-8000-000000000913','RPG-FIXTURE-C','Monthly athlete','UTC');
insert into public.exercises (id,name,muscle_group,equipment,tracking_type,default_rest_sec,load_basis)
values ('00000000-0000-4000-8000-000000000921','Synthetic press','Test','Test','weight_reps',60,'total');

-- A historical insert must not create new ledger events or seed the catalog.
insert into public.workouts (id,legacy_id,user_id,started_at,finished_at,status)
values ('00000000-0000-4000-8000-000000000930','OLD-COMPLETED','00000000-0000-4000-8000-000000000912',
  '2026-06-01T10:00Z','2026-06-01T10:30Z','completed');
do $$
begin
  if exists(select 1 from public.xp_ledger) or exists(select 1 from public.skills) then
    raise exception 'Import triggered RPG writes';
  end if;
  if not exists(select 1 from lifeos_private.rpg_level(210,10) where level=3 and current_xp=0 and required_xp=120)
    or not exists(select 1 from lifeos_private.rpg_level(224,25) where level=2 and current_xp=124 and required_xp=125)
    or not exists(select 1 from lifeos_private.rpg_level(225,25) where level=3 and current_xp=0) then
    raise exception 'Character or skill level boundaries differ';
  end if;
end
$$;

insert into public.workouts (id,user_id,started_at,status)
values ('00000000-0000-4000-8000-000000000931','00000000-0000-4000-8000-000000000911','2026-06-01T10:00Z','active');
insert into public.workout_sets (user_id,workout_id,exercise_id,set_number,set_type,weight_kg,reps,technique_ok)
select '00000000-0000-4000-8000-000000000911','00000000-0000-4000-8000-000000000931',
  '00000000-0000-4000-8000-000000000921',i,case when i=7 then 'warmup' else 'working' end,20,8,i<>6
from generate_series(1,7) i;
update public.workouts set status='completed',finished_at='2026-06-01T10:40:30Z'
where id='00000000-0000-4000-8000-000000000931';
update public.workouts set status='completed' where id='00000000-0000-4000-8000-000000000931';

do $$
declare
  owner uuid := '00000000-0000-4000-8000-000000000911';
  profile jsonb := lifeos_private.rpg_balance(owner);
  skills jsonb := lifeos_private.rpg_skills(owner);
begin
  if not profile @> '{"totalXP":125,"level":2,"currentXP":25,"requiredXP":110,"trainingXP":40,"questXP":35,"achievementXP":50}' then
    raise exception 'First workout XP mismatch: %',profile;
  end if;
  if not skills @> '[{"skill_id":"SK001","totalXP":25},{"skill_id":"SK002","totalXP":40},{"skill_id":"SK003","totalXP":20}]' then
    raise exception 'Skill XP mismatch: %',skills;
  end if;
  if lifeos_private.rpg_rank(459,4)#>>'{currentRank,id}' <> 'E'
    or lifeos_private.rpg_rank(460,5)#>>'{currentRank,id}' <> 'D' then raise exception 'Rank boundary mismatch'; end if;
  if not lifeos_private.rpg_attributes('[{"skill_id":"SK001","attribute_key":"STR","name":"Synthetic","is_active":true,"level":3}]')
    @> '[{"key":"STR","bonus":2,"value":3}]' then raise exception 'Attribute bonus mismatch'; end if;
  if exists(select 1 from public.skills where legacy_id='SK004') or exists(select 1 from public.attributes where attribute_key='CAP') then
    raise exception 'Finance catalog leaked';
  end if;
end
$$;

insert into public.workouts (id,legacy_id,user_id,started_at,status)
values ('00000000-0000-4000-8000-000000000932','OLD-ACTIVE','00000000-0000-4000-8000-000000000912',
  '2026-06-02T10:00Z','active');
insert into public.xp_ledger (user_id,source_module,source_type,source_id,event_key,xp_amount,earned_at)
values ('00000000-0000-4000-8000-000000000912','training','workout_completed','OLD-ACTIVE','preserved-character-key',30,'2026-06-02T10:10Z');
insert into public.skill_xp_ledger (user_id,skill_id,source_module,source_type,source_id,event_key,xp_amount,earned_at)
select '00000000-0000-4000-8000-000000000912',id,'training','workout_completed','OLD-ACTIVE','preserved-skill-key',20,'2026-06-02T10:10Z'
from public.skills where legacy_id='SK003';
update public.workouts set status='completed',finished_at='2026-06-02T10:10Z'
where id='00000000-0000-4000-8000-000000000932';

do $$
begin
  if (select count(*) from public.xp_ledger where source_id='OLD-ACTIVE')<>1
    or (select count(*) from public.skill_xp_ledger where source_id='OLD-ACTIVE' and source_type='workout_completed')<>1
    or not exists(select 1 from public.xp_ledger where event_key='preserved-character-key')
    or not exists(select 1 from public.skill_xp_ledger where event_key='preserved-skill-key')
    or exists(select 1 from public.xp_ledger where source_id='OLD-COMPLETED') then
    raise exception 'Imported IDs or hashes were duplicated or rewritten';
  end if;
end
$$;

-- Imported workouts count towards a threshold, but only the new workout
-- that actually crosses it is eligible to issue a reward.
insert into public.workouts (id,user_id,started_at,finished_at,status)
select md5('monthly-fixture-'||i)::uuid,'00000000-0000-4000-8000-000000000913',
  '2026-06-01T10:00Z'::timestamptz+i*interval '1 day','2026-06-01T11:00Z'::timestamptz+i*interval '1 day','completed'
from generate_series(1,14) i;
insert into public.workout_sets (user_id,workout_id,exercise_id,set_number,set_type,technique_ok)
select '00000000-0000-4000-8000-000000000913',md5('monthly-fixture-14')::uuid,
  '00000000-0000-4000-8000-000000000921',i,'working',true from generate_series(1,99) i;
insert into public.workouts (id,user_id,started_at,status)
values ('00000000-0000-4000-8000-000000000933','00000000-0000-4000-8000-000000000913','2026-06-16T10:00Z','active');
insert into public.workout_sets (user_id,workout_id,exercise_id,set_number,set_type,technique_ok)
values ('00000000-0000-4000-8000-000000000913','00000000-0000-4000-8000-000000000933',
  '00000000-0000-4000-8000-000000000921',1,'working',true);
update public.workouts set status='completed',finished_at='2026-06-16T11:00Z'
where id='00000000-0000-4000-8000-000000000933';
do $$
begin
  if (select sum(xp_amount) from public.xp_ledger where source_id in ('monthly_workouts:2026-06','monthly_technique:2026-06')) is distinct from 350
    or not exists(select 1 from public.xp_ledger where source_id='weekly_duration:2026-06-15' and xp_amount=40)
    or exists(select 1 from public.xp_ledger where source_id='weekly_technique:2026-06-15') then
    raise exception 'Quest period or threshold mismatch';
  end if;
end
$$;

set local role authenticated;
do $$
begin
  perform public.lifeos_rpg(repeat('a',64),'getXPBalance','{}');
  raise exception 'Client unexpectedly executed RPG RPC';
exception when insufficient_privilege then null;
end
$$;
reset role;

rollback;
