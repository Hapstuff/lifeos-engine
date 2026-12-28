begin;

insert into public.users (id,display_name,timezone) values
  ('00000000-0000-4000-8000-000000001011','Synthetic reader','UTC'),
  ('00000000-0000-4000-8000-000000001012','Synthetic friend','America/New_York'),
  ('00000000-0000-4000-8000-000000001013','Synthetic stranger','UTC');
insert into public.social_profiles (user_id,public_id,display_name) values
  ('00000000-0000-4000-8000-000000001011','LOS-000000001011','Synthetic reader'),
  ('00000000-0000-4000-8000-000000001012','LOS-000000001012','Synthetic friend'),
  ('00000000-0000-4000-8000-000000001013','LOS-000000001013','Synthetic stranger');
insert into lifeos_private.user_identities(user_id,telegram_id)
values ('00000000-0000-4000-8000-000000001012','9000001012');
insert into public.friendships (id,legacy_id,requester_id,recipient_id,status,accepted_at)
values ('00000000-0000-4000-8000-000000001014','legacy-social-pair',
  '00000000-0000-4000-8000-000000001011','00000000-0000-4000-8000-000000001012','accepted',now());
insert into public.social_notifications(user_id,actor_id,type,source_id,event_key)
values ('00000000-0000-4000-8000-000000001011','00000000-0000-4000-8000-000000001012',
  'friend_accepted','legacy-social-pair','legacy-notification-key');
insert into public.exercises(id,legacy_id,name,muscle_group,equipment,tracking_type,default_rest_sec,load_basis)
values('00000000-0000-4000-8000-000000001015','EX-SOCIAL','Synthetic press','Test','Test','weight_reps',60,'per_hand');
insert into public.workouts(id,user_id,started_at,finished_at,status,notes) values
  ('00000000-0000-4000-8000-000000001016','00000000-0000-4000-8000-000000001012',now()-interval '2 hours',
    now()-interval '1 hour','completed','PRIVATE WORKOUT NOTE'),
  ('00000000-0000-4000-8000-000000001017','00000000-0000-4000-8000-000000001011',now()-interval '3 hours',
    now()-interval '2 hours','completed','PRIVATE READER NOTE');
insert into public.workout_sets(user_id,workout_id,exercise_id,set_number,set_type,weight_kg,reps,technique_ok,notes) values
  ('00000000-0000-4000-8000-000000001012','00000000-0000-4000-8000-000000001016','00000000-0000-4000-8000-000000001015',
    1,'working',20,8,true,'PRIVATE SET NOTE'),
  ('00000000-0000-4000-8000-000000001012','00000000-0000-4000-8000-000000001016','00000000-0000-4000-8000-000000001015',
    2,'working',90,9,false,null),
  ('00000000-0000-4000-8000-000000001011','00000000-0000-4000-8000-000000001017','00000000-0000-4000-8000-000000001015',
    1,'working',15,8,true,null);
insert into public.body_metrics(user_id,measured_at,body_weight_kg,notes)
values('00000000-0000-4000-8000-000000001012',now(),101,'PRIVATE HEALTH');
insert into public.xp_ledger(user_id,source_module,source_type,source_id,event_key,xp_amount,earned_at)
values('00000000-0000-4000-8000-000000001012','training','achievement','first','synthetic-social-xp',460,now());
select lifeos_private.rpg_catalog();

do $$
declare
  reader uuid := '00000000-0000-4000-8000-000000001011';
  target uuid := '00000000-0000-4000-8000-000000001012';
  stranger uuid := '00000000-0000-4000-8000-000000001013';
  public_id text := 'LOS-000000001012';
  profile jsonb;
  comparison jsonb;
  flag text;
  projected text;
begin
  if not exists (select 1 from lifeos_private.social_visible_notifications(reader)) then
    raise exception 'Imported notification was not matched by legacy ID';
  end if;
  if exists(select 1 from lifeos_private.social_friend(stranger,public_id)) then
    raise exception 'A discoverable profile exposed friend-only projections to a stranger';
  end if;
  profile := lifeos_private.social_friend_profile(reader,public_id,'{"limit":1,"weeks":1}');
  if not profile @> '{"xp":{"totalXP":460},"skills":null,"rank":null,"history":{"total":1}}'
    or not (profile->'records') @> '[{"exerciseId":"EX-SOCIAL","maxWeightKg":20,"estimated1RM":25.33}]'
    or profile::text ~ 'PRIVATE|9000001012|00000000-0000-4000-8000-00000000101[1267]' then
    raise exception 'Profile totals, record quality or privacy mismatch: %',profile;
  end if;
  comparison := lifeos_private.social_comparison(reader,public_id,7);
  if not (comparison->'records') @> '[{"weight":{"mine":15,"friend":20,"leader":"friend"}}]' then
    raise exception 'Comparison result mismatch: %',comparison;
  end if;

  perform lifeos_private.social_update_flags(target,'{"show_rank":true,"show_skills":true}');
  for flag,projected in select * from (values ('show_xp','xp'),('show_achievements','achievements'),('show_streak','streak'),
    ('show_activity','activity'),('show_workout_history','history'),('show_records','records'),
    ('show_skills','skills'),('show_rank','rank')) x(flag,projected)
  loop
    perform lifeos_private.social_update_flags(target,jsonb_build_object(flag,false));
    profile := lifeos_private.social_friend_profile(reader,public_id,'{}');
    if profile->projected is distinct from 'null'::jsonb then raise exception 'Hidden field exposed: %',projected; end if;
    if flag='show_xp' and (not profile @> '{"rank":{"id":"D"}}' or profile->'rank' ? 'totalXP') then
      raise exception 'Rank leaked XP or was incorrectly gated';
    end if;
    if flag='show_skills' and profile->'attributes' is distinct from 'null'::jsonb then
      raise exception 'Hidden attributes exposed';
    end if;
    perform lifeos_private.social_update_flags(target,jsonb_build_object(flag,true));
  end loop;

  perform lifeos_private.social_update_flags(target,'{"show_xp":false,"show_achievements":false,
    "show_streak":false,"show_activity":false,"show_records":false}');
  comparison := lifeos_private.social_comparison(reader,public_id,7);
  if not comparison @> '{"metrics":{},"records":null}' or comparison->'metrics'<>'{}'::jsonb
    or comparison ? 'from' or comparison ? 'to' then raise exception 'Hidden comparison KPIs leaked'; end if;
  if exists(select 1 from public.streak_weeks) or (select count(*) from public.xp_ledger)<>1 then
    raise exception 'Social reads changed the progress of a profile owner';
  end if;
end
$$;

rollback;
