-- 0377: legal_acceptances guard'ı hesap silme cascade'ini engelliyor
--
-- legal_acceptances.user_id → auth.users ON DELETE CASCADE. Tablodaki
-- tz_legal_acceptance_guard tetikleyicisi KOŞULSUZ 'legal_acceptance_immutable'
-- (42501) fırlatıyor → admin_deletion_request_execute içindeki
-- `delete from auth.users` cascade'i tetiklediğinde tüm işlem geri alınıyor
-- → talep 'retry_scheduled'/'failed' kalıyor → auth kaydı hiç silinmiyor →
-- kullanıcı hesabına tekrar giriş yapabiliyordu.
--
-- Çözüm: yalnızca yetkili silme bağlamı (admin_deletion_request_execute,
-- service_role/pg_cron) `app.account_deletion_purge` transaction bayrağını
-- açar; guard bu bayrak açıkken geçişe izin verir. Bayrak USERSET değil
-- keyfi SQL ile API'den açılamaz — yalnızca SECURITY DEFINER fonksiyonlar
-- kendi transaction'ında set edebilir.

create or replace function public.tz_legal_acceptance_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Hesap silme kuyruğu (admin_deletion_request_execute) bu bayrağı
  -- transaction içinde açar; aksi halde cascade delete onay kaydını
  -- kaldırmaya çalışırken tüm silme işlemi iptal olurdu.
  if coalesce(current_setting('app.account_deletion_purge', true), '') = 'on' then
    return coalesce(new, old);
  end if;
  raise exception 'legal_acceptance_immutable' using errcode = '42501';
end;
$$;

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

  -- Immutable audit guard'ları (örn. legal_acceptances) cascade silmeyi
  -- engellemesin diye transaction kapsamlı bayrak açılır.
  perform set_config('app.account_deletion_purge', 'on', true);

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
