-- 0374: hesap silme akışındaki yanlış 'forbidden' hataları
--
-- 1) account_delete_self_v3: parola/kullanıcı adı doğrulaması zaten kimlik
--    doğrulamasıdır. Önceden web'den açılmış ve kimliği doğrulanmamış bir talep
--    satırı varsa fonksiyon onu devralıyor, ancak 'completed' yazılırken
--    tz_deletion_require_identity tetikleyicisi (requested_via='web' +
--    identity_verified=false) 42501 fırlatıp tüm işlemi geri alıyordu —
--    kullanıcı kendi hesabını silemiyordu. Talep satırına artık
--    identity_verified=true yazılıyor.
--
-- 2) account_deletion_media_inventory: auth.uid() yoksa koşulsuz
--    'auth_required' fırlatıyordu. pg_cron işçisi ve service_role çağrıları
--    JWT taşımadığı için admin_deletion_request_execute her denemede
--    'auth_required' ile patlıyor, talepler 'retry_scheduled' → 'failed'
--    diye takılıyordu. Güvenilir bağlamlar (service_role JWT veya JWT'siz
--    veritabanı-içi çağrı) artık envanteri okuyabilir; anon rolün EXECUTE
--    yetkisi olmadığından dışarıdan kötüye kullanım mümkün değil.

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
     where o.owner = v_target
        or o.owner_id = v_target::text
        or o.name like v_target::text || '/%'
        or o.name like '%/' || v_target::text || '/%';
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

create or replace function public.account_delete_self_v3(p_confirm text, p_password text default null, p_reason text default null, p_media jsonb default null, p_identity jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, storage, extensions, pg_temp
as $$
declare
  v_uid           uuid := auth.uid();
  v_username      text;
  v_hash          text;
  v_role          text;
  v_other_holders integer;
  v_media_left    integer;
  v_request_id    uuid;
  v_reference     text;
  v_receipt       text;
  v_purge         jsonb;
  v_tombstone     uuid;
  v_failures      jsonb;
  v_media_report  jsonb := coalesce(p_media, '{}'::jsonb);
  v_identity      jsonb := coalesce(p_identity, '{}'::jsonb);
begin
  if v_uid is null then
    raise exception 'auth_required' using errcode = '28000';
  end if;

  select p.username, u.encrypted_password
    into v_username, v_hash
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.id = v_uid;

  if v_username is null then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;

  if p_confirm is null or lower(trim(p_confirm)) <> lower(v_username) then
    raise exception 'confirm_mismatch' using errcode = '22023';
  end if;

  if p_reason is not null and char_length(p_reason) > 500 then
    raise exception 'reason_too_long' using errcode = '22023';
  end if;

  if v_hash is not null then
    if p_password is null or char_length(p_password) = 0 then
      raise exception 'password_required' using errcode = '28000';
    end if;
    if extensions.crypt(p_password, v_hash) <> v_hash then
      raise exception 'invalid_password' using errcode = '28P01';
    end if;
  end if;

  -- Medya once temizlenmeli: aksi halde herkese acik kovalarda sahipsiz
  -- dosyalar kalir ve hesap silme islemi reddedilir.
  select count(*)
    into v_media_left
  from storage.objects o
  where o.owner = v_uid
     or o.owner_id = v_uid::text
     or o.name like v_uid::text || '/%';

  if v_media_left > 0 then
    raise exception 'media_cleanup_required' using errcode = 'P0001';
  end if;

  -- Yalnizca SON super_admin hesabi silinemez; admin/moderator serbest.
  if exists (
    select 1 from public.user_role_assignments ura
    where ura.user_id = v_uid and ura.role_key = 'super_admin'
      and (ura.expires_at is null or ura.expires_at > now())
  ) then
    select count(*)
      into v_other_holders
    from public.user_role_assignments ura
    join public.profiles p on p.id = ura.user_id
    where ura.role_key = 'super_admin'
      and ura.user_id <> v_uid
      and (ura.expires_at is null or ura.expires_at > now())
      and coalesce(p.account_status, 'active') <> 'deleted';

    if v_other_holders = 0 then
      raise exception 'last_admin' using errcode = 'P0001';
    end if;
  end if;

  select r.id, r.reference_code, r.receipt_token
    into v_request_id, v_reference, v_receipt
  from public.account_deletion_requests r
  where r.user_id = v_uid
    and r.status in ('received', 'processing', 'retry_scheduled')
  order by r.requested_at desc
  limit 1;

  -- Parola/kullanici adi dogrulamasi self-servis akista kimlik dogrulamasi
  -- sayilir; aksi halde onceden acilmis dogrulanmamis bir web talebi
  -- 'completed' yazilirken tz_deletion_require_identity tetikleyicisine
  -- takilir ve tum silme islemi 42501 ile geri alinir.
  if v_request_id is null then
    insert into public.account_deletion_requests (
      user_id, status, requested_via, reason, auth_provider,
      identity_verified,
      frozen_at, sessions_revoked_at, storage_cleaned_at, next_attempt_at
    )
    values (
      v_uid,
      'processing',
      'app',
      nullif(trim(coalesce(p_reason, '')), ''),
      case when v_hash is null then 'oauth' else 'email' end,
      true,
      now(),
      now(),
      now(),
      now()
    )
    returning id, reference_code, receipt_token
    into v_request_id, v_reference, v_receipt;

    insert into public.account_deletion_steps (request_id, step_key, status, detail)
    select v_request_id, s.key,
           case when s.key = 'storage' then 'completed' else 'pending' end,
           case when s.key = 'storage'
                then jsonb_build_object('client_cleaned', true)
                else '{}'::jsonb
           end
    from (values
      ('freeze'), ('visibility'), ('storage'), ('messages'), ('database'),
      ('retention'), ('auth'), ('sessions')
    ) as s(key)
    on conflict (request_id, step_key) do nothing;
  else
    update public.account_deletion_requests
       set status = 'processing',
           started_at = coalesce(started_at, now()),
           attempt_count = attempt_count + 1,
           identity_verified = true,
           updated_at = now()
     where id = v_request_id;
  end if;

  perform public.account_deletion_audit(
    v_request_id,
    v_uid,
    'deletion_requested',
    jsonb_build_object(
      'via', 'app',
      'self_service', true,
      'media', v_media_report,
      'identity', v_identity
    )
  );

  perform public.account_deletion_freeze(v_uid);
  perform public.account_deletion_mark_step(v_request_id, 'freeze', 'completed');
  perform public.account_deletion_mark_step(v_request_id, 'visibility', 'completed');
  perform public.account_deletion_mark_step(v_request_id, 'sessions', 'completed');

  -- Medya temizligi istemci tarafinda (r2-purge + Storage API) dogrulanarak
  -- yapildi; rapor denetim izi icin adima yazilir.
  perform public.account_deletion_mark_step(
    v_request_id,
    'storage',
    'completed',
    jsonb_build_object('client_media_cleaned', true, 'purge', v_media_report)
  );

  v_purge := public.account_deletion_purge_tables(v_uid);
  v_failures := coalesce(v_purge -> 'failures', '[]'::jsonb);

  perform public.account_deletion_mark_step(
    v_request_id,
    'database',
    case when jsonb_array_length(v_failures) = 0 then 'completed' else 'failed' end,
    v_purge,
    case when jsonb_array_length(v_failures) = 0 then null else left(v_failures::text, 2000) end
  );
  perform public.account_deletion_mark_step(v_request_id, 'retention', 'completed');

  begin
    v_tombstone := coalesce(
      public.account_deletion_tombstone_id(),
      public.account_deletion_ensure_tombstone()
    );
    perform public.account_deletion_anonymize_messages(v_uid, v_tombstone);
    perform public.account_deletion_mark_step(v_request_id, 'messages', 'completed');
  exception when others then
    perform public.account_deletion_mark_step(v_request_id, 'messages', 'failed', '{}'::jsonb, sqlerrm);
  end;

  delete from auth.users where id = v_uid;

  -- Profil kaydinin gercekten kalktigini dogrula. Kalmazsa islem geri alinir;
  -- "hesap silindi" denip platformda profil kalmasi soz konusu olamaz.
  if exists (select 1 from public.profiles where id = v_uid) then
    raise exception 'profile_purge_failed' using errcode = 'P0001';
  end if;

  perform public.account_deletion_mark_step(
    v_request_id,
    'auth',
    'completed',
    jsonb_build_object(
      'apple_token_revoked', coalesce((v_identity ->> 'revoked')::boolean, false),
      'identity', v_identity
    )
  );

  update public.account_deletion_requests
     set user_id = null,
         status = 'completed',
         completed_at = now(),
         processed_at = now(),
         db_purged_at = now(),
         auth_deleted_at = now(),
         storage_cleaned_at = coalesce(storage_cleaned_at, now()),
         sessions_revoked_at = coalesce(sessions_revoked_at, now()),
         updated_at = now(),
         last_error_code = null,
         last_error_detail = null
   where id = v_request_id;

  perform public.account_deletion_audit(
    v_request_id,
    null,
    'deletion_completed',
    jsonb_build_object(
      'reference', v_reference,
      'self_service', true,
      'media', v_media_report,
      'identity', v_identity,
      'purged', v_purge -> 'deleted'
    )
  );

  return jsonb_build_object(
    'request_id', v_request_id,
    'reference_code', v_reference,
    'receipt_token', v_receipt,
    'status', 'completed',
    'identity', v_identity,
    'purged', v_purge -> 'deleted',
    'scrubbed', v_purge -> 'scrubbed',
    'failures', v_failures
  );
end;
$$;
