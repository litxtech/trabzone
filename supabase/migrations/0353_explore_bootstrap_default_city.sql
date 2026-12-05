-- 0353: explore_bootstrap varsayılan şehri.
--
-- Eski davranış `order by plate_code limit 1` ile ilk aktif şehri seçiyordu;
-- altı şehir aktif olunca Artvin (08) kazanıyor ve ilçe/mahalle listesi
-- Şavşat gibi Artvin ilçeleriyle açılıyordu. Yeni sıralama:
--   1) kullanıcının profil şehri (profiles.city ile ad eşleşmesi),
--   2) Trabzon (uygulamanın merkez şehri),
--   3) plaka koduna göre ilk aktif şehir.

begin;

create or replace function public.explore_bootstrap()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_city public.cities%rowtype;
  v_region public.service_regions%rowtype;
begin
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

  select * into v_region from public.service_regions where city_id = v_city.id;

  return jsonb_build_object(
    'city', jsonb_build_object(
      'id', v_city.id,
      'plate_code', v_city.plate_code,
      'name', v_city.name,
      'slug', v_city.slug,
      'center_lat', v_city.center_lat,
      'center_lng', v_city.center_lng
    ),
    'service_region', case when v_region.id is null then null else jsonb_build_object(
      'name', v_region.name,
      'is_active', v_region.is_active,
      'min_lat', v_region.min_lat,
      'max_lat', v_region.max_lat,
      'min_lng', v_region.min_lng,
      'max_lng', v_region.max_lng,
      'boundary_available', v_region.boundary is not null
    ) end,
    'districts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id,
        'name', d.name,
        'slug', d.slug,
        'lat', d.center_lat,
        'lng', d.center_lng,
        'neighborhoods', coalesce((
          select jsonb_agg(jsonb_build_object('id', n.id, 'name', n.name, 'slug', n.slug)
                           order by n.name)
          from public.neighborhoods n where n.district_id = d.id
        ), '[]'::jsonb)
      ) order by d.name)
      from public.districts d where d.city_id = v_city.id
    ), '[]'::jsonb),
    'place_categories', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'slug', c.slug,
        'name', c.name,
        'icon', c.icon,
        'tone', c.tone,
        'sort_order', c.sort_order,
        'children', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', ch.id, 'slug', ch.slug, 'name', ch.name,
            'icon', ch.icon, 'tone', ch.tone, 'sort_order', ch.sort_order
          ) order by ch.sort_order)
          from public.place_categories ch where ch.parent_id = c.id and ch.is_active
        ), '[]'::jsonb)
      ) order by c.sort_order)
      from public.place_categories c
      where c.parent_id is null and c.is_active
    ), '[]'::jsonb),
    'real_estate_categories', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'slug', c.slug,
        'name', c.name,
        'icon', c.icon,
        'listing_kind', c.listing_kind,
        'sort_order', c.sort_order,
        'children', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', ch.id, 'slug', ch.slug, 'name', ch.name,
            'icon', ch.icon, 'listing_kind', ch.listing_kind, 'sort_order', ch.sort_order
          ) order by ch.sort_order)
          from public.real_estate_categories ch where ch.parent_id = c.id and ch.is_active
        ), '[]'::jsonb)
      ) order by c.sort_order)
      from public.real_estate_categories c
      where c.parent_id is null and c.is_active
    ), '[]'::jsonb),
    'eids_enabled', public.tz_app_flag('real_estate.eids_enabled')
  );
end;
$$;

revoke all on function public.explore_bootstrap() from public, anon;
grant execute on function public.explore_bootstrap() to authenticated, service_role;

commit;
