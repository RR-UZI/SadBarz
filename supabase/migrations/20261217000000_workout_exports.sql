-- Workouts saved in Google Health: which SadBarz workouts the health-google Edge Function already saved
-- there as a Calisthenics session, so each one is saved once. Only the server key reads and writes it.
-- Run once in Supabase > SQL Editor.

create table if not exists public.workout_exports (
  user_id uuid not null references auth.users (id) on delete cascade,
  workout_id text not null, -- the workout's id in the app (user_data)
  google_name text, -- the session in Google Health (users/.../dataTypes/exercise/dataPoints/...)
  exported_at timestamptz not null default now(),
  primary key (user_id, workout_id)
);

alter table public.workout_exports enable row level security;
revoke all on public.workout_exports from anon, authenticated;
