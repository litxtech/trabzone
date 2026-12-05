-- 0371: silinen hesaplar admin dosyası (dossier) + self-delete last_admin düzeltmesi
--
-- 1) account_deletion_archive: registered_at / stats / summary kolonları
-- 2) account_deletion_capture_stats: freeze aşamasında (purge'dan ÖNCE) zengin
--    istatistik kopyası — gönderi/reels/hikâye/ilan sayıları, son mesaj, son
--    aktiviteler, satış/ödeme toplamları
-- 3) profiles UPDATE trigger'ı: account_status → 'deleted' geçişinde capture
--    (freeze purge'dan önce çalışır; veri hâlâ dururken kopya alınır)
-- 4) last_admin kontrolü yalnızca 'super_admin'e indirildi — admin/moderator
--    dahil herkes hesabını silebilir; tek kalan süper yönetici hariç
-- 5) admin_deleted_accounts_list zenginleşti + admin_deleted_account_detail

alter table public.account_deletion_archive
  add column if not exists registered_at timestamptz,
  add column if not exists stats jsonb,
  add column if not exists summary jsonb;

-- ---------------------------------------------------------------------------
-- capture_stats — purge'dan önce hesap dosyası
-- ---------------------------------------------------------------------------
create or replace function public.account_deletion_capture_stats(p_uid uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_stats   jsonb := '{}'::jsonb;
  v_last_msg record;
  v_peer    text;
  v_act     jsonb;
  v_sold    record;
  v_pay     record;
begin
  -- İçerik sayıları (tablolar opsiyonel — yoksa 0)
  v_stats := v_stats || jsonb_build_object(
    'posts', coalesce((select count(*) from public.posts where author_id = p_uid), 0),
    'reels', coalesce((select count(*) from public.reels where author_id = p_uid), 0),
    'stories', coalesce((select count(*) from public.stories where author_id = p_uid), 0),
    'marketplace_listings', coalesce((select count(*) from public.marketplace_listings where seller_id = p_uid), 0),
    'real_estate_listings', coalesce((select count(*) from public.real_estate_listings where owner_id = p_uid), 0),
    'messages', coalesce((select count(*) from public.messages where sender_id = p_uid), 0),
    'conversations', coalesce((select count(*) from public.conversation_members where user_id = p_uid), 0)
  );

  -- Son mesaj + karşı taraf
  select m.body, m.inserted_at, m.conversation_id
    into v_last_msg
    from public.messages m
   where m.sender_id = p_uid
     and m.deleted_at is null
   order by m.inserted_at desc
   limit 1;

  if v_last_msg.conversation_id is not null then
    select coalesce(p.display_name, p.username) into v_peer
      from public.conversation_members cm
      join public.profiles p on p.id = cm.user_id
     where cm.conversation_id = v_last_msg.conversation_id
       and cm.user_id <> p_uid
     limit 1;
  end if;

  if v_last_msg.conversation_id is not null then
    v_stats := v_stats || jsonb_build_object('last_message', jsonb_build_object(
      'body', left(coalesce(v_last_msg.body, ''), 300),
      'at', v_last_msg.inserted_at,
      'peer', v_peer
    ));
  end if;

  -- Son 10 aktivite
  select coalesce(jsonb_agg(jsonb_build_object(
           'type', e.event_type, 'category', e.category, 'at', e.occurred_at
         ) order by e.occurred_at desc), '[]'::jsonb)
    into v_act
    from (
      select event_type, category, occurred_at
        from public.activity_events
       where actor_user_id = p_uid
       order by occurred_at desc
       limit 10
    ) e;
  v_stats := v_stats || jsonb_build_object('recent_activity', v_act);

  -- Satış / ödeme özeti (kazanç)
  select count(*) as cnt,
         coalesce(sum(total_cents), 0) as total_cents,
         coalesce(sum(case when refunded_cents is not null then refunded_cents else 0 end), 0) as refunded_cents
    into v_sold
    from public.marketplace_orders
   where seller_id = p_uid;

  select count(*) as cnt, coalesce(sum(amount_cents), 0) as total_cents
    into v_pay
    from public.premium_payments
   where user_id = p_uid and paid_at is not null;

  v_stats := v_stats || jsonb_build_object('earnings', jsonb_build_object(
    'orders_as_seller', v_sold.cnt,
    'orders_total_cents', v_sold.total_cents,
    'refunded_cents', v_sold.refunded_cents,
    'premium_payments', v_pay.cnt,
    'premium_total_cents', v_pay.total_cents
  ));

  -- Arşiv satırını zenginleştir (yoksa iskelet oluştur; DELETE trigger'ı profili ayrıca yazar)
  insert into public.account_deletion_archive (user_id, profile, stats)
  values (p_uid, '{}'::jsonb, v_stats)
  on conflict (user_id) do update
     set stats = excluded.stats;

  return v_stats;
end;
$$;

revoke all on function public.account_deletion_capture_stats(uuid) from public, anon;

-- DELETE trigger'ı zaten var (0369): profile+auth snapshot'a registered_at ekle
create or replace function public.account_deletion_archive_row()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
begin
  insert into public.account_deletion_archive (user_id, email, phone, username, profile, auth_snapshot, registered_at)
  values (
    old.id,
    (select u.email from auth.users u where u.id = old.id),
    (select u.phone from auth.users u where u.id = old.id),
    old.username,
    to_jsonb(old),
    (select to_jsonb(x) from (
      select u.id, u.email, u.phone, u.created_at, u.last_sign_in_at,
             u.raw_user_meta_data, u.raw_app_meta_data
        from auth.users u where u.id = old.id
    ) x),
    old.created_at
  )
  on conflict (user_id) do update
     set email         = excluded.email,
         phone         = excluded.phone,
         username      = excluded.username,
         profile       = excluded.profile,
         auth_snapshot = excluded.auth_snapshot,
         registered_at = excluded.registered_at,
         archived_at   = now(),
         restored_at   = null;
  -- Silme anında hâlâ bir şeyler kaldıysa son durumu da istatistiğe yaz
  perform public.account_deletion_capture_stats(old.id);
  return old;
end;
$$;

-- UPDATE trigger: freeze (account_status → 'deleted') anında zengin kopya
create or replace function public.account_deletion_capture_on_status()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.account_deletion_capture_stats(new.id);
  return new;
end;
$$;

drop trigger if exists trg_profiles_capture_deleted on public.profiles;
create trigger trg_profiles_capture_deleted
  after update of account_status on public.profiles
  for each row
  when (old.account_status is distinct from new.account_status and new.account_status = 'deleted')
  execute function public.account_deletion_capture_on_status();

-- ---------------------------------------------------------------------------
-- last_admin → yalnızca son super_admin engellenir; admin/moderator serbest
-- ---------------------------------------------------------------------------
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

  if v_hash is not null then
    if p_password is null or char_length(p_password) = 0 then
      raise exception 'password_required' using errcode = '28000';
    end if;
    if extensions.crypt(p_password, v_hash) <> v_hash then
      raise exception 'invalid_password' using errcode = '28P01';
    end if;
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

-- v3: aynı rol kontrolü — yalnızca son super_admin
CREATE OR REPLACE FUNCTION public.account_delete_self_v3(p_confirm text, p_password text DEFAULT NULL::text, p_reason text DEFAULT NULL::text, p_media jsonb DEFAULT NULL::jsonb, p_identity jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'storage', 'extensions', 'pg_temp'
AS $function$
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

  if v_request_id is null then
    insert into public.account_deletion_requests (
      user_id, status, requested_via, reason, auth_provider,
      frozen_at, sessions_revoked_at, storage_cleaned_at, next_attempt_at
    )
    values (
      v_uid,
      'processing',
      'app',
      nullif(trim(coalesce(p_reason, '')), ''),
      case when v_hash is null then 'oauth' else 'email' end,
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
$function$;

-- ---------------------------------------------------------------------------
-- admin_deleted_accounts_list — zenginleştirilmiş liste
-- ---------------------------------------------------------------------------
create or replace function public.admin_deleted_accounts_list(p_search text default null, p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
begin
  perform public.tz_admin_require('user.action', true);
  return coalesce((
    select jsonb_agg(row_to_json(t) order by t.archived_at desc)
      from (
        select a.user_id,
               a.email,
               a.username,
               a.profile ->> 'display_name' as display_name,
               a.profile ->> 'avatar_path' as avatar_path,
               a.registered_at,
               a.archived_at,
               a.restored_at,
               extract(epoch from (a.archived_at - coalesce(a.registered_at, a.archived_at)))::bigint as age_seconds,
               a.stats,
               exists (select 1 from auth.users u where u.id = a.user_id) as auth_exists,
               exists (select 1 from public.profiles p where p.id = a.user_id) as profile_exists
          from public.account_deletion_archive a
         where p_search is null
            or a.email ilike '%' || p_search || '%'
            or a.username ilike '%' || p_search || '%'
         order by a.archived_at desc
         limit least(greatest(p_limit, 1), 500)
      ) t
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- admin_deleted_account_detail — tek hesap dosyası
-- ---------------------------------------------------------------------------
create or replace function public.admin_deleted_account_detail(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_arc  public.account_deletion_archive%rowtype;
  v_req  jsonb;
  v_hist jsonb;
begin
  perform public.tz_admin_require('user.action', true);

  select * into v_arc from public.account_deletion_archive where user_id = p_user_id;
  if not found then
    raise exception 'archive_not_found' using errcode = 'P0002';
  end if;

  -- Silme talebi kayıtları (audit_log üzerinden user_id null yapılır; e-posta üzerinden eşle)
  select coalesce(jsonb_agg(jsonb_build_object(
           'request_no', r.request_no,
           'reference_code', r.reference_code,
           'status', r.status,
           'requested_via', r.requested_via,
           'reason', r.reason,
           'requested_at', r.requested_at,
           'completed_at', r.completed_at,
           'auth_deleted_at', r.auth_deleted_at,
           'db_purged_at', r.db_purged_at
         ) order by r.requested_at desc), '[]'::jsonb)
    into v_req
    from public.account_deletion_requests r
   where (v_arc.email is not null and r.email = v_arc.email)
      or exists (
        select 1 from public.account_deletion_audit_log l
        where l.request_id = r.id and l.actor_id = p_user_id
      );

  select coalesce(jsonb_agg(jsonb_build_object(
           'action', l.action, 'at', l.created_at, 'metadata', l.metadata
         ) order by l.created_at), '[]'::jsonb)
    into v_hist
    from public.account_deletion_audit_log l
   where l.actor_id = p_user_id;

  return jsonb_build_object(
    'user_id', v_arc.user_id,
    'email', v_arc.email,
    'phone', v_arc.phone,
    'username', v_arc.username,
    'display_name', v_arc.profile ->> 'display_name',
    'avatar_path', v_arc.profile ->> 'avatar_path',
    'bio', v_arc.profile ->> 'bio',
    'city', v_arc.profile ->> 'city',
    'is_verified', (v_arc.profile ->> 'is_verified')::boolean,
    'followers_count', (v_arc.profile ->> 'followers_count')::int,
    'following_count', (v_arc.profile ->> 'following_count')::int,
    'posts_count', (v_arc.profile ->> 'posts_count')::int,
    'registered_at', coalesce(v_arc.registered_at, (v_arc.profile ->> 'created_at')::timestamptz),
    'archived_at', v_arc.archived_at,
    'restored_at', v_arc.restored_at,
    'age_seconds', extract(epoch from (v_arc.archived_at - coalesce(v_arc.registered_at, (v_arc.profile ->> 'created_at')::timestamptz, v_arc.archived_at)))::bigint,
    'last_sign_in_at', v_arc.auth_snapshot ->> 'last_sign_in_at',
    'auth_exists', exists (select 1 from auth.users u where u.id = v_arc.user_id),
    'stats', coalesce(v_arc.stats, '{}'::jsonb),
    'requests', v_req,
    'audit', v_hist
  );
end;
$$;

revoke all on function public.admin_deleted_account_detail(uuid) from public, anon;
grant execute on function public.admin_deleted_account_detail(uuid) to authenticated;
