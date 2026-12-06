-- ---------------------------------------------------------------------------
-- 0411 — place_nearby: kategori çeşitliliği + sağlık kayıtları sonda
--
-- Yakındaki mekânlar salt mesafe sıralı dönüyordu; eczane/sağlık kayıtları
-- yoğun bölgelerde limiti doldurup kafe/restoran/işletmeleri hiç
-- döndürmüyordu. Yeni sıralama:
--   1) sosyal kategoriler (kafe, restoran, mağaza, park…) önce,
--   2) her kategoriden round-robin (aynı kategori üst üste gelmez),
--   3) sağlık/eczane grubu listenin sonunda, yine kendi içinde mesafe sıralı.
-- Kullanıcı 'Sağlık' çipini seçtiğinde tüm sonuçlar zaten bu gruptan olduğu
-- için davranış fiilen mesafe sıralamasına döner — kayıtlar gizlenmez.
--
-- place_search: ad eşleşmesine ek olarak kategori adı/slug eşleşmesi de
-- aranır; "kafe" yazınca tüm kafeler bulunur.
-- ---------------------------------------------------------------------------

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
  v_low_slugs text[] := array['saglik', 'eczane'];
  v_center  geography;
begin
  if p_lat is null or p_lng is null
     or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'invalid_location' using errcode = '22023';
  end if;

  v_center := st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography;

  return jsonb_build_object(
    'items', coalesce((
      with cand as (
        select p.id, p.name, c.slug as cat_slug, c.name as cat_name,
               c.icon as cat_icon, c.tone as cat_tone, d.name as district_name,
               p.address_public, p.address, p.lat, p.lng,
               p.is_verified, p.rating_avg, p.review_count, p.cover_path,
               st_distance(p.geog, v_center) as dist,
               case
                 when c.slug = any(v_low_slugs)
                   or c.parent_id in (
                     select id from public.place_categories where slug = any(v_low_slugs)
                   )
                 then 1 else 0
               end as low_tier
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
      ),
      ranked as (
        select *,
          row_number() over (
            partition by coalesce(cat_slug, 'diger')
            order by dist
          ) as cat_rank
        from cand
      ),
      ordered as (
        select *,
          row_number() over (order by low_tier, cat_rank, dist) as ord
        from ranked
        order by low_tier, cat_rank, dist
        limit v_limit
      )
      select jsonb_agg(item order by item -> 'ord')
      from (
        select jsonb_build_object(
          'ord', o.ord,
          'id', o.id,
          'name', o.name,
          'category_slug', o.cat_slug,
          'category_name', o.cat_name,
          'icon', o.cat_icon,
          'tone', o.cat_tone,
          'district', o.district_name,
          'address', case when o.address_public then o.address else null end,
          'lat', o.lat,
          'lng', o.lng,
          'distance_m', round(o.dist)::int,
          'is_verified', o.is_verified,
          'rating', o.rating_avg,
          'review_count', o.review_count,
          'cover_path', o.cover_path,
          'checkins_total', (
            select count(*)::int
              from public.activities a
              join public.posts ap on ap.id = a.post_id
             where a.place_id = o.id
               and ap.moderation_status = 'visible'
          ),
          'active_now', (
            select count(*)::int
              from public.activities a
              join public.posts ap on ap.id = a.post_id
              join public.profiles apr on apr.id = a.user_id
             where a.place_id = o.id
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
        from ordered o
      ) t
    ), '[]'::jsonb),
    'radius_m', v_radius
  );
end;
$$;

revoke all on function public.place_nearby(double precision, double precision, integer, text[], integer) from public, anon;
grant execute on function public.place_nearby(double precision, double precision, integer, text[], integer) to authenticated;

-- ---------------------------------------------------------------------------
-- place_search: mekân adına ek olarak kategori adı/slug da eşleşsin;
-- "kafe" araması bölgedeki tüm kafeleri döndürür.
-- ---------------------------------------------------------------------------
create or replace function public.place_search(p_query text, p_limit integer default 8)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_q     text := nullif(btrim(coalesce(p_query, '')), '');
  v_limit integer := least(greatest(coalesce(p_limit, 8), 1), 20);
begin
  if v_q is null or char_length(v_q) < 2 then
    return jsonb_build_object('items', '[]'::jsonb);
  end if;

  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id,
        'name', s.name,
        'district', s.district_name,
        'is_verified', s.is_verified
      ) order by s.rn)
      from (
        select p.id, p.name, d.name as district_name, p.is_verified,
               row_number() over (
                 order by
                   (p.name ilike '%' || v_q || '%') desc,
                   p.is_verified desc, p.review_count desc, p.name
               ) as rn
          from public.places p
          left join public.place_categories c on c.id = p.category_id
          left join public.districts d on d.id = p.district_id
         where p.status = 'published'
           and (
             p.name ilike '%' || v_q || '%'
             or c.name ilike '%' || v_q || '%'
             or c.slug ilike '%' || v_q || '%'
           )
         order by
           (p.name ilike '%' || v_q || '%') desc,
           p.is_verified desc, p.review_count desc, p.name
         limit v_limit
      ) s
    ), '[]'::jsonb)
  );
end
$$;

revoke all on function public.place_search(text, integer) from public, anon;
grant execute on function public.place_search(text, integer) to authenticated;

commit;
