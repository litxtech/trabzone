-- 0413_admin_verification_telegram.sql
--
-- Yolculuk doğrulamaları + sürücü başvuruları + canlı destek olayları için
-- detaylı Telegram bildirimleri.
--
-- Akış: olay (trigger) → public.telegram_notify(kind, metin, idem_key)
--       → telegram_outbox → statement trigger → dispatch → Telegram.
--
-- Not: telegram_notify yalnızca service_role'e grant'lidir; trigger'lar
-- security definer çalıştığı için kullanıcı işlemleri de bildirim üretir.

-- ---------------------------------------------------------------------------
-- 0. Bildirim türleri (panelden kapatılabilir)
-- ---------------------------------------------------------------------------
insert into public.telegram_notify_settings (kind, enabled) values
  ('ride_verification', true),
  ('ride_driver',       true),
  ('live_support',      true)
on conflict (kind) do nothing;

-- ---------------------------------------------------------------------------
-- 1. Doğrulama başvurusu gönderildi → detaylı bildirim
-- ---------------------------------------------------------------------------
create or replace function public.tg_ride_verification_submit_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user   text;
  v_kind   text;
  v_doc    text;
  v_meta   jsonb := coalesce(new.meta, '{}'::jsonb);
  v_detail text;
begin
  select nullif(p.username, '') into v_user
    from public.profiles p where p.id = new.user_id;

  v_kind := case new.kind
    when 'identity' then 'Kimlik'
    when 'driver_license' then 'Ehliyet'
    when 'insurance' then 'Sigorta'
    when 'transport_license' then 'Taşıma belgesi'
    else new.kind end;

  -- Belge numarası yalnızca maskeli gösterilir (TC 11 hane → 2****4*2 deseni).
  v_doc := nullif(v_meta ->> 'document_no', '');
  if v_doc is not null and char_length(v_doc) >= 6 then
    v_doc := left(v_doc, 2) || repeat('*', char_length(v_doc) - 4) || right(v_doc, 2);
  end if;

  v_detail :=
      'Belge: ' || coalesce(v_meta ->> 'document_name', '-') || E'\n'
    || 'Ad: ' || coalesce(nullif(v_meta ->> 'full_name', ''), '-') || E'\n'
    || 'Belge no: ' || coalesce(v_doc, '-') || E'\n'
    || 'Doğum: ' || coalesce(nullif(v_meta ->> 'birth_date', ''), '-') || E'\n'
    || 'Şehir: ' || coalesce(nullif(v_meta ->> 'city', ''), '-') || E'\n'
    || 'Cinsiyet: ' || coalesce(nullif(v_meta ->> 'gender', ''), '-') || E'\n'
    || 'Şoförlük: ' || coalesce(nullif(v_meta ->> 'driving_years', ''), '-') || E'\n'
    || 'Ek medya: '
      || (case when v_meta ? 'doc_back_path' then 'arka belge, ' else '' end)
      || (case when v_meta ? 'selfie_right_path' then 'sağ selfie, ' else '' end)
      || (case when v_meta ? 'selfie_left_path' then 'sol selfie' else '' end);

  perform public.telegram_notify(
    'ride_verification',
    '🪪 YENİ DOĞRULAMA BAŞVURUSU' || E'\n\n'
      || 'Tür: ' || v_kind || E'\n'
      || 'Kullanıcı: @' || coalesce(v_user, new.user_id::text) || E'\n'
      || v_detail || E'\n'
      || 'Tarih: ' || to_char(new.created_at at time zone 'Europe/Istanbul', 'DD.MM.YYYY') || E'\n'
      || 'Saat: ' || to_char(new.created_at at time zone 'Europe/Istanbul', 'HH24:MI') || E'\n'
      || 'İnceleme: /admin/ride → Doğrulamalar',
    'ridever:' || new.id::text
  );
  return new;
exception
  when others then
    raise warning 'tg_ride_verification_submit_notify: %', sqlerrm;
    return new;
end;
$$;

drop trigger if exists tg_ride_verification_submit_notify on public.ride_verifications;
create trigger tg_ride_verification_submit_notify
  after insert on public.ride_verifications
  for each row execute function public.tg_ride_verification_submit_notify();

-- ---------------------------------------------------------------------------
-- 2. Doğrulama kararı (onay/red) → bildirim
-- ---------------------------------------------------------------------------
create or replace function public.tg_ride_verification_decision_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user  text;
  v_admin text;
  v_kind  text;
begin
  if old.status = new.status or new.status not in ('approved','rejected') then
    return new;
  end if;

  select nullif(p.username, '') into v_user
    from public.profiles p where p.id = new.user_id;
  select nullif(p.username, '') into v_admin
    from public.profiles p where p.id = new.reviewed_by;

  v_kind := case new.kind
    when 'identity' then 'Kimlik'
    when 'driver_license' then 'Ehliyet'
    when 'insurance' then 'Sigorta'
    when 'transport_license' then 'Taşıma belgesi'
    else new.kind end;

  perform public.telegram_notify(
    'ride_verification',
    case when new.status = 'approved' then '✅ DOĞRULAMA ONAYLANDI' else '⛔ DOĞRULAMA REDDEDİLDİ' end
      || E'\n\n'
      || 'Tür: ' || v_kind || E'\n'
      || 'Kullanıcı: @' || coalesce(v_user, new.user_id::text) || E'\n'
      || 'İnceleyen: @' || coalesce(v_admin, '-') || E'\n'
      || case when new.status = 'rejected'
           then 'Ret nedeni: ' || coalesce(nullif(new.reject_reason, ''), '-') || E'\n' else '' end
      || 'Saat: ' || to_char(coalesce(new.reviewed_at, now()) at time zone 'Europe/Istanbul', 'HH24:MI'),
    'ridever_dec:' || new.id::text || ':' || new.status
  );
  return new;
exception
  when others then
    raise warning 'tg_ride_verification_decision_notify: %', sqlerrm;
    return new;
end;
$$;

drop trigger if exists tg_ride_verification_decision_notify on public.ride_verifications;
create trigger tg_ride_verification_decision_notify
  after update on public.ride_verifications
  for each row execute function public.tg_ride_verification_decision_notify();

-- ---------------------------------------------------------------------------
-- 3. Sürücü başvurusu (driver_status → pending) → bildirim
-- ---------------------------------------------------------------------------
create or replace function public.tg_ride_driver_apply_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user text;
begin
  if new.driver_status <> 'pending' or old.driver_status = 'pending' then
    return new;
  end if;

  select nullif(p.username, '') into v_user
    from public.profiles p where p.id = new.user_id;

  perform public.telegram_notify(
    'ride_driver',
    '🚗 YENİ SÜRÜCÜ BAŞVURUSU' || E'\n\n'
      || 'Kullanıcı: @' || coalesce(v_user, new.user_id::text) || E'\n'
      || 'Bio: ' || coalesce(left(nullif(new.driver_bio, ''), 200), '-') || E'\n'
      || 'Kimlik durumu: ' || coalesce(new.identity_status, '-') || E'\n'
      || 'Saat: ' || to_char(now() at time zone 'Europe/Istanbul', 'HH24:MI') || E'\n'
      || 'İnceleme: /admin/ride → Sürücüler',
    'ridedrv:' || new.user_id::text || ':' || extract(epoch from now())::bigint::text
  );
  return new;
exception
  when others then
    raise warning 'tg_ride_driver_apply_notify: %', sqlerrm;
    return new;
end;
$$;

drop trigger if exists tg_ride_driver_apply_notify on public.ride_member_profiles;
create trigger tg_ride_driver_apply_notify
  after update on public.ride_member_profiles
  for each row execute function public.tg_ride_driver_apply_notify();

-- ---------------------------------------------------------------------------
-- 4. Canlı destek: yeni görüşme açıldı
-- ---------------------------------------------------------------------------
create or replace function public.tg_support_live_thread_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user text;
begin
  select nullif(p.username, '') into v_user
    from public.profiles p where p.id = new.user_id;

  perform public.telegram_notify(
    'live_support',
    '💬 YENİ CANLI DESTEK GÖRÜŞMESİ' || E'\n\n'
      || 'Görüşme: ' || coalesce(new.thread_no, new.id::text) || E'\n'
      || 'Kullanıcı: @' || coalesce(v_user, new.user_id::text) || E'\n'
      || 'Konu: ' || coalesce(nullif(btrim(new.subject), ''), '-') || E'\n'
      || 'Kategori: ' || coalesce(new.category, '-') || ' · Öncelik: ' || coalesce(new.priority, 'normal') || E'\n'
      || 'Saat: ' || to_char(new.created_at at time zone 'Europe/Istanbul', 'HH24:MI') || E'\n'
      || 'Yanıt: /admin/live-support',
    'livesupport:' || new.id::text
  );
  return new;
exception
  when others then
    raise warning 'tg_support_live_thread_notify: %', sqlerrm;
    return new;
end;
$$;

drop trigger if exists tg_support_live_thread_notify on public.support_live_threads;
create trigger tg_support_live_thread_notify
  after insert on public.support_live_threads
  for each row execute function public.tg_support_live_thread_notify();

-- ---------------------------------------------------------------------------
-- 5. Canlı destek: kullanıcı mesajı temsilci bekliyor
--
--    Uzun sohbetlerde her mesajı bildirmek gürültü olur; yalnızca görüşmede
--    son 10 dakikadır temsilci mesajı yoksa (yani hat hâlâ bekliyorsa)
--    kullanıcı mesajı bildirilir. 5 dk içindeki tekrar mesajlar tek
--    bildirime indirgenir (idem penceresi).
-- ---------------------------------------------------------------------------
create or replace function public.tg_support_live_message_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user    text;
  v_thread  public.support_live_threads%rowtype;
begin
  if new.author_role <> 'user' then
    return new;
  end if;

  select * into v_thread from public.support_live_threads where id = new.thread_id;
  if not found or v_thread.status = 'closed' then
    return new;
  end if;

  -- Temsilci yakın zamanda yanıtladıysa görüşme canlı; ayrıca bildirme.
  if v_thread.last_staff_message_at is not null
     and v_thread.last_staff_message_at > now() - interval '10 minutes' then
    return new;
  end if;

  select nullif(p.username, '') into v_user
    from public.profiles p where p.id = new.author_id;

  perform public.telegram_notify(
    'live_support',
    '📩 CANLI DESTEK MESAJI (temsilci bekleniyor)' || E'\n\n'
      || 'Görüşme: ' || coalesce(v_thread.thread_no, v_thread.id::text) || E'\n'
      || 'Kullanıcı: @' || coalesce(v_user, coalesce(new.author_id, v_thread.user_id)::text) || E'\n'
      || 'Mesaj: ' || coalesce(left(new.body, 300), '-') || E'\n'
      || 'Saat: ' || to_char(new.created_at at time zone 'Europe/Istanbul', 'HH24:MI') || E'\n'
      || 'Yanıt: /admin/live-support',
    -- 5 dakikalık pencere: art arda mesajlar tek bildirime düşer.
    'livemsg:' || new.thread_id::text || ':'
      || (floor(extract(epoch from now()) / 300))::bigint::text
  );
  return new;
exception
  when others then
    raise warning 'tg_support_live_message_notify: %', sqlerrm;
    return new;
end;
$$;

drop trigger if exists tg_support_live_message_notify on public.support_live_messages;
create trigger tg_support_live_message_notify
  after insert on public.support_live_messages
  for each row execute function public.tg_support_live_message_notify();
