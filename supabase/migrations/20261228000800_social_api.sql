begin;

-- A pair keeps its imported row and ID across request cycles. A new cycle
-- invalidates notification links from an older pending or accepted request.
alter table public.friendships add column request_cycle uuid unique;

create table lifeos_private.social_requests (
  user_id uuid not null references public.users(id),
  request_id uuid not null,
  action text not null,
  payload jsonb not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key(user_id,request_id)
);
alter table lifeos_private.social_requests enable row level security;
revoke all on lifeos_private.social_requests from public,anon,authenticated;
grant select,insert on lifeos_private.social_requests to service_role;

create function lifeos_private.social_profile_view(p public.social_profiles)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('publicId',p.public_id,'displayName',p.display_name,
    'bio',coalesce(p.bio,''),'avatarKey',coalesce(p.avatar_key,''))
$$;

create function lifeos_private.social_own_profile(owner_id uuid)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  p public.social_profiles;
begin
  if not exists(select 1 from public.users where id=owner_id) then raise no_data_found; end if;
  select * into p from public.social_profiles where user_id=owner_id;
  while p.user_id is null loop
    insert into public.social_profiles(user_id,public_id,display_name)
    select id,'LOS-'||upper(left(replace(gen_random_uuid()::text,'-',''),12)),left(display_name,100)
    from public.users where id=owner_id
    on conflict do nothing returning * into p;
    if p.user_id is null then
      select * into p from public.social_profiles where user_id=owner_id;
    end if;
  end loop;
  return lifeos_private.social_profile_view(p);
end
$$;

create function lifeos_private.social_flags(owner_id uuid)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce((select to_jsonb(p)-array['user_id','updated_at']
    from public.social_privacy p where p.user_id=owner_id),
    '{"discoverable":true,"allow_friend_requests":true,"show_xp":true,"show_achievements":true,
      "show_streak":true,"show_activity":true,"show_workout_history":true,"show_records":true,
      "show_skills":false,"show_rank":false}'::jsonb)
$$;

create function lifeos_private.social_blocked(a uuid,b uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists(select 1 from public.social_blocks where (blocker_id,blocked_id) in ((a,b),(b,a)))
$$;

create function lifeos_private.social_pair(a uuid,b uuid)
returns public.friendships language sql stable set search_path = '' as $$
  select f from public.friendships f
  where least(f.requester_id,f.recipient_id)=least(a,b) and greatest(f.requester_id,f.recipient_id)=greatest(a,b)
$$;

create function lifeos_private.social_relations(owner_id uuid,state text)
returns table(other_id uuid,profile jsonb,direction text,updated_at timestamptz)
language sql stable set search_path = '' as $$
  select p.user_id,lifeos_private.social_profile_view(p),
    case when f.requester_id=owner_id then 'outgoing' else 'incoming' end,f.updated_at
  from public.friendships f
  join public.social_profiles p on p.user_id=case when f.requester_id=owner_id then f.recipient_id else f.requester_id end
  where (f.requester_id=owner_id or f.recipient_id=owner_id) and f.status=state
    and not lifeos_private.social_blocked(owner_id,p.user_id)
$$;

create function lifeos_private.social_visible_notifications(owner_id uuid)
returns table (id uuid,type text,is_read boolean,created_at timestamptz,public_id text,display_name text)
language sql stable set search_path = '' as $$
  select n.id,n.type,n.is_read,n.created_at,p.public_id,p.display_name
  from public.social_notifications n
  join public.social_profiles p on p.user_id=n.actor_id
  join public.friendships f on
    least(f.requester_id,f.recipient_id)=least(owner_id,n.actor_id)
    and greatest(f.requester_id,f.recipient_id)=greatest(owner_id,n.actor_id)
    and (case when f.request_cycle is not null then n.source_id=f.request_cycle::text
      else n.source_id in (f.id::text,f.legacy_id) end)
  where n.user_id=owner_id and not lifeos_private.social_blocked(owner_id,n.actor_id)
    and ((n.type='friend_request' and f.status='pending' and f.recipient_id=owner_id and f.requester_id=n.actor_id)
      or (n.type='friend_accepted' and f.status='accepted' and f.requester_id=owner_id and f.recipient_id=n.actor_id))
$$;

create function lifeos_private.social_notify(recipient uuid,actor uuid,event_type text,cycle text)
returns void language sql volatile set search_path = '' as $$
  insert into public.social_notifications(user_id,actor_id,type,source_id,event_key)
  values(recipient,actor,event_type,cycle,array_to_json(array[recipient::text,event_type,cycle])::text)
  on conflict(user_id,event_key) do nothing
$$;

create function lifeos_private.social_change(owner_id uuid,target uuid,action text)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  relation public.friendships;
  next_status text;
  flags jsonb;
begin
  if action='unblockSocialUser' then
    delete from public.social_blocks where blocker_id=owner_id and blocked_id=target;
    return jsonb_build_object('success',true);
  end if;

  relation := lifeos_private.social_pair(owner_id,target);
  if action='blockSocialUser' then
    insert into public.social_blocks(blocker_id,blocked_id) values(owner_id,target)
    on conflict(blocker_id,blocked_id) do nothing;
    update public.friendships set status=case when status='accepted' then 'removed' else 'cancelled' end,
      updated_at=statement_timestamp() where id=relation.id and status in ('accepted','pending');
    return jsonb_build_object('success',true);
  end if;
  if lifeos_private.social_blocked(owner_id,target) then raise no_data_found; end if;

  if action='sendFriendRequest' then
    flags := lifeos_private.social_flags(target);
    if flags->'discoverable'<>'true'::jsonb or flags->'allow_friend_requests'<>'true'::jsonb then raise no_data_found; end if;
    if relation.status='pending' and relation.requester_id=owner_id then
      return jsonb_build_object('status','pending');
    end if;
    if relation.status in ('pending','accepted') then
      raise exception 'Existing relationship' using errcode='P0001';
    end if;
    if relation.id is null then
      insert into public.friendships(requester_id,recipient_id,status,request_cycle)
      values(owner_id,target,'pending',gen_random_uuid()) returning * into relation;
    else
      update public.friendships set requester_id=owner_id,recipient_id=target,status='pending',
        request_cycle=gen_random_uuid(),created_at=statement_timestamp(),updated_at=statement_timestamp(),accepted_at=null
      where id=relation.id returning * into relation;
    end if;
    perform lifeos_private.social_notify(target,owner_id,'friend_request',relation.request_cycle::text);
    return jsonb_build_object('status','pending');
  end if;

  if relation.id is null then raise no_data_found; end if;
  next_status := case
    when action in ('acceptFriendRequest','declineFriendRequest') and relation.status='pending' and relation.recipient_id=owner_id
      then case when action='acceptFriendRequest' then 'accepted' else 'declined' end
    when action='cancelFriendRequest' and relation.status='pending' and relation.requester_id=owner_id then 'cancelled'
    when action='removeFriend' and relation.status='accepted' then 'removed'
  end;
  if next_status is null then raise exception 'Invalid relationship transition' using errcode='P0001'; end if;
  update public.friendships set status=next_status,updated_at=statement_timestamp(),
    accepted_at=case when next_status='accepted' then statement_timestamp() else accepted_at end where id=relation.id;
  if next_status='accepted' then
    perform lifeos_private.social_notify(target,owner_id,'friend_accepted',
      coalesce(relation.request_cycle::text,relation.legacy_id,relation.id::text));
  end if;
  return jsonb_build_object('status',next_status);
end
$$;

create function lifeos_private.social_update_flags(owner_id uuid,patch jsonb)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  p public.social_privacy;
begin
  if jsonb_typeof(patch) is distinct from 'object' or patch='{}'::jsonb or exists(
    select 1 from jsonb_each(patch) where not lifeos_private.social_flags(owner_id) ? key or jsonb_typeof(value)<>'boolean'
  ) then raise exception 'Invalid privacy patch' using errcode='22023'; end if;
  insert into public.social_privacy(user_id) values(owner_id) on conflict(user_id) do nothing;
  select (jsonb_populate_record(s,patch)).* into p from public.social_privacy s where s.user_id=owner_id;
  update public.social_privacy set discoverable=p.discoverable,allow_friend_requests=p.allow_friend_requests,
    show_xp=p.show_xp,show_achievements=p.show_achievements,show_streak=p.show_streak,show_activity=p.show_activity,
    show_workout_history=p.show_workout_history,show_records=p.show_records,show_skills=p.show_skills,show_rank=p.show_rank,
    updated_at=statement_timestamp() where user_id=owner_id;
  return to_jsonb(p)-array['user_id','updated_at'];
end
$$;

create function lifeos_private.social_mark_read(owner_id uuid,notification uuid)
returns jsonb language plpgsql volatile set search_path = '' as $$
declare
  changed integer;
begin
  if notification is not null and not exists(
    select 1 from lifeos_private.social_visible_notifications(owner_id) n where n.id=notification
  ) then raise no_data_found; end if;
  update public.social_notifications n set is_read=true,read_at=statement_timestamp()
  from lifeos_private.social_visible_notifications(owner_id) v
  where n.user_id=owner_id and n.id=v.id and not n.is_read and (notification is null or n.id=notification);
  get diagnostics changed=row_count;
  return jsonb_build_object('changed',changed);
end
$$;

create function lifeos_private.social_read(owner_id uuid,action text,data jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  result jsonb;
  query text := lower(btrim(data->>'query'));
  page_offset integer := coalesce((data->>'offset')::integer,0);
  page_size integer := coalesce((data->>'limit')::integer,50);
begin
  case action
    when 'getSocialPrivacy' then result := lifeos_private.social_flags(owner_id);
    when 'searchSocialUsers' then
      if coalesce(char_length(query),0) not between 2 and 100 then
        raise exception 'Invalid social search' using errcode='22023';
      end if;
      select coalesce(jsonb_agg(row_data order by name,public_id),'[]'::jsonb) into result from (
        select p.display_name as name,p.public_id,lifeos_private.social_profile_view(p)||jsonb_build_object(
          'allowFriendRequests',flags.data->'allow_friend_requests','status',coalesce((lifeos_private.social_pair(owner_id,p.user_id)).status,'none')) as row_data
        from public.social_profiles p cross join lateral (select lifeos_private.social_flags(p.user_id) as data) flags
        where p.user_id<>owner_id and (strpos(lower(p.display_name),query)>0 or lower(p.public_id)=query)
          and flags.data->'discoverable'='true'::jsonb and not lifeos_private.social_blocked(owner_id,p.user_id)
        order by p.display_name,p.public_id limit 30
      ) page;
    when 'getFriends','getFriendRequests' then
      select coalesce(jsonb_agg(jsonb_build_object('status',state,'direction',r.direction,
        'profile',r.profile,'updatedAt',r.updated_at) order by r.updated_at desc,r.profile->>'publicId'),'[]'::jsonb) into result
      from (select case when action='getFriends' then 'accepted' else 'pending' end as state) s
      cross join lateral lifeos_private.social_relations(owner_id,s.state) r;
    when 'getBlockedUsers' then
      select coalesce(jsonb_agg(lifeos_private.social_profile_view(p) order by b.created_at desc,p.public_id),'[]'::jsonb)
      into result from public.social_blocks b join public.social_profiles p on p.user_id=b.blocked_id where b.blocker_id=owner_id;
    when 'getSocialHome' then
      result := jsonb_build_object('friends',(select count(*) from lifeos_private.social_relations(owner_id,'accepted')),
        'incoming',(select count(*) from lifeos_private.social_relations(owner_id,'pending') where direction='incoming'),
        'unread',(select count(*) from lifeos_private.social_visible_notifications(owner_id) where not is_read));
    when 'getSocialNotifications' then
      if page_offset not between 0 and 1000000 or page_size not between 1 and 50 then
        raise exception 'Invalid notification page' using errcode='22023';
      end if;
      with visible as materialized (select * from lifeos_private.social_visible_notifications(owner_id)),
      page as (select * from visible order by is_read,created_at desc,id offset page_offset limit page_size)
      select jsonb_build_object('unread',(select count(*) from visible where not is_read),'items',coalesce(
        jsonb_agg(jsonb_build_object('id',id,'type',type,'isRead',is_read,'createdAt',created_at,
          'actor',jsonb_build_object('publicId',public_id,'displayName',display_name)) order by is_read,created_at desc,id),'[]'::jsonb),
        'nextOffset',page_offset+count(*),'hasMore',page_offset+count(*)<(select count(*) from visible))
      into result from page;
    else raise exception 'Unknown social read' using errcode='22023';
  end case;
  return result;
end
$$;

revoke all on function lifeos_private.social_profile_view(public.social_profiles),lifeos_private.social_own_profile(uuid),
  lifeos_private.social_flags(uuid),lifeos_private.social_blocked(uuid,uuid),lifeos_private.social_pair(uuid,uuid),
  lifeos_private.social_relations(uuid,text),lifeos_private.social_visible_notifications(uuid),
  lifeos_private.social_notify(uuid,uuid,text,text),lifeos_private.social_change(uuid,uuid,text),
  lifeos_private.social_update_flags(uuid,jsonb),lifeos_private.social_mark_read(uuid,uuid),
  lifeos_private.social_read(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function lifeos_private.social_profile_view(public.social_profiles),lifeos_private.social_own_profile(uuid),
  lifeos_private.social_flags(uuid),lifeos_private.social_blocked(uuid,uuid),lifeos_private.social_pair(uuid,uuid),
  lifeos_private.social_relations(uuid,text),lifeos_private.social_visible_notifications(uuid),
  lifeos_private.social_notify(uuid,uuid,text,text),lifeos_private.social_change(uuid,uuid,text),
  lifeos_private.social_update_flags(uuid,jsonb),lifeos_private.social_mark_read(uuid,uuid),
  lifeos_private.social_read(uuid,text,jsonb) to service_role;

commit;
