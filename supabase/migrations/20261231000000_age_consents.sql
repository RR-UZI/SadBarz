-- A record of each age answer and, for athletes 13 to 17, the parent or guardian who accepted the terms
-- and privacy notice for them (src/lib/ageCheck.ts, saved by saveAgeCheck in src/store/Auth.tsx).
-- The same answer also lives in the account's metadata (age_check), which is what the app reads; this
-- table is the proof: the athlete can add a row and read their own, but never change or delete one.
-- Rows go away with the account (on delete cascade), like the rest of the athlete's data.

create table if not exists public.age_consents (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  birth_year int not null check (birth_year between 1900 and 3000),
  birth_month int not null check (birth_month between 1 and 12),
  answered_at timestamptz,
  terms_version int not null,
  guardian_name text,
  guardian_email text,
  guardian_accepted_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists age_consents_user_id on public.age_consents (user_id);

alter table public.age_consents enable row level security;

drop policy if exists "Users add their own age record" on public.age_consents;
create policy "Users add their own age record" on public.age_consents
  for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists "Users read their own age records" on public.age_consents;
create policy "Users read their own age records" on public.age_consents
  for select to authenticated using ((select auth.uid()) = user_id);

-- No update or delete policy: a record can't be changed once it's written.
revoke all on public.age_consents from anon;
grant select, insert on public.age_consents to authenticated;
