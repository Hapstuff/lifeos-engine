begin;

create function pg_temp.social_denied(command text)
returns void language plpgsql as $$
begin
  execute command;
  raise exception 'Expected insufficient privilege';
exception when insufficient_privilege then null;
end
$$;

set local role anon;
select pg_temp.social_denied($q$select public.lifeos_social(repeat('a',64),'getSocialHome','{}',null)$q$);
reset role;
set local role authenticated;
select pg_temp.social_denied($q$select public.lifeos_social(repeat('a',64),'searchSocialUsers','{"query":"ab"}',null)$q$);
select pg_temp.social_denied($q$select public.lifeos_social(repeat('a',64),'sendFriendRequest','{}',gen_random_uuid())$q$);
select pg_temp.social_denied($q$select * from lifeos_private.social_requests$q$);
select pg_temp.social_denied($q$select * from public.friendships$q$);
select pg_temp.social_denied($q$select * from public.social_blocks$q$);
select pg_temp.social_denied($q$select * from public.social_notifications$q$);
reset role;

set local role service_role;
do $$
begin
  if public.lifeos_social(repeat('a',64),'getSocialHome','{}',null)->>'status' is distinct from '401' then
    raise exception 'Unknown session received social data';
  end if;
  if public.lifeos_social(repeat('a',64),'updateSocialPrivacy','{}',null)->>'status' is distinct from '400' then
    raise exception 'Mutation without request UUID was not rejected';
  end if;
end
$$;
reset role;

rollback;
