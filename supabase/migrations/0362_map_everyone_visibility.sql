-- =====================================================================
-- 0362 — Etkileşim haritası: "Herkes" görünürlüğü
--
-- Yeni görünürlük değeri 'everyone': kullanıcı, konumunu hayalet olmayan
-- TÜM kullanıcılara açabilir. Gizlilik güvencesi olarak 'everyone'
-- paylaşımlarında koordinatlar precision='exact' seçili olsa bile
-- sunucuda ~1.1 km yuvarlanır (round 2) — tam adres hiçbir istemciye
-- dönmez.
-- =====================================================================

set search_path = public, extensions;

-- ---------------------------------------------------------------------
-- 1. Kısıtlar: prefs.visibility ve session.audience 'everyone' kabul eder
-- ---------------------------------------------------------------------
alter table public.map_user_preferences
  drop constraint map_prefs_visibility_check;
alter table public.map_user_preferences
  add constraint map_prefs_visibility_check
  check (visibility in ('ghost', 'friends', 'selected', 'everyone'));

alter table public.map_location_sessions
  drop constraint map_session_audience_check;
alter table public.map_location_sessions
  add constraint map_session_audience_check
  check (audience in ('friends', 'selected', 'everyone'));

-- ---------------------------------------------------------------------
-- 2. map_prefs_save — 'everyone' geçerli; hayalet dışı sayılır
-- ---------------------------------------------------------------------
create or replace function public.map_prefs_save(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := public.tz_require_uid();
  v_visibility text := nullif(p_payload ->> 'visibility', '');
  v_precision  text := nullif(p_payload ->> 'precision', '');
  v_mode       text := nullif(p_payload ->> 'active_mode', '');
  v_density    text := nullif(p_payload ->> 'density', '');
  v_minutes    integer := nullif(p_payload ->> 'default_share_minutes', '')::integer;
  v_ghost      boolean := null;
  v_layers     jsonb;
  v_last_view  jsonb;
  v_onboarding boolean := null;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;

  if v_visibility is not null and v_visibility not in ('ghost', 'friends', 'selected', 'everyone') then
    raise exception 'invalid_visibility' using errcode = '22023';
  end if;

  if v_precision is not null and v_precision not in ('approximate', 'exact') then
    raise exception 'invalid_map_precision' using errcode = '22023';
  end if;

  if v_mode is not null and v_mode not in ('social', 'ride', 'explore', 'support') then
    raise exception 'invalid_map_mode' using errcode = '22023';
  end if;

  if v_density is not null and v_density not in ('simple', 'balanced', 'rich') then
    raise exception 'invalid_map_density' using errcode = '22023';
  end if;

  if v_minutes is not null and (v_minutes < 15 or v_minutes > 1440) then
    raise exception 'invalid_share_duration' using errcode = '22023';
  end if;

  if p_payload ? 'ghost_mode' then
    v_ghost := coalesce((p_payload ->> 'ghost_mode')::boolean, true);
  end if;

  if p_payload ? 'layers' and jsonb_typeof(p_payload -> 'layers') = 'object' then
    v_layers := p_payload -> 'layers';
  end if;

  if p_payload ? 'last_view' and jsonb_typeof(p_payload -> 'last_view') = 'object' then
    v_last_view := p_payload -> 'last_view';
  end if;

  if p_payload ? 'onboarding_done' then
    v_onboarding := coalesce((p_payload ->> 'onboarding_done')::boolean, false);
  end if;

  insert into public.map_user_preferences (user_id)
  values (v_uid)
  on conflict (user_id) do nothing;

  update public.map_user_preferences
     set ghost_mode = case
                        when v_visibility = 'ghost' then true
                        when v_visibility in ('friends', 'selected', 'everyone') then false
                        else coalesce(v_ghost, ghost_mode)
                      end,
         visibility = coalesce(v_visibility, visibility),
         precision = coalesce(v_precision, precision),
         active_mode = coalesce(v_mode, active_mode),
         density = coalesce(v_density, density),
         default_share_minutes = coalesce(v_minutes, default_share_minutes),
         layers = coalesce(v_layers, layers),
         last_view = coalesce(v_last_view, last_view),
         onboarding_done = coalesce(v_onboarding, onboarding_done)
   where user_id = v_uid;

  -- Görünürlük hayalet moduna alındıysa aktif paylaşım da kapatılır.
  if v_visibility = 'ghost' or v_ghost is true then
    update public.map_location_sessions
       set stopped_at = now()
     where owner_id = v_uid
       and stopped_at is null;
  end if;

  return public.map_prefs_get();
end;
$$;

revoke all on function public.map_prefs_save(jsonb) from public, anon;
grant execute on function public.map_prefs_save(jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 3. map_share_start — 'everyone' kitlesi (izleyici listesi gerekmez)
-- ---------------------------------------------------------------------
create or replace function public.map_share_start(
  p_lat      double precision,
  p_lng      double precision,
  p_precise  boolean default false,
  p_minutes  integer default 60,
  p_audience text default 'friends',
  p_viewers  uuid[] default '{}'::uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := public.tz_require_uid();
  v_minutes integer := least(greatest(coalesce(p_minutes, 60), 15), 1440);
  v_session public.map_location_sessions%rowtype;
  v_viewer  uuid;
  v_count   integer := 0;
begin
  if p_lat is null or p_lng is null then
    raise exception 'location_required' using errcode = '22023';
  end if;

  if p_lat < -90 or p_lat > 90 or p_lng < -180 or p_lng > 180 then
    raise exception 'invalid_coordinates' using errcode = '22023';
  end if;

  if p_audience not in ('friends', 'selected', 'everyone') then
    raise exception 'invalid_audience' using errcode = '22023';
  end if;

  -- Tek aktif oturum kuralı: önce mevcut olanı kapat.
  update public.map_location_sessions
     set stopped_at = now()
   where owner_id = v_uid
     and stopped_at is null;

  insert into public.map_location_sessions (owner_id, audience, precise, lat, lng, expires_at)
  values (v_uid, p_audience, coalesce(p_precise, false), p_lat, p_lng, now() + make_interval(mins => v_minutes))
  returning * into v_session;

  if p_audience = 'selected' then
    foreach v_viewer in array coalesce(p_viewers, '{}'::uuid[]) loop
      if v_viewer is null or v_viewer = v_uid then
        continue;
      end if;
      if not public.are_friends(v_uid, v_viewer) or public.is_blocked(v_uid, v_viewer) then
        continue;
      end if;
      insert into public.map_location_viewers (session_id, viewer_id)
      values (v_session.id, v_viewer)
      on conflict do nothing;
      v_count := v_count + 1;
    end loop;

    if v_count = 0 then
      delete from public.map_location_sessions where id = v_session.id;
      raise exception 'viewer_required' using errcode = '22023';
    end if;
  end if;

  insert into public.map_user_preferences (user_id)
  values (v_uid)
  on conflict (user_id) do nothing;

  update public.map_user_preferences
     set ghost_mode = false,
         visibility = p_audience,
         precision = case when coalesce(p_precise, false) then 'exact' else 'approximate' end
   where user_id = v_uid;

  return jsonb_build_object(
    'id', v_session.id,
    'audience', v_session.audience,
    'precise', v_session.precise,
    'lat', v_session.lat,
    'lng', v_session.lng,
    'started_at', v_session.started_at,
    'expires_at', v_session.expires_at,
    'viewers', coalesce(to_jsonb(p_viewers), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.map_share_start(double precision, double precision, boolean, integer, text, uuid[]) from public, anon;
grant execute on function public.map_share_start(double precision, double precision, boolean, integer, text, uuid[]) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 4. map_explore — 'everyone' oturumları herkese görünür ama koordinat
--    her zaman yaklaşık yuvarlanır (tam nokta hiçbir istemciye dönmez)
-- ---------------------------------------------------------------------
create or replace function public.map_explore(
  p_lat      double precision,
  p_lng      double precision,
  p_radius   double precision default 25,
  p_layers   text[] default array['friends', 'rides'],
  p_limit    integer default 120
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_radius double precision := least(greatest(coalesce(p_radius, 25), 0.5), 200);
  v_limit  integer := least(greatest(coalesce(p_limit, 120), 1), 300);
  v_points jsonb := '[]'::jsonb;
  v_friends jsonb := '[]'::jsonb;
  v_offers  jsonb := '[]'::jsonb;
  v_requests jsonb := '[]'::jsonb;
  v_layers text[] := coalesce(p_layers, array['friends', 'rides']);
begin
  if p_lat is null or p_lng is null
     or p_lat < -90 or p_lat > 90 or p_lng < -180 or p_lng > 180 then
    raise exception 'invalid_coordinates' using errcode = '22023';
  end if;

  if 'friends' = any(v_layers) then
    select coalesce(jsonb_agg(item order by item ->> 'title'), '[]'::jsonb)
      into v_friends
      from (
        select jsonb_build_object(
                 'kind', 'friend',
                 'id', s.owner_id,
                 'lat', case
                          -- 'everyone' paylaşımında konum HER ZAMAN yaklaşık;
                          -- precision='exact' tercihi tam adresi herkese açmaz.
                          when prefs.visibility = 'everyone'
                            then round(s.lat::numeric, 2)::double precision
                          when s.precise and prefs.precision = 'exact'
                            then s.lat
                          else round(s.lat::numeric, 2)::double precision
                        end,
                 'lng', case
                          when prefs.visibility = 'everyone'
                            then round(s.lng::numeric, 2)::double precision
                          when s.precise and prefs.precision = 'exact'
                            then s.lng
                          else round(s.lng::numeric, 2)::double precision
                        end,
                 'title', coalesce(
                            nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''),
                            p.username::text
                          ),
                 'subtitle', null,
                 'username', p.username::text,
                 'avatar_path', p.avatar_path,
                 'precise', (s.precise and prefs.precision = 'exact' and prefs.visibility <> 'everyone'),
                 'updated_at', s.updated_at,
                 'expires_at', s.expires_at
               ) as item
          from public.map_location_sessions s
          join public.map_user_preferences prefs on prefs.user_id = s.owner_id
          join public.profiles p on p.id = s.owner_id
         where s.owner_id <> v_uid
           and s.stopped_at is null
           and s.expires_at > now()
           and prefs.ghost_mode = false
           and prefs.visibility in ('friends', 'selected', 'everyone')
           and p.account_status = 'active'
           and not public.is_blocked(v_uid, s.owner_id)
           and (
             prefs.visibility = 'everyone'
             or
             (prefs.visibility = 'friends' and public.are_friends(v_uid, s.owner_id))
             or
             (prefs.visibility = 'selected' and exists (
               select 1 from public.map_location_viewers v
               where v.session_id = s.id and v.viewer_id = v_uid
             ))
           )
           and 6371 * acos(
                 least(1, greatest(-1,
                   sin(radians(p_lat)) * sin(radians(s.lat))
                   + cos(radians(p_lat)) * cos(radians(s.lat)) * cos(radians(s.lng) - radians(p_lng))
                 ))
               ) <= v_radius
         order by s.updated_at desc
         limit v_limit
      ) friends;
  end if;

  if 'rides' = any(v_layers) then
    select coalesce(jsonb_agg(item order by item -> 'meta' ->> 'depart_at'), '[]'::jsonb)
      into v_offers
      from (
        select jsonb_build_object(
                 'kind', 'ride_offer',
                 'id', o.id,
                 'lat', o.origin_lat,
                 'lng', o.origin_lng,
                 'title', concat(o.origin_label, ' → ', o.dest_label),
                 'subtitle', concat(o.origin_city, ' · ', to_char(o.depart_at, 'DD Mon HH24:MI')),
                 'meta', jsonb_build_object(
                   'scope', o.scope,
                   'mode', o.mode,
                   'seats', o.seats_total,
                   'price_cents', o.price_per_seat_cents,
                   'currency', o.currency,
                   'depart_at', o.depart_at,
                   'dest_label', o.dest_label,
                   'dest_lat', o.dest_lat,
                   'dest_lng', o.dest_lng,
                   'driver', coalesce(
                     nullif(trim(concat_ws(' ', dp.first_name, dp.last_name)), ''),
                     dp.username::text
                   ),
                   'driver_username', dp.username::text,
                   'driver_avatar', dp.avatar_path,
                   'verified', dp.is_verified
                 )
               ) as item
          from public.ride_offers o
          join public.profiles dp on dp.id = o.driver_id
         where o.origin_lat is not null
           and o.origin_lng is not null
           and o.status in ('published', 'full', 'started')
           and o.visibility = 'public'
           and o.depart_at > now() - interval '2 hours'
           and not public.is_blocked(v_uid, o.driver_id)
           and 6371 * acos(
                 least(1, greatest(-1,
                   sin(radians(p_lat)) * sin(radians(o.origin_lat))
                   + cos(radians(p_lat)) * cos(radians(o.origin_lat))
                     * cos(radians(o.origin_lng) - radians(p_lng))
                 ))
               ) <= v_radius
         order by o.depart_at asc
         limit v_limit
      ) offers;

    select coalesce(jsonb_agg(item order by item -> 'meta' ->> 'earliest_depart'), '[]'::jsonb)
      into v_requests
      from (
        select jsonb_build_object(
                 'kind', 'ride_request',
                 'id', r.id,
                 'lat', r.origin_lat,
                 'lng', r.origin_lng,
                 'title', concat(r.origin_label, ' → ', r.dest_label),
                 'subtitle', concat(r.origin_city, ' · ', to_char(r.earliest_depart, 'DD Mon HH24:MI')),
                 'meta', jsonb_build_object(
                   'scope', r.scope,
                   'party_size', r.party_size,
                   'earliest_depart', r.earliest_depart,
                   'latest_depart', r.latest_depart,
                   'dest_label', r.dest_label,
                   'passenger', coalesce(
                     nullif(trim(concat_ws(' ', pp.first_name, pp.last_name)), ''),
                     pp.username::text
                   ),
                   'passenger_username', pp.username::text
                 )
               ) as item
          from public.ride_requests r
          join public.profiles pp on pp.id = r.passenger_id
         where r.origin_lat is not null
           and r.origin_lng is not null
           and r.status = 'open'
           and r.expires_at > now()
           and not public.is_blocked(v_uid, r.passenger_id)
           and 6371 * acos(
                 least(1, greatest(-1,
                   sin(radians(p_lat)) * sin(radians(r.origin_lat))
                   + cos(radians(p_lat)) * cos(radians(r.origin_lat))
                     * cos(radians(r.origin_lng) - radians(p_lng))
                 ))
               ) <= v_radius
         order by r.earliest_depart asc
         limit v_limit
      ) requests;
  end if;

  v_points := v_friends || v_offers || v_requests;

  return jsonb_build_object(
    'center', jsonb_build_object('lat', p_lat, 'lng', p_lng),
    'radius_km', v_radius,
    'generated_at', now(),
    'counts', jsonb_build_object(
      'friends', jsonb_array_length(v_friends),
      'rides', jsonb_array_length(v_offers) + jsonb_array_length(v_requests)
    ),
    'points', v_points
  );
end;
$$;

revoke all on function public.map_explore(double precision, double precision, double precision, text[], integer) from public, anon;
grant execute on function public.map_explore(double precision, double precision, double precision, text[], integer) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 5. map_admin_overview — 'everyone' sayımı
-- ---------------------------------------------------------------------
create or replace function public.map_admin_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('map.view', false);
  v_active int;
  v_prefs int;
begin
  select count(*) into v_active
  from public.map_location_sessions
  where stopped_at is null and expires_at > now();

  select count(*) into v_prefs from public.map_user_preferences;

  return jsonb_build_object(
    'preferences', jsonb_build_object(
      'total', v_prefs,
      'ghost', (select count(*) from public.map_user_preferences where visibility = 'ghost'),
      'friends', (select count(*) from public.map_user_preferences where visibility = 'friends'),
      'selected', (select count(*) from public.map_user_preferences where visibility = 'selected'),
      'everyone', (select count(*) from public.map_user_preferences where visibility = 'everyone'),
      'exact_precision', (select count(*) from public.map_user_preferences where precision = 'exact'),
      'onboarded', (select count(*) from public.map_user_preferences where onboarding_done)
    ),
    'sharing', jsonb_build_object(
      'active', v_active,
      'expired_24h', (select count(*) from public.map_location_sessions
        where expires_at <= now() and started_at > now() - interval '24 hours'),
      'stopped_24h', (select count(*) from public.map_location_sessions
        where stopped_at is not null and stopped_at > now() - interval '24 hours'),
      'selected_audience', (select count(*) from public.map_location_sessions
        where stopped_at is null and expires_at > now() and audience = 'selected'),
      'everyone_audience', (select count(*) from public.map_location_sessions
        where stopped_at is null and expires_at > now() and audience = 'everyone'),
      'precise_active', (select count(*) from public.map_location_sessions
        where stopped_at is null and expires_at > now() and precise),
      'viewer_grants', (select count(*) from public.map_location_viewers v
        join public.map_location_sessions s on s.id = v.session_id
        where s.stopped_at is null and s.expires_at > now()),
      'owners_24h', (select count(distinct owner_id) from public.map_location_sessions
        where updated_at > now() - interval '24 hours')
    ),
    'library', jsonb_build_object(
      'saved_places', (select count(*) from public.map_saved_places),
      'public_places', (select count(*) from public.map_saved_places where visibility = 'public'),
      'link_places', (select count(*) from public.map_saved_places where visibility = 'link'),
      'collections', (select count(distinct collection) from public.map_saved_places),
      'regions', (select count(*) from public.map_region_follows),
      'instant_regions', (select count(*) from public.map_region_follows where notify_mode = 'instant')
    ),
    'rides', jsonb_build_object(
      'active_offers', (select count(*) from public.ride_offers where status in ('published', 'started')),
      'with_coordinates', (select count(*) from public.ride_offers
        where status in ('published', 'started')
          and origin_lat is not null and origin_lng is not null
          and dest_lat is not null and dest_lng is not null),
      'open_requests', (select count(*) from public.ride_requests where status = 'open')
    ),
    'privacy', jsonb_build_object(
      'ghost_default', true,
      'exact_requires_explicit_consent', true,
      'approximate_fuzz_meters', 1100,
      'admin_coordinate_access', false,
      'admin_identity_access', false,
      'raw_gps_in_public_results', false,
      'everyone_always_approximate', true,
      'retention_note', 'Paylaşım oturumu süresi dolunca keşiften çıkar; durdurulan oturum yeniden açılmaz.'
    ),
    'modules', jsonb_build_array(
      jsonb_build_object('key', 'friends',         'label', 'Arkadaş konumları ve gizlilik', 'state', 'ready'),
      jsonb_build_object('key', 'rides',           'label', 'Yolculuk harita entegrasyonu',   'state', 'ready'),
      jsonb_build_object('key', 'places',          'label', 'Kaydedilen yerler ve koleksiyonlar', 'state', 'ready'),
      jsonb_build_object('key', 'regions',         'label', 'Bölge takibi ve bildirimler',    'state', 'partial'),
      jsonb_build_object('key', 'shares',          'label', 'Süreli konum paylaşımı',         'state', 'ready'),
      jsonb_build_object('key', 'heatmap',         'label', 'Sosyal ısı haritası',            'state', 'not_configured'),
      jsonb_build_object('key', 'events',          'label', 'Etkinlik haritası',              'state', 'not_configured'),
      jsonb_build_object('key', 'business',        'label', 'Mekân ve işletme merkezi',        'state', 'not_configured'),
      jsonb_build_object('key', 'live',            'label', 'Canlı yayın haritası',           'state', 'not_configured'),
      jsonb_build_object('key', 'reels_locations', 'label', 'Reels ve medya konumları',       'state', 'not_configured'),
      jsonb_build_object('key', 'help',            'label', 'Yardım ve kayıp eşya katmanı',   'state', 'not_configured'),
      jsonb_build_object('key', 'weather_traffic', 'label', 'Hava ve trafik katmanları',      'state', 'not_configured'),
      jsonb_build_object('key', 'offline',         'label', 'Çevrimdışı harita indirmeleri',  'state', 'not_configured'),
      jsonb_build_object('key', 'navigation',      'label', 'Sesli navigasyon',               'state', 'not_configured')
    )
  );
end;
$$;

grant execute on function public.map_admin_overview() to authenticated;
revoke execute on function public.map_admin_overview() from public, anon;
