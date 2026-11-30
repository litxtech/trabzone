-- ---------------------------------------------------------------------------
-- 0263 — Telegram canlı izleme ve bildirim sistemi
--
-- Akış:
--   olay (trigger / RPC) → public.telegram_notify(kind, metin, idem_key)
--   → telegram_outbox (kuyruk + idempotency)
--   → pg_cron (dakikada bir telegram_dispatch_tick)
--   → net.http_post → telegram-dispatch edge function → Telegram Bot API
--
-- Komutlar: Telegram → telegram-webhook edge function → bu şemadaki RPC'ler.
--
-- Notlar:
--   • Bot tokenı DB'de tutulmaz; edge function env (TELEGRAM_BOT_TOKEN) okur.
--   • Bildirim hatası ana işlemi asla geri almaz (notify_outbox içinde
--     exception bloğu; outbox gönderimi cron tarafında yeniden denenir).
--   • KVKK: ham IP saklanmaz (ip_hash), bildirim metinlerine parola/token/
--     kart bilgisi konmaz, özel mesaj içerikleri taşınmaz.
-- ---------------------------------------------------------------------------
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Bildirim türü anahtarları (bağımsız aç/kapa)
-- ---------------------------------------------------------------------------
create table if not exists public.telegram_notify_settings (
  kind        text primary key,
  enabled     boolean not null default true,
  updated_at  timestamptz not null default now()
);

insert into public.telegram_notify_settings (kind, enabled) values
  ('visitor',       true),
  ('page_visit',    false),
  ('signup',        true),
  ('support',       true),
  ('complaint',     true),
  ('contact',       true),
  ('security',      true),
  ('error',         true),
  ('payment',       true),
  ('daily_report',  true)
on conflict (kind) do nothing;

alter table public.telegram_notify_settings enable row level security;
revoke all on public.telegram_notify_settings from anon, authenticated;

create or replace function public.telegram_notify_enabled(p_kind text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select enabled from public.telegram_notify_settings where kind = p_kind), true);
$$;

revoke all on function public.telegram_notify_enabled(text) from public, anon, authenticated;
grant execute on function public.telegram_notify_enabled(text) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Giden kuyruk (idempotency + yeniden deneme)
-- ---------------------------------------------------------------------------
create table if not exists public.telegram_outbox (
  id          bigserial primary key,
  kind        text not null,
  text        text not null check (char_length(text) between 1 and 4000),
  idem_key    text unique,
  status      text not null default 'pending'
              check (status in ('pending', 'sent', 'failed', 'dead')),
  attempts    integer not null default 0,
  last_error  text,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz
);

create index if not exists telegram_outbox_pending_idx
  on public.telegram_outbox (id)
  where status = 'pending';

alter table public.telegram_outbox enable row level security;
revoke all on public.telegram_outbox from anon, authenticated;

/**
 * Merkezi bildirim noktası. Tür kapalıysa ya da aynı idem_key zaten varsa
 * sessizce atlar; hiçbir durumda çağıran işlemi geri almaz.
 */
create or replace function public.telegram_notify(
  p_kind     text,
  p_text     text,
  p_idem_key text default null
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id bigint;
begin
  if not public.telegram_notify_enabled(p_kind) then
    return null;
  end if;

  insert into public.telegram_outbox (kind, text, idem_key)
  values (p_kind, left(p_text, 3900), p_idem_key)
  on conflict (idem_key) do nothing
  returning id into v_id;

  return v_id;
exception
  when others then
    raise warning 'telegram_notify başarısız (%): %', p_kind, sqlerrm;
    return null;
end;
$$;

revoke all on function public.telegram_notify(text, text, text) from public, anon, authenticated;
grant execute on function public.telegram_notify(text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Ziyaretçi oturum takibi
--
-- session_id istemcinin ürettiği anonim UUID'dir; oturum tab kapatılınca
-- biter (sessionStorage). Ham IP tutulmaz, yalnızca ülke/şehir ve ip_hash.
-- ---------------------------------------------------------------------------
create table if not exists public.site_visits (
  id            uuid primary key default gen_random_uuid(),
  session_id    text not null,
  first_path    text not null,
  last_path     text not null,
  paths         jsonb not null default '[]'::jsonb,
  page_count    integer not null default 1,
  referrer      text,
  utm           jsonb not null default '{}'::jsonb,
  device        text,
  os            text,
  browser       text,
  country       text,
  city          text,
  ip_hash       text,
  is_bot        boolean not null default false,
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now()
);

create unique index if not exists site_visits_session_key on public.site_visits (session_id);
create index if not exists site_visits_day_idx
  on public.site_visits ((first_seen_at at time zone 'Europe/Istanbul'));

alter table public.site_visits enable row level security;
revoke all on public.site_visits from anon, authenticated;

create or replace function public.tz_tr(p_value text)
returns text
language sql
immutable
as $$ select left(btrim(coalesce(p_value, '')), 300); $$;

create or replace function public.visit_track(
  p_session_id text,
  p_path       text,
  p_referrer   text default null,
  p_utm        jsonb default '{}'::jsonb,
  p_device     text default null,
  p_os         text default null,
  p_browser    text default null,
  p_country    text default null,
  p_city       text default null,
  p_ip_hash    text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session text := left(public.tz_tr(p_session_id), 80);
  v_path    text := left(public.tz_tr(p_path), 300);
  v_existing public.site_visits%rowtype;
  v_paths   jsonb;
  v_new_page boolean := false;
  v_name    text;
  v_utm_src text;
begin
  if v_session = '' or char_length(v_session) < 16 or v_path = '' then
    return jsonb_build_object('ok', false, 'reason', 'bad_input');
  end if;

  select * into v_existing from public.site_visits where session_id = v_session;

  if found then
    v_paths := coalesce(v_existing.paths, '[]'::jsonb);
    v_new_page := not (v_paths ? v_path);
    if jsonb_array_length(v_paths) < 50 then
      v_paths := v_paths || jsonb_build_array(v_path);
    end if;

    update public.site_visits
       set last_path = v_path,
           paths = v_paths,
           page_count = page_count + 1,
           last_seen_at = now()
     where id = v_existing.id;

    -- İsteğe bağlı: önemli sayfa geçişi bildirimi (varsayılan kapalı).
    if v_new_page and public.telegram_notify_enabled('page_visit') then
      perform public.telegram_notify(
        'page_visit',
        '📄 SAYFA GEÇİŞİ' || E'\n\n'
          || 'Sayfa: ' || v_path || E'\n'
          || 'Şehir: ' || coalesce(v_existing.city, '-') || ' / ' || coalesce(v_existing.country, '-') || E'\n'
          || 'Oturum: ' || v_existing.session_id || E'\n'
          || 'Saat: ' || to_char(now() at time zone 'Europe/Istanbul', 'HH24:MI'),
        'pv:' || v_existing.session_id || ':' || md5(v_path)
      );
    end if;

    return jsonb_build_object('ok', true, 'new', false);
  end if;

  insert into public.site_visits (
    session_id, first_path, last_path, paths, referrer, utm,
    device, os, browser, country, city, ip_hash
  )
  values (
    v_session, v_path, v_path, jsonb_build_array(v_path),
    nullif(public.tz_tr(p_referrer), ''),
    coalesce(p_utm, '{}'::jsonb),
    nullif(public.tz_tr(p_device), ''),
    nullif(public.tz_tr(p_os), ''),
    nullif(public.tz_tr(p_browser), ''),
    nullif(public.tz_tr(p_country), ''),
    nullif(public.tz_tr(p_city), ''),
    nullif(public.tz_tr(p_ip_hash), '')
  );

  v_utm_src := nullif(btrim(coalesce(p_utm ->> 'utm_campaign', '')), '');
  v_name := '🌐 YENİ ZİYARETÇİ' || E'\n\n'
    || '📅 Tarih: ' || to_char(now() at time zone 'Europe/Istanbul', 'DD.MM.YYYY') || E'\n'
    || '🕒 Saat: ' || to_char(now() at time zone 'Europe/Istanbul', 'HH24:MI') || E'\n'
    || '🌍 Ülke: ' || coalesce(nullif(public.tz_tr(p_country), ''), '-') || E'\n'
    || '📍 Şehir: ' || coalesce(nullif(public.tz_tr(p_city), ''), '-') || E'\n'
    || '📱 Cihaz: ' || coalesce(nullif(public.tz_tr(p_device), ''), '-') || E'\n'
    || '💻 İşletim sistemi: ' || coalesce(nullif(public.tz_tr(p_os), ''), '-') || E'\n'
    || '🌐 Tarayıcı: ' || coalesce(nullif(public.tz_tr(p_browser), ''), '-') || E'\n'
    || '📄 İlk sayfa: ' || v_path || E'\n'
    || '🔗 Kaynak: ' || coalesce(nullif(public.tz_tr(p_referrer), ''), 'doğrudan') || E'\n'
    || '📊 UTM: ' || coalesce(v_utm_src, '-') || E'\n'
    || '🆔 Oturum: ' || v_session;

  perform public.telegram_notify('visitor', v_name, 'visit:' || v_session);

  return jsonb_build_object('ok', true, 'new', true);
exception
  when unique_violation then
    return jsonb_build_object('ok', true, 'new', false);
  when others then
    raise warning 'visit_track başarısız: %', sqlerrm;
    return jsonb_build_object('ok', false, 'reason', 'internal');
end;
$$;

revoke all on function public.visit_track(text, text, text, jsonb, text, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.visit_track(text, text, text, jsonb, text, text, text, text, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 4. İstemci/sunucu hata takibi (imza + 10 dk pencere ile gruplama)
-- ---------------------------------------------------------------------------
create table if not exists public.client_errors (
  id         bigserial primary key,
  signature  text not null,
  service    text,
  http_code  integer,
  summary    text,
  path       text,
  count      integer not null default 1,
  first_at   timestamptz not null default now(),
  last_at    timestamptz not null default now()
);

create unique index if not exists client_errors_signature_key on public.client_errors (signature);
create index if not exists client_errors_last_idx on public.client_errors (last_at desc);

alter table public.client_errors enable row level security;
revoke all on public.client_errors from anon, authenticated;

create or replace function public.track_error(
  p_signature text,
  p_service   text default null,
  p_http_code integer default null,
  p_summary   text default null,
  p_path      text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sig  text := left(public.tz_tr(p_signature), 200);
  v_row  public.client_errors%rowtype;
begin
  if v_sig = '' then
    return jsonb_build_object('ok', false, 'reason', 'bad_input');
  end if;

  select * into v_row from public.client_errors where signature = v_sig;

  -- Aynı hata 10 dk içinde tekrar ederse sayacı artır, yeni bildirim gönderme.
  if found and v_row.last_at > now() - interval '10 minutes' then
    update public.client_errors
       set count = count + 1, last_at = now()
     where id = v_row.id;
    return jsonb_build_object('ok', true, 'notified', false, 'count', v_row.count + 1);
  end if;

  insert into public.client_errors (signature, service, http_code, summary, path)
  values (
    v_sig,
    nullif(public.tz_tr(p_service), ''),
    p_http_code,
    left(coalesce(p_summary, ''), 500),
    nullif(public.tz_tr(p_path), '')
  )
  on conflict (signature) do update
    set count = client_errors.count + 1,
        last_at = now(),
        summary = excluded.summary,
        http_code = excluded.http_code;

  perform public.telegram_notify(
    'error',
    '🚨 TRABZONE SİSTEM UYARISI' || E'\n\n'
      || 'Hata türü: ' || coalesce(nullif(public.tz_tr(p_service), ''), 'genel') || E'\n'
      || 'Servis: ' || coalesce(nullif(public.tz_tr(p_service), ''), '-') || E'\n'
      || 'HTTP kodu: ' || coalesce(p_http_code::text, '-') || E'\n'
      || 'Tarih: ' || to_char(now() at time zone 'Europe/Istanbul', 'DD.MM.YYYY') || E'\n'
      || 'Saat: ' || to_char(now() at time zone 'Europe/Istanbul', 'HH24:MI') || E'\n'
      || 'Hata özeti: ' || left(coalesce(p_summary, ''), 300),
    'err:' || v_sig
  );

  return jsonb_build_object('ok', true, 'notified', true);
exception
  when others then
    raise warning 'track_error başarısız: %', sqlerrm;
    return jsonb_build_object('ok', false, 'reason', 'internal');
end;
$$;

revoke all on function public.track_error(text, text, integer, text, text) from public, anon, authenticated;
grant execute on function public.track_error(text, text, integer, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Olay tetikleyicileri
-- ---------------------------------------------------------------------------

-- 5a. Destek talepleri
create or replace function public.tg_support_ticket_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user  text;
  v_email text;
begin
  select nullif(p.username, ''), nullif(u.email, '')
    into v_user, v_email
    from public.profiles p
    left join auth.users u on u.id = p.id
   where p.id = new.user_id;

  perform public.telegram_notify(
    'support',
    '🎧 YENİ DESTEK TALEBİ' || E'\n\n'
      || 'Talep numarası: ' || coalesce(new.ticket_no, '-') || E'\n'
      || 'Kullanıcı: ' || coalesce(v_user, new.user_id::text) || E'\n'
      || 'E-posta: ' || coalesce(v_email, '-') || E'\n'
      || 'Konu: ' || coalesce(nullif(btrim(new.subject), ''), '-') || E'\n'
      || 'Kategori: ' || coalesce(new.category_code, new.category, '-') || E'\n'
      || 'Tarih: ' || to_char(new.created_at at time zone 'Europe/Istanbul', 'DD.MM.YYYY') || E'\n'
      || 'Saat: ' || to_char(new.created_at at time zone 'Europe/Istanbul', 'HH24:MI'),
    'support:' || new.id::text
  );
  return new;
exception
  when others then
    raise warning 'tg_support_ticket_notify: %', sqlerrm;
    return new;
end;
$$;

drop trigger if exists tg_support_ticket_notify on public.support_tickets;
create trigger tg_support_ticket_notify
  after insert on public.support_tickets
  for each row execute function public.tg_support_ticket_notify();

-- 5b. Kullanıcı şikayetleri (user_reports)
create or replace function public.tg_user_report_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reporter text;
begin
  select nullif(p.username, '') into v_reporter
    from public.profiles p where p.id = new.reporter_id;

  perform public.telegram_notify(
    'complaint',
    '⚠️ YENİ ŞİKAYET' || E'\n\n'
      || 'Şikayet numarası: ' || coalesce(new.report_no, new.id::text) || E'\n'
      || 'Kategori: ' || coalesce(new.reason_category, '-') || E'\n'
      || 'Şikayet eden: ' || coalesce(v_reporter, '-') || E'\n'
      || 'Hedef: ' || coalesce(new.target_type, '-') || ' / ' || coalesce(new.target_id::text, '-') || E'\n'
      || 'Açıklama: ' || coalesce(left(new.description, 200), '-') || E'\n'
      || 'Tarih: ' || to_char(new.created_at at time zone 'Europe/Istanbul', 'DD.MM.YYYY') || E'\n'
      || 'Saat: ' || to_char(new.created_at at time zone 'Europe/Istanbul', 'HH24:MI'),
    'ureport:' || new.id::text
  );
  return new;
exception
  when others then
    raise warning 'tg_user_report_notify: %', sqlerrm;
    return new;
end;
$$;

drop trigger if exists tg_user_report_notify on public.user_reports;
create trigger tg_user_report_notify
  after insert on public.user_reports
  for each row execute function public.tg_user_report_notify();

-- 5c. İçerik şikayetleri (content_reports)
create or replace function public.tg_content_report_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.telegram_notify(
    'complaint',
    '⚠️ YENİ ŞİKAYET' || E'\n\n'
      || 'Şikayet numarası: ' || new.id::text || E'\n'
      || 'Kategori: ' || coalesce(new.reason, '-') || E'\n'
      || 'Hedef: ' || coalesce(new.target_type, '-') || ' / ' || coalesce(new.target_id::text, '-') || E'\n'
      || 'Açıklama: ' || coalesce(left(new.details, 200), '-') || E'\n'
      || 'Tarih: ' || to_char(new.created_at at time zone 'Europe/Istanbul', 'DD.MM.YYYY') || E'\n'
      || 'Saat: ' || to_char(new.created_at at time zone 'Europe/Istanbul', 'HH24:MI'),
    'creport:' || new.id::text
  );
  return new;
exception
  when others then
    raise warning 'tg_content_report_notify: %', sqlerrm;
    return new;
end;
$$;

drop trigger if exists tg_content_report_notify on public.content_reports;
create trigger tg_content_report_notify
  after insert on public.content_reports
  for each row execute function public.tg_content_report_notify();

-- 5d. Otel misafir şikayetleri (acc_complaints)
create or replace function public.tg_acc_complaint_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.telegram_notify(
    'complaint',
    '⚠️ YENİ ŞİKAYET (OTEL)' || E'\n\n'
      || 'Şikayet numarası: ' || coalesce(new.reference, '-') || E'\n'
      || 'Kategori: ' || coalesce(new.category, '-') || E'\n'
      || 'Misafir: ' || coalesce(new.guest_name, '-') || E'\n'
      || 'Konu: ' || coalesce(new.subject, '-') || E'\n'
      || 'Açıklama: ' || coalesce(left(new.description, 200), '-') || E'\n'
      || 'Tarih: ' || to_char(new.created_at at time zone 'Europe/Istanbul', 'DD.MM.YYYY') || E'\n'
      || 'Saat: ' || to_char(new.created_at at time zone 'Europe/Istanbul', 'HH24:MI'),
    'acccomplaint:' || new.id::text
  );
  return new;
exception
  when others then
    raise warning 'tg_acc_complaint_notify: %', sqlerrm;
    return new;
end;
$$;

drop trigger if exists tg_acc_complaint_notify on public.acc_complaints;
create trigger tg_acc_complaint_notify
  after insert on public.acc_complaints
  for each row execute function public.tg_acc_complaint_notify();

-- 5e. İletişim formu
create or replace function public.tg_contact_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.telegram_notify(
    'contact',
    '✉️ YENİ İLETİŞİM MESAJI' || E'\n\n'
      || 'Referans: ' || coalesce(new.reference_code, '-') || E'\n'
      || 'Gönderen: ' || coalesce(new.name, '-') || E'\n'
      || 'E-posta: ' || coalesce(new.email, '-') || E'\n'
      || 'Konu: ' || coalesce(new.topic, '-') || E'\n'
      || 'Mesaj özeti: ' || left(new.message, 160) || E'\n'
      || 'Tarih: ' || to_char(new.created_at at time zone 'Europe/Istanbul', 'DD.MM.YYYY') || E'\n'
      || 'Saat: ' || to_char(new.created_at at time zone 'Europe/Istanbul', 'HH24:MI'),
    'contact:' || new.id::text
  );
  return new;
exception
  when others then
    raise warning 'tg_contact_notify: %', sqlerrm;
    return new;
end;
$$;

drop trigger if exists tg_contact_notify on public.contact_submissions;
create trigger tg_contact_notify
  after insert on public.contact_submissions
  for each row execute function public.tg_contact_notify();

-- 5f. Yeni üyelik
create or replace function public.tg_new_user_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(btrim(coalesce(new.email, '')));
  v_name  text;
  v_provider text;
begin
  if v_email = '' then
    return new;  -- demo/seed hesaplar
  end if;

  v_name := nullif(btrim(concat_ws(' ',
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'first_name', '')), ''),
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'last_name', '')), '')
  )), '');
  if v_name is null then
    v_name := coalesce(nullif(btrim(new.raw_user_meta_data ->> 'full_name', ''), ''),
                       nullif(btrim(new.raw_user_meta_data ->> 'name', ''), ''),
                       nullif(split_part(v_email, '@', 1), ''), 'İsimsiz kullanıcı');
  end if;

  v_provider := coalesce(nullif(btrim(new.raw_app_meta_data ->> 'provider', ''), ''), 'email');

  perform public.telegram_notify(
    'signup',
    '👤 TRABZONE YENİ ÜYE' || E'\n\n'
      || 'Kullanıcı: ' || v_name || E'\n'
      || 'Kayıt zamanı: ' || to_char(new.created_at at time zone 'Europe/Istanbul', 'DD.MM.YYYY HH24:MI') || E'\n'
      || 'Kayıt yöntemi: ' || v_provider,
    'signup:' || new.id::text
  );
  return new;
exception
  when others then
    raise warning 'tg_new_user_notify: %', sqlerrm;
    return new;
end;
$$;

drop trigger if exists tg_new_user_notify on auth.users;
create trigger tg_new_user_notify
  after insert on auth.users
  for each row execute function public.tg_new_user_notify();

-- 5g. Hesap durumu değişiklikleri (askıya alma / silme)
create or replace function public.tg_account_status_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.account_status is distinct from old.account_status
     and new.account_status in ('suspended', 'deleted') then
    perform public.telegram_notify(
      'security',
      '🔐 HESAP DURUM DEĞİŞİKLİĞİ' || E'\n\n'
        || 'Kullanıcı: ' || coalesce(new.username, new.id::text) || E'\n'
        || 'Eski durum: ' || coalesce(old.account_status, '-') || E'\n'
        || 'Yeni durum: ' || coalesce(new.account_status, '-') || E'\n'
        || 'Saat: ' || to_char(now() at time zone 'Europe/Istanbul', 'DD.MM.YYYY HH24:MI'),
      'acct:' || new.id::text || ':' || new.account_status || ':' ||
        extract(epoch from now())::bigint::text
    );
  end if;
  return new;
exception
  when others then
    raise warning 'tg_account_status_notify: %', sqlerrm;
    return new;
end;
$$;

drop trigger if exists tg_account_status_notify on public.profiles;
create trigger tg_account_status_notify
  after update on public.profiles
  for each row execute function public.tg_account_status_notify();

-- 5h. KVKK veri talepleri
create or replace function public.tg_privacy_request_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.telegram_notify(
    'security',
    '🔐 KVKK VERİ TALEBİ' || E'\n\n'
      || 'Talep: ' || new.id::text || E'\n'
      || 'Tür: ' || coalesce(new.request_type::text, '-') || E'\n'
      || 'Saat: ' || to_char(new.created_at at time zone 'Europe/Istanbul', 'DD.MM.YYYY HH24:MI'),
    'kvkk:' || new.id::text
  );
  return new;
exception
  when others then
    raise warning 'tg_privacy_request_notify: %', sqlerrm;
    return new;
end;
$$;

drop trigger if exists tg_privacy_request_notify on public.privacy_data_requests;
create trigger tg_privacy_request_notify
  after insert on public.privacy_data_requests
  for each row execute function public.tg_privacy_request_notify();

-- ---------------------------------------------------------------------------
-- 6. Komutlar için özet RPC'leri (telegram-webhook kullanır)
-- ---------------------------------------------------------------------------

create or replace function public.telegram_stats_today()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_day date := (now() at time zone 'Europe/Istanbul')::date;
  v_visits int;
  v_views int;
  v_signups int;
  v_support int;
  v_complaints int;
  v_contacts int;
  v_errors int;
  v_pending int;
begin
  select count(*), coalesce(sum(page_count), 0) into v_visits, v_views
    from public.site_visits v
   where (v.first_seen_at at time zone 'Europe/Istanbul')::date = v_day;
  select count(*) into v_signups from public.profiles p
   where p.is_demo = false and p.account_status <> 'deleted'
     and (p.created_at at time zone 'Europe/Istanbul')::date = v_day;
  select count(*) into v_support from public.support_tickets t
   where (t.created_at at time zone 'Europe/Istanbul')::date = v_day;
  select (select count(*) from public.user_reports r
            where (r.created_at at time zone 'Europe/Istanbul')::date = v_day)
       + (select count(*) from public.content_reports r
            where (r.created_at at time zone 'Europe/Istanbul')::date = v_day)
       + (select count(*) from public.acc_complaints r
            where (r.created_at at time zone 'Europe/Istanbul')::date = v_day)
    into v_complaints;
  select count(*) into v_contacts from public.contact_submissions c
   where (c.created_at at time zone 'Europe/Istanbul')::date = v_day;
  select coalesce(sum(count), 0) into v_errors from public.client_errors e
   where (e.last_at at time zone 'Europe/Istanbul')::date = v_day;
  select count(*) into v_pending from public.telegram_outbox o where o.status = 'pending';

  return jsonb_build_object(
    'date', v_day, 'visits', v_visits, 'page_views', v_views, 'signups', v_signups,
    'support', v_support, 'complaints', v_complaints, 'contacts', v_contacts,
    'errors', v_errors, 'pending_outbox', v_pending
  );
end;
$$;

create or replace function public.telegram_daily_report(p_date date default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now_local timestamp := now() at time zone 'Europe/Istanbul';
  v_day date := coalesce(p_date, v_now_local::date);
  v_visits int;
  v_views int;
  v_signups int;
  v_support int;
  v_complaints int;
  v_errors int;
  v_pages text;
  v_countries text;
  v_refs text;
  v_body text;
  v_sent bigint;
begin
  select count(*), coalesce(sum(page_count), 0) into v_visits, v_views
    from public.site_visits
   where (first_seen_at at time zone 'Europe/Istanbul')::date = v_day;

  select count(*) into v_signups from public.profiles p
   where p.is_demo = false and p.account_status <> 'deleted'
     and (p.created_at at time zone 'Europe/Istanbul')::date = v_day;

  select count(*) into v_support from public.support_tickets t
   where (t.created_at at time zone 'Europe/Istanbul')::date = v_day;

  select (select count(*) from public.user_reports r
            where (r.created_at at time zone 'Europe/Istanbul')::date = v_day)
       + (select count(*) from public.content_reports r
            where (r.created_at at time zone 'Europe/Istanbul')::date = v_day)
       + (select count(*) from public.acc_complaints r
            where (r.created_at at time zone 'Europe/Istanbul')::date = v_day)
    into v_complaints;

  select coalesce(sum(count), 0) into v_errors from public.client_errors e
   where (e.last_at at time zone 'Europe/Istanbul')::date = v_day;

  select string_agg(x.path, ' · ') into v_pages from (
    select first_path as path, count(*) c
      from public.site_visits
     where (first_seen_at at time zone 'Europe/Istanbul')::date = v_day
     group by first_path order by c desc limit 5
  ) x;

  select string_agg(x.country, ' · ') into v_countries from (
    select coalesce(country, '-') as country, count(*) c
      from public.site_visits
     where (first_seen_at at time zone 'Europe/Istanbul')::date = v_day
     group by country order by c desc limit 5
  ) x;

  select string_agg(x.ref, ' · ') into v_refs from (
    select coalesce(nullif(split_part(referrer, '/', 3), ''), 'doğrudan') as ref, count(*) c
      from public.site_visits
     where (first_seen_at at time zone 'Europe/Istanbul')::date = v_day
     group by 1 order by c desc limit 5
  ) x;

  v_body := '📊 TRABZONE GÜNLÜK RAPOR — ' || to_char(v_day, 'DD.MM.YYYY') || E'\n\n'
    || 'Toplam ziyaret: ' || v_views || ' sayfa görüntüleme' || E'\n'
    || 'Tekil ziyaretçi: ' || v_visits || ' oturum' || E'\n'
    || 'Yeni üyeler: ' || v_signups || E'\n'
    || 'En çok ziyaret edilen sayfalar: ' || coalesce(v_pages, '-') || E'\n'
    || 'Ülkeler: ' || coalesce(v_countries, '-') || E'\n'
    || 'Trafik kaynakları: ' || coalesce(v_refs, '-') || E'\n'
    || 'Destek talepleri: ' || v_support || E'\n'
    || 'Şikayetler: ' || v_complaints || E'\n'
    || 'Sistem hataları: ' || v_errors;

  v_sent := public.telegram_notify('daily_report', v_body, 'daily:' || v_day::text);
  return jsonb_build_object('ok', v_sent is not null, 'date', v_day);
end;
$$;

create or replace function public.telegram_support_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_open int;
  v_today int;
  v_recent jsonb;
begin
  select count(*) into v_open from public.support_tickets
   where status_code not in ('resolved', 'closed');
  select count(*) into v_today from public.support_tickets
   where (created_at at time zone 'Europe/Istanbul')::date
         = (now() at time zone 'Europe/Istanbul')::date;
  select coalesce(jsonb_agg(x), '[]'::jsonb) into v_recent from (
    select ticket_no, subject, status_code,
           to_char(created_at at time zone 'Europe/Istanbul', 'DD.MM HH24:MI') as at
      from public.support_tickets order by created_at desc limit 5
  ) x;
  return jsonb_build_object('open', v_open, 'today', v_today, 'recent', v_recent);
end;
$$;

create or replace function public.telegram_complaints_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_day date := (now() at time zone 'Europe/Istanbul')::date;
  v_open int;
  v_today int;
  v_recent jsonb;
begin
  select count(*) into v_open from public.user_reports
   where coalesce(status_code, status) not in ('resolved', 'closed', 'rejected');
  select (
    (select count(*) from public.user_reports r
      where (r.created_at at time zone 'Europe/Istanbul')::date = v_day)
  + (select count(*) from public.content_reports r
      where (r.created_at at time zone 'Europe/Istanbul')::date = v_day)
  + (select count(*) from public.acc_complaints r
      where (r.created_at at time zone 'Europe/Istanbul')::date = v_day)
  ) into v_today;
  select coalesce(jsonb_agg(x), '[]'::jsonb) into v_recent from (
    select report_no, reason_category, coalesce(status_code, status) as st,
           to_char(created_at at time zone 'Europe/Istanbul', 'DD.MM HH24:MI') as at
      from public.user_reports order by created_at desc limit 5
  ) x;
  return jsonb_build_object('open', v_open, 'today', v_today, 'recent', v_recent);
end;
$$;

create or replace function public.telegram_errors_recent()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(x), '[]'::jsonb) from (
    select service, http_code, count, summary,
           to_char(last_at at time zone 'Europe/Istanbul', 'DD.MM HH24:MI') as at
      from public.client_errors order by last_at desc limit 8
  ) x;
$$;

create or replace function public.telegram_outbox_stats()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'pending', (select count(*) from public.telegram_outbox where status = 'pending'),
    'sent_24h', (select count(*) from public.telegram_outbox
                  where status = 'sent' and sent_at > now() - interval '24 hours'),
    'failed', (select count(*) from public.telegram_outbox
                where status in ('failed', 'dead')),
    'settings', (select coalesce(jsonb_object_agg(kind, enabled), '{}'::jsonb)
                   from public.telegram_notify_settings)
  );
$$;

create or replace function public.telegram_set_notify(p_kind text, p_enabled boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.telegram_notify_settings where kind = p_kind) then
    return jsonb_build_object('ok', false, 'reason', 'unknown_kind');
  end if;
  update public.telegram_notify_settings
     set enabled = p_enabled, updated_at = now()
   where kind = p_kind;
  return jsonb_build_object('ok', true, 'kind', p_kind, 'enabled', p_enabled);
end;
$$;

revoke all on function
  public.telegram_stats_today(),
  public.telegram_daily_report(date),
  public.telegram_support_summary(),
  public.telegram_complaints_summary(),
  public.telegram_errors_recent(),
  public.telegram_outbox_stats(),
  public.telegram_set_notify(text, boolean)
from public, anon, authenticated;
grant execute on function
  public.telegram_stats_today(),
  public.telegram_daily_report(date),
  public.telegram_support_summary(),
  public.telegram_complaints_summary(),
  public.telegram_errors_recent(),
  public.telegram_outbox_stats(),
  public.telegram_set_notify(text, boolean)
to service_role;

-- ---------------------------------------------------------------------------
-- 7. Dispatcher çağrısı (pg_cron → net.http_post → telegram-dispatch)
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'telegram_worker_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'telegram_worker_secret',
                                'Telegram dispatcher çağrı anahtarı (pg_cron → telegram-dispatch)');
  end if;
end $$;

create or replace function public.telegram_worker_token_ok(p_token text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_expected text;
begin
  select decrypted_secret into v_expected from vault.decrypted_secrets
   where name = 'telegram_worker_secret';
  if v_expected is null or coalesce(p_token, '') = '' then
    return false;
  end if;
  return encode(digest(p_token, 'sha256'), 'hex')
       = encode(digest(v_expected, 'sha256'), 'hex');
end;
$$;

revoke all on function public.telegram_worker_token_ok(text) from public, anon, authenticated;
grant execute on function public.telegram_worker_token_ok(text) to service_role;

create or replace function public.telegram_dispatch_tick()
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_base text;
  v_token text;
  v_request bigint;
  v_work boolean;
begin
  v_work := exists (select 1 from public.telegram_outbox where status = 'pending');
  if not v_work then
    return jsonb_build_object('queued', false, 'reason', 'empty');
  end if;

  select decrypted_secret into v_token from vault.decrypted_secrets
   where name = 'telegram_worker_secret';
  if v_token is null then
    return jsonb_build_object('queued', false, 'reason', 'secret_missing');
  end if;

  v_base := coalesce(
    (select worker_url from public.push_settings where id = 1),
    'https://nzvoufcywppavaioirac.supabase.co'
  );

  select net.http_post(
    url := rtrim(v_base, '/') || '/functions/v1/telegram-dispatch',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-tg-token', v_token),
    body := jsonb_build_object('action', 'tick', 'trigger', 'cron'),
    timeout_milliseconds := 45000
  ) into v_request;

  return jsonb_build_object('queued', true, 'request_id', v_request);
end;
$$;

revoke all on function public.telegram_dispatch_tick() from public, anon, authenticated;
grant execute on function public.telegram_dispatch_tick() to service_role;

select cron.unschedule('telegram-dispatch')
where exists (select 1 from cron.job where jobname = 'telegram-dispatch');

select cron.schedule(
  'telegram-dispatch',
  '* * * * *',
  $$select public.telegram_dispatch_tick();$$
);

-- Günlük rapor: 23:55 TSİ (20:55 UTC) + 00:05 TSİ yedek turu.
select cron.unschedule('telegram-daily-report')
where exists (select 1 from cron.job where jobname = 'telegram-daily-report');

select cron.schedule(
  'telegram-daily-report',
  '55 20 * * *',
  $$select public.telegram_daily_report();$$
);

select cron.unschedule('telegram-daily-report-retry')
where exists (select 1 from cron.job where jobname = 'telegram-daily-report-retry');

select cron.schedule(
  'telegram-daily-report-retry',
  '5 21 * * *',
  $$select public.telegram_daily_report((now() at time zone 'Europe/Istanbul')::date - 1);$$
);

-- ---------------------------------------------------------------------------
-- 8. Temizlik: 30 günden eski ziyaret ve hata kayıtları (KVKK saklama sınırı)
-- ---------------------------------------------------------------------------
create or replace function public.telegram_monitor_prune()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_v int; v_e int; v_o int;
begin
  delete from public.site_visits where last_seen_at < now() - interval '30 days';
  get diagnostics v_v = row_count;
  delete from public.client_errors where last_at < now() - interval '30 days';
  get diagnostics v_e = row_count;
  delete from public.telegram_outbox
   where status in ('sent', 'dead') and created_at < now() - interval '30 days';
  get diagnostics v_o = row_count;
  return jsonb_build_object('visits', v_v, 'errors', v_e, 'outbox', v_o);
end;
$$;

revoke all on function public.telegram_monitor_prune() from public, anon, authenticated;
grant execute on function public.telegram_monitor_prune() to service_role;

select cron.unschedule('telegram-prune')
where exists (select 1 from cron.job where jobname = 'telegram-prune');

select cron.schedule(
  'telegram-prune',
  '17 3 * * *',
  $$select public.telegram_monitor_prune();$$
);
