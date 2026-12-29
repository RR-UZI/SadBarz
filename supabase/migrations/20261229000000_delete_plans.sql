-- Admins can delete a plan from the review screen (any status). Run once in Supabase > SQL Editor
-- (running it again is safe). Deleting also removes who redeemed its code (plan_redemptions cascades);
-- routines already added from the code stay in those people's Rutinas. The athlete falls back to their
-- previous approved plan, if any.

drop policy if exists "Admins delete plans" on public.coach_plans;
create policy "Admins delete plans" on public.coach_plans
  for delete to authenticated using ((select public.is_admin()));

grant delete on public.coach_plans to authenticated;
