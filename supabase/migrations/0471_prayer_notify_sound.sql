-- 0471: Ezan bildirimlerinde paket-içi özel ses desteği
--
-- Platform kısıtı: uygulama kapalıyken çalan bildirim sesleri OS tarafından
-- yalnızca uygulama paketiyle gelen dosyalardan çalınabilir (Android res/raw,
-- iOS uygulama bundle'ı). Supabase'deki prayer_audio kayıtları bu yüzden ikiye
-- ayrılır:
--   • bundled_file dolu → ses dosyası binary içindedir (assets/sounds +
--     expo-notifications `sounds` plugin dizisi); bildirim sesi olabilir.
--   • bundled_file boş → yalnızca uygulama içinden dinlenir; bildirimde
--     sistem varsayılanı çalar.
--
-- Kullanıcı `notify_sound` tercihiyle bildirim sesini seçer:
--   • 'ezan'   → seçili sesin bundled_file'ı varsa o, yoksa sistem sesi.
--   • 'system' → her zaman telefonun varsayılan bildirim sesi.
-- Vakit bazlı prayer_notify[].sound_id geçersiz kılmaları 'ezan' modunda
-- geçerlidir; 'system' modunda yok sayılır.

-- ---------------------------------------------------------------------------
-- 1. Kolonlar
-- ---------------------------------------------------------------------------

alter table public.prayer_audio
  add column if not exists bundled_file text;

alter table public.prayer_audio
  drop constraint if exists prayer_audio_bundled_file_format;
alter table public.prayer_audio
  add constraint prayer_audio_bundled_file_format
  check (
    bundled_file is null
    or bundled_file ~ '^[a-z0-9][a-z0-9_-]{0,60}\.(wav|caf|aif|aiff|mp3|ogg|m4a)$'
  );

comment on column public.prayer_audio.bundled_file is
  'Uygulama paketi içindeki bildirim sesi dosyası (res/raw / bundle). Boşsa ses yalnızca uygulama içinden dinlenir; bildirimde sistem sesi çalar.';

-- Aynı paket dosyası iki kayda birden bağlanamaz.
create unique index if not exists prayer_audio_bundled_file_uk
  on public.prayer_audio (bundled_file) where bundled_file is not null;

alter table public.prayer_user_preferences
  add column if not exists notify_sound text not null default 'ezan';

alter table public.prayer_user_preferences
  drop constraint if exists prayer_user_preferences_notify_sound_check;
alter table public.prayer_user_preferences
  add constraint prayer_user_preferences_notify_sound_check
  check (notify_sound in ('ezan', 'system'));

comment on column public.prayer_user_preferences.notify_sound is
  'Bildirim sesi: ezan = seçili ses paketliyse o çalar (yoksa sistem), system = telefonun varsayılanı.';

-- ---------------------------------------------------------------------------
-- 2. Ses listesi: bundled_file alanı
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
      'bundled_file', a.bundled_file,
      'path', a.storage_path
    ) order by a.is_default desc, a.sort_order asc, a.created_at asc)
    from public.prayer_audio a
    where a.is_active
      and a.rights_status in ('platform', 'licensed')
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Kullanıcı tercihleri: notify_sound + bundled_file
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
           'mime', a.mime, 'path', a.storage_path, 'is_default', true,
           'bundled_file', a.bundled_file)
      into v_sound
      from public.prayer_audio a
     where a.id = s.default_sound_id
       and a.is_active
       and a.rights_status in ('platform', 'licensed');
  end if;

  -- Kişisel ses: custom modda ve hâlâ kullanılabilirse.
  if p.sound_mode = 'custom' and p.sound_id is not null then
    select jsonb_build_object('id', a.id, 'title', a.title, 'duration_sec', a.duration_sec,
           'mime', a.mime, 'path', a.storage_path, 'is_default', false,
           'bundled_file', a.bundled_file)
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
    'notify_sound', coalesce(p.notify_sound, 'ezan'),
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
  v_nsound    text;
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

  v_nsound := coalesce(p_payload->>'notify_sound', 'ezan');
  if v_nsound not in ('ezan', 'system') then
    raise exception 'invalid_notify_sound' using errcode = '22023';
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
     notify_sound, prayer_notify, preference_updated_at)
  values
    (v_uid, v_mode, v_city, v_dist, v_lat, v_lng, v_label,
     case when v_lat is not null or v_lng is not null or v_label is not null
          then now() else null end,
     v_notify, v_snd_on, v_snd_mode, v_sound, v_nsound, v_prayer_n, now())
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
        notify_sound = excluded.notify_sound,
        prayer_notify = excluded.prayer_notify,
        preference_updated_at = now();

  return public.prayer_prefs_get();
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Admin: liste + kayıt bundled_file taşısın
-- ---------------------------------------------------------------------------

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
        'bundled_file', a.bundled_file,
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
  v_bundled  text;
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

  -- Paket içi bildirim sesi dosyası: res/raw ve iOS bundle'da bulunması
  -- gereken dosya adı; boş bırakılırsa ses yalnızca uygulama içinden çalar.
  -- Alan yükte yoksa mevcut değer korunur (eski istemciler paketi bozmaz).
  if p_payload ? 'bundled_file' then
    v_bundled := nullif(lower(trim(coalesce(p_payload->>'bundled_file', ''))), '');
  else
    v_bundled := v_old.bundled_file;
  end if;
  if v_bundled is not null then
    if v_bundled !~ '^[a-z0-9][a-z0-9_-]{0,60}\.(wav|caf|aif|aiff|mp3|ogg|m4a)$' then
      raise exception 'invalid_bundled_file' using errcode = '22023';
    end if;
    if exists (
      select 1 from public.prayer_audio a
      where a.bundled_file = v_bundled and a.id is distinct from v_id
    ) then
      raise exception 'bundled_file_taken' using errcode = '22023';
    end if;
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
       license_note, bundled_file, created_by)
    values
      (v_title, v_desc, v_path, v_skind, v_spath,
       v_dur, v_size, v_mime, v_sort, v_active, v_rights,
       v_license, v_bundled, v_uid)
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
           bundled_file = v_bundled,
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
      'bundled_file', v_bundled,
      'is_new', v_old.id is null
    )
  );

  return jsonb_build_object('id', v_id);
end;
$$;
