-- 0271_place_nearby_cover_checkins.sql
--
-- place_nearby çıktısına iki alan eklenir:
--   cover_path      -> mekân kartında küçük kapak görseli
--   checkins_total  -> mekândaki toplam check-in sayısı (aktif+geçmiş)
-- Mevcut parametre/sonuç sözleşmesi korunur (jsonb).

begin;

create or replace function public.place_nearby(
  p_lat        double precision,
  p_lng        double precision,
  p_radius_m   integer default 1000,
  p_categories text[] default null,
  p_limit      integer default 30
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_me      uuid := public.tz_require_uid();
  v_radius  integer := least(greatest(coalesce(p_radius_m, 1000), 100), 20000);
  v_limit   integer := least(greatest(coalesce(p_limit, 30), 1), 60);
  v_cats    text[] := coalesce(p_categories, '{}'::text[]);
  v_center  geography;
begin
  if p_lat is null or p_lng is null
     or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'invalid_location' using errcode = '22023';
  end if;

  v_center := st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography;

  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(item order by item -> 'distance_m')
      from (
        select jsonb_build_object(
          'id', p.id,
          'name', p.name,
          'category_slug', c.slug,
          'category_name', c.name,
          'icon', c.icon,
          'tone', c.tone,
          'district', d.name,
          'address', case when p.address_public then p.address else null end,
          'lat', p.lat,
          'lng', p.lng,
          'distance_m', round(st_distance(p.geog, v_center))::int,
          'is_verified', p.is_verified,
          'rating', p.rating_avg,
          'review_count', p.review_count,
          'cover_path', p.cover_path,
          'checkins_total', (
            select count(*)::int
              from public.activities a
              join public.posts ap on ap.id = a.post_id
             where a.place_id = p.id
               and ap.moderation_status = 'visible'
          ),
          'active_now', (
            select count(*)::int
              from public.activities a
              join public.posts ap on ap.id = a.post_id
              join public.profiles apr on apr.id = a.user_id
             where a.place_id = p.id
               and a.ended_at is null
               and a.expires_at > now()
               and ap.moderation_status = 'visible'
               and apr.account_status = 'active'
               and not public.is_blocked(v_me, a.user_id)
               and (
                 ap.visibility = 'public'
                 or ap.author_id = v_me
                 or public.is_following(ap.author_id)
               )
          )
        ) as item
        from public.places p
        left join public.place_categories c on c.id = p.category_id
        left join public.districts d on d.id = p.district_id
        where p.status = 'published'
          and st_dwithin(p.geog, v_center, v_radius)
          and (
            cardinality(v_cats) = 0
            or c.slug = any(v_cats)
            or c.parent_id in (select id from public.place_categories where slug = any(v_cats))
          )
        order by st_distance(p.geog, v_center)
        limit v_limit
      ) t
    ), '[]'::jsonb),
    'radius_m', v_radius
  );
end;
$$;

revoke all on function public.place_nearby(double precision, double precision, integer, text[], integer) from public, anon;
grant execute on function public.place_nearby(double precision, double precision, integer, text[], integer) to authenticated;

commit;
