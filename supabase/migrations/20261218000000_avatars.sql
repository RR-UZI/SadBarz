-- Profile photos at full size: a public bucket "avatars" with one folder per athlete (named by their user
-- id). The app uploads <user id>/<time picked>.jpg and a small copy stays in user_data, so syncing stays
-- light (src/lib/avatarStore.ts). Anyone with a photo's address can see it (like any profile photo); only
-- its owner can add, change, list or delete files in their folder. delete-account removes the folder.
-- Run once in Supabase > SQL Editor.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 2097152, array['image/jpeg'])
on conflict (id) do update set public = true, file_size_limit = 2097152, allowed_mime_types = array['image/jpeg'];

drop policy if exists "avatars: read own folder" on storage.objects;
create policy "avatars: read own folder" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "avatars: add to own folder" on storage.objects;
create policy "avatars: add to own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "avatars: change own folder" on storage.objects;
create policy "avatars: change own folder" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "avatars: delete from own folder" on storage.objects;
create policy "avatars: delete from own folder" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
