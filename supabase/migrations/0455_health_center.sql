-- ---------------------------------------------------------------------------
-- 0455 — Trabzone Health: sistem izleme, sentetik kontroller ve uyarı merkezi
--
-- Akış:
--   pg_cron (health-checks-tick, 15 dk) → health_run_due_checks()
--   → health_checks.check_sql tek tek çalışır → health_check_runs
--   → başarısızlıkta health_alerts upsert → telegram_notify('monitor')
--
-- Admin RPC'leri (hepsi system.view izni ister):
--   admin_health_overview()       modül + uyarı özeti
--   admin_health_module(key)      modül detayı: check'ler, çalışmalar, hatalar
--   admin_health_run_check(id)    tek kontrolü şimdi çalıştır
--   admin_health_run_module(key)  modülün tüm kontrollerini çalıştır
--   admin_health_run_all()        tüm aktif kontrolleri şimdi çalıştır
--   admin_health_alert_action()   uyarıyı ack / resolve / reopen yap
--
-- İlkeler:
--   • Her check_sql tek satır (ok boolean, detail text) döndüren SELECT'tir.
--   • Kontroller DB-içi sinyallerdir; ücretli 3. parti API'leri ping'lenmez.
--   • Çalışma kayıtları 30 gün saklanır; tick başına en fazla 40 kontrol.
--   • Veri alınamayan metrik panelde "desteklenmiyor" gösterilir, tahmin yazılmaz.
-- ---------------------------------------------------------------------------
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Bildirim türü
-- ---------------------------------------------------------------------------
insert into public.telegram_notify_settings (kind, enabled) values ('monitor', true)
on conflict (kind) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Modül kataloğu
-- ---------------------------------------------------------------------------
create table if not exists public.health_modules (
  key             text primary key,
  label_tr        text not null,
  description_tr  text,
  icon            text,
  criticality     text not null default 'medium'
                  check (criticality in ('low', 'medium', 'high', 'critical')),
  error_services  text[] not null default '{}',
  sort_order      integer not null default 100,
  enabled         boolean not null default true,
  created_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 3. Kontrol tanımları
--    check_sql: tek satır (ok boolean, detail text) döndüren SELECT ifadesi.
-- ---------------------------------------------------------------------------
create table if not exists public.health_checks (
  id               bigserial primary key,
  module_key       text not null references public.health_modules (key) on delete cascade,
  key              text not null,
  label_tr         text not null,
  description_tr   text,
  severity         text not null default 'warning'
                   check (severity in ('info', 'warning', 'critical')),
  check_sql        text not null,
  interval_minutes integer not null default 15 check (interval_minutes between 5 and 1440),
  enabled          boolean not null default true,
  last_run_at      timestamptz,
  created_at       timestamptz not null default now(),
  unique (module_key, key)
);

-- ---------------------------------------------------------------------------
-- 4. Çalışma kayıtları (30 gün saklanır)
-- ---------------------------------------------------------------------------
create table if not exists public.health_check_runs (
  id          bigserial primary key,
  check_id    bigint not null references public.health_checks (id) on delete cascade,
  module_key  text not null,
  ran_at      timestamptz not null default now(),
  ok          boolean not null,
  duration_ms integer,
  detail      text,
  error       text
);

create index if not exists health_check_runs_check_idx
  on public.health_check_runs (check_id, ran_at desc);
create index if not exists health_check_runs_ran_idx
  on public.health_check_runs (ran_at);

-- ---------------------------------------------------------------------------
-- 5. Gruplanmış uyarılar (aynı kontrol tekrar tekrar bildirim üretmez)
-- ---------------------------------------------------------------------------
create table if not exists public.health_alerts (
  id            uuid primary key default gen_random_uuid(),
  fingerprint   text not null unique,
  module_key    text,
  check_id      bigint references public.health_checks (id) on delete set null,
  severity      text not null default 'warning'
                check (severity in ('info', 'warning', 'critical')),
  title_tr      text not null,
  detail        text,
  status        text not null default 'open'
                check (status in ('open', 'ack', 'resolved')),
  count         integer not null default 1,
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  resolved_at   timestamptz,
  created_at    timestamptz not null default now()
);

create index if not exists health_alerts_status_idx
  on public.health_alerts (status, severity, last_seen_at desc);

alter table public.health_modules     enable row level security;
alter table public.health_checks      enable row level security;
alter table public.health_check_runs  enable row level security;
alter table public.health_alerts      enable row level security;

revoke all on public.health_modules    from anon, authenticated;
revoke all on public.health_checks     from anon, authenticated;
revoke all on public.health_check_runs from anon, authenticated;
revoke all on public.health_alerts     from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Çekirdek: tek kontrolü çalıştır, sonucu kaydet, uyarıyı güncelle
-- ---------------------------------------------------------------------------
create or replace function public.health_run_one(p_check_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_check     public.health_checks%rowtype;
  v_ok        boolean;
  v_detail    text;
  v_error     text;
  v_started   timestamptz := clock_timestamp();
  v_duration  integer;
  v_alert     public.health_alerts%rowtype;
  v_fingerprint text;
  v_sev_label text;
begin
  select * into v_check from public.health_checks where id = p_check_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  v_error := null;
  begin
    execute format('select ok, detail from (%s) _health_check', v_check.check_sql)
      into v_ok, v_detail;
  exception
    when others then
      v_ok := false;
      v_error := left(sqlerrm, 400);
      v_detail := null;
  end;
  if v_ok is null and v_error is null then
    v_ok := false;
    v_error := 'check sorgusu satır döndürmedi';
  end if;
  v_duration := greatest(0, round(extract(epoch from (clock_timestamp() - v_started)) * 1000)::integer);

  insert into public.health_check_runs (check_id, module_key, ok, duration_ms, detail, error)
  values (v_check.id, v_check.module_key, coalesce(v_ok, false), v_duration,
          left(coalesce(v_detail, ''), 500), v_error);

  update public.health_checks set last_run_at = now() where id = v_check.id;

  v_fingerprint := 'check:' || v_check.id;

  if coalesce(v_ok, false) then
    -- Başarılı: bu kontrolün açık uyarısını sessizce kapat.
    update public.health_alerts
       set status = 'resolved', resolved_at = now(), last_seen_at = now()
     where fingerprint = v_fingerprint and status in ('open', 'ack');
    return jsonb_build_object('ok', true, 'check', v_check.key, 'duration_ms', v_duration);
  end if;

  insert into public.health_alerts (fingerprint, module_key, check_id, severity, title_tr, detail)
  values (
    v_fingerprint, v_check.module_key, v_check.id, v_check.severity, v_check.label_tr,
    left(coalesce(v_error, v_detail, 'Kontrol başarısız'), 500)
  )
  on conflict (fingerprint) do update
    set count = case
          when health_alerts.status = 'resolved' then 1
          else health_alerts.count + 1
        end,
        last_seen_at = now(),
        detail = excluded.detail,
        status = case
          when health_alerts.status = 'resolved' then 'open'
          else health_alerts.status
        end,
        resolved_at = case
          when health_alerts.status = 'resolved' then null
          else health_alerts.resolved_at
        end,
        severity = excluded.severity
  returning * into v_alert;

  -- Yalnızca yeni açılan / yeniden açılan uyarılar Telegram'a düşer
  -- (count = 1). Sürekli başarısızlık panelde sayılır, spam üretmez.
  if v_check.severity in ('warning', 'critical') and v_alert.count = 1 then
    v_sev_label := case v_check.severity
      when 'critical' then 'KRİTİK'
      when 'warning' then 'UYARI'
      else 'BİLGİ'
    end;
    perform public.telegram_notify(
      'monitor',
      '🩺 TRABZONE HEALTH' || E'\n\n'
        || '⚠️ ' || v_check.label_tr || E'\n'
        || 'Modül: ' || coalesce(
             (select label_tr from public.health_modules where key = v_check.module_key),
             v_check.module_key) || E'\n'
        || 'Öncelik: ' || v_sev_label || E'\n'
        || 'Detay: ' || left(coalesce(v_error, v_detail, '-'), 300) || E'\n'
        || 'Zaman: ' || to_char(now() at time zone 'Europe/Istanbul', 'DD.MM.YYYY HH24:MI'),
      'health:' || v_fingerprint || ':' || to_char(now() at time zone 'Europe/Istanbul', 'YYYYMMDD')
    );
  end if;

  return jsonb_build_object('ok', false, 'check', v_check.key, 'duration_ms', v_duration,
                            'alert_count', v_alert.count);
end;
$$;

revoke all on function public.health_run_one(bigint) from public, anon, authenticated;
grant execute on function public.health_run_one(bigint) to service_role;

-- ---------------------------------------------------------------------------
-- 7. Vadesi gelen kontrolleri çalıştır (pg_cron çağırır)
-- ---------------------------------------------------------------------------
create or replace function public.health_run_due_checks()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_check record;
  v_ran   integer := 0;
begin
  for v_check in
    select c.id
      from public.health_checks c
      join public.health_modules m on m.key = c.module_key and m.enabled
     where c.enabled
       and (c.last_run_at is null
            or c.last_run_at < now() - make_interval(mins => c.interval_minutes))
     order by c.id
     limit 40
  loop
    perform public.health_run_one(v_check.id);
    v_ran := v_ran + 1;
  end loop;

  -- ~96 tick'te bir (günde ~bir kez) 30 günden eski kayıtları temizle.
  if random() < 0.02 then
    delete from public.health_check_runs where ran_at < now() - interval '30 days';
  end if;

  return jsonb_build_object('ran', v_ran, 'at', now());
end;
$$;

revoke all on function public.health_run_due_checks() from public, anon, authenticated;
grant execute on function public.health_run_due_checks() to service_role;

-- ---------------------------------------------------------------------------
-- 8. Modül tohumları
-- ---------------------------------------------------------------------------
insert into public.health_modules (key, label_tr, description_tr, icon, criticality, sort_order) values
  ('system',        'Sistem Çekirdeği',      'Veritabanı, cron, bildirim hattı ve yapılandırma',        'server-outline',         'critical', 10),
  ('auth',          'Kimlik Doğrulama',      'Giriş, kayıt ve oturum yönetimi',                          'key-outline',           'critical', 20),
  ('feed',          'Sosyal Akış',           'Gönderiler, yorumlar ve beğeniler',                        'newspaper-outline',     'high',     30),
  ('messaging',     'Mesajlaşma',            'Konuşmalar, mesajlar ve aramalar',                         'chatbubbles-outline',   'critical', 40),
  ('reels',         'Reels ve Medya',        'Video yükleme, işleme ve moderasyon',                      'film-outline',          'high',     50),
  ('stories',       'Hikâyeler',             '24 saatlik hikâye paylaşımı',                              'albums-outline',        'medium',   60),
  ('notifications', 'Bildirimler',           'Push kuyruğu ve bildirim dağıtımı',                        'notifications-outline', 'high',     70),
  ('marketplace',   'Pazar Yeri',            'İlanlar, siparişler ve komisyon',                          'storefront-outline',    'high',     80),
  ('ride',          'Yolculuk',              'Araç paylaşımı ve yolculuk akışı',                         'car-sport-outline',     'medium',   90),
  ('help',          'Dost Zorda',            'Yardım çağrıları ve dayanışma',                            'heart-half-outline',    'medium',   100),
  ('explore',       'Harita ve İşletmeler',  'Mekânlar, harita ve iş yeri kayıtları',                    'map-outline',           'medium',   110),
  ('pharmacy',      'Eczane',                'Nöbet eczaneleri ve rehber',                               'medkit-outline',        'medium',   120),
  ('earthquake',    'Deprem',                'AFAD/USGS izleme ve bildirim',                             'pulse-outline',         'high',     130),
  ('caps',          'Caps Merkezi',          'Şablon kütüphanesi, caps moderasyonu ve istatistikler',     'happy-outline',        'medium',   135),
  ('realestate',    'Emlak',                 'Emlak ilanları ve EİDS doğrulama kuyruğu',                   'home-outline',          'medium',   137),
  ('ads',           'Reklam',                'Reklam kampanyaları, onay akışı ve analitik',               'megaphone-outline',    'medium',   139),
  ('news',          'Haber Merkezi',         'AI haber, canlı haber ve RSS kaynakları',                   'newspaper-outline',     'high',     140),
  ('moderation',    'Şikâyet ve Moderasyon', 'Birleşik şikâyet kuyruğu ve moderasyon',                     'flag-outline',          'high',     145),
  ('support',       'Destek',                'Destek talepleri, canlı destek ve SLA',                     'headset-outline',       'medium',   150),
  ('content',       'İçerik Yönetimi',       'CMS sayfaları, blog, site içeriği ve politikalar',           'document-text-outline', 'low',      155),
  ('verification',  'Doğrulama',             'Kimlik, belge ve rozet doğrulamaları',                      'shield-checkmark-outline','high',   160),
  ('badges',        'Rozet ve Abonelik',     'Destekçi aboneliği, rozetler, puanlar ve kurucular',        'ribbon-outline',        'medium',   170),
  ('media',         'Medya Depolama',        'R2/Storage nesneleri ve işleme hattı',                     'cloud-outline',         'high',     180)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 9. Kontrol tohumları
--    Her check_sql: select <ifade> as ok, '<metin>' as detail  → tek satır.
-- ---------------------------------------------------------------------------
insert into public.health_checks (module_key, key, label_tr, description_tr, severity, check_sql, interval_minutes) values

-- ── Sistem Çekirdeği ────────────────────────────────────────────────────────
('system','telegram-outbox-backlog','Telegram kuyruğu sağlıklı',
 'Bekleyen ve ölü mesaj sayıları eşik altında mı?',
 'critical',
 $sql$select
   (select count(*) from public.telegram_outbox where status = 'pending') < 100
   and (select count(*) from public.telegram_outbox where status = 'dead') < 20 as ok,
   'pending=' || (select count(*) from public.telegram_outbox where status = 'pending')
     || ', dead=' || (select count(*) from public.telegram_outbox where status = 'dead') as detail$sql$,
 15),

('system','telegram-outbox-age','Telegram kuyruğu tıkanmadı',
 'En eski bekleyen mesaj 20 dakikadan yeni mi?',
 'warning',
 $sql$select
   coalesce((select min(created_at) from public.telegram_outbox where status = 'pending')
            > now() - interval '20 minutes', true) as ok,
   'en_eski=' || coalesce(to_char(
     (select min(created_at) at time zone 'Europe/Istanbul'
        from public.telegram_outbox where status = 'pending'),
     'DD.MM HH24:MI'), '-') as detail$sql$,
 15),

('system','cron-heartbeat','Zamanlanmış işler çalışıyor',
 'telegram-dispatch cron jobu son 12 dakika içinde tetiklendi mi? pg_cron ölü ise tüm zamanlanmış işler durur.',
 'critical',
 $sql$select exists(
   select 1
     from cron.job_run_details d
     join cron.job j on j.jobid = d.jobid
    where j.jobname = 'telegram-dispatch'
      and d.start_time > now() - interval '12 minutes'
 ) as ok,
 'son_tetik=' || coalesce(to_char((
   select max(d.start_time) at time zone 'Europe/Istanbul'
     from cron.job_run_details d
     join cron.job j on j.jobid = d.jobid
    where j.jobname = 'telegram-dispatch'), 'DD.MM HH24:MI'), '-') as detail$sql$,
 15),

('system','cron-jobs-active','Cron işleri aktif',
 'pg_cron içinde en az 5 aktif job var mı?',
 'info',
 $sql$select
   (select count(*) from cron.job where active) >= 5 as ok,
   'aktif=' || (select count(*) from cron.job where active)
     || '/' || (select count(*) from cron.job) as detail$sql$,
 60),

('system','db-size','Veritabanı boyutu normal',
 'pg_database_size 10 GB altında mı? (ham byte detayı 0457 trend kontrolü için)',
 'warning',
 $sql$select
   pg_database_size(current_database()) < 10::bigint * 1024 * 1024 * 1024 as ok,
   'boyut=' || pg_size_pretty(pg_database_size(current_database()))
     || ' ham=' || pg_database_size(current_database()) || ' B' as detail$sql$,
 60),

('system','db-connections','Veritabanı bağlantıları normal',
 'Aktif bağlantı sayısı max_connections değerinin %80 altında mı?',
 'warning',
 $sql$select
   (select count(*) from pg_stat_activity)
     < (select (setting::int * 0.8)::int from pg_settings where name = 'max_connections') as ok,
   'baglanti=' || (select count(*) from pg_stat_activity)
     || '/' || (select setting from pg_settings where name = 'max_connections') as detail$sql$,
 15),

('system','pg-stat-statements','Slow query ölçümü',
 'pg_stat_statements extension aktif mi? (salt bilgi)',
 'info',
 $sql$select
   exists(select 1 from pg_extension where extname = 'pg_stat_statements') as ok,
   'pg_stat_statements=' || case
     when exists(select 1 from pg_extension where extname = 'pg_stat_statements')
       then 'aktif' else 'pasif - yavas sorgu olcumu yok' end as detail$sql$,
 1440),

('system','settings-critical','Kritik ayarlar yerinde',
 'Temel app_settings anahtarları mevcut mu?',
 'warning',
 $sql$select
   (select count(*) from public.app_settings where key in
     ('app.maintenance_mode','app.signup_enabled','app.posting_enabled','support.email')) = 4 as ok,
   'kritik_anahtar='
     || (select count(*) from public.app_settings where key in
          ('app.maintenance_mode','app.signup_enabled','app.posting_enabled','support.email'))
     || '/4' as detail$sql$,
 60),

('system','open-critical-errors','Açık kritik hata yok',
 'Çözülmemiş critical/fatal sistem hatası sayısı sıfır mı?',
 'critical',
 $sql$select
   (select count(*) from public.system_errors
     where resolved_at is null and severity in ('critical','fatal')) = 0 as ok,
   'acik_kritik=' || (select count(*) from public.system_errors
     where resolved_at is null and severity in ('critical','fatal'))
     || ', acik_toplam=' || (select count(*) from public.system_errors
     where resolved_at is null) as detail$sql$,
 15),

('system','error-spike','Hata patlaması yok',
 'Son 1 saatte 30''dan az sistem hatası var mı?',
 'warning',
 $sql$select
   (select count(*) from public.system_errors
     where occurred_at > now() - interval '1 hour') < 30 as ok,
   'son_1saat=' || (select count(*) from public.system_errors
     where occurred_at > now() - interval '1 hour')
     || ', son_24s=' || (select count(*) from public.system_errors
     where occurred_at > now() - interval '24 hours') as detail$sql$,
 15),

('system','client-error-spike','İstemci hata patlaması yok',
 'Son 1 saatte 15''ten az farklı hata imzası var mı?',
 'warning',
 $sql$select
   (select count(*) from public.client_errors
     where last_at > now() - interval '1 hour') < 15 as ok,
   'farkli_imza_1s=' || (select count(*) from public.client_errors
     where last_at > now() - interval '1 hour')
     || ', toplam=' || (select count(*) from public.client_errors) as detail$sql$,
 15),

('system','site-activity','Siteye ziyaret geliyor',
 'Son site ziyareti 12 saat içinde mi? (geceleri de kapsar)',
 'warning',
 $sql$select
   coalesce((select max(last_seen_at) from public.site_visits)
            > now() - interval '12 hours', false) as ok,
   'son_ziyaret=' || coalesce(to_char((
     select max(last_seen_at) at time zone 'Europe/Istanbul' from public.site_visits),
     'DD.MM HH24:MI'), '-') as detail$sql$,
 60),

-- ── Kimlik Doğrulama ─────────────────────────────────────────────────────────
('auth','feature-auth-registration','Kayıt özelliği açık',
 'auth.registration feature flag aktif mi? Kritik bayrak kapalıysa giriş yapılamaz.',
 'critical',
 $sql$select
   coalesce((select enabled from public.feature_flags where key = 'auth.registration'), true) as ok,
   'kayit=' || coalesce((select case when enabled then 'acik' else 'KAPALI' end
     from public.feature_flags where key = 'auth.registration'), 'tanimli_degil') as detail$sql$,
 60),

-- ── Reels ───────────────────────────────────────────────────────────────────
('reels','reels-stuck-processing','Takılı Reels işleme yok',
 '24 saatten eski processing durumundaki Reels sayısı 5''ten az mı? (failed bilerek sayılmaz)',
 'warning',
 $sql$select
   (select count(*) from public.reels
     where status = 'processing' and created_at < now() - interval '24 hours') < 5 as ok,
   'takili=' || (select count(*) from public.reels
     where status = 'processing' and created_at < now() - interval '24 hours')
     || ', isleniyor=' || (select count(*) from public.reels where status = 'processing') as detail$sql$,
 60),

-- ── Bildirimler ─────────────────────────────────────────────────────────────
('notifications','push-tick-fresh','Push dispatch çalışıyor',
 'push_settings.last_tick_at 2 saat içinde mi? Push kuyruğu işlenmiyorsa bildirimler gitmez.',
 'warning',
 $sql$select
   coalesce((select last_tick_at from public.push_settings where id = 1)
            > now() - interval '2 hours', false) as ok,
   'son_tick=' || coalesce(to_char((
     select last_tick_at at time zone 'Europe/Istanbul' from public.push_settings where id = 1),
     'DD.MM HH24:MI'), '-')
     || ' hata=' || coalesce(left((
     select last_error from public.push_settings where id = 1), 120), '-') as detail$sql$,
 60),

('notifications','push-backlog','Push kuyruğu tıkanmadı',
 '30 dakikadır bekleyen veya 1 saattir sending durumunda kalan teslimat sayıları düşük mü?',
 'warning',
 $sql$select
   (select count(*) from public.push_deliveries
     where status = 'pending' and next_attempt_at < now() - interval '30 minutes') < 200
   and (select count(*) from public.push_deliveries
     where status = 'sending' and claimed_at < now() - interval '1 hour') < 10 as ok,
   'gecikmis_bekleyen=' || (select count(*) from public.push_deliveries
     where status = 'pending' and next_attempt_at < now() - interval '30 minutes')
     || ', takili_sending=' || (select count(*) from public.push_deliveries
     where status = 'sending' and claimed_at < now() - interval '1 hour') as detail$sql$,
 15),

-- ── Mesajlaşma ──────────────────────────────────────────────────────────────
('messaging','messaging-errors','Mesajlaşma hatası artmıyor',
 'Son 24 saatte messaging servisinden 10''dan az hata imzası var mı?',
 'warning',
 $sql$select
   (select count(*) from public.client_errors
     where last_at > now() - interval '24 hours'
       and (service ilike '%message%' or service ilike '%messaging%'
            or path ilike '%message%')) < 10 as ok,
   'imza_24s=' || (select count(*) from public.client_errors
     where last_at > now() - interval '24 hours'
       and (service ilike '%message%' or service ilike '%messaging%'
            or path ilike '%message%')) as detail$sql$,
 60)
on conflict (module_key, key) do nothing;

-- ---------------------------------------------------------------------------
-- 10. Admin RPC'leri
-- ---------------------------------------------------------------------------

-- 10a. Genel bakış: modül durumları + açık uyarılar + özet
create or replace function public.admin_health_overview()
returns jsonb
language plpgsql
stable security definer
set search_path = public
as $$
declare
  v_modules jsonb;
  v_alerts  jsonb;
  v_summary jsonb;
begin
  perform public.tz_admin_require('system.view');

  with latest as (
    select distinct on (r.check_id)
           r.check_id, r.ok, r.ran_at, c.severity, c.module_key
      from public.health_check_runs r
      join public.health_checks c on c.id = r.check_id
     order by r.check_id, r.ran_at desc
  ),
  mod_status as (
    select l.module_key,
           case
             when bool_or(not l.ok and l.severity = 'critical') then 'critical'
             when bool_or(not l.ok and l.severity = 'warning') then 'review'
             else 'healthy'
           end as status,
           max(l.ran_at) as last_run_at
      from latest l
     group by l.module_key
  ),
  check_counts as (
    select module_key,
           count(*) as total,
           count(*) filter (where not ok) as failing
      from latest
     group by module_key
  ),
  alert_counts as (
    select module_key, count(*) as open_alerts
      from public.health_alerts
     where status in ('open', 'ack')
     group by module_key
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', m.key,
           'label', m.label_tr,
           'description', m.description_tr,
           'icon', m.icon,
           'criticality', m.criticality,
           'status', coalesce(ms.status, 'unknown'),
           'last_check_at', ms.last_run_at,
           'checks_total', coalesce(cc.total, 0),
           'checks_failing', coalesce(cc.failing, 0),
           'open_alerts', coalesce(ac.open_alerts, 0)
         ) order by m.sort_order, m.key), '[]'::jsonb)
    into v_modules
    from public.health_modules m
    left join mod_status ms on ms.module_key = m.key
    left join check_counts cc on cc.module_key = m.key
    left join alert_counts ac on ac.module_key = m.key
   where m.enabled;

  select coalesce(jsonb_agg(a.row_json order by
           case a.severity when 'critical' then 0 when 'warning' then 1 else 2 end,
           a.last_seen_at desc), '[]'::jsonb)
    into v_alerts
    from (
      select severity, last_seen_at,
             jsonb_build_object(
               'id', h.id,
               'fingerprint', h.fingerprint,
               'module_key', h.module_key,
               'module_label', (select label_tr from public.health_modules mm where mm.key = h.module_key),
               'check_id', h.check_id,
               'severity', h.severity,
               'title', h.title_tr,
               'detail', h.detail,
               'status', h.status,
               'count', h.count,
               'first_seen_at', h.first_seen_at,
               'last_seen_at', h.last_seen_at
             ) as row_json
        from public.health_alerts h
       where h.status <> 'resolved'
       order by case h.severity when 'critical' then 0 when 'warning' then 1 else 2 end,
                h.last_seen_at desc
       limit 60
    ) a;

  select jsonb_build_object(
           'modules_total', count(*),
           'healthy', count(*) filter (where m ->> 'status' = 'healthy'),
           'review', count(*) filter (where m ->> 'status' = 'review'),
           'critical', count(*) filter (where m ->> 'status' = 'critical'),
           'unknown', count(*) filter (where m ->> 'status' = 'unknown'),
           'open_alerts', (select count(*) from public.health_alerts where status in ('open','ack')),
           'critical_alerts', (select count(*) from public.health_alerts where status in ('open','ack') and severity = 'critical')
         )
    into v_summary
    from jsonb_array_elements(v_modules) m;

  return jsonb_build_object(
    'generated_at', now(),
    'summary', v_summary,
    'modules', v_modules,
    'alerts', v_alerts
  );
end;
$$;

-- 10b. Modül detayı
create or replace function public.admin_health_module(p_key text)
returns jsonb
language plpgsql
stable security definer
set search_path = public
as $$
declare
  v_module jsonb;
begin
  perform public.tz_admin_require('system.view');

  select jsonb_build_object(
           'key', m.key, 'label', m.label_tr, 'description', m.description_tr,
           'icon', m.icon, 'criticality', m.criticality
         )
    into v_module
    from public.health_modules m
   where m.key = p_key and m.enabled;

  if v_module is null then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  return jsonb_build_object(
    'module', v_module,
    'checks', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'key', c.key, 'label', c.label_tr,
               'description', c.description_tr, 'severity', c.severity,
               'interval_minutes', c.interval_minutes, 'enabled', c.enabled,
               'last_run_at', c.last_run_at,
               'latest', (
                 select jsonb_build_object('ok', r.ok, 'ran_at', r.ran_at,
                                           'duration_ms', r.duration_ms,
                                           'detail', r.detail, 'error', r.error)
                   from public.health_check_runs r
                  where r.check_id = c.id
                  order by r.ran_at desc limit 1
               )
             ) order by c.id)
        from public.health_checks c
       where c.module_key = p_key
    ), '[]'::jsonb),
    'recent_runs', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'check_id', r.check_id, 'check_key', c.key,
               'check_label', c.label_tr, 'ok', r.ok, 'ran_at', r.ran_at,
               'duration_ms', r.duration_ms, 'detail', r.detail, 'error', r.error
             ) order by r.ran_at desc)
        from (select * from public.health_check_runs
               where module_key = p_key order by ran_at desc limit 40) r
        join public.health_checks c on c.id = r.check_id
    ), '[]'::jsonb),
    'alerts', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', h.id, 'title', h.title_tr, 'severity', h.severity,
               'status', h.status, 'detail', h.detail, 'count', h.count,
               'first_seen_at', h.first_seen_at, 'last_seen_at', h.last_seen_at
             ) order by h.last_seen_at desc)
        from public.health_alerts h
       where h.module_key = p_key
    ), '[]'::jsonb),
    'recent_errors', jsonb_build_object(
      'system', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', e.id, 'severity', e.severity, 'source', e.source,
                 'error_code', e.error_code, 'message', e.message_safe,
                 'occurred_at', e.occurred_at, 'resolved_at', e.resolved_at
               ) order by e.occurred_at desc)
          from (select * from public.system_errors order by occurred_at desc limit 15) e
      ), '[]'::jsonb),
      'client', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', e.id, 'signature', e.signature, 'service', e.service,
                 'http_code', e.http_code, 'summary', e.summary, 'path', e.path,
                 'count', e.count, 'first_at', e.first_at, 'last_at', e.last_at
               ) order by e.last_at desc)
          from (select * from public.client_errors order by last_at desc limit 15) e
      ), '[]'::jsonb)
    )
  );
end;
$$;

-- 10c. Manuel tetikleyiciler
create or replace function public.admin_health_run_check(p_check_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  perform public.tz_admin_require('system.view');
  v_result := public.health_run_one(p_check_id);
  perform public.tz_admin_audit(
    'health.check_run', 'Sağlık kontrolü çalıştırıldı', 'health_check', p_check_id::text,
    jsonb_build_object('result', v_result), 'success');
  return v_result;
end;
$$;

create or replace function public.admin_health_run_module(p_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_check record;
  v_ran integer := 0;
  v_failed integer := 0;
  v_result jsonb;
begin
  perform public.tz_admin_require('system.view');
  for v_check in
    select id from public.health_checks where module_key = p_key and enabled order by id
  loop
    v_result := public.health_run_one(v_check.id);
    v_ran := v_ran + 1;
    if coalesce((v_result ->> 'ok')::boolean, false) = false then
      v_failed := v_failed + 1;
    end if;
  end loop;
  perform public.tz_admin_audit(
    'health.module_run', 'Modül sağlık kontrolleri çalıştırıldı', 'health_module', p_key,
    jsonb_build_object('ran', v_ran, 'failed', v_failed), 'success');
  return jsonb_build_object('ran', v_ran, 'failed', v_failed);
end;
$$;

create or replace function public.admin_health_run_all()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_check record;
  v_ran integer := 0;
  v_failed integer := 0;
  v_result jsonb;
begin
  perform public.tz_admin_require('system.view');
  for v_check in
    select c.id from public.health_checks c
      join public.health_modules m on m.key = c.module_key and m.enabled
     where c.enabled order by c.id limit 60
  loop
    v_result := public.health_run_one(v_check.id);
    v_ran := v_ran + 1;
    if coalesce((v_result ->> 'ok')::boolean, false) = false then
      v_failed := v_failed + 1;
    end if;
  end loop;
  perform public.tz_admin_audit(
    'health.run_all', 'Tüm sağlık kontrolleri çalıştırıldı', 'health', 'all',
    jsonb_build_object('ran', v_ran, 'failed', v_failed), 'success');
  return jsonb_build_object('ran', v_ran, 'failed', v_failed);
end;
$$;

-- 10d. Uyarı aksiyonları
create or replace function public.admin_health_alert_action(p_id uuid, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_alert public.health_alerts%rowtype;
  v_status text;
begin
  perform public.tz_admin_require('system.view');
  v_status := case lower(coalesce(p_action, ''))
    when 'ack' then 'ack'
    when 'resolve' then 'resolved'
    when 'reopen' then 'open'
    else null end;
  if v_status is null then
    return jsonb_build_object('ok', false, 'reason', 'bad_action');
  end if;

  update public.health_alerts
     set status = v_status,
         resolved_at = case when v_status = 'resolved' then now() else null end,
         last_seen_at = now()
   where id = p_id
  returning * into v_alert;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  perform public.tz_admin_audit(
    'health.alert_' || v_status, 'Sağlık uyarısı güncellendi', 'health_alert', p_id::text,
    jsonb_build_object('fingerprint', v_alert.fingerprint, 'severity', v_alert.severity), 'success');

  return jsonb_build_object('ok', true, 'alert', jsonb_build_object(
    'id', v_alert.id, 'status', v_alert.status, 'count', v_alert.count));
end;
$$;

-- 10e. İstemci hata raporlama (api/error.js → service_role)
--     track_error ile aynı tabloya yazar ama Telegram bildirimini saatlik
--     30 yeni imzayla sınırlar — kötüye kullanımda bildirim spam'i olmaz.
create or replace function public.client_error_report(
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
  v_sig        text := left(public.tz_tr(p_signature), 200);
  v_row        public.client_errors%rowtype;
  v_new_hour   integer;
  v_notified   boolean := false;
begin
  if v_sig = '' or v_sig !~ '^[a-zA-Z0-9_:./ -]{4,200}$' then
    return jsonb_build_object('ok', false, 'reason', 'bad_input');
  end if;

  select * into v_row from public.client_errors where signature = v_sig;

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
        service = excluded.service,
        http_code = excluded.http_code,
        summary = excluded.summary,
        path = excluded.path;

  -- Son 1 saatte 30'dan fazla yeni imza varsa bildirimi atla (kayıt yine tutulur).
  select count(*) into v_new_hour
    from public.client_errors
   where first_at > now() - interval '1 hour';

  if v_new_hour <= 30 then
    v_notified := true;
    perform public.telegram_notify(
      'error',
      '🚨 TRABZONE İSTEMCİ HATASI' || E'\n\n'
        || 'Servis: ' || coalesce(nullif(public.tz_tr(p_service), ''), '-') || E'\n'
        || 'Özet: ' || left(coalesce(p_summary, ''), 300) || E'\n'
        || 'Sayfa: ' || coalesce(nullif(public.tz_tr(p_path), ''), '-') || E'\n'
        || 'Tarih: ' || to_char(now() at time zone 'Europe/Istanbul', 'DD.MM.YYYY') || E'\n'
        || 'Saat: ' || to_char(now() at time zone 'Europe/Istanbul', 'HH24:MI'),
      'clierr:' || v_sig
    );
  end if;

  return jsonb_build_object('ok', true, 'notified', v_notified);
exception
  when others then
    raise warning 'client_error_report başarısız: %', sqlerrm;
    return jsonb_build_object('ok', false, 'reason', 'internal');
end;
$$;

revoke all on function public.client_error_report(text, text, integer, text, text)
  from public, anon, authenticated;
grant execute on function public.client_error_report(text, text, integer, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 11. Yetkiler
-- ---------------------------------------------------------------------------
revoke all on function public.admin_health_overview() from public, anon;
revoke all on function public.admin_health_module(text) from public, anon;
revoke all on function public.admin_health_run_check(bigint) from public, anon;
revoke all on function public.admin_health_run_module(text) from public, anon;
revoke all on function public.admin_health_run_all() from public, anon;
revoke all on function public.admin_health_alert_action(uuid, text) from public, anon;

grant execute on function public.admin_health_overview() to authenticated;
grant execute on function public.admin_health_module(text) to authenticated;
grant execute on function public.admin_health_run_check(bigint) to authenticated;
grant execute on function public.admin_health_run_module(text) to authenticated;
grant execute on function public.admin_health_run_all() to authenticated;
grant execute on function public.admin_health_alert_action(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 12. Zamanlama: 15 dakikada bir vadesi gelen kontroller
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from cron.job where jobname = 'health-checks-tick') then
    perform cron.unschedule('health-checks-tick');
  end if;
end $$;

select cron.schedule(
  'health-checks-tick',
  '*/15 * * * *',
  'select public.health_run_due_checks()'
);
