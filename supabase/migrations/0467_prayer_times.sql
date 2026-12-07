-- ---------------------------------------------------------------------------
-- 0467 — Ezan Vakitleri ve Ezan Bildirim Merkezi
--
-- AlAdhan method=13 (Diyanet) namaz vakitleri + admin yönetimli ezan ses
-- kütüphanesi + kullanıcı bildirim/ses tercihleri.
--
-- Mimari:
--   • Vakitler istemciden değil `prayer-times` edge function'ı üzerinden
--     gelir; fonksiyon AlAdhan'ı ay bazında `prayer_time_cache`'e yazar,
--     böylece kullanıcı başına ayrı API çağrısı oluşmaz.
--   • Ses dosyaları `prayer-audio` (public, çalma için) ve `prayer-video`
--     (özel, orijinal arşiv) kovalarında tutulur; yükleme/silme yalnızca
--     `prayer.manage` yetkisiyle storage politikası + RPC üzerinden.
--   • Kullanıcı tercihleri `prayer_user_preferences`'ta tek satırdır;
--     tüm okuma/yazma `prayer_prefs_get/set` RPC'lerindendir (RLS kapalı).
--   • Varsayılan ezan sesi yalnızca admin seçer (`prayer_settings.
--     default_sound_id`); kullanıcı `sound_mode='custom'` ile kendi sesini
--     seçer, 'default'a dönerse admin seçimi yeniden geçerli olur.
--   • `notifications.kind` listesine 'prayer' eklenir: kullanıcıya dokunulan
--     ezan bildirimi `prayer_log_notification` ile Bildirimler akışına düşer.
-- ---------------------------------------------------------------------------

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Yetkiler
-- ---------------------------------------------------------------------------

insert into public.admin_permissions (code, description_tr) values
  ('prayer.view',   'Ezan vakitleri, ses kütüphanesi ve API sağlığını görüntüleme'),
  ('prayer.manage', 'Ezan seslerini yükleme, düzenleme, sıralama, silme ve varsayılan seçimi')
on conflict (code) do update set description_tr = excluded.description_tr;

insert into public.admin_role_permissions (role_key, permission_code)
select v.role_key, v.permission_code
from (values
  ('admin', 'prayer.view'),
  ('admin', 'prayer.manage')
) as v(role_key, permission_code)
where exists (select 1 from public.roles r where r.key = v.role_key)
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 2. Özellik bayrakları (yönetici: Özellik Kontrol Merkezi)
-- ---------------------------------------------------------------------------

insert into public.feature_flags (key, label_tr, description_tr, category, enabled, is_public, critical) values
  ('module.prayer',        'Ezan Vakitleri',      'Hamburger menüdeki Ezan Vakitleri girişini ve namaz vakitleri ekranlarını açar/kapatır. Kapatıldığında kullanıcı tercihleri ve ses seçimleri silinmez.', 'modules', true, true, false),
  ('prayer.notifications', 'Ezan bildirimleri',   'Vakit bazlı yerel ezan bildirimlerini açar/kapatır. Kapatıldığında kullanıcıların bildirim tercihleri korunur.', 'modules', true, true, false),
  ('prayer.sounds',        'Ezan sesi seçimi',    'Kullanıcıların ses kütüphanesinden ezan sesi seçmesini ve önizlemesini açar/kapatır.', 'modules', true, true, false)
on conflict (key) do update
  set label_tr = excluded.label_tr,
      description_tr = excluded.description_tr,
      category = excluded.category,
      is_public = excluded.is_public,
      critical = excluded.critical;

-- ---------------------------------------------------------------------------
-- 3. Bildirim türü: 'prayer'
-- ---------------------------------------------------------------------------

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind = any (array[
    'follow','like','comment','message','group_invite','order','market_message',
    'support','security','system','mention','tag','ride','news','live_news',
    'live_news_verified','live_news_moderation','pharmacy','earthquake','sports',
    'accommodation_reservation','accommodation_message','accommodation_review',
    'accommodation_property','accommodation_staff','accommodation_complaint',
    'admin_new_user','admin_daily_signups','new_member','new_member_digest',
    'live_invite','live_request','live_accept','community','community_post',
    'room_invite','room_request','room_accept','room_cohost','room_started',
    'room_speaker','room_join','konsey_join','konsey_hot','help',
    'activity_join_request','activity_join_accept','activity_join_decline',
    'activity_join_cancel','caps_saved','announcement','prayer'
  ]));

-- `muted_kinds` doğrulaması bu listeyi kullanır; 0462 sonrasında güncellenmemişti,
-- 'prayer' ve aradaki türleri ekleyip güncel kısıt listesiyle eşitliyoruz.
create or replace function public.notification_kind_is_valid(p_kind text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(p_kind = any (array[
    'follow', 'like', 'comment', 'message', 'group_invite', 'order',
    'market_message', 'support', 'security', 'system', 'mention', 'tag',
    'ride', 'news', 'live_news', 'live_news_verified', 'live_news_moderation',
    'pharmacy', 'earthquake', 'sports',
    'accommodation_reservation', 'accommodation_message', 'accommodation_review',
    'accommodation_property', 'accommodation_staff', 'accommodation_complaint',
    'admin_new_user', 'admin_daily_signups',
    'new_member', 'new_member_digest',
    'live_invite', 'live_request', 'live_accept',
    'community', 'community_post',
    'room_invite', 'room_request', 'room_accept', 'room_cohost',
    'room_started', 'room_speaker', 'room_join',
    'konsey_join', 'konsey_hot',
    'help', 'activity_join_request', 'activity_join_accept',
    'activity_join_decline', 'activity_join_cancel', 'caps_saved',
    'announcement', 'prayer'
  ]::text[]), false);
$$;

revoke all on function public.notification_kind_is_valid(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Tablolar
-- ---------------------------------------------------------------------------

create table if not exists public.prayer_audio (
  id             uuid primary key default gen_random_uuid(),
  title          text not null check (char_length(title) between 2 and 120),
  description    text check (description is null or char_length(description) <= 500),
  -- `prayer-audio` kovasındaki nesne yolu: lib/<uuid>.<ext>
  storage_path   text not null,
  -- 'audio': doğrudan ses dosyası; 'video': orijinal video arşivi (ses
  -- `prayer-audio` içinde ayrıca saklanır).
  source_kind    text not null default 'audio' check (source_kind in ('audio', 'video')),
  source_path    text,
  duration_sec   numeric(10,2),
  size_bytes     bigint,
  mime           text,
  sort_order     integer not null default 0,
  is_active      boolean not null default true,
  is_default     boolean not null default false,
  -- Dağıtım/izin durumu: 'pending' sesler kullanıcı listesine çıkmaz ve
  -- varsayılan yapılamaz; 'platform' platformun kendi kaydı, 'licensed'
  -- izin doğrulanmış harici kaynak.
  rights_status  text not null default 'pending'
                 check (rights_status in ('platform', 'licensed', 'pending', 'restricted')),
  license_note   text check (license_note is null or char_length(license_note) <= 500),
  created_by     uuid references auth.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

comment on table public.prayer_audio is
  'Admin yönetimli ezan sesi kütüphanesi. Kullanıcıya yalnızca is_active ve rights_status platform/licensed kayıtlar gösterilir.';

-- Aynı anda tek varsayılan ses.
create unique index if not exists prayer_audio_single_default
  on public.prayer_audio (is_default) where is_default;
create index if not exists prayer_audio_order_idx
  on public.prayer_audio (is_active, sort_order, created_at);

create table if not exists public.prayer_settings (
  id                smallint primary key default 1 check (id = 1),
  -- AlAdhan hesaplama yöntemi; 13 = Diyanet İşleri Başkanlığı (Türkiye).
  api_method        smallint not null default 13 check (api_method between 1 and 30),
  default_sound_id  uuid references public.prayer_audio (id) on delete set null,
  max_upload_mb     integer not null default 50 check (max_upload_mb between 1 and 500),
  max_duration_sec  integer not null default 1800 check (max_duration_sec between 30 and 7200),
  allow_video_upload boolean not null default true,
  -- Sistem geneli kill-switch: kapalıyken ezan bildirimleri planlanmaz;
  -- kullanıcı tercihleri korunur.
  notify_enabled    boolean not null default true,
  updated_by        uuid references auth.users(id) on delete set null,
  updated_at        timestamptz not null default now()
);

insert into public.prayer_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.prayer_user_preferences (
  user_id              uuid primary key references public.profiles (id) on delete cascade,
  -- 'auto': cihaz konumu (manuel seçimle ezilir); 'manual': şehir/ilçe seçimi.
  location_mode        text not null default 'auto' check (location_mode in ('auto', 'manual')),
  city_id              uuid references public.cities (id) on delete set null,
  district_id          bigint references public.districts (id) on delete set null,
  -- 'auto' modda son çözümlenen konum (manuel modda seçilen merkezin
  -- koordinatı); vakit hesabı bu koordinatla yapılır.
  lat                  double precision check (lat is null or lat between -90 and 90),
  lng                  double precision check (lng is null or lng between -180 and 180),
  location_label       text check (location_label is null or char_length(location_label) <= 120),
  location_updated_at  timestamptz,
  notify_enabled       boolean not null default true,
  sound_enabled        boolean not null default true,
  -- 'default': admin varsayılanı; 'custom': sound_id (yoksa default'a düşer).
  sound_mode           text not null default 'default' check (sound_mode in ('default', 'custom')),
  sound_id             uuid references public.prayer_audio (id) on delete set null,
  -- Vakit bazlı bildirim/ses geçersiz kılmaları:
  --   {"imsak":{"enabled":false,"sound_id":"uuid|null"}, ...}
  -- Eksik anahtarlar varsayılanlara düşer (açık + varsayılan ses).
  prayer_notify        jsonb not null default '{}'::jsonb,
  created_at           timestamptz not null default now(),
  preference_updated_at timestamptz not null default now()
);

comment on column public.prayer_user_preferences.prayer_notify is
  'Vakit bazlı {enabled, sound_id} geçersiz kılma haritası; anahtarlar imsak/sunrise/dhuhr/asr/maghrib/isha.';

create table if not exists public.prayer_time_cache (
  id          uuid primary key default gen_random_uuid(),
  -- 'geo:{lat2}:{lng2}:{method}:{yyyy-mm}' — ~1 km çözünürlük yeterli:
  -- namaz vakitleri bu ölçekte değişmez.
  cache_key   text not null unique,
  method      smallint not null,
  year        smallint not null,
  month       smallint not null check (month between 1 and 12),
  lat         double precision,
  lng         double precision,
  city_name   text,
  country     text,
  -- {days:[{date,readable,hijri,timings:{...utc}}], meta:{...}}
  payload     jsonb not null,
  source      text not null default 'aladhan',
  fetched_at  timestamptz not null default now(),
  last_error  text,
  error_count integer not null default 0,
  hit_count   bigint not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists prayer_time_cache_month_idx
  on public.prayer_time_cache (year, month);

comment on table public.prayer_time_cache is
  'AlAdhan ay takvimlerinin önbelleği; yalnızca prayer-times edge function service_role ile okur/yazar.';

create table if not exists public.prayer_api_log (
  id         bigint generated always as identity primary key,
  fn         text not null,
  ok         boolean not null,
  latency_ms integer,
  detail     text,
  created_at timestamptz not null default now()
);

create index if not exists prayer_api_log_created_idx
  on public.prayer_api_log (created_at desc);

alter table public.prayer_audio enable row level security;
alter table public.prayer_settings enable row level security;
alter table public.prayer_user_preferences enable row level security;
alter table public.prayer_time_cache enable row level security;
alter table public.prayer_api_log enable row level security;
-- Bilinçli olarak istemciye doğrudan politika yok: tüm erişim
-- security-definer RPC'ler (kullanıcı) ve service_role (edge function) üzerinden.

-- ---------------------------------------------------------------------------
-- 5. Depolama kovaları
-- ---------------------------------------------------------------------------

-- Kullanılabilir ezan sesleri: public okunur (oynatma public URL ile),
-- yazma yalnızca prayer.manage yetkisi.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'prayer-audio',
  'prayer-audio',
  true,
  52428800,
  array[
    'audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/x-m4a', 'audio/m4a',
    'audio/aac', 'audio/x-aac', 'audio/wav', 'audio/x-wav', 'audio/wave',
    'audio/ogg', 'audio/opus', 'audio/flac', 'audio/x-flac', 'audio/webm'
  ]
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Orijinal video arşivi: gizli; yalnızca admin imzalı URL ile önizler.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'prayer-video',
  'prayer-video',
  false,
  524288000,
  array[
    'video/mp4', 'video/quicktime', 'video/x-m4v', 'video/webm',
    'video/x-matroska', 'application/octet-stream'
  ]
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists prayer_audio_write on storage.objects;
create policy prayer_audio_write
  on storage.objects for insert to authenticated
  with check (bucket_id = 'prayer-audio' and public.has_permission('prayer.manage'));

drop policy if exists prayer_audio_update on storage.objects;
create policy prayer_audio_update
  on storage.objects for update to authenticated
  using (bucket_id = 'prayer-audio' and public.has_permission('prayer.manage'))
  with check (bucket_id = 'prayer-audio' and public.has_permission('prayer.manage'));

drop policy if exists prayer_audio_delete on storage.objects;
create policy prayer_audio_delete
  on storage.objects for delete to authenticated
  using (bucket_id = 'prayer-audio' and public.has_permission('prayer.manage'));

drop policy if exists prayer_video_read on storage.objects;
create policy prayer_video_read
  on storage.objects for select to authenticated
  using (bucket_id = 'prayer-video' and public.has_permission('prayer.manage'));

drop policy if exists prayer_video_write on storage.objects;
create policy prayer_video_write
  on storage.objects for insert to authenticated
  with check (bucket_id = 'prayer-video' and public.has_permission('prayer.manage'));

drop policy if exists prayer_video_delete on storage.objects;
create policy prayer_video_delete
  on storage.objects for delete to authenticated
  using (bucket_id = 'prayer-video' and public.has_permission('prayer.manage'));

-- ---------------------------------------------------------------------------
-- 6. Kullanıcıya açık ses listesi
-- ---------------------------------------------------------------------------

create or replace function public.prayer_sounds_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_method smallint;
begin
  -- Sistem ayarları yoksa varsayılan davranış: liste açık.
  select api_method into v_method from public.prayer_settings where id = 1;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.id,
      'title', a.title,
      'description', a.description,
      'duration_sec', a.duration_sec,
      'mime', a.mime,
      'sort_order', a.sort_order,
      'is_default', a.is_default,
      'path', a.storage_path
    ) order by a.is_default desc, a.sort_order asc, a.created_at asc)
    from public.prayer_audio a
    where a.is_active
      and a.rights_status in ('platform', 'licensed')
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Kullanıcı tercihleri
-- ---------------------------------------------------------------------------

create or replace function public.prayer_prefs_get()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  p        public.prayer_user_preferences;
  s        public.prayer_settings;
  v_city   jsonb;
  v_dist   jsonb;
  v_sound  jsonb;
  v_custom jsonb;
begin
  select * into p from public.prayer_user_preferences where user_id = v_uid;
  select * into s from public.prayer_settings where id = 1;

  if p.city_id is not null then
    select jsonb_build_object('id', c.id, 'name', c.name, 'slug', c.slug,
           'lat', c.center_lat, 'lng', c.center_lng)
      into v_city from public.cities c where c.id = p.city_id;
  end if;
  if p.district_id is not null then
    select jsonb_build_object('id', d.id, 'name', d.name, 'slug', d.slug,
           'lat', d.center_lat, 'lng', d.center_lng)
      into v_dist from public.districts d where d.id = p.district_id;
  end if;

  -- Varsayılan ses: aktif + haklar doğrulanmış olmalı.
  if s.default_sound_id is not null then
    select jsonb_build_object('id', a.id, 'title', a.title, 'duration_sec', a.duration_sec,
           'mime', a.mime, 'path', a.storage_path, 'is_default', true)
      into v_sound
      from public.prayer_audio a
     where a.id = s.default_sound_id
       and a.is_active
       and a.rights_status in ('platform', 'licensed');
  end if;

  -- Kişisel ses: custom modda ve hâlâ kullanılabilirse.
  if p.sound_mode = 'custom' and p.sound_id is not null then
    select jsonb_build_object('id', a.id, 'title', a.title, 'duration_sec', a.duration_sec,
           'mime', a.mime, 'path', a.storage_path, 'is_default', false)
      into v_custom
      from public.prayer_audio a
     where a.id = p.sound_id
       and a.is_active
       and a.rights_status in ('platform', 'licensed');
  end if;

  return jsonb_build_object(
    'saved', p.user_id is not null,
    'location_mode', coalesce(p.location_mode, 'auto'),
    'city', v_city,
    'district', v_dist,
    'coords', case when p.lat is not null and p.lng is not null
                   then jsonb_build_object('lat', p.lat, 'lng', p.lng) end,
    'location_label', p.location_label,
    'location_updated_at', p.location_updated_at,
    'notify_enabled', coalesce(p.notify_enabled, true),
    'sound_enabled', coalesce(p.sound_enabled, true),
    'sound_mode', coalesce(p.sound_mode, 'default'),
    'sound_id', p.sound_id,
    'prayer_notify', coalesce(p.prayer_notify, '{}'::jsonb),
    'default_sound', v_sound,
    'custom_sound', v_custom,
    -- Etkin ses: custom geçerliyse o, değilse admin varsayılanı.
    'effective_sound', coalesce(v_custom, v_sound),
    'sounds', public.prayer_sounds_list(),
    'system', jsonb_build_object(
      'notify_enabled', coalesce(s.notify_enabled, true),
      'api_method', coalesce(s.api_method, 13)
    )
  );
end;
$$;

create or replace function public.prayer_prefs_set(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid       uuid := public.tz_require_uid();
  v_mode      text := coalesce(p_payload->>'location_mode', 'auto');
  v_city      uuid;
  v_dist      bigint;
  v_lat       double precision;
  v_lng       double precision;
  v_label     text;
  v_notify    boolean;
  v_snd_on    boolean;
  v_snd_mode  text;
  v_sound     uuid;
  v_prayer_n  jsonb := '{}'::jsonb;
  v_key       text;
  v_val       jsonb;
  v_en        boolean;
  v_sid       uuid;
  v_sid_txt   text;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;

  if v_mode not in ('auto', 'manual') then
    raise exception 'invalid_location_mode' using errcode = '22023';
  end if;

  if nullif(p_payload->>'city_id', '') is not null then
    begin
      v_city := (p_payload->>'city_id')::uuid;
    exception when others then
      raise exception 'invalid_city' using errcode = '22023';
    end;
    if not exists (select 1 from public.cities where id = v_city) then
      raise exception 'invalid_city' using errcode = '22023';
    end if;
  end if;

  if nullif(p_payload->>'district_id', '') is not null then
    begin
      v_dist := (p_payload->>'district_id')::bigint;
    exception when others then
      raise exception 'invalid_district' using errcode = '22023';
    end;
    if not exists (
      select 1 from public.districts d
      where d.id = v_dist and (v_city is null or d.city_id = v_city)
    ) then
      raise exception 'invalid_district' using errcode = '22023';
    end if;
  end if;

  if nullif(p_payload->>'lat', '') is not null then
    begin
      v_lat := (p_payload->>'lat')::double precision;
    exception when others then
      raise exception 'invalid_coords' using errcode = '22023';
    end;
    if v_lat not between -90 and 90 then
      raise exception 'invalid_coords' using errcode = '22023';
    end if;
  end if;
  if nullif(p_payload->>'lng', '') is not null then
    begin
      v_lng := (p_payload->>'lng')::double precision;
    exception when others then
      raise exception 'invalid_coords' using errcode = '22023';
    end;
    if v_lng not between -180 and 180 then
      raise exception 'invalid_coords' using errcode = '22023';
    end if;
  end if;

  v_label := nullif(left(coalesce(p_payload->>'location_label', ''), 120), '');
  v_notify := coalesce((p_payload->>'notify_enabled')::boolean, true);
  v_snd_on := coalesce((p_payload->>'sound_enabled')::boolean, true);
  v_snd_mode := coalesce(p_payload->>'sound_mode', 'default');
  if v_snd_mode not in ('default', 'custom') then
    raise exception 'invalid_sound_mode' using errcode = '22023';
  end if;

  if v_snd_mode = 'custom' then
    if nullif(p_payload->>'sound_id', '') is null then
      raise exception 'invalid_sound' using errcode = '22023';
    end if;
    begin
      v_sound := (p_payload->>'sound_id')::uuid;
    exception when others then
      raise exception 'invalid_sound' using errcode = '22023';
    end;
    if not exists (
      select 1 from public.prayer_audio a
      where a.id = v_sound and a.is_active
        and a.rights_status in ('platform', 'licensed')
    ) then
      raise exception 'invalid_sound' using errcode = '22023';
    end if;
  else
    v_sound := null;
  end if;

  -- Vakit bazlı geçersiz kılmalar: yalnızca bilinen anahtarlar ve
  -- geçerli ses kimlikleri kabul edilir; gerisi sessizce atılır.
  if jsonb_typeof(coalesce(p_payload->'prayer_notify', '{}'::jsonb)) = 'object' then
    for v_key, v_val in
      select e.key, e.value from jsonb_each(p_payload->'prayer_notify') e
    loop
      if v_key in ('imsak','sunrise','dhuhr','asr','maghrib','isha')
         and jsonb_typeof(v_val) = 'object' then
        v_en := coalesce((v_val->>'enabled')::boolean, true);
        v_sid_txt := nullif(v_val->>'sound_id', '');
        v_sid := null;
        if v_sid_txt is not null and v_sid_txt ~ '^[0-9a-fA-F-]{36}$' then
          begin
            v_sid := v_sid_txt::uuid;
          exception when others then
            v_sid := null;
          end;
          if v_sid is not null and not exists (
            select 1 from public.prayer_audio a
            where a.id = v_sid and a.is_active
              and a.rights_status in ('platform', 'licensed')
          ) then
            v_sid := null;
          end if;
        end if;
        v_prayer_n := v_prayer_n || jsonb_build_object(
          v_key, jsonb_build_object('enabled', v_en, 'sound_id', v_sid));
      end if;
    end loop;
  end if;

  -- Manuel seçimde koordinat açıkça verilmediyse ilçenin (yoksa ilin)
  -- merkez noktası kullanılır; vakit hesabı bu noktadan yapılır.
  if v_mode = 'manual' then
    if v_lat is null and v_dist is not null then
      select d.center_lat into v_lat from public.districts d where d.id = v_dist;
    end if;
    if v_lat is null and v_city is not null then
      select c.center_lat into v_lat from public.cities c where c.id = v_city;
    end if;
    if v_lng is null and v_dist is not null then
      select d.center_lng into v_lng from public.districts d where d.id = v_dist;
    end if;
    if v_lng is null and v_city is not null then
      select c.center_lng into v_lng from public.cities c where c.id = v_city;
    end if;
  end if;

  insert into public.prayer_user_preferences as p
    (user_id, location_mode, city_id, district_id, lat, lng, location_label,
     location_updated_at, notify_enabled, sound_enabled, sound_mode, sound_id,
     prayer_notify, preference_updated_at)
  values
    (v_uid, v_mode, v_city, v_dist, v_lat, v_lng, v_label,
     case when v_lat is not null or v_lng is not null or v_label is not null
          then now() else null end,
     v_notify, v_snd_on, v_snd_mode, v_sound, v_prayer_n, now())
  on conflict (user_id) do update
    set location_mode = excluded.location_mode,
        city_id = excluded.city_id,
        district_id = excluded.district_id,
        lat = excluded.lat,
        lng = excluded.lng,
        location_label = excluded.location_label,
        location_updated_at = excluded.location_updated_at,
        notify_enabled = excluded.notify_enabled,
        sound_enabled = excluded.sound_enabled,
        sound_mode = excluded.sound_mode,
        sound_id = excluded.sound_id,
        prayer_notify = excluded.prayer_notify,
        preference_updated_at = now();

  return public.prayer_prefs_get();
end;
$$;

-- Dokunulan ezan bildirimini Bildirimler akışına düşürür. Yerel planlanan
-- bildirim uygulama kapalıyken de görünür; bu kayıt yalnızca kullanıcı
-- bildirime dokunduğunda (veya uygulama içi eşdeğer tetiklendiğinde) yazılır.
-- Aynı vakit+gün için tek kayıt.
create or replace function public.prayer_log_notification(
  p_prayer text,
  p_fired_at timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_labels constant jsonb := '{"imsak":"İmsak","sunrise":"Güneş","dhuhr":"Öğle","asr":"İkindi","maghrib":"Akşam","isha":"Yatsı"}'::jsonb;
  v_label  text := v_labels ->> p_prayer;
  v_day    date := (coalesce(p_fired_at, now()) at time zone 'Europe/Istanbul')::date;
  v_eid    text := 'prayer:' || p_prayer || ':' || v_day::text;
  v_id     uuid;
begin
  if v_label is null then
    raise exception 'invalid_prayer' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.notifications n
    where n.user_id = v_uid and n.entity_id = v_eid and n.kind = 'prayer'
  ) then
    return jsonb_build_object('ok', true, 'inserted', false);
  end if;

  insert into public.notifications (user_id, kind, title, body, entity_type, entity_id, route)
  values (
    v_uid, 'prayer',
    v_label || ' Vakti',
    'Bulunduğunuz yerde ' || (v_label) || ' namazı vakti girdi.',
    'prayer', v_eid, '/namaz'
  )
  returning id into v_id;

  return jsonb_build_object('ok', true, 'inserted', true, 'id', v_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Admin RPC'leri
-- ---------------------------------------------------------------------------

create or replace function public.admin_prayer_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s public.prayer_settings;
  v_def jsonb;
begin
  perform public.tz_admin_require('prayer.view');
  select * into s from public.prayer_settings where id = 1;

  if s.default_sound_id is not null then
    select jsonb_build_object('id', a.id, 'title', a.title)
      into v_def from public.prayer_audio a where a.id = s.default_sound_id;
  end if;

  return jsonb_build_object(
    'settings', jsonb_build_object(
      'api_method', s.api_method,
      'default_sound_id', s.default_sound_id,
      'default_sound', v_def,
      'max_upload_mb', s.max_upload_mb,
      'max_duration_sec', s.max_duration_sec,
      'allow_video_upload', s.allow_video_upload,
      'notify_enabled', s.notify_enabled,
      'updated_at', s.updated_at
    ),
    'audio', jsonb_build_object(
      'total', (select count(*) from public.prayer_audio),
      'active', (select count(*) from public.prayer_audio where is_active),
      'pending_rights', (select count(*) from public.prayer_audio where rights_status = 'pending'),
      'users_custom', (select count(*) from public.prayer_user_preferences where sound_mode = 'custom')
    ),
    'api', jsonb_build_object(
      'cache_rows', (select count(*) from public.prayer_time_cache),
      'cache_hits', (select coalesce(sum(hit_count),0) from public.prayer_time_cache),
      'errors_24h', (select count(*) from public.prayer_api_log
                      where not ok and created_at > now() - interval '24 hours'),
      'requests_24h', (select count(*) from public.prayer_api_log
                        where created_at > now() - interval '24 hours'),
      'last_fetch', (select max(fetched_at) from public.prayer_time_cache),
      'last_error', (select detail from public.prayer_api_log
                      where not ok order by created_at desc limit 1)
    ),
    'recent_log', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', l.id, 'fn', l.fn, 'ok', l.ok, 'latency_ms', l.latency_ms,
        'detail', l.detail, 'created_at', l.created_at
      ) order by l.created_at desc)
      from (select * from public.prayer_api_log order by created_at desc limit 10) l
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.admin_prayer_audio_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.tz_admin_require('prayer.view');

  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id,
        'title', a.title,
        'description', a.description,
        'storage_path', a.storage_path,
        'source_kind', a.source_kind,
        'source_path', a.source_path,
        'duration_sec', a.duration_sec,
        'size_bytes', a.size_bytes,
        'mime', a.mime,
        'sort_order', a.sort_order,
        'is_active', a.is_active,
        'is_default', a.is_default,
        'rights_status', a.rights_status,
        'license_note', a.license_note,
        'created_at', a.created_at,
        'updated_at', a.updated_at,
        'user_count', uc.c
      ) order by a.is_default desc, a.sort_order asc, a.created_at asc)
      from public.prayer_audio a
      left join lateral (
        select count(*)::int as c
        from public.prayer_user_preferences p
        where p.sound_id = a.id
           or exists (
             select 1
             from jsonb_each(coalesce(p.prayer_notify, '{}'::jsonb)) e
             where e.value ->> 'sound_id' = a.id::text
           )
      ) uc on true
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.admin_prayer_audio_save(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := public.tz_admin_require('prayer.manage');
  v_id       uuid;
  v_title    text;
  v_desc     text;
  v_path     text;
  v_skind    text;
  v_spath    text;
  v_dur      numeric;
  v_size     bigint;
  v_mime     text;
  v_sort     integer;
  v_active   boolean;
  v_rights   text;
  v_license  text;
  v_old      public.prayer_audio%rowtype;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;

  if nullif(p_payload->>'id', '') is not null then
    begin
      v_id := (p_payload->>'id')::uuid;
    exception when others then
      raise exception 'invalid_audio' using errcode = '22023';
    end;
    select * into v_old from public.prayer_audio where id = v_id;
    if not found then
      raise exception 'audio_not_found' using errcode = '22023';
    end if;
  end if;

  v_title := nullif(trim(coalesce(p_payload->>'title', '')), '');
  if v_title is null or char_length(v_title) < 2 or char_length(v_title) > 120 then
    raise exception 'invalid_title' using errcode = '22023';
  end if;

  v_desc := nullif(left(trim(coalesce(p_payload->>'description', '')), 500), '');
  v_license := nullif(left(trim(coalesce(p_payload->>'license_note', '')), 500), '');
  v_rights := coalesce(nullif(p_payload->>'rights_status', ''), 'pending');
  if v_rights not in ('platform', 'licensed', 'pending', 'restricted') then
    raise exception 'invalid_rights' using errcode = '22023';
  end if;
  v_active := coalesce((p_payload->>'is_active')::boolean, true);
  -- İzin doğrulanmamış ses kullanıcıya açılmaz.
  if v_active and v_rights = 'pending' then
    raise exception 'rights_required' using errcode = '22023';
  end if;

  v_sort := coalesce((p_payload->>'sort_order')::integer, 0);
  if v_sort < 0 or v_sort > 100000 then
    raise exception 'invalid_sort' using errcode = '22023';
  end if;

  if v_id is null then
    -- Yeni kayıt: depolama yolu zorunlu ve güvenli biçimde olmalı.
    v_path := trim(coalesce(p_payload->>'storage_path', ''));
    if v_path !~ '^lib/[0-9a-fA-F-]{36}\.(m4a|mp3|wav|ogg|opus|flac|aac)$' then
      raise exception 'invalid_storage_path' using errcode = '22023';
    end if;
    v_skind := coalesce(nullif(p_payload->>'source_kind', ''), 'audio');
    if v_skind not in ('audio', 'video') then
      raise exception 'invalid_source_kind' using errcode = '22023';
    end if;
    v_spath := nullif(trim(coalesce(p_payload->>'source_path', '')), '');
    if v_spath is not null and v_spath !~ '^(orig|lib)/[0-9a-fA-F-]{36}\.[a-z0-9]{2,5}$' then
      raise exception 'invalid_source_path' using errcode = '22023';
    end if;
    begin
      v_dur := nullif(p_payload->>'duration_sec', '')::numeric;
      v_size := nullif(p_payload->>'size_bytes', '')::bigint;
    exception when others then
      raise exception 'invalid_media_meta' using errcode = '22023';
    end;
    v_mime := nullif(left(trim(coalesce(p_payload->>'mime', '')), 100), '');

    insert into public.prayer_audio
      (title, description, storage_path, source_kind, source_path,
       duration_sec, size_bytes, mime, sort_order, is_active, rights_status,
       license_note, created_by)
    values
      (v_title, v_desc, v_path, v_skind, v_spath,
       v_dur, v_size, v_mime, v_sort, v_active, v_rights,
       v_license, v_uid)
    returning id into v_id;
  else
    -- Güncelleme: depolama yolları değişmez; hak/aktif durumu metadata ile gelir.
    update public.prayer_audio
       set title = v_title,
           description = v_desc,
           sort_order = v_sort,
           is_active = v_active,
           rights_status = v_rights,
           license_note = v_license,
           updated_at = now()
     where id = v_id;
  end if;

  perform public.tz_admin_audit(
    'prayer.audio.saved',
    'Ezan sesi kaydedildi',
    'prayer_audio',
    v_id::text,
    jsonb_build_object(
      'title', v_title,
      'is_active', v_active,
      'rights_status', v_rights,
      'is_new', v_old.id is null
    )
  );

  return jsonb_build_object('id', v_id);
end;
$$;

create or replace function public.admin_prayer_audio_delete(
  p_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('prayer.manage');
  v_row public.prayer_audio%rowtype;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if v_reason is null or char_length(v_reason) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  select * into v_row from public.prayer_audio where id = p_id;
  if not found then
    raise exception 'audio_not_found' using errcode = '22023';
  end if;
  if v_row.is_default then
    raise exception 'is_default' using errcode = '22023';
  end if;

  -- Kullanıcı tercihlerindeki referanslar temizlenir (set null zaten
  -- FK ile gelir; prayer_notify içindeki geçersiz kılmalar prefs_get'te
  -- elenir).
  delete from public.prayer_audio where id = p_id;

  perform public.tz_admin_audit(
    'prayer.audio.deleted',
    'Ezan sesi silindi',
    'prayer_audio',
    p_id::text,
    jsonb_build_object('title', v_row.title, 'reason', left(v_reason, 400))
  );

  return jsonb_build_object('ok', true, 'storage_path', v_row.storage_path,
                            'source_path', v_row.source_path);
end;
$$;

create or replace function public.admin_prayer_audio_set_default(
  p_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_admin_require('prayer.manage');
  v_row    public.prayer_audio%rowtype;
  v_old_id uuid;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if v_reason is null or char_length(v_reason) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  select * into v_row from public.prayer_audio where id = p_id;
  if not found then
    raise exception 'audio_not_found' using errcode = '22023';
  end if;
  if not v_row.is_active or v_row.rights_status not in ('platform', 'licensed') then
    raise exception 'audio_not_eligible' using errcode = '22023';
  end if;

  select default_sound_id into v_old_id from public.prayer_settings where id = 1;

  update public.prayer_audio set is_default = false, updated_at = now()
   where is_default;
  update public.prayer_audio set is_default = true, updated_at = now()
   where id = p_id;
  update public.prayer_settings
     set default_sound_id = p_id, updated_by = v_uid, updated_at = now()
   where id = 1;

  perform public.tz_admin_audit(
    'prayer.default_changed',
    'Varsayılan ezan sesi değiştirildi',
    'prayer_audio',
    p_id::text,
    jsonb_build_object(
      'title', v_row.title,
      'old_default_id', v_old_id,
      'reason', left(v_reason, 400)
    )
  );

  return jsonb_build_object('ok', true, 'default_sound_id', p_id);
end;
$$;

create or replace function public.admin_prayer_settings_set(
  p_payload jsonb,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_admin_require('prayer.manage');
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_method smallint;
  v_mb     integer;
  v_dur    integer;
  v_video  boolean;
  v_notify boolean;
begin
  if v_reason is null or char_length(v_reason) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;

  v_method := coalesce((p_payload->>'api_method')::smallint, 13);
  if v_method not between 1 and 30 then
    raise exception 'invalid_method' using errcode = '22023';
  end if;
  v_mb := coalesce((p_payload->>'max_upload_mb')::integer, 50);
  if v_mb not between 1 and 500 then
    raise exception 'invalid_upload_limit' using errcode = '22023';
  end if;
  v_dur := coalesce((p_payload->>'max_duration_sec')::integer, 1800);
  if v_dur not between 30 and 7200 then
    raise exception 'invalid_duration_limit' using errcode = '22023';
  end if;
  v_video := coalesce((p_payload->>'allow_video_upload')::boolean, true);
  v_notify := coalesce((p_payload->>'notify_enabled')::boolean, true);

  update public.prayer_settings
     set api_method = v_method,
         max_upload_mb = v_mb,
         max_duration_sec = v_dur,
         allow_video_upload = v_video,
         notify_enabled = v_notify,
         updated_by = v_uid,
         updated_at = now()
   where id = 1;

  perform public.tz_admin_audit(
    'prayer.settings.updated',
    'Ezan ayarları güncellendi',
    'prayer_settings',
    '1',
    jsonb_build_object(
      'api_method', v_method,
      'max_upload_mb', v_mb,
      'max_duration_sec', v_dur,
      'allow_video_upload', v_video,
      'notify_enabled', v_notify,
      'reason', left(v_reason, 400)
    )
  );

  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. Yetkiler
-- ---------------------------------------------------------------------------

revoke all on function public.prayer_sounds_list() from public, anon;
revoke all on function public.prayer_prefs_get() from public, anon;
revoke all on function public.prayer_prefs_set(jsonb) from public, anon;
revoke all on function public.prayer_log_notification(text, timestamptz) from public, anon;
revoke all on function public.admin_prayer_overview() from public, anon;
revoke all on function public.admin_prayer_audio_list() from public, anon;
revoke all on function public.admin_prayer_audio_save(jsonb) from public, anon;
revoke all on function public.admin_prayer_audio_delete(uuid, text) from public, anon;
revoke all on function public.admin_prayer_audio_set_default(uuid, text) from public, anon;
revoke all on function public.admin_prayer_settings_set(jsonb, text) from public, anon;

grant execute on function public.prayer_sounds_list() to authenticated;
grant execute on function public.prayer_prefs_get() to authenticated;
grant execute on function public.prayer_prefs_set(jsonb) to authenticated;
grant execute on function public.prayer_log_notification(text, timestamptz) to authenticated;
grant execute on function public.admin_prayer_overview() to authenticated;
grant execute on function public.admin_prayer_audio_list() to authenticated;
grant execute on function public.admin_prayer_audio_save(jsonb) to authenticated;
grant execute on function public.admin_prayer_audio_delete(uuid, text) to authenticated;
grant execute on function public.admin_prayer_audio_set_default(uuid, text) to authenticated;
grant execute on function public.admin_prayer_settings_set(jsonb, text) to authenticated;
