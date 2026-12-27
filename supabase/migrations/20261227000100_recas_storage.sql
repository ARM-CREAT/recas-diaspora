-- ============================================================
-- RECAS — stockage des photos, vidéos et fichiers (Supabase Storage)
-- Un seul bucket public en lecture « recas-media » ; seul l'administrateur
-- (app_metadata.role = 'admin') peut envoyer, remplacer ou supprimer.
-- 50 Mo max par fichier = limite du plan gratuit (augmentez si vous passez au plan Pro).
-- ============================================================
insert into storage.buckets (id, name, public, file_size_limit)
values ('recas-media', 'recas-media', true, 52428800)
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit;

drop policy if exists recas_media_admin_insert on storage.objects;
create policy recas_media_admin_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'recas-media' and public.recas_is_admin());

drop policy if exists recas_media_admin_select on storage.objects;
create policy recas_media_admin_select on storage.objects for select to authenticated
  using (bucket_id = 'recas-media' and public.recas_is_admin());

drop policy if exists recas_media_admin_update on storage.objects;
create policy recas_media_admin_update on storage.objects for update to authenticated
  using (bucket_id = 'recas-media' and public.recas_is_admin())
  with check (bucket_id = 'recas-media' and public.recas_is_admin());

drop policy if exists recas_media_admin_delete on storage.objects;
create policy recas_media_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'recas-media' and public.recas_is_admin());
