-- 0269: Ben Buradayım — yakın mekân keşfi + mekândaki kişiler
--
-- 1) place_nearby: check-in ekranının "yakınımdaki işletmeler" listesi.
--    Yarıçap + kategori filtresi, mesafe sıralı; her satıra "şu an burada"
--    sayacı eklenir (görüntüleyenin görebildiği aktiviteler — yerleşik
--    görünürlük/engelleme kurallarıyla).
-- 2) place_active_people: mekân sayfasındaki "şu an burada" bölümü; kimliği
--    açık aktif check-in listesi. Sayı değil kişi döner — bu yüzden
--    kurallar activity_list ile birebir aynıdır.
-- 3) places_map: pin'lerde check-in yoğunluğu — her marker'a active_now.

begin;

-- ---------------------------------------------------------------------------
-- place_nearby: çevredeki yayınlanmış işletmeler, mesafe sıralı
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- place_active_people: mekândaki görünür aktif check-in'ler (kişi listesi)
-- ---------------------------------------------------------------------------
create or replace function public.place_active_people(p_place_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me    uuid := public.tz_require_uid();
  v_place public.places%rowtype;
begin
  select * into v_place
    from public.places
   where id = p_place_id and status = 'published';
  if not found then
    raise exception 'place_not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'place_id', v_place.id,
    'active_now', (
      select count(*)::int
        from public.activities a
        join public.posts p on p.id = a.post_id
        join public.profiles pr on pr.id = a.user_id
       where a.place_id = v_place.id
         and a.ended_at is null
         and a.expires_at > now()
         and p.moderation_status = 'visible'
         and pr.account_status = 'active'
         and not public.is_blocked(v_me, a.user_id)
         and (
           p.visibility = 'public'
           or p.author_id = v_me
           or public.is_following(p.author_id)
         )
    ),
    'people', coalesce((
      select jsonb_agg(jsonb_build_object(
        'post_id', a.post_id,
        'user_id', a.user_id,
        'username', pr.username,
        'first_name', pr.first_name,
        'last_name', pr.last_name,
        'avatar_path', pr.avatar_path,
        'items', a.items,
        'expires_at', a.expires_at,
        'created_at', a.created_at,
        'mine', a.user_id = v_me,
        'join_status', (
          select jr.status
            from public.activity_join_requests jr
           where jr.activity_post_id = a.post_id
             and jr.requester_id = v_me
           limit 1
        )
      ) order by a.created_at desc)
      from public.activities a
      join public.posts p on p.id = a.post_id
      join public.profiles pr on pr.id = a.user_id
      where a.place_id = v_place.id
        and a.ended_at is null
        and a.expires_at > now()
        and p.moderation_status = 'visible'
        and pr.account_status = 'active'
        and not public.is_blocked(v_me, a.user_id)
        and (
          p.visibility = 'public'
          or p.author_id = v_me
          or public.is_following(p.author_id)
        )
      limit 50
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.place_active_people(uuid) from public, anon;
grant execute on function public.place_active_people(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- places_map: marker json'a active_now rozeti (pin yoğunluğu)
-- ---------------------------------------------------------------------------
create or replace function public.places_map(
  p_west  double precision,
  p_east  double precision,
  p_south double precision,
  p_north double precision,
  p_categories text[] default null,
  p_query text default null,
  p_limit integer default 250
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_west double precision := greatest(least(coalesce(p_west, 38.90), 40.70), 38.90);
  v_east double precision := greatest(least(coalesce(p_east, 40.70), 40.70), 38.90);
  v_south double precision := greatest(least(coalesce(p_south, 40.55), 41.25), 40.55);
  v_north double precision := greatest(least(coalesce(p_north, 41.25), 41.25), 40.55);
  v_limit integer := least(greatest(coalesce(p_limit, 250), 1), 400);
  v_query text := nullif(btrim(coalesce(p_query, '')), '');
  v_categories text[] := coalesce(p_categories, '{}'::text[]);
  v_items jsonb;
  v_total bigint;
begin
  if v_west >= v_east or v_south >= v_north then
    return jsonb_build_object('items', '[]'::jsonb, 'total', 0, 'truncated', false);
  end if;

  select coalesce(jsonb_agg(item order by item ->> 'name'), '[]'::jsonb), count(*)
  into v_items, v_total
  from (
    select public.tz_place_marker_json(p, c, d.name, n.name)
        || jsonb_build_object('active_now', (
          select count(*)::int
            from public.activities a
            join public.posts ap on ap.id = a.post_id
            join public.profiles apr on apr.id = a.user_id
           where a.place_id = p.id
             and a.ended_at is null
             and a.expires_at > now()
             and ap.moderation_status = 'visible'
             and apr.account_status = 'active'
             and not public.is_blocked(v_uid, a.user_id)
             and (
               ap.visibility = 'public'
               or ap.author_id = v_uid
               or public.is_following(ap.author_id)
             )
        )) as item
    from public.places p
    left join public.place_categories c on c.id = p.category_id
    left join public.districts d on d.id = p.district_id
    left join public.neighborhoods n on n.id = p.neighborhood_id
    where p.status = 'published'
      and p.geog && st_setsrid(st_makeenvelope(v_west, v_south, v_east, v_north, 4326), 4326)::geography
      and st_intersects(
        p.geog,
        st_setsrid(st_makeenvelope(v_west, v_south, v_east, v_north, 4326), 4326)::geography
      )
      and (
        cardinality(v_categories) = 0
        or c.slug = any(v_categories)
        or c.parent_id in (select id from public.place_categories where slug = any(v_categories))
      )
      and (
        v_query is null
        or p.name ilike '%' || v_query || '%'
        or coalesce(p.description, '') ilike '%' || v_query || '%'
        or coalesce(p.address, '') ilike '%' || v_query || '%'
      )
    order by p.rating_avg desc nulls last, p.review_count desc
    limit v_limit
  ) t;

  return jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'truncated', v_total >= v_limit,
    'bbox', jsonb_build_object('west', v_west, 'east', v_east, 'south', v_south, 'north', v_north)
  );
end;
$$;

revoke all on function public.places_map(double precision, double precision, double precision, double precision, text[], text, integer) from public, anon;
grant execute on function public.places_map(double precision, double precision, double precision, double precision, text[], text, integer) to authenticated, service_role;

commit;
