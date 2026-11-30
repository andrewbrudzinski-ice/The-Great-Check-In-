-- ============================================================================
-- Profile photos. Already part of schema.sql; run this file once if you set up
-- the database before it existed. Idempotent.
--
-- A public "avatars" bucket in Supabase Storage. Photos are small square JPEGs
-- (the app shrinks them on the phone first). Anyone with a photo's link can
-- view it, like most apps' profile pictures. Each player can only add, replace
-- or delete photos in their own folder; the club owner can for anyone (the
-- owner can already edit anyone's name and avatar).
-- ============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = true,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "avatars: players see" on storage.objects;
create policy "avatars: players see" on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars' and public.is_player());

drop policy if exists "avatars: add own" on storage.objects;
create policy "avatars: add own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_owner()));

drop policy if exists "avatars: replace own" on storage.objects;
create policy "avatars: replace own" on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_owner()))
  with check (bucket_id = 'avatars' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_owner()));

drop policy if exists "avatars: delete own" on storage.objects;
create policy "avatars: delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_owner()));
