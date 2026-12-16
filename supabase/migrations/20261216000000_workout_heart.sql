-- Workout heart rate: each workout's heart rate from Google Health (Fitbit, Pixel Watch), lined up with its
-- blocks, sets and rests, for the workout's page and the coach. Written by the health-google Edge Function
-- (server key) when the app asks for a finished workout's heart rate.
-- Run once in Supabase > SQL Editor.

create table if not exists public.workout_heart (
  user_id uuid not null references auth.users (id) on delete cascade,
  workout_id text not null, -- the workout's id in the app (user_data)
  started_at timestamptz not null,
  duration_sec int not null,
  samples jsonb not null, -- [[seconds from the start, bpm], ...] every 5 seconds
  summary jsonb not null, -- avg, max, zones, peak, each block, the recovery in each rest
  calories int, -- kcal burned during the workout
  updated_at timestamptz not null default now(),
  primary key (user_id, workout_id)
);

create index if not exists workout_heart_recent on public.workout_heart (user_id, started_at desc);

alter table public.workout_heart enable row level security;

-- An athlete sees their own workouts' heart rate; admins (Uzi) see everyone's.
drop policy if exists "workout_heart read" on public.workout_heart;
create policy "workout_heart read" on public.workout_heart
  for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));

-- Only the Edge Function writes (server key).
grant select on public.workout_heart to authenticated;
