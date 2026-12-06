-- -----------------------------------------------------------------------------
-- 0429 — Trabzone Admin Android APK'sı için depolama kovası ve okuma politikası
--
-- `admin-app` kovası gizlidir; paneldeki "Android APK" butonu imzalı bağlantı
-- üretir. createSignedUrl isteği storage.objects üzerinde SELECT politikasına
-- takılır — bu yüzden okuma yalnızca admin/super_admin rollerine açıktır.
-- -----------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'admin-app',
  'admin-app',
  false,
  52428800,
  array['application/vnd.android.package-archive', 'application/octet-stream']
)
on conflict (id) do nothing;

drop policy if exists admin_app_read on storage.objects;
create policy admin_app_read
  on storage.objects for select to authenticated
  using (bucket_id = 'admin-app' and public.is_admin());
