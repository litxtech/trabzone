-- 0450 — Öneri fotoğraf kaybı düzeltmesi
--
-- place_suggest_submit payload'a 'photos' anahtarını yazıyor ama istemci
-- medyayı 'media' ( {kind, storage_path}[] ) olarak gönderiyor — fotoğraflar
-- hiç saklanmıyordu. 0354'teki son sürüm korunarak yalnızca bu okuma
-- düzeltilir (photos → media fallback).

begin;

create or replace function public.place_suggest_submit(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $function$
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
  v_photos jsonb;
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

  -- İstemci medyayı 'media' ( {kind, storage_path}[] ) gönderir; eski
  -- 'photos' anahtarı da okunur. Yalnızca görsel kayıtları saklanır.
  select coalesce(jsonb_agg(value), '[]'::jsonb)
    into v_photos
    from jsonb_array_elements(
      coalesce(p_payload -> 'media', p_payload -> 'photos', '[]'::jsonb)
    ) value
   where (value ->> 'kind' is null or value ->> 'kind' = 'image')
     and nullif(btrim(coalesce(value ->> 'storage_path', '')), '') is not null;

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
      'photos', v_photos,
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

revoke all on function public.place_suggest_submit(jsonb) from public, anon;
grant execute on function public.place_suggest_submit(jsonb) to authenticated, service_role;

commit;
