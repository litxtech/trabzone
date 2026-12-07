-- 0456: hesap silmede şifre zorunluluğu kaldırıldı
--
-- Kullanıcı adı onayı + aktif oturum yeterli sayılıyor; e-posta/şifre ile
-- giriş yapan hesaplar için de şifre istenmiyor (OAuth hesapları zaten
-- şifresizdi). p_password parametresi imzada kalıyor; gönderilirse yok
-- sayılır, doğrulanmaz.

create or replace function public.account_deletion_preflight(p_confirm text, p_password text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
declare
  v_uid      uuid := auth.uid();
  v_username text;
  v_hash     text;
  v_other    integer;
  v_media    jsonb;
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

  -- Yalnızca SON süper yönetici silinemez (panel erişimi tamamen kaybolmasın);
  -- admin/moderator dahil diğer herkes dilediği zaman hesabını silebilir.
  if exists (
    select 1 from public.user_role_assignments ura
    where ura.user_id = v_uid and ura.role_key = 'super_admin'
      and (ura.expires_at is null or ura.expires_at > now())
  ) then
    select count(*) into v_other
      from public.user_role_assignments ura
      join public.profiles p on p.id = ura.user_id
     where ura.role_key = 'super_admin'
       and ura.user_id <> v_uid
       and (ura.expires_at is null or ura.expires_at > now())
       and coalesce(p.account_status, 'active') <> 'deleted';
    if v_other = 0 then
      raise exception 'last_admin' using errcode = 'P0001';
    end if;
  end if;

  v_media := public.account_deletion_media_inventory();

  return jsonb_build_object(
    'ok', true,
    'username', v_username,
    'auth_provider', case when v_hash is null then 'oauth' else 'email' end,
    'media', v_media
  );
end;
$function$;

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
  v_other_holders integer;
  v_media_left    integer;
  v_request_id    uuid;
  v_reference     text;
  v_receipt       text;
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

  -- Medya once temizlenmeli: aksi halde herkese acik kovalarda sahipsiz
  -- dosyalar kalir ve hesap silme islemi reddedilir.
  -- Yalnizca <uid>/ öneki: owner/mid-path kosullari indeks kullanamaz,
  -- objects tablosundaki seq scan 8s PostgREST limitini asiyordu (0376).
  select count(*)
    into v_media_left
  from storage.objects o
  where o.name like v_uid::text || '/%';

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

  -- Agir purge isi 8 sn'lik PostgREST limitine sigmaz; talep 'received' +
  -- next_attempt_at=now() olarak birakilir, dakikalik cron isleyici tamamlar.
  -- Kullanici adi dogrulamasi + aktif oturum kimlik dogrulamasi sayilir.
  if v_request_id is null then
    insert into public.account_deletion_requests (
      user_id, status, requested_via, reason, auth_provider,
      identity_verified,
      frozen_at, storage_cleaned_at, next_attempt_at
    )
    values (
      v_uid,
      'received',
      'app',
      nullif(trim(coalesce(p_reason, '')), ''),
      case when v_hash is null then 'oauth' else 'email' end,
      true,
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
       set status = 'received',
           next_attempt_at = now(),
           identity_verified = true,
           last_error_code = null,
           last_error_detail = null,
           updated_at = now()
     where id = v_request_id;
  end if;

  -- Istemcinin kimlik raporu (Apple revoke sonucu) 'auth' adiminda saklanir;
  -- cron isleyicisi tamamlarken buradan okur.
  insert into public.account_deletion_steps (request_id, step_key, status, detail)
  values (v_request_id, 'auth', 'pending', jsonb_build_object('identity', v_identity))
  on conflict (request_id, step_key) do update
    set detail = public.account_deletion_steps.detail || excluded.detail;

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

  -- Hesap aninda gizlenir; kalici purge cron tarafindan tamamlanir.
  perform public.account_deletion_freeze(v_uid);
  perform public.account_deletion_mark_step(v_request_id, 'freeze', 'completed');
  perform public.account_deletion_mark_step(v_request_id, 'visibility', 'completed');
  perform public.account_deletion_mark_step(
    v_request_id,
    'storage',
    'completed',
    jsonb_build_object('client_media_cleaned', true, 'purge', v_media_report)
  );

  return jsonb_build_object(
    'request_id', v_request_id,
    'reference_code', v_reference,
    'receipt_token', v_receipt,
    'status', 'processing',
    'identity', v_identity
  );
end;
$$;
