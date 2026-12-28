begin;

insert into public.users (id,display_name,timezone) values
  ('00000000-0000-4000-8000-000000000951','Synthetic streak','America/New_York'),
  ('00000000-0000-4000-8000-000000000952','Synthetic future goal','UTC');
select lifeos_private.rpg_catalog();

do $$
declare
  owner uuid := '00000000-0000-4000-8000-000000000951';
  other uuid := '00000000-0000-4000-8000-000000000952';
  first_goal jsonb := lifeos_private.rpg_set_goal(owner,1,'2026-03-02T05:30Z');
  later_goal jsonb := lifeos_private.rpg_set_goal(other,3,'2026-03-03T10:00Z');
  next_goal jsonb;
begin
  if first_goal->>'effectiveFrom'<>'2026-03-02' or later_goal->>'effectiveFrom'<>'2026-03-09' then
    raise exception 'First goal was not scheduled in local time';
  end if;
  next_goal := lifeos_private.rpg_set_goal(owner,2,'2026-03-23T12:00Z');
  if next_goal->>'effectiveFrom'<>'2026-03-30' then raise exception 'Goal change was not deferred'; end if;
  if lifeos_private.rpg_set_goal(owner,1,'2026-03-23T12:01Z')->>'goalId' <> next_goal->>'goalId' then
    raise exception 'Rescheduling duplicated the pending goal';
  end if;
end
$$;

insert into public.workouts(user_id,started_at,finished_at,status) values
  ('00000000-0000-4000-8000-000000000951','2026-03-09T03:00Z','2026-03-09T03:30Z','completed'),
  ('00000000-0000-4000-8000-000000000951','2026-03-15T10:00Z','2026-03-15T11:00Z','completed'),
  ('00000000-0000-4000-8000-000000000951','2026-03-21T10:00Z','2026-03-21T11:00Z','completed'),
  ('00000000-0000-4000-8000-000000000951','2026-03-25T10:00Z','2026-03-25T11:00Z','completed');

do $$
declare
  owner uuid := '00000000-0000-4000-8000-000000000951';
  status jsonb;
  calendar jsonb;
begin
  perform lifeos_private.rpg_close_weeks(owner,'2026-03-09T03:50Z');
  if exists(select 1 from public.streak_weeks where user_id=owner) then raise exception 'Week closed before local Monday'; end if;
  status := lifeos_private.rpg_streak_status(owner,'2026-03-09T03:50Z');
  if not status @> '{"currentStreak":1,"closedStreak":0,"weekStart":"2026-03-02"}' then
    raise exception 'Open week state mismatch: %',status;
  end if;
  perform lifeos_private.rpg_close_weeks(owner,'2026-03-30T04:05Z');
  perform lifeos_private.rpg_close_weeks(owner,'2026-03-30T04:06Z');
  if (select count(*) from public.streak_weeks where user_id=owner)<>4
    or (select sum(xp_amount) from public.xp_ledger where user_id=owner and source_module='streak') is distinct from 125
    or (select sum(xp_amount) from public.skill_xp_ledger where user_id=owner and source_module='streak') is distinct from 200 then
    raise exception 'Successful finalized weeks or repeat guards mismatch';
  end if;
  calendar := lifeos_private.rpg_calendar(owner,5,'2026-03-30T04:06Z');
  if not calendar#>'{weeks,0}' @> '{"weekStart":"2026-03-02","status":"success","completedWorkouts":1}'
    or not calendar#>'{weeks,0,days,6}' @> '{"date":"2026-03-08","completedWorkouts":1}'
    or not calendar#>'{weeks,4,days,1}' @> '{"isFuture":true}' then
    raise exception 'Calendar and DST boundary mismatch: %',calendar;
  end if;
  perform lifeos_private.rpg_close_weeks(owner,'2026-04-06T04:05Z');
  status := lifeos_private.rpg_streak_status(owner,'2026-04-06T04:05Z');
  if not status @> '{"currentStreak":0,"closedStreak":0,"bestStreak":4}' then raise exception 'Missed week did not reset the streak'; end if;
end
$$;

rollback;
