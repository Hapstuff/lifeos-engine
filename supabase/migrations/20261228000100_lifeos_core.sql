begin;

create schema lifeos_private;
revoke all on schema lifeos_private from public, anon, authenticated;
grant usage on schema lifeos_private to authenticated, service_role;

create domain public.nonnegative_measure as numeric
  check (value >= 0 and value < 'Infinity'::numeric);

create table public.users (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  display_name text not null check (btrim(display_name) <> ''),
  timezone text not null check (btrim(timezone) <> ''),
  created_at timestamptz not null default now()
);

create table lifeos_private.user_identities (
  user_id uuid primary key references public.users(id),
  auth_user_id uuid unique references auth.users(id) on delete set null,
  telegram_id text unique check (telegram_id ~ '^[1-9][0-9]*$')
);

create function lifeos_private.current_user_id()
returns uuid
language sql stable security definer
set search_path = ''
as $$
  select i.user_id
  from lifeos_private.user_identities i
  where i.auth_user_id = (select auth.uid())
$$;

revoke all on function lifeos_private.current_user_id() from public, anon, authenticated;
grant execute on function lifeos_private.current_user_id() to authenticated;

create table public.settings (
  user_id uuid not null references public.users(id),
  setting_key text not null check (btrim(setting_key) <> ''),
  setting_value text not null,
  primary key (user_id, setting_key)
);

create table public.exercises (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  name text not null check (btrim(name) <> ''),
  muscle_group text not null,
  equipment text not null,
  tracking_type text not null check (tracking_type in ('weight_reps', 'reps', 'time', 'distance_time')),
  default_rest_sec integer not null check (default_rest_sec >= 0),
  load_basis text not null check (btrim(load_basis) <> '')
);

create table public.progression_rules (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  method text not null check (btrim(method) <> ''),
  weight_step_kg public.nonnegative_measure,
  stall_sessions integer check (stall_sessions > 0),
  notes text
);

create table public.programs (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  user_id uuid not null references public.users(id),
  name text not null check (btrim(name) <> ''),
  status text not null check (status in ('active', 'archived', 'free')),
  unique (user_id, id)
);

create table public.program_days (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  user_id uuid not null,
  program_id uuid not null,
  day_order integer not null check (day_order >= 0),
  name text not null check (btrim(name) <> ''),
  archived_at timestamptz,
  unique (user_id, id),
  foreign key (user_id, program_id) references public.programs(user_id, id),
  check (archived_at is not null or day_order > 0)
);

create table public.program_exercises (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  user_id uuid not null,
  day_id uuid not null,
  exercise_id uuid not null references public.exercises(id),
  exercise_order integer not null check (exercise_order >= 0),
  target_sets integer check (target_sets > 0),
  rep_min integer check (rep_min >= 0),
  rep_max integer check (rep_max >= 0),
  target_weight_kg public.nonnegative_measure,
  planned_rest_sec integer check (planned_rest_sec >= 0),
  rule_id uuid references public.progression_rules(id),
  archived_at timestamptz,
  unique (user_id, day_id, exercise_id, id),
  foreign key (user_id, day_id) references public.program_days(user_id, id),
  check (rep_min <= rep_max),
  check (archived_at is not null or exercise_order > 0)
);

create table public.workouts (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  user_id uuid not null references public.users(id),
  day_id uuid,
  started_at timestamptz not null,
  finished_at timestamptz,
  status text not null check (status in ('active', 'completed', 'cancelled')),
  notes text,
  unique (user_id, id),
  unique (user_id, id, day_id),
  foreign key (user_id, day_id) references public.program_days(user_id, id),
  check ((status = 'active') = (finished_at is null)),
  check (finished_at >= started_at)
);

create table public.workout_sets (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  user_id uuid not null,
  workout_id uuid not null,
  day_id uuid,
  exercise_id uuid not null references public.exercises(id),
  plan_exercise_id uuid,
  set_number integer not null check (set_number > 0),
  set_type text not null check (set_type in ('warmup', 'working')),
  weight_kg public.nonnegative_measure,
  reps integer check (reps >= 0),
  duration_sec public.nonnegative_measure,
  distance_m public.nonnegative_measure,
  rir public.nonnegative_measure,
  technique_ok boolean,
  set_started_at timestamptz,
  set_finished_at timestamptz,
  planned_rest_sec integer check (planned_rest_sec >= 0),
  actual_rest_sec public.nonnegative_measure,
  rest_ended_at timestamptz,
  notes text,
  foreign key (user_id, workout_id) references public.workouts(user_id, id),
  foreign key (user_id, workout_id, day_id) references public.workouts(user_id, id, day_id),
  foreign key (user_id, day_id, exercise_id, plan_exercise_id)
    references public.program_exercises(user_id, day_id, exercise_id, id),
  check (plan_exercise_id is null or day_id is not null),
  check (set_finished_at >= set_started_at),
  check (rest_ended_at >= set_finished_at)
);

create table public.body_metrics (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  user_id uuid not null references public.users(id),
  measured_at timestamptz not null,
  body_weight_kg public.nonnegative_measure check (body_weight_kg > 0),
  waist_cm public.nonnegative_measure check (waist_cm > 0),
  notes text
);

create table public.attributes (
  attribute_key text primary key check (attribute_key in ('STR', 'END', 'DIS', 'INT', 'MAS')),
  name text not null,
  description text,
  base_value integer not null check (base_value > 0),
  icon_key text,
  color text,
  sort_order integer not null check (sort_order >= 0)
);

create table public.skills (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique check (legacy_id is distinct from 'SK004'),
  name text not null,
  description text,
  attribute_key text not null references public.attributes(attribute_key),
  source_module text not null check (source_module in ('training', 'streak', 'goals', 'habits', 'health')),
  icon_key text,
  color text,
  is_active boolean not null default false,
  sort_order integer not null check (sort_order >= 0)
);

create table public.ranks (
  rank_id text primary key,
  name text not null,
  min_level integer not null unique check (min_level > 0),
  description text,
  icon_key text,
  color text,
  sort_order integer not null check (sort_order >= 0)
);

create table public.xp_ledger (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  user_id uuid not null references public.users(id),
  source_module text not null check (source_module in ('training', 'streak')),
  source_type text not null check (btrim(source_type) <> ''),
  source_id text not null check (btrim(source_id) <> ''),
  event_key text not null check (btrim(event_key) <> ''),
  xp_amount integer not null check (xp_amount > 0),
  description text,
  earned_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (user_id, event_key)
);

create table public.skill_xp_ledger (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  user_id uuid not null references public.users(id),
  skill_id uuid not null references public.skills(id),
  source_module text not null check (source_module in ('training', 'streak')),
  source_type text not null check (btrim(source_type) <> ''),
  source_id text not null check (btrim(source_id) <> ''),
  event_key text not null check (btrim(event_key) <> ''),
  xp_amount integer not null check (xp_amount > 0),
  description text,
  earned_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (user_id, event_key)
);

create table public.streak_goals (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  user_id uuid not null references public.users(id),
  weekly_target integer not null check (weekly_target between 1 and 7),
  effective_from date not null check (extract(isodow from effective_from) = 1),
  created_at timestamptz not null default now(),
  unique (user_id, id),
  unique (user_id, effective_from)
);

create table public.streak_weeks (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  user_id uuid not null,
  week_start date not null check (extract(isodow from week_start) = 1),
  week_end date not null check (week_end = week_start + 6),
  goal_id uuid not null,
  weekly_target integer not null check (weekly_target between 1 and 7),
  completed_workouts integer not null check (completed_workouts >= 0),
  status text not null check (status in ('success', 'missed')),
  streak_after integer not null check (streak_after >= 0),
  closed_at timestamptz not null,
  unique (user_id, week_start),
  foreign key (user_id, goal_id) references public.streak_goals(user_id, id),
  check ((status = 'success') = (completed_workouts >= weekly_target)),
  check ((status = 'success') = (streak_after > 0))
);

create table public.social_profiles (
  user_id uuid primary key references public.users(id),
  public_id text not null unique check (btrim(public_id) <> ''),
  display_name text not null check (btrim(display_name) <> ''),
  bio text,
  avatar_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.social_privacy (
  user_id uuid primary key references public.users(id),
  discoverable boolean not null default true,
  allow_friend_requests boolean not null default true,
  show_xp boolean not null default true,
  show_achievements boolean not null default true,
  show_streak boolean not null default true,
  show_activity boolean not null default true,
  show_workout_history boolean not null default true,
  show_records boolean not null default true,
  show_skills boolean not null default false,
  show_rank boolean not null default false,
  updated_at timestamptz not null default now()
);

create table public.friendships (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  requester_id uuid not null references public.users(id),
  recipient_id uuid not null references public.users(id),
  status text not null check (status in ('pending', 'accepted', 'declined', 'cancelled', 'removed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  accepted_at timestamptz,
  check (requester_id <> recipient_id),
  check (status <> 'accepted' or accepted_at is not null)
);

create table public.social_blocks (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  blocker_id uuid not null references public.users(id),
  blocked_id uuid not null references public.users(id),
  created_at timestamptz not null default now(),
  unique (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create table public.social_notifications (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  user_id uuid not null references public.users(id),
  actor_id uuid references public.users(id),
  type text not null check (btrim(type) <> ''),
  source_id text,
  event_key text not null check (btrim(event_key) <> ''),
  is_read boolean not null default false,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (user_id, event_key),
  check (is_read = (read_at is not null))
);

create unique index program_days_live_order_idx
  on public.program_days (user_id, program_id, day_order) where archived_at is null;
create unique index program_exercises_live_order_idx
  on public.program_exercises (user_id, day_id, exercise_order) where archived_at is null;
create unique index workouts_one_active_idx
  on public.workouts (user_id) where status = 'active';
create index workouts_history_idx on public.workouts (user_id, finished_at desc, id)
  where status = 'completed';
create index workout_sets_workout_idx on public.workout_sets (user_id, workout_id, set_number);
create index body_metrics_recent_idx on public.body_metrics (user_id, measured_at desc, id);
create index xp_ledger_recent_idx on public.xp_ledger (user_id, earned_at desc, id);
create index skill_xp_ledger_recent_idx on public.skill_xp_ledger (user_id, skill_id, earned_at desc, id);
create unique index friendships_pair_idx on public.friendships
  (least(requester_id, recipient_id), greatest(requester_id, recipient_id));
create index friendships_requester_idx on public.friendships (requester_id, status, updated_at desc);
create index friendships_recipient_idx on public.friendships (recipient_id, status, updated_at desc);
create index social_notifications_unread_idx on public.social_notifications (user_id, created_at desc, id)
  where not is_read;

-- Supabase may grant public-schema tables to API roles by default. Replace
-- inherited defaults on these tables with the access specified here.
do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'users', 'settings', 'exercises', 'progression_rules', 'programs', 'program_days',
    'program_exercises', 'workouts', 'workout_sets', 'body_metrics', 'attributes',
    'skills', 'ranks', 'xp_ledger', 'skill_xp_ledger', 'streak_goals', 'streak_weeks',
    'social_profiles', 'social_privacy', 'friendships', 'social_blocks', 'social_notifications'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', table_name);
    execute format('grant select, insert, update, delete on table public.%I to service_role', table_name);
  end loop;

  foreach table_name in array array[
    'settings', 'programs', 'program_days', 'program_exercises', 'workouts', 'workout_sets',
    'body_metrics', 'xp_ledger', 'skill_xp_ledger', 'streak_goals', 'streak_weeks',
    'social_profiles', 'social_privacy'
  ] loop
    execute format('grant select on table public.%I to authenticated', table_name);
    execute format(
      'create policy owner_read on public.%I for select to authenticated using
       (user_id = (select lifeos_private.current_user_id()))', table_name);
  end loop;

  foreach table_name in array array['exercises', 'progression_rules', 'attributes', 'skills', 'ranks'] loop
    execute format('grant select on table public.%I to authenticated', table_name);
    execute format(
      'create policy catalog_read on public.%I for select to authenticated using
       ((select lifeos_private.current_user_id()) is not null)', table_name);
  end loop;
end
$$;

alter table lifeos_private.user_identities enable row level security;
revoke all on lifeos_private.user_identities from public, anon, authenticated, service_role;
grant select, insert, update, delete on lifeos_private.user_identities to service_role;

grant select on public.users to authenticated;
create policy owner_read on public.users for select to authenticated
  using (id = (select lifeos_private.current_user_id()));

grant insert, update, delete on public.settings to authenticated;
create policy owner_insert on public.settings for insert to authenticated
  with check (user_id = (select lifeos_private.current_user_id()));
create policy owner_update on public.settings for update to authenticated
  using (user_id = (select lifeos_private.current_user_id()))
  with check (user_id = (select lifeos_private.current_user_id()));
create policy owner_delete on public.settings for delete to authenticated
  using (user_id = (select lifeos_private.current_user_id()));

-- A specific lookup exposes only public fields. Raw relationships, blocks
-- and notifications are reserved for the server and future projections.
create function public.lookup_social_profile(target_public_id text)
returns table (public_id text, display_name text, bio text, avatar_key text)
language sql stable security definer
set search_path = ''
as $$
  with caller as (select lifeos_private.current_user_id() as id)
  select p.public_id, p.display_name, p.bio, p.avatar_key
  from public.social_profiles p
  cross join caller c
  left join public.social_privacy privacy on privacy.user_id = p.user_id
  where c.id is not null and p.public_id = target_public_id
    and (p.user_id = c.id or (
      not exists (
        select 1 from public.social_blocks b
        where (b.blocker_id = c.id and b.blocked_id = p.user_id)
           or (b.blocker_id = p.user_id and b.blocked_id = c.id)
      )
      and (
        privacy.discoverable is true
        or exists (
          select 1 from public.friendships f
          where least(f.requester_id, f.recipient_id) = least(c.id, p.user_id)
            and greatest(f.requester_id, f.recipient_id) = greatest(c.id, p.user_id)
            and f.status = 'accepted'
        )
      )
    ))
$$;

revoke all on function public.lookup_social_profile(text) from public, anon, authenticated;
grant execute on function public.lookup_social_profile(text) to authenticated;

commit;
