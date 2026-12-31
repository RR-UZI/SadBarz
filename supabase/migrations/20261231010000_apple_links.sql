-- Sign in with Apple: the token Apple gives SadBarz for each athlete who signs in with Apple, kept only so that
-- deleting the account can tell Apple to remove SadBarz from their Apple account (Apple asks for this).
-- Written and read only by the apple-link and delete-account Edge Functions (server key): no policy lets the
-- app read it. Run once in Supabase > SQL Editor.

create table if not exists public.apple_links (
  user_id uuid primary key references auth.users (id) on delete cascade,
  refresh_token text not null,
  updated_at timestamptz not null default now()
);

alter table public.apple_links enable row level security;
-- No policies on purpose: with row level security on and no policy, only the server key can use the table.
