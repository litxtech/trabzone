-- 0337: Herkese açık yolculuk ilanı → tüm kullanıcılara bildirim.
--
-- `ride_publish_offer` public ilan yayınlandığında aktif tüm kullanıcılara
-- 'ride' kind bildirimi yazar: "X kişisi DD.MM HH24:MI'de A'dan B'ye gidecek."
-- Uygulama içi liste mevcut `notifications` akışıyla, cihaz push'u
-- `notifications_push_enqueue` tetikleyicisiyle (kind 'ride', öncelik 6,
-- quiet_hours/push_enabled saygılı) kendiliğinden çalışır.
--
-- Kapsam kararları:
--   * Yalnızca visibility='public' ilanlar fan-out yapar (friends/private sessiz).
--   * Sürücünün engellediği/engellendiği hesaplar (is_blocked) atlanır.
--   * Düzenli (recurring) ilanlar cron'un `ride_recurring_run` ile ayrı
--     INSERT yaptığı için bu fan-out onları kapsamaz — günlük tekrar
--     ilanları herkese spam bildirim üretmez.
--
-- Fonksiyon 0035_ride_core.sql'dekiyle birebir aynı; yalnızca sonda
-- fan-out bloğu eklendi.

create or replace function public.ride_publish_offer(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_identity text;
  v_driver text;
  v_vehicle public.ride_vehicles%rowtype;
  v_scope text := coalesce(p_payload->>'scope', 'intracity');
  v_mode text := coalesce(p_payload->>'mode', 'scheduled');
  v_route_mode text := coalesce(p_payload->>'route_mode', 'fixed');
  v_booking text := coalesce(p_payload->>'booking_mode', 'manual');
  v_visibility text := coalesce(p_payload->>'visibility', 'public');
  v_seats int := coalesce((p_payload->>'seats_total')::int, 0);
  v_price int := coalesce((p_payload->>'price_per_seat_cents')::int, 0);
  v_depart timestamptz := (p_payload->>'depart_at')::timestamptz;
  v_origin_label text := trim(coalesce(p_payload->>'origin_label', ''));
  v_dest_label text := trim(coalesce(p_payload->>'dest_label', ''));
  v_origin_city text := trim(coalesce(p_payload->>'origin_city', ''));
  v_dest_city text := trim(coalesce(p_payload->>'dest_city', ''));
  v_origin_lat double precision := nullif(p_payload->>'origin_lat', '')::double precision;
  v_origin_lng double precision := nullif(p_payload->>'origin_lng', '')::double precision;
  v_dest_lat double precision := nullif(p_payload->>'dest_lat', '')::double precision;
  v_dest_lng double precision := nullif(p_payload->>'dest_lng', '')::double precision;
  v_id uuid;
  v_offer public.ride_offers%rowtype;
  v_distance int;
  v_stop jsonb;
  v_seq int := 0;
  v_max_seq int := 0;
  v_duration int := nullif(p_payload->>'duration_minutes', '')::int;
  v_driver_name text;
begin
  if v_scope not in ('intracity','intercity') then
    raise exception 'invalid_scope' using errcode = '22023';
  end if;
  if v_mode not in ('instant','scheduled') then
    raise exception 'invalid_mode' using errcode = '22023';
  end if;
  if v_route_mode not in ('fixed','flexible') then
    raise exception 'invalid_route_mode' using errcode = '22023';
  end if;
  if v_booking not in ('manual','auto') then
    raise exception 'invalid_booking_mode' using errcode = '22023';
  end if;
  if v_visibility not in ('public','friends','private') then
    raise exception 'invalid_visibility' using errcode = '22023';
  end if;
  if char_length(v_origin_label) not between 2 and 120 or char_length(v_dest_label) not between 2 and 120 then
    raise exception 'invalid_route' using errcode = '22023';
  end if;
  if char_length(v_origin_city) not between 2 and 60 or char_length(v_dest_city) not between 2 and 60 then
    raise exception 'invalid_city' using errcode = '22023';
  end if;
  if v_depart is null then
    raise exception 'invalid_depart_at' using errcode = '22023';
  end if;
  if v_depart < now() - interval '15 minutes' then
    raise exception 'depart_in_past' using errcode = '22023';
  end if;
  if v_price < 0 then
    raise exception 'invalid_price' using errcode = '22023';
  end if;
  if v_route_mode = 'flexible'
     and coalesce(nullif(p_payload->>'max_detour_meters', '')::int, 0) <= 0
     and coalesce(nullif(p_payload->>'max_detour_minutes', '')::int, 0) <= 0 then
    raise exception 'detour_required' using errcode = '22023';
  end if;

  perform public.ride_member_ensure(v_uid);
  select identity_status, driver_status into v_identity, v_driver
  from public.ride_member_profiles where user_id = v_uid;

  if v_identity <> 'approved' then
    raise exception 'identity_required' using errcode = '42501';
  end if;
  if v_driver <> 'approved' then
    raise exception 'driver_verification_required' using errcode = '42501';
  end if;

  select * into v_vehicle from public.ride_vehicles
  where id = nullif(p_payload->>'vehicle_id', '')::uuid;
  if not found or v_vehicle.owner_id <> v_uid or v_vehicle.status <> 'approved' or not v_vehicle.is_active then
    raise exception 'vehicle_not_approved' using errcode = '42501';
  end if;

  if v_seats < 1 or v_seats > v_vehicle.seat_capacity then
    raise exception 'invalid_seat_count' using errcode = '22023';
  end if;

  -- Zorunlu güvenlik/erişilebilirlik koşulları araçla uyumlu olmalı.
  if (p_payload->'preferences'->>'accessible_required')::boolean is true
     and coalesce((v_vehicle.accessibility->>'wheelchair')::boolean, false) is not true then
    raise exception 'vehicle_accessibility_mismatch' using errcode = '22023';
  end if;

  v_distance := round(public.ride_haversine_m(v_origin_lat, v_origin_lng, v_dest_lat, v_dest_lng))::int;

  insert into public.ride_offers (
    driver_id, vehicle_id, scope, mode, status,
    origin_label, origin_address, origin_city, origin_district, origin_lat, origin_lng,
    dest_label, dest_address, dest_city, dest_district, dest_lat, dest_lng,
    depart_at, depart_flex_minutes, duration_minutes, distance_meters,
    price_per_seat_cents, seats_total, luggage, preferences,
    route_mode, max_detour_meters, max_detour_minutes, booking_mode, visibility, notes
  ) values (
    v_uid, v_vehicle.id, v_scope, v_mode, 'published',
    v_origin_label, nullif(p_payload->>'origin_address',''), v_origin_city,
    nullif(p_payload->>'origin_district',''), v_origin_lat, v_origin_lng,
    v_dest_label, nullif(p_payload->>'dest_address',''), v_dest_city,
    nullif(p_payload->>'dest_district',''), v_dest_lat, v_dest_lng,
    v_depart, coalesce(nullif(p_payload->>'depart_flex_minutes','')::int, 15),
    v_duration, v_distance, v_price, v_seats,
    coalesce(p_payload->>'luggage', 'medium'), coalesce(p_payload->'preferences', '{}'::jsonb),
    v_route_mode, nullif(p_payload->>'max_detour_meters','')::int,
    nullif(p_payload->>'max_detour_minutes','')::int, v_booking, v_visibility,
    nullif(left(coalesce(p_payload->>'notes',''), 500), '')
  ) returning * into v_offer;

  insert into public.ride_offer_stops (offer_id, seq, kind, label, city, district, lat, lng, arrive_offset_minutes)
  values (v_offer.id, 0, 'origin', v_origin_label, v_origin_city,
          nullif(p_payload->>'origin_district',''), v_origin_lat, v_origin_lng, 0);

  for v_stop in select * from jsonb_array_elements(coalesce(p_payload->'stops', '[]'::jsonb)) loop
    v_seq := v_seq + 1;
    if v_seq > 7 then
      raise exception 'too_many_stops' using errcode = '22023';
    end if;
    insert into public.ride_offer_stops (offer_id, seq, kind, label, city, district, lat, lng, arrive_offset_minutes, is_public)
    values (
      v_offer.id, v_seq, 'waypoint',
      left(coalesce(nullif(v_stop->>'label',''), 'Ara durak'), 120),
      nullif(v_stop->>'city',''), nullif(v_stop->>'district',''),
      nullif(v_stop->>'lat','')::double precision, nullif(v_stop->>'lng','')::double precision,
      nullif(v_stop->>'arrive_offset_minutes','')::int,
      coalesce((v_stop->>'is_public')::boolean, true)
    );
  end loop;

  v_max_seq := v_seq + 1;
  insert into public.ride_offer_stops (offer_id, seq, kind, label, city, district, lat, lng, arrive_offset_minutes)
  values (v_offer.id, v_max_seq, 'destination', v_dest_label, v_dest_city,
          nullif(p_payload->>'dest_district',''), v_dest_lat, v_dest_lng, v_duration);

  perform public.ride_audit(v_uid, 'offer.publish', 'ride_offer', v_offer.id::text,
    jsonb_build_object('scope', v_scope, 'mode', v_mode, 'seats', v_seats));

  -- Fan-out: herkese açık ilan tüm aktif kullanıcılara duyurulur.
  -- Tek set-bazlı INSERT: binlerce kullanıcıda satır-satır tz_notify yerine
  -- tek sorgu; durum/engel koşulları WHERE ile aynen uygulanır.
  if v_visibility = 'public' then
    select coalesce(
             nullif(trim(concat(dp.first_name, ' ', dp.last_name)), ''),
             '@' || dp.username)
      into v_driver_name
    from public.profiles dp
    where dp.id = v_uid;

    insert into public.notifications (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
    select p.id, v_uid, 'ride', 'Yeni yolculuk ilanı',
           left(
             coalesce(v_driver_name, 'Bir sürücü') || ' ' ||
               to_char(v_depart at time zone 'Europe/Istanbul', 'DD.MM HH24:MI') ||
               ' itibarıyla ' || v_origin_label || ' → ' || v_dest_label || ' yolculuğuna çıkıyor.',
             400),
           'ride_offer', v_offer.id::text, '/ride/offers/' || v_offer.id::text
      from public.profiles p
     where p.id <> v_uid
       and p.account_status in ('active', 'restricted')
       and not public.is_blocked(p.id, v_uid);
  end if;

  return public.ride_offer_detail(v_offer.id);
end;
$$;
