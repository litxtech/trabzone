-- 0376: hesap silme envanter sorgusu 8s PostgREST limitine takılıyor
--
-- account_deletion_media_inventory / account_deletion_media_paths /
-- account_delete_self_v3 içindeki `storage.objects` taraması:
--   - `owner`/`owner_id` kolonlarında indeks yok ve tablo sahibi
--     supabase_storage_admin (Management API'den indeks eklenemiyor),
--   - `name like '%/<uid>/%'` deseni indeks kullanamaz,
--   - tablonun ~12.4k satırının çoğu posts/news görselleri; seq scan
--     ölçülen ~29 saniye → authenticated rolünün 8s limitini aşıyor →
--     preflight "verifying" adımında 57014 ile iptal → silme hiç başlayamıyor.
--
-- Doğrulandı: owner/owner_id set edilmiş TÜM nesneler zaten <uid>/ önekli;
-- orta-yolda uid segmenti taşıyan nesne yok. Önek deseni
-- `name_prefix_search` indeksini kullanır → milisaniyeler içinde döner.
-- Üç sorgudaki owner/mid-path koşulları sıfır kapsama katkısı nedeniyle
-- kaldırıldı (uygulama yüklemeleri her zaman <uid>/ öneki kullanır).

create or replace function public.account_deletion_media_paths()
returns jsonb
language sql
stable security definer
set search_path = public, storage, pg_temp
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object('bucket', o.bucket_id, 'path', o.name)
      order by o.bucket_id, o.name
    ),
    '[]'::jsonb
  )
  from storage.objects o
  where o.name like auth.uid()::text || '/%';
$$;

create or replace function public.account_deletion_media_inventory(p_user_id uuid default null)
returns jsonb
language plpgsql
stable security definer
set search_path = public, storage, pg_temp
as $$
declare
  v_uid     uuid := auth.uid();
  v_target  uuid;
  v_private jsonb := '[]'::jsonb;
  v_legacy  jsonb := '[]'::jsonb;
begin
  -- Kullanıcı oturumu yoksa yalnızca güvenilir sunucu bağlamlarına izin ver:
  -- service_role JWT'si veya JWT'siz veritabanı-içi çağrı (pg_cron işçisi).
  if v_uid is null
     and coalesce(auth.jwt() ->> 'role', '') <> 'service_role'
     and coalesce(auth.jwt()::text, '') not in ('', 'null', '{}') then
    raise exception 'auth_required' using errcode = '28000';
  end if;

  v_target := coalesce(p_user_id, v_uid);

  -- Baska bir kullanicinin envanterini yalnizca silme taleplerini yoneten
  -- yetkili personel okuyabilir. v_uid null (guvenilir baglam) ise bu kontrol
  -- atlanir; erisim fonksiyonun EXECUTE yetkisiyle sinirlidir.
  if v_uid is not null
     and v_target <> v_uid
     and not public.has_permission('privacy.request.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- Gizli sohbet kovasi: dosya adi yukleyen kullanici ile baslar
  -- (<konusma>/r2/<uid>-image-....jpg). Yalnizca bu kullanicinin yukledigi
  -- dosyalar listelenir; karsi tarafin medyasina dokunulmaz.
  with candidates as (
    select m.media_path as path
      from public.messages m
     where m.sender_id = v_target
       and m.media_path is not null
    union
    select mm.storage_path
      from public.message_media mm
      join public.messages m on m.id = mm.message_id
     where m.sender_id = v_target
       and mm.storage_path is not null
    union
    select mm.thumbnail_path
      from public.message_media mm
      join public.messages m on m.id = mm.message_id
     where m.sender_id = v_target
       and mm.thumbnail_path is not null
  )
  select coalesce(jsonb_agg(k order by k), '[]'::jsonb)
    into v_private
  from (
    select distinct 'message-media/' || c.path as k
      from candidates c
     where c.path not like 'message-media/%'
       and c.path ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/r2/'
       and split_part(c.path, '/', 3) like v_target::text || '-%'
  ) s;

  -- R2 oncesi yuklemeler: Storage API ile silinmesi gereken nesneler.
  -- Kullanici dosyalari <uid>/... önekiyle saklanir; owner/mid-path
  -- kosullari indeks kullanamaz (objects ~29sn seq scan = 8s limiti asar).
  if to_regclass('storage.objects') is not null then
    select coalesce(
             jsonb_agg(
               jsonb_build_object('bucket', o.bucket_id, 'path', o.name)
               order by o.bucket_id, o.name
             ),
             '[]'::jsonb
           )
      into v_legacy
      from storage.objects o
     where o.name like v_target::text || '/%';
  end if;

  return jsonb_build_object(
    'user_id', v_target,
    'private_bucket', 'message-media',
    'private_keys', v_private,
    'legacy_storage', v_legacy,
    'counts', jsonb_build_object(
      'private', jsonb_array_length(v_private),
      'legacy', jsonb_array_length(v_legacy)
    )
  );
end;
$$;
