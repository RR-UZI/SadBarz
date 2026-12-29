-- Reminders to Uzi when a plan is waiting for his review (supabase/functions/plan-reminders).
-- An email as soon as a plan reaches 'review', then one a day (9 AM Mexico City time) while it still waits.
-- Run once in Supabase > SQL Editor (running it again is safe). Then turn on the schedule at the bottom.

-- When the first email about this version of the plan went out, and the last reminder.
alter table public.coach_plans add column if not exists notified_at timestamptz;
alter table public.coach_plans add column if not exists reminded_at timestamptz;

-- A plan that comes back to 'review' (Uzi sent it back with a note and the coach rewrote it, or it was
-- written again) is new to him: it gets its own first email.
create or replace function public.coach_plans_review_reset() returns trigger
language plpgsql as $$
begin
  if new.status = 'review' and old.status is distinct from 'review' then
    new.notified_at := null;
    new.reminded_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists coach_plans_review_reset on public.coach_plans;
create trigger coach_plans_review_reset before update of status on public.coach_plans
  for each row execute function public.coach_plans_review_reset();

-- Who gets the emails: every admin account's email. Only the server key can call it.
create or replace function public.admin_emails()
returns table (email text)
language sql stable security definer set search_path = '' as $$
  select u.email::text from auth.users u
  where coalesce((u.raw_app_meta_data ->> 'admin')::boolean, false) and u.email is not null;
$$;

revoke all on function public.admin_emails() from public, anon, authenticated;
grant execute on function public.admin_emails() to service_role;

-- The schedule: every 15 minutes the database calls the function, which sends what is due (nothing, most of
-- the time). Needs the pg_cron and pg_net extensions (Database > Extensions; both are included in Supabase).
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('plan-reminders') where exists (select 1 from cron.job where jobname = 'plan-reminders');
select cron.schedule(
  'plan-reminders',
  '*/15 * * * *',
  $$ select net.http_post(
       url := 'https://tdfslnfurzqryyecxfik.supabase.co/functions/v1/plan-reminders',
       headers := '{"Content-Type": "application/json"}'::jsonb,
       body := '{}'::jsonb
     ) $$
);
