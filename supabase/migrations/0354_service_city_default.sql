-- 0354: Şehir varsayılanı düzeltmesi — yazma yolları.
--
-- explore_bootstrap (0353) gibi bu fonksiyonlar da "ilk aktif şehir"
-- seçiyordu; Artvin (08) öne geçince mekân önerisi, emlak taslağı ve
-- dış kaynaklı mekân içe aktarımı city_id=Artvin yazıyordu (koordinatlar
-- zaten Trabzon bbox'uyla sınırlı). Aynı tercih sırası uygulanır:
-- profil şehri → Trabzon → plaka kodu.

begin;

CREATE OR REPLACE FUNCTION public.place_suggest_submit(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_uid uuid := public.tz_require_uid();
  v_name text := nullif(btrim(coalesce(p_payload ->> 'name', '')), '');
  v_category_slug text := nullif(btrim(coalesce(p_payload ->> 'category_slug', '')), '');
  v_district_id bigint := nullif(p_payload ->> 'district_id', '')::bigint;
  v_hood_id bigint := nullif(p_payload ->> 'neighborhood_id', '')::bigint;
  v_address text := nullif(btrim(coalesce(p_payload ->> 'address', '')), '');
  v_description text := nullif(btrim(coalesce(p_payload ->> 'description', '')), '');
  v_phone text := nullif(btrim(coalesce(p_payload ->> 'phone', '')), '');
  v_lat double precision := nullif(p_payload ->> 'lat', '')::double precision;
  v_lng double precision := nullif(p_payload ->> 'lng', '')::double precision;
  v_city public.cities%rowtype;
  v_category public.place_categories%rowtype;
  v_district public.districts%rowtype;
  v_near public.places%rowtype;
  v_recent integer;
  v_id uuid;
  v_status text := 'pending';
begin
  if v_name is null or char_length(v_name) < 2 or char_length(v_name) > 140 then
    raise exception 'invalid_name' using errcode = '22023';
  end if;
  if v_description is not null and char_length(v_description) > 4000 then
    raise exception 'description_too_long' using errcode = '22023';
  end if;
  if not public.tz_in_trabzon_bbox(v_lat, v_lng) then
    raise exception 'outside_service_area' using errcode = '22023';
  end if;

  select * into v_city
  from public.cities c
  where c.is_active
  order by
    case
      when lower(c.name) = lower((
        select p.city from public.profiles p where p.id = v_uid
      )) then 0
      when c.slug = 'trabzon' then 1
      else 2
    end,
    c.plate_code
  limit 1;
  if not found then
    raise exception 'service_area_unavailable' using errcode = 'P0002';
  end if;

  select * into v_category from public.place_categories
  where slug = v_category_slug and is_active;
  if not found then
    raise exception 'invalid_category' using errcode = '22023';
  end if;

  select * into v_district from public.districts
  where id = v_district_id and city_id = v_city.id;
  if not found then
    raise exception 'invalid_district' using errcode = '22023';
  end if;

  if v_hood_id is not null and not exists (
    select 1 from public.neighborhoods where id = v_hood_id and district_id = v_district_id
  ) then
    raise exception 'invalid_neighborhood' using errcode = '22023';
  end if;

  select count(*) into v_recent
  from public.place_suggestions
  where submitter_id = v_uid and created_at > now() - interval '24 hours';
  if v_recent >= 10 then
    raise exception 'rate_limited' using errcode = '53400';
  end if;

  select * into v_near
  from public.places
  where status in ('published', 'pending')
    and st_dwithin(
      coalesce(geog, st_setsrid(st_makepoint(lng, lat), 4326)::geography),
      st_setsrid(st_makepoint(v_lng, v_lat), 4326)::geography,
      150
    )
    and (
      lower(name) = lower(v_name)
      or similarity(lower(name), lower(v_name)) > 0.72
    )
  order by st_distance(
    coalesce(geog, st_setsrid(st_makepoint(lng, lat), 4326)::geography),
    st_setsrid(st_makepoint(v_lng, v_lat), 4326)::geography
  )
  limit 1;

  if found then
    v_status := 'duplicate';
  end if;

  insert into public.place_suggestions (submitter_id, payload, status, review_note)
  values (
    v_uid,
    jsonb_build_object(
      'name', v_name,
      'category_slug', v_category.slug,
      'city_id', v_city.id,
      'district_id', v_district.id,
      'neighborhood_id', v_hood_id,
      'address', v_address,
      'description', v_description,
      'phone', v_phone,
      'lat', v_lat,
      'lng', v_lng,
      'photos', coalesce(p_payload -> 'photos', '[]'::jsonb),
      'duplicate_of', case when v_status = 'duplicate' then v_near.id else null end
    ),
    v_status,
    case when v_status = 'duplicate' then 'Yakında benzer isimli bir işletme bulundu; yönetici inceleyecek.' else null end
  )
  returning id into v_id;

  return jsonb_build_object(
    'id', v_id,
    'status', v_status,
    'duplicate_of', case when v_status = 'duplicate' then v_near.id else null end,
    'duplicate_name', case when v_status = 'duplicate' then v_near.name else null end
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.re_create_draft(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_uid uuid := public.tz_require_uid();
  v_city public.cities%rowtype;
  v_district public.districts%rowtype;
  v_category public.real_estate_categories%rowtype;
  v_slug text := nullif(btrim(coalesce(p_payload ->> 'category_slug', '')), '');
  v_title text := nullif(btrim(coalesce(p_payload ->> 'title', '')), '');
  v_description text := nullif(btrim(coalesce(p_payload ->> 'description', '')), '');
  v_price bigint := nullif(p_payload ->> 'price_cents', '')::bigint;
  v_currency text := upper(coalesce(nullif(p_payload ->> 'currency', ''), 'TRY'));
  v_owner_type text := coalesce(nullif(p_payload ->> 'owner_type', ''), 'owner');
  v_district_id bigint := nullif(p_payload ->> 'district_id', '')::bigint;
  v_hood_id bigint := nullif(p_payload ->> 'neighborhood_id', '')::bigint;
  v_lat double precision := nullif(p_payload ->> 'lat', '')::double precision;
  v_lng double precision := nullif(p_payload ->> 'lng', '')::double precision;
  v_listing public.real_estate_listings%rowtype;
  v_recent integer;
begin
  if v_title is null or char_length(v_title) < 5 or char_length(v_title) > 160 then
    raise exception 'invalid_title' using errcode = '22023';
  end if;
  if v_description is not null and char_length(v_description) > 8000 then
    raise exception 'description_too_long' using errcode = '22023';
  end if;
  if v_price is null or v_price < 0 then
    raise exception 'invalid_price' using errcode = '22023';
  end if;
  if v_currency not in ('TRY', 'USD', 'EUR', 'GBP') then
    raise exception 'invalid_currency' using errcode = '22023';
  end if;
  if v_owner_type not in ('owner', 'agent', 'business') then
    raise exception 'invalid_owner_type' using errcode = '22023';
  end if;
  if not public.tz_in_trabzon_bbox(v_lat, v_lng) then
    raise exception 'outside_service_area' using errcode = '22023';
  end if;

  select * into v_city
  from public.cities c
  where c.is_active
  order by
    case
      when lower(c.name) = lower((
        select p.city from public.profiles p where p.id = v_uid
      )) then 0
      when c.slug = 'trabzon' then 1
      else 2
    end,
    c.plate_code
  limit 1;
  if not found then
    raise exception 'service_area_unavailable' using errcode = 'P0002';
  end if;

  select * into v_category from public.real_estate_categories
  where slug = v_slug and is_active;
  if not found then
    raise exception 'invalid_category' using errcode = '22023';
  end if;

  select * into v_district from public.districts
  where id = v_district_id and city_id = v_city.id;
  if not found then
    raise exception 'invalid_district' using errcode = '22023';
  end if;

  if v_hood_id is not null and not exists (
    select 1 from public.neighborhoods where id = v_hood_id and district_id = v_district_id
  ) then
    raise exception 'invalid_neighborhood' using errcode = '22023';
  end if;

  select count(*) into v_recent
  from public.real_estate_listings
  where owner_id = v_uid and created_at > now() - interval '24 hours';
  if v_recent >= 20 then
    raise exception 'rate_limited' using errcode = '53400';
  end if;

  insert into public.real_estate_listings (
    owner_id, category_id, listing_kind, title, description,
    price_cents, currency, price_period, owner_type,
    city_id, district_id, neighborhood_id,
    address_text, address_private, hide_exact_location,
    lat, lng, gross_m2, net_m2, room_count, living_room_count,
    building_age, floor_no, total_floors, heating, furnished, balcony,
    parking, elevator, deposit_cents, dues_cents, attributes
  )
  values (
    v_uid, v_category.id, v_category.listing_kind, v_title, v_description,
    v_price, v_currency,
    case when v_category.listing_kind = 'rent' then coalesce(nullif(p_payload ->> 'price_period', ''), 'month')
         else coalesce(nullif(p_payload ->> 'price_period', ''), 'total') end,
    v_owner_type,
    v_city.id, v_district.id, v_hood_id,
    nullif(btrim(coalesce(p_payload ->> 'address_text', '')), ''),
    nullif(btrim(coalesce(p_payload ->> 'address_private', '')), ''),
    coalesce((p_payload ->> 'hide_exact_location')::boolean, true),
    v_lat, v_lng,
    nullif(p_payload ->> 'gross_m2', '')::integer,
    nullif(p_payload ->> 'net_m2', '')::integer,
    nullif(p_payload ->> 'room_count', '')::smallint,
    nullif(p_payload ->> 'living_room_count', '')::smallint,
    nullif(p_payload ->> 'building_age', '')::smallint,
    nullif(p_payload ->> 'floor_no', '')::smallint,
    nullif(p_payload ->> 'total_floors', '')::smallint,
    nullif(btrim(coalesce(p_payload ->> 'heating', '')), ''),
    nullif(p_payload ->> 'furnished', '')::boolean,
    nullif(p_payload ->> 'balcony', '')::boolean,
    nullif(p_payload ->> 'parking', '')::boolean,
    nullif(p_payload ->> 'elevator', '')::boolean,
    nullif(p_payload ->> 'deposit_cents', '')::bigint,
    nullif(p_payload ->> 'dues_cents', '')::bigint,
    coalesce(p_payload -> 'attributes', '{}'::jsonb)
  )
  returning * into v_listing;

  return jsonb_build_object(
    'id', v_listing.id,
    'status', v_listing.status,
    'verification_status', v_listing.verification_status,
    'message', 'İlan taslak olarak oluşturuldu. Yayın için EİDS doğrulaması gerekir.'
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.place_import_external(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_uid uuid := public.tz_require_uid();
  v_name text := nullif(btrim(coalesce(p_payload ->> 'name', '')), '');
  v_provider text := nullif(btrim(coalesce(p_payload ->> 'provider', '')), '');
  v_external_id text := nullif(btrim(coalesce(p_payload ->> 'external_id', '')), '');
  v_address text := nullif(btrim(coalesce(p_payload ->> 'address', '')), '');
  v_phone text := nullif(btrim(coalesce(p_payload ->> 'phone', '')), '');
  v_website text := nullif(btrim(coalesce(p_payload ->> 'website', '')), '');
  v_category_slug text := nullif(btrim(coalesce(p_payload ->> 'category_slug', '')), '');
  v_rating numeric := nullif(p_payload ->> 'rating', '')::numeric;
  v_rating_count integer := coalesce(nullif(p_payload ->> 'rating_count', '')::integer, 0);
  v_lat double precision := nullif(p_payload ->> 'lat', '')::double precision;
  v_lng double precision := nullif(p_payload ->> 'lng', '')::double precision;
  v_point geography;
  v_city public.cities%rowtype;
  v_category public.place_categories%rowtype;
  v_district public.districts%rowtype;
  v_hood_id bigint;
  v_place public.places%rowtype;
  v_created integer;
begin
  if v_name is null or char_length(v_name) < 2 or char_length(v_name) > 140 then
    raise exception 'invalid_name' using errcode = '22023';
  end if;
  if v_lat is null or v_lng is null then
    raise exception 'invalid_location' using errcode = '22023';
  end if;
  if not public.tz_in_trabzon_bbox(v_lat, v_lng) then
    raise exception 'outside_service_area' using errcode = '22023';
  end if;

  -- Sağlayıcı adları: arayüz `osm` gönderir, veritabanı `openstreetmap` tutar.
  if v_provider = 'osm' then
    v_provider := 'openstreetmap';
  end if;
  if v_provider is not null and v_provider not in ('google', 'apple', 'openstreetmap', 'mapbox') then
    raise exception 'invalid_provider' using errcode = '22023';
  end if;

  if v_address is not null then
    v_address := left(v_address, 400);
  end if;
  if v_phone is not null and (char_length(v_phone) < 7 or char_length(v_phone) > 30) then
    v_phone := null;
  end if;
  if v_website is not null and v_website !~ '^https?://[^\s]+$' then
    v_website := null;
  end if;
  if v_rating is not null then
    v_rating := least(greatest(v_rating, 0), 5);
  end if;
  v_rating_count := greatest(coalesce(v_rating_count, 0), 0);

  v_point := st_setsrid(st_makepoint(v_lng, v_lat), 4326)::geography;

  -- 1) Dış kimlikle daha önce aktarılmış mı?
  if v_provider is not null and v_external_id is not null then
    select * into v_place
    from public.places
    where external_provider = v_provider
      and external_id = v_external_id
    limit 1;
    if found then
      return jsonb_build_object(
        'place_id', v_place.id,
        'created', false,
        'name', v_place.name,
        'category', null,
        'address', v_place.address,
        'lat', v_place.lat,
        'lng', v_place.lng
      );
    end if;
  end if;

  -- 2) Aynı işletme 150 m içinde farklı bir kaynakla kayıtlı mı?
  select * into v_place
  from public.places p
  where p.status in ('published', 'pending', 'duplicate')
    and p.geog is not null
    and st_dwithin(p.geog, v_point, 150)
    and (
      public.pharmacy_fold(p.name) = public.pharmacy_fold(v_name)
      or similarity(public.pharmacy_fold(p.name), public.pharmacy_fold(v_name)) > 0.6
    )
  order by st_distance(p.geog, v_point)
  limit 1;

  if found then
    -- Haritada ikinci bir işaretçi oluşmasın diye dış kimlik boşsa tamamlanır.
    update public.places
    set external_provider = coalesce(external_provider, v_provider),
        external_id = coalesce(external_id, v_external_id)
    where id = v_place.id;

    return jsonb_build_object(
      'place_id', v_place.id,
      'created', false,
      'name', v_place.name,
      'category', null,
      'address', v_place.address,
      'lat', v_place.lat,
      'lng', v_place.lng
    );
  end if;

  -- 3) Kötüye kullanım sınırı: kullanıcı günde en fazla 60 harita kaydı ekler.
  select count(*) into v_created
  from public.places
  where created_by = v_uid
    and external_provider is not null
    and created_at > now() - interval '24 hours';

  if v_created >= 60 then
    raise exception 'rate_limited' using errcode = '53400';
  end if;

  select * into v_city
  from public.cities c
  where c.is_active
  order by
    case
      when lower(c.name) = lower((
        select p.city from public.profiles p where p.id = v_uid
      )) then 0
      when c.slug = 'trabzon' then 1
      else 2
    end,
    c.plate_code
  limit 1;
  if not found then
    raise exception 'service_area_unavailable' using errcode = 'P0002';
  end if;

  -- İlçe en yakın merkezden çözülür; mahalle 6 km içindeyse bağlanır.
  select * into v_district
  from public.districts d
  where d.city_id = v_city.id
  order by st_distance(
    st_setsrid(st_makepoint(d.center_lng, d.center_lat), 4326)::geography,
    v_point
  )
  limit 1;

  if not found then
    raise exception 'invalid_district' using errcode = '22023';
  end if;

  select n.id into v_hood_id
  from public.neighborhoods n
  where n.district_id = v_district.id
    and n.center_lat is not null
    and n.center_lng is not null
    and st_dwithin(
      st_setsrid(st_makepoint(n.center_lng, n.center_lat), 4326)::geography,
      v_point,
      6000
    )
  order by st_distance(
    st_setsrid(st_makepoint(n.center_lng, n.center_lat), 4326)::geography,
    v_point
  )
  limit 1;

  if v_category_slug is not null then
    select * into v_category
    from public.place_categories
    where slug = v_category_slug and is_active;
    if not found then
      v_category := null;
    end if;
  end if;

  insert into public.places (
    created_by,
    name,
    category_id,
    city_id,
    district_id,
    neighborhood_id,
    address,
    address_public,
    lat,
    lng,
    phone,
    website,
    status,
    verification_status,
    is_verified,
    data_source,
    external_provider,
    external_id,
    rating_avg,
    rating_count
  )
  values (
    v_uid,
    v_name,
    v_category.id,
    v_city.id,
    v_district.id,
    v_hood_id,
    v_address,
    true,
    v_lat,
    v_lng,
    v_phone,
    v_website,
    'published',
    'unverified',
    false,
    'external_reference',
    v_provider,
    v_external_id,
    v_rating,
    v_rating_count
  )
  returning * into v_place;

  return jsonb_build_object(
    'place_id', v_place.id,
    'created', true,
    'name', v_place.name,
    'category', v_category.name,
    'address', v_place.address,
    'lat', v_place.lat,
    'lng', v_place.lng
  );
end;
$function$;

commit;
