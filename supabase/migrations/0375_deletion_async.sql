-- 0375: self-servis hesap silme senkron çalıştırılamıyor → kuyruğa al
--
-- PostgREST'ten gelen `authenticated` çağrılarda statement_timeout=8s var.
-- account_delete_self_v3; freeze + onlarca tablodan purge + mesaj
-- anonimleştirme + `delete from auth.users` (devasa cascade) işini TEK bir
-- RPC içinde yapıyordu — verisi az kullanıcıda 9+ sn, gerçek kullanıcıda
-- çok daha uzun sürüyor → 57014 "canceling statement due to statement
-- timeout" → transaction komple geri alınıyor → kullanıcı hesabını
-- silemiyordu. Fonksiyon içinden `set local statement_timeout` zaten arm
-- edilmiş zamanlayıcıyı durduramaz (canlıda test edildi).
--
-- Çözüm: v3 artık yalnızca doğrulama + talep oluşturma + freeze yapar ve
-- 'processing' döner; ağır işi (purge/anonymize/auth.users) zaten bunun için
-- tasarlanmış dakikalık pg_cron işçisi `account_deletion_process_due` →
-- `admin_deletion_request_execute` tamamlar (postgres rolü = timeout yok).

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
  -- Parola/kullanici adi dogrulamasi kimlik dogrulamasi sayilir.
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

-- Işleyici adım durumlarını eksiksiz işaretlesin (self-servis akışının
-- oluşturduğu 'freeze'/'visibility'/'retention' adımları da 'completed' olsun).
create or replace function public.admin_deletion_request_execute(p_id uuid, p_identity jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, extensions, pg_temp
as $$
declare
  v_request   public.account_deletion_requests;
  v_uid       uuid;
  v_purge     jsonb;
  v_failures  jsonb;
  v_tombstone uuid;
  v_media     jsonb;
  v_identity  jsonb := coalesce(p_identity, '{}'::jsonb);
begin
  -- Yetkili admin (JWT) YA DA güvenilir arka plan bağlamı:
  -- edge worker → role=service_role; pg_cron / yönetim API → JWT yok.
  if not (
    public.has_permission('privacy.request.manage')
    or coalesce(auth.jwt() ->> 'role', '') = 'service_role'
    or (auth.uid() is null and coalesce(auth.jwt()::text, '') in ('', 'null', '{}'))
  ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_request
  from public.account_deletion_requests
  where id = p_id;

  if v_request.id is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  if v_request.status = 'completed' then
    return jsonb_build_object(
      'status', 'completed',
      'already_completed', true,
      'reference_code', v_request.reference_code
    );
  end if;

  if not v_request.identity_verified then
    raise exception 'identity_not_verified' using errcode = 'P0001';
  end if;

  v_uid := v_request.user_id;

  -- Eslesen hesap yoksa (e-posta kayitli degil) yalnizca talep kapatilir.
  if v_uid is null then
    update public.account_deletion_requests
       set status = 'completed',
           completed_at = now(),
           processed_at = now(),
           updated_at = now(),
           assigned_to = coalesce(assigned_to, auth.uid()),
           resolution_note = coalesce(
             resolution_note,
             'E-posta ile eslesen aktif hesap bulunmadi; talep kapatildi.'
           )
     where id = p_id;

    insert into public.deletion_request_status_history (request_id, status, note, actor_id, actor_role)
    values (p_id, 'completed', 'Eslesen hesap yok; talep kapatildi.', auth.uid(), 'admin');

    return jsonb_build_object(
      'status', 'completed',
      'account_found', false,
      'reference_code', v_request.reference_code
    );
  end if;

  -- R2 temizligi istemci/edge function tarafinda yapildi; envanter raporu
  -- denetim kaydina girer.
  v_media := public.account_deletion_media_inventory(v_uid);

  update public.account_deletion_requests
     set status = 'processing',
         started_at = coalesce(started_at, now()),
         attempt_count = attempt_count + 1,
         assigned_to = coalesce(assigned_to, auth.uid()),
         updated_at = now()
   where id = p_id;

  perform public.account_deletion_audit(
    p_id,
    v_uid,
    'deletion_requested',
    jsonb_build_object(
      'via', 'admin',
      'self_service', false,
      'media', v_media -> 'counts',
      'identity', v_identity
    )
  );

  if exists (select 1 from public.profiles where id = v_uid) then
    perform public.account_deletion_freeze(v_uid);
  end if;
  perform public.account_deletion_mark_step(p_id, 'freeze', 'completed');
  perform public.account_deletion_mark_step(p_id, 'visibility', 'completed');

  v_purge := public.account_deletion_purge_tables(v_uid);
  v_failures := coalesce(v_purge -> 'failures', '[]'::jsonb);

  perform public.account_deletion_mark_step(
    p_id,
    'database',
    case when jsonb_array_length(v_failures) = 0 then 'completed' else 'failed' end,
    v_purge,
    case when jsonb_array_length(v_failures) = 0 then null else left(v_failures::text, 2000) end
  );
  perform public.account_deletion_mark_step(p_id, 'retention', 'completed');

  begin
    v_tombstone := coalesce(
      public.account_deletion_tombstone_id(),
      public.account_deletion_ensure_tombstone()
    );
    perform public.account_deletion_anonymize_messages(v_uid, v_tombstone);
    perform public.account_deletion_mark_step(p_id, 'messages', 'completed');
  exception when others then
    perform public.account_deletion_mark_step(p_id, 'messages', 'failed', '{}'::jsonb, sqlerrm);
  end;

  delete from auth.users where id = v_uid;

  if exists (select 1 from public.profiles where id = v_uid) then
    raise exception 'profile_purge_failed' using errcode = 'P0001';
  end if;

  -- Self-servis akista istemcinin kimlik raporu (Apple revoke sonucu) 'auth'
  -- adiminin detail alaninda saklidir; cron cagrisi yalnizca 'via' tasir.
  if coalesce(v_identity ->> 'revoked', '') = '' then
    v_identity := coalesce(
      (select s.detail -> 'identity'
         from public.account_deletion_steps s
        where s.request_id = p_id and s.step_key = 'auth'),
      '{}'::jsonb
    );
  end if;

  perform public.account_deletion_mark_step(p_id, 'storage', 'completed',
    jsonb_build_object('client_media_cleaned', true, 'inventory', v_media -> 'counts'));
  perform public.account_deletion_mark_step(p_id, 'auth', 'completed',
    jsonb_build_object(
      'apple_token_revoked', coalesce((v_identity ->> 'revoked')::boolean, false),
      'identity', v_identity
    ));
  perform public.account_deletion_mark_step(p_id, 'sessions', 'completed');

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
   where id = p_id;

  insert into public.deletion_request_status_history (request_id, status, note, actor_id, actor_role)
  values (p_id, 'completed', 'Hesap ve iliskili veriler kalici olarak silindi.', auth.uid(), 'admin');

  perform public.tz_admin_audit(
    'privacy.deletion_request.execute',
    'Hesap silme talebi uygulandi',
    'account_deletion_request',
    v_request.reference_code,
    jsonb_build_object(
      'purged', v_purge -> 'deleted',
      'failures', v_failures,
      'identity', v_identity
    ),
    'success'
  );

  perform public.account_deletion_audit(
    p_id,
    null,
    'deletion_completed',
    jsonb_build_object(
      'reference', v_request.reference_code,
      'self_service', false,
      'identity', v_identity
    )
  );

  if v_request.email is not null then
    perform public.tz_enqueue_email(
      'deletion_completed',
      v_request.email,
      jsonb_build_object('reference', v_request.reference_code),
      null,
      'tr',
      'deletion-completed:' || v_request.reference_code
    );
  end if;

  return jsonb_build_object(
    'status', 'completed',
    'account_found', true,
    'reference_code', v_request.reference_code,
    'identity', v_identity,
    'purged', v_purge -> 'deleted',
    'failures', v_failures
  );
end;
$$;
