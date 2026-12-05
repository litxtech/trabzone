-- 0369: nöbetçi eczane günlük bildirimleri + silme kuyruğu DB worker +
--       silinen hesap arşivi / admin geri yükleme
--
-- 1) admin_deletion_request_execute: cron / edge-worker (service_role) bağlamına izin
-- 2) account_deletion_process_due: ölü async kuyruğu DB tarafında işler (cron 15)
-- 3) account_deletion_archive + profiles BEFORE DELETE trigger → admin geri yükleme
-- 4) pharmacy_notify_dispatch: ilçe seçenlere günlük nöbetçi eczane bildirimi (cron)

-- ---------------------------------------------------------------------------
-- 1) admin_deletion_request_execute — service context izni
--    (body, 0089'daki sürümle aynı; yalnızca yetki kapısı genişletildi)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_deletion_request_execute(p_id uuid, p_identity jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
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
  -- denetim kaydina girer. Kalan eski nesneler varsa silme reddedilir.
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

  v_purge := public.account_deletion_purge_tables(v_uid);
  v_failures := coalesce(v_purge -> 'failures', '[]'::jsonb);

  perform public.account_deletion_mark_step(
    p_id,
    'database',
    case when jsonb_array_length(v_failures) = 0 then 'completed' else 'failed' end,
    v_purge,
    case when jsonb_array_length(v_failures) = 0 then null else left(v_failures::text, 2000) end
  );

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
$function$;

-- ---------------------------------------------------------------------------
-- 2) account_deletion_process_due — async kuyruğu DB tarafında işler.
--    Edge worker (account-deletion-worker) hiç deploy edilmemişti; bu fonksiyon
--    claim + execute adımlarını tek başına yapar. Cron 15 bunu çağırır.
-- ---------------------------------------------------------------------------
create or replace function public.account_deletion_process_due(p_limit integer default 5)
returns integer
language plpgsql
security definer
set search_path = public, auth, extensions, pg_temp
as $$
declare
  r      record;
  v_done integer := 0;
begin
  for r in
    select id
      from public.account_deletion_requests
     where status in ('received', 'retry_scheduled')
       and next_attempt_at <= now()
       and attempt_count < max_attempts
     order by next_attempt_at asc
     limit greatest(p_limit, 1)
     for update skip locked
  loop
    begin
      perform public.admin_deletion_request_execute(
        r.id,
        jsonb_build_object('via', 'cron_worker')
      );
    exception when others then
      update public.account_deletion_requests
         set attempt_count = attempt_count + 1,
             status = case
                        when attempt_count + 1 >= max_attempts then 'failed'
                        else 'retry_scheduled'
                      end,
             next_attempt_at = now() + make_interval(mins => 15 * least(attempt_count + 1, 8)),
             last_error_code = 'worker_error',
             last_error_detail = left(sqlerrm, 500),
             updated_at = now()
       where id = r.id
         and status <> 'completed';
    end;
    v_done := v_done + 1;
  end loop;
  return v_done;
end;
$$;

revoke all on function public.account_deletion_process_due(integer) from public, anon;
grant execute on function public.account_deletion_process_due(integer) to service_role;

select cron.alter_job(
  job_id => 15,
  command => 'select public.account_deletion_process_due(5);'
);

-- ---------------------------------------------------------------------------
-- 3) Silinen hesap arşivi — profiles silinmeden hemen önce snapshot alınır;
--    admin geri yükleme bu arşivden yapar. Şifre hash'i taşınmaz (geri
--    yükleme yalnızca auth kaydı hâlâ duruyorsa mümkündür — purge sonrası
--    kullanıcı aynı e-postayla yeniden kaydolabilir).
-- ---------------------------------------------------------------------------
create table if not exists public.account_deletion_archive (
  user_id       uuid primary key,
  email         text,
  phone         text,
  username      text,
  profile       jsonb not null,
  auth_snapshot jsonb,
  archived_at   timestamptz not null default now(),
  restored_at   timestamptz
);

alter table public.account_deletion_archive enable row level security;
revoke all on table public.account_deletion_archive from public, anon, authenticated;

create or replace function public.account_deletion_archive_row()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
begin
  insert into public.account_deletion_archive (user_id, email, phone, username, profile, auth_snapshot)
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
    ) x)
  )
  on conflict (user_id) do update
     set email         = excluded.email,
         phone         = excluded.phone,
         username      = excluded.username,
         profile       = excluded.profile,
         auth_snapshot = excluded.auth_snapshot,
         archived_at   = now(),
         restored_at   = null;
  return old;
end;
$$;

drop trigger if exists trg_profiles_archive_delete on public.profiles;
create trigger trg_profiles_archive_delete
  before delete on public.profiles
  for each row execute function public.account_deletion_archive_row();

-- Admin: arşivlenen (silinmiş) hesapları listele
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
               a.archived_at,
               a.restored_at,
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

-- Admin: arşivden hesabı geri yükle (yalnızca auth kaydı duruyorsa)
create or replace function public.admin_account_restore(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_uid uuid := public.tz_admin_require('user.action', true);
  v_arc public.account_deletion_archive%rowtype;
  v_row public.profiles%rowtype;
begin
  select * into v_arc from public.account_deletion_archive where user_id = p_user_id;
  if not found then
    raise exception 'archive_not_found' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.profiles where id = p_user_id) then
    return jsonb_build_object('restored', false, 'reason', 'profile_exists');
  end if;

  if not exists (select 1 from auth.users where id = p_user_id) then
    -- auth kaydı purge edilmiş: şifre/hash kurtarılamaz; kullanıcının aynı
    -- e-posta ile yeniden kaydolması gerekir.
    return jsonb_build_object('restored', false, 'reason', 'auth_user_missing');
  end if;

  v_row := jsonb_populate_record(null::public.profiles, v_arc.profile);
  v_row.account_status := 'active';
  v_row.deletion_requested_at := null;
  v_row.deletion_scheduled_at := null;
  v_row.updated_at := now();

  insert into public.profiles values (v_row.*);

  update public.account_deletion_archive
     set restored_at = now()
   where user_id = p_user_id;

  perform public.tz_admin_audit(
    'user.restored_from_archive',
    'Silinen hesap arşivden geri yüklendi',
    'profile', p_user_id::text,
    jsonb_build_object('archived_at', v_arc.archived_at)
  );

  return jsonb_build_object('restored', true, 'user_id', p_user_id);
end;
$$;

revoke all on function public.admin_deleted_accounts_list(text, integer) from public, anon;
revoke all on function public.admin_account_restore(uuid) from public, anon;
grant execute on function public.admin_deleted_accounts_list(text, integer) to authenticated;
grant execute on function public.admin_account_restore(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4) pharmacy_notify_dispatch — bölge seçen kullanıcılara günlük nöbetçi
--    eczane bildirimi. Saat eşleşmesi Europe/Istanbul; aynı gün/ilçe tekrarı
--    pharmacy_notification_log ile engellenir.
-- ---------------------------------------------------------------------------
create or replace function public.pharmacy_notify_dispatch()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hour  integer := extract(hour from now() at time zone 'Europe/Istanbul')::integer;
  v_today date    := (now() at time zone 'Europe/Istanbul')::date;
  r       record;
  d       text;
  v_count integer;
  v_sent  integer := 0;
  v_title text;
  v_body  text;
  v_route text;
begin
  for r in
    select p.user_id,
           coalesce(p.notify_hour, 9)::integer as hr,
           coalesce(nullif(p.districts, '{}'::text[]), array[p.district]) as dists
      from public.pharmacy_notification_preferences p
      join public.profiles pr on pr.id = p.user_id and pr.account_status = 'active'
     where p.enabled
  loop
    if r.hr <> v_hour then
      continue;
    end if;

    foreach d in array r.dists loop
      if d is null or btrim(d) = '' then
        continue;
      end if;

      if exists (
        select 1 from public.pharmacy_notification_log l
         where l.user_id = r.user_id and l.duty_date = v_today and l.district = d
      ) then
        continue;
      end if;

      select count(*) into v_count
        from public.pharmacy_duty_schedules s
        join public.places pl on pl.id = s.place_id
        left join public.geo_districts gd on gd.id = pl.district_id
       where s.duty_date = v_today
         and s.status = 'confirmed'
         and lower(btrim(coalesce(gd.name, ''))) = lower(btrim(d));

      v_title := 'Bugün ' || d || ' nöbetçi eczaneleri';
      v_route := '/nobetci-eczaneler/' || d;

      if v_count = 0 then
        v_body := 'Bölgeniz için bugün listelenen nöbetçi eczane bulunamadı.';
      else
        v_body := 'Bölgenizde bugün ' || v_count || ' nöbetçi eczane görevde. Listeyi açmak için dokunun.';
      end if;

      perform public.tz_notify(
        r.user_id, null, 'pharmacy', v_title, v_body,
        'pharmacy_duty', d, v_route
      );

      insert into public.pharmacy_notification_log
        (user_id, duty_date, district, duty_count, title, body, channel)
      values
        (r.user_id, v_today, d, v_count, v_title, v_body, 'in_app');

      v_sent := v_sent + 1;
    end loop;
  end loop;

  return v_sent;
end;
$$;

revoke all on function public.pharmacy_notify_dispatch() from public, anon;
grant execute on function public.pharmacy_notify_dispatch() to service_role;

-- Saat başı :07'de çalışır; kullanıcının notify_hour'ı (TRT) eşleşince gönderir.
do $$
begin
  perform cron.unschedule('pharmacy-notify-dispatch');
exception when others then null;
end $$;

select cron.schedule(
  'pharmacy-notify-dispatch',
  '7 * * * *',
  'select public.pharmacy_notify_dispatch();'
);
