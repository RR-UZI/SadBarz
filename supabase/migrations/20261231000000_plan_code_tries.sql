-- Wrong plan codes: after 5 wrong codes in an hour, redeem_plan_code answers { error: 'too_many', minutes }
-- until the oldest of those 5 is an hour old, so nobody can try codes one after another until one works.
-- A wrong code also answers how many tries are left ({ error: 'not_found', left }).
-- Run once in Supabase > SQL Editor (after 20261028000000_plan_codes.sql).

create table if not exists public.plan_code_misses (
  user_id uuid not null references auth.users (id) on delete cascade,
  tried_at timestamptz not null default now()
);
create index if not exists plan_code_misses_user_time on public.plan_code_misses (user_id, tried_at desc);

-- Only redeem_plan_code (security definer) reads and writes it; the app can't.
alter table public.plan_code_misses enable row level security;
revoke all on public.plan_code_misses from anon, authenticated;

-- Redeem a code. Answers { error: 'auth' | 'not_found' | 'limit' | 'too_many', next?, left?, minutes? } or
-- { code, weeks, progression, days: [{ day, routine }], exercises } with the
-- exercises the routines use (so the original athlete's own exercises come along).
-- Redeeming the same plan again (or your own plan) is free and doesn't count.
create or replace function public.redeem_plan_code(plan_code text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  meta jsonb := coalesce(auth.jwt() -> 'app_metadata', '{}'::jsonb);
  unlimited boolean := coalesce(meta ->> 'plan', '') = 'pro' or coalesce((meta ->> 'admin')::boolean, false);
  tz constant text := 'America/Mexico_City';
  month_start timestamptz := date_trunc('month', now() at time zone tz) at time zone tz;
  wanted text := upper(regexp_replace(coalesce(plan_code, ''), '[^A-Za-z0-9]', '', 'g'));
  found_plan record;
  used int;
  misses int;
  wait_until timestamptz;
  ids text[];
begin
  if me is null then
    return jsonb_build_object('error', 'auth');
  end if;
  -- "SB-7K4QXM", "sb 7k4qxm" and "7K4QXM" are the same code.
  if length(wanted) = 8 and left(wanted, 2) = 'SB' then
    wanted := substr(wanted, 3);
  end if;
  wanted := 'SB-' || wanted;

  -- 5 wrong codes in an hour, then wait until the oldest of them is an hour old.
  select count(*), min(m.tried_at) + interval '1 hour' into misses, wait_until
    from public.plan_code_misses m
    where m.user_id = me and m.tried_at > now() - interval '1 hour';
  if misses >= 5 then
    return jsonb_build_object('error', 'too_many', 'minutes', greatest(1, ceil(extract(epoch from wait_until - now()) / 60))::int);
  end if;

  select p.id, p.user_id, p.code, p.weeks, coalesce(p.approved_plan, p.plan) as plan, p.input
    into found_plan
    from public.coach_plans p
    where p.code = wanted and p.status = 'approved';
  if not found then
    delete from public.plan_code_misses m where m.user_id = me and m.tried_at < now() - interval '1 day';
    insert into public.plan_code_misses (user_id) values (me);
    return jsonb_build_object('error', 'not_found', 'left', greatest(0, 4 - misses));
  end if;

  if found_plan.user_id <> me and not exists (select 1 from public.plan_redemptions r where r.user_id = me and r.plan_id = found_plan.id) then
    if not unlimited then
      select count(*) into used from public.plan_redemptions r where r.user_id = me and r.redeemed_at >= month_start;
      if used >= 1 then
        return jsonb_build_object('error', 'limit', 'next', to_char((month_start + interval '1 month') at time zone tz, 'YYYY-MM-DD'));
      end if;
    end if;
    insert into public.plan_redemptions (user_id, plan_id) values (me, found_plan.id);
  end if;

  select array_agg(distinct x.id) into ids from (
    select it ->> 'exerciseId' as id
      from jsonb_array_elements(coalesce(found_plan.plan -> 'days', '[]')) d,
           jsonb_array_elements(coalesce(d -> 'routine' -> 'blocks', '[]')) b,
           jsonb_array_elements(coalesce(b -> 'items', '[]')) it
    union all
    select it ->> 'exerciseId'
      from jsonb_array_elements(coalesce(found_plan.plan -> 'days', '[]')) d,
           jsonb_array_elements(coalesce(d -> 'routine' -> 'blocks', '[]')) b,
           jsonb_array_elements(coalesce(b -> 'rows', '[]')) r,
           jsonb_array_elements(coalesce(r -> 'items', '[]')) it
  ) x;

  return jsonb_build_object(
    'code', found_plan.code,
    'weeks', found_plan.weeks,
    'progression', coalesce(found_plan.plan -> 'progression', '""'),
    'days', coalesce(found_plan.plan -> 'days', '[]'),
    'exercises', coalesce((
      select jsonb_agg(e) from jsonb_array_elements(coalesce(found_plan.input -> 'exercises', '[]')) e
      where e ->> 'id' = any(coalesce(ids, '{}'))
    ), '[]')
  );
end $$;

revoke all on function public.redeem_plan_code(text) from public, anon;
grant execute on function public.redeem_plan_code(text) to authenticated;
