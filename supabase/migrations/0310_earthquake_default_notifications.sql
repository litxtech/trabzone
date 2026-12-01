-- Deprem bildirimleri varsayılan olarak AÇIK.
--
-- Sorun: earthquake_fanout_step yalnızca earthquake_user_preferences
-- tablosunda `notifications_enabled = true` satırı olan kullanıcıları
-- dolaşıma alır. Tercih ekranını hiç açmamış hesaplarda satır hiç
-- oluşmuyordu (varsayılan false) → hiçbir deprem bildirimi üretilmiyordu
-- (canlıda 1457 bildirim olayı, 0 teslimat).
--
-- Çözüm:
--   1. Sütun varsayılanı true yapılır.
--   2. Mevcut tüm profillere açık tercihle satır eklenir; zaten satırı
--      olanlar (kullanıcı bilinçli kaydetmiş) `on conflict do nothing`
--      ile korunur.
--   3. Yeni kayıt olan profillere tetikleyici ile varsayılan satır açılır.
--   4. prefs_get/prefs_set satırsız durumda "açık" varsayar.

alter table public.earthquake_user_preferences
  alter column notifications_enabled set default true;

-- Mevcut kullanıcılar: varsayılan açık tercihle satır oluştur.
insert into public.earthquake_user_preferences (user_id, notifications_enabled)
select p.id, true
  from public.profiles p
on conflict (user_id) do nothing;

-- Yeni profillere varsayılan (açık) tercih satırı.
create or replace function public.earthquake_prefs_ensure()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.earthquake_user_preferences (user_id, notifications_enabled)
  values (new.id, true)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists earthquake_prefs_ensure on public.profiles;
create trigger earthquake_prefs_ensure
  after insert on public.profiles
  for each row execute function public.earthquake_prefs_ensure();

revoke all on function public.earthquake_prefs_ensure() from public, anon, authenticated;

-- prefs_get: satır yoksa (eski kurulum artığı) varsayılan açık sayılır.
create or replace function public.earthquake_prefs_get()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  p public.earthquake_user_preferences;
  s public.earthquake_settings;
begin
  select * into p from public.earthquake_user_preferences where user_id = v_uid;
  select * into s from public.earthquake_settings where id = 1;
  return jsonb_build_object(
    'saved', p.user_id is not null,
    'notifications_enabled', coalesce(p.notifications_enabled, true),
    'region_mode', coalesce(p.region_mode, 'trabzon'),
    'radius_km', coalesce(p.radius_km, 150),
    'notify_all_magnitudes', coalesce(p.notify_all_magnitudes, false),
    'minimum_magnitude', coalesce(p.minimum_magnitude, 3.0),
    'sound_enabled', coalesce(p.sound_enabled, true),
    'quiet_hours_enabled', coalesce(p.quiet_hours_enabled, false),
    'quiet_start_hour', coalesce(p.quiet_start_hour, 23),
    'quiet_end_hour', coalesce(p.quiet_end_hour, 7),
    'preference_updated_at', p.preference_updated_at,
    'system', jsonb_build_object(
      'notifications_enabled', s.notifications_enabled,
      'paused', s.notifications_paused,
      'trabzon_enabled', s.notify_trabzon_enabled,
      'turkey_enabled', s.notify_turkey_enabled and s.turkey_enabled,
      'small_enabled', s.notify_small_enabled,
      'small_threshold', s.small_magnitude_threshold,
      'quiet_bypass_magnitude', s.quiet_bypass_magnitude
    ),
    'devices', coalesce((
      select jsonb_agg(jsonb_build_object('platform', d.platform, 'app_version', d.app_version, 'last_seen_at', d.last_seen_at))
        from public.user_devices d
       where d.user_id = v_uid and d.push_token is not null and d.invalidated_at is null and d.notifications_enabled
    ), '[]'::jsonb)
  );
end;
$$;

-- prefs_set: bildirim anahtarı yükte yoksa açık varsayılır.
create or replace function public.earthquake_prefs_set(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_region text := coalesce(p_payload->>'region_mode', 'trabzon');
  v_radius integer := coalesce((p_payload->>'radius_km')::integer, 150);
  v_min numeric := coalesce((p_payload->>'minimum_magnitude')::numeric, 3.0);
  v_start integer := coalesce((p_payload->>'quiet_start_hour')::integer, 23);
  v_end integer := coalesce((p_payload->>'quiet_end_hour')::integer, 7);
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;
  if v_region not in ('trabzon', 'province', 'turkey') then
    raise exception 'invalid_region' using errcode = '22023';
  end if;
  if v_region = 'turkey' and not coalesce((select turkey_enabled from public.earthquake_settings where id = 1), false) then
    raise exception 'region_disabled' using errcode = '22023';
  end if;
  if v_radius not in (50, 100, 150, 250) then
    raise exception 'invalid_radius' using errcode = '22023';
  end if;
  if v_min not in (1.0, 2.0, 3.0, 4.0, 5.0) then
    raise exception 'invalid_magnitude' using errcode = '22023';
  end if;
  if v_start not between 0 and 23 or v_end not between 0 and 23 then
    raise exception 'invalid_quiet_hours' using errcode = '22023';
  end if;
  perform public.earthquake_rate_check('earthquake_prefs_set', 30, 600);

  insert into public.earthquake_user_preferences as p
    (user_id, notifications_enabled, region_mode, radius_km, notify_all_magnitudes, minimum_magnitude,
     sound_enabled, quiet_hours_enabled, quiet_start_hour, quiet_end_hour, preference_updated_at)
  values
    (v_uid, coalesce((p_payload->>'notifications_enabled')::boolean, true), v_region, v_radius,
     coalesce((p_payload->>'notify_all_magnitudes')::boolean, false), v_min,
     coalesce((p_payload->>'sound_enabled')::boolean, true), coalesce((p_payload->>'quiet_hours_enabled')::boolean, false),
     v_start, v_end, now())
  on conflict (user_id) do update
    set notifications_enabled = excluded.notifications_enabled,
        region_mode = excluded.region_mode,
        radius_km = excluded.radius_km,
        notify_all_magnitudes = excluded.notify_all_magnitudes,
        minimum_magnitude = excluded.minimum_magnitude,
        sound_enabled = excluded.sound_enabled,
        quiet_hours_enabled = excluded.quiet_hours_enabled,
        quiet_start_hour = excluded.quiet_start_hour,
        quiet_end_hour = excluded.quiet_end_hour,
        preference_updated_at = now();

  return public.earthquake_prefs_get();
end;
$$;
