-- 0364: Reels sosyal haritada + bağlantı isteği bildirimleri
--
-- 1) reels tablosuna harita pin kolonları (posts/stories ile aynı model).
-- 2) map_pin_set artık 'reel' de kabul eder.
-- 3) map_social_explore / map_social_area / map_social_heat reels'i kapsar.
-- 4) friend_requests insert/accept → bildirim (kind 'follow',
--    entity_type 'friend_request' / 'profile'). İstek çözülünce bekleyen
--    bildirim silinir ki bildirim ekranındaki butonlar bayat kalmasın.

-- ---------------------------------------------------------------------
-- 1. Reels pin kolonları
-- ---------------------------------------------------------------------
alter table public.reels
  add column if not exists map_lat double precision,
  add column if not exists map_lng double precision,
  add column if not exists map_label text;

alter table public.reels
  drop constraint if exists reels_map_lat_check,
  add constraint reels_map_lat_check check (map_lat is null or (map_lat between -90 and 90)),
  drop constraint if exists reels_map_lng_check,
  add constraint reels_map_lng_check check (map_lng is null or (map_lng between -180 and 180));

create index if not exists reels_map_idx
  on public.reels (map_lat, map_lng) where map_lat is not null;

-- ---------------------------------------------------------------------
-- 2. map_pin_set — 'reel' desteği
-- ---------------------------------------------------------------------
create or replace function public.map_pin_set(
  p_kind text,
  p_content_id uuid,
  p_lat double precision default null,
  p_lng double precision default null,
  p_label text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_label text := nullif(trim(coalesce(p_label, '')), '');
begin
  if p_kind not in ('post', 'story', 'reel') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;

  if p_lat is not null and not (p_lat between -90 and 90
     and p_lng is not null and p_lng between -180 and 180) then
    raise exception 'invalid_coords' using errcode = '22023';
  end if;

  -- Çocuk hesaplar hiçbir koordinat paylaşamaz
  if p_lat is not null and public.safety_is_child_protected(v_uid) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if p_kind = 'post' then
    update public.posts
       set map_lat = p_lat, map_lng = p_lng,
           map_label = case when p_lat is null then null else v_label end
     where id = p_content_id and author_id = v_uid;
  elsif p_kind = 'reel' then
    update public.reels
       set map_lat = p_lat, map_lng = p_lng,
           map_label = case when p_lat is null then null else v_label end
     where id = p_content_id and author_id = v_uid;
  else
    update public.stories
       set map_lat = p_lat, map_lng = p_lng,
           map_label = case when p_lat is null then null else v_label end
     where id = p_content_id and author_id = v_uid;
  end if;

  if not found then
    raise exception 'content_not_found' using errcode = '22023';
  end if;

  return jsonb_build_object('ok', true, 'pinned', p_lat is not null);
end;
$$;

revoke all on function public.map_pin_set(text, uuid, double precision, double precision, text) from public, anon;
grant execute on function public.map_pin_set(text, uuid, double precision, double precision, text) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Sosyal harita — reels dalı eklenmiş keşif sorgusu
-- ---------------------------------------------------------------------
create or replace function public.map_social_explore(
  p_lat double precision,
  p_lng double precision,
  p_radius_km double precision default 30,
  p_layers text[] default array['posts', 'stories'],
  p_filter text default 'all',
  p_limit integer default 150
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_radius double precision := least(greatest(coalesce(p_radius_km, 30), 0.2), 200);
  v_limit integer := least(greatest(coalesce(p_limit, 150), 10), 400);
  v_filter text := coalesce(nullif(trim(p_filter), ''), 'all');
  v_posts jsonb := '[]'::jsonb;
  v_stories jsonb := '[]'::jsonb;
  v_reels jsonb := '[]'::jsonb;
begin
  -- Gönderiler: can_view_post tüm görünürlük kurallarını kapsar
  -- (public / takipçi / kendi / engel / moderasyon / aktif hesap).
  if 'posts' = any(p_layers) and v_filter in ('all', 'posts', 'photos', 'videos', 'latest', 'nearby') then
    select coalesce(jsonb_agg(item order by item -> 'meta' ->> 'created_at' desc), '[]'::jsonb)
      into v_posts
      from (
        select jsonb_build_object(
                 'kind', 'post',
                 'id', p.id,
                 'lat', c.lat,
                 'lng', c.lng,
                 'title', coalesce(
                   nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''),
                   pr.username::text),
                 'avatar_path', pr.avatar_path,
                 'label', coalesce(p.map_label, left(p.body, 60)),
                 'meta', jsonb_build_object(
                   'post_id', p.id,
                   'author_id', p.author_id,
                   'author_username', pr.username::text,
                   'author_name', nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''),
                   'author_avatar', pr.avatar_path,
                   'verified', pr.is_verified,
                   'body', left(p.body, 140),
                   'created_at', p.created_at,
                   'precise', c.precise,
                   'like_count', p.like_count,
                   'comment_count', p.comment_count,
                   'media', coalesce((
                     select jsonb_agg(jsonb_build_object(
                       'path', m.storage_path, 'type', m.media_type
                     ) order by m.sort_order)
                     from public.post_media m where m.post_id = p.id
                   ), '[]'::jsonb)
                 )
               ) as item
          from public.posts p
          join public.profiles pr on pr.id = p.author_id
          cross join lateral (
            select coalesce(p.map_lat, pin2.lat, tag2.lat) as lat,
                   coalesce(p.map_lng, pin2.lng, tag2.lng) as lng,
                   (p.map_lat is not null or pin2.lat is not null) as precise
              from (select 1) _
              left join lateral (
                select pl.lat, pl.lng
                  from public.place_content_links l
                  join public.places pl on pl.id = l.place_id
                 where l.post_id = p.id
                 limit 1
              ) pin2 on true
              left join lateral (
                select * from public.tz_geo_tag_coords('post', p.id)
              ) tag2 on true
          ) c
         where p.moderation_status = 'visible'
           and pr.account_status = 'active'
           and public.can_view_post(p.id)
           and c.lat is not null
           and (v_filter in ('all', 'posts', 'latest', 'nearby')
                or (v_filter = 'photos' and exists (
                      select 1 from public.post_media m
                      where m.post_id = p.id and m.media_type = 'image'))
                or (v_filter = 'videos' and exists (
                      select 1 from public.post_media m
                      where m.post_id = p.id and m.media_type = 'video')))
           and 6371 * acos(least(1, greatest(-1,
                 sin(radians(p_lat)) * sin(radians(c.lat))
                 + cos(radians(p_lat)) * cos(radians(c.lat))
                   * cos(radians(c.lng) - radians(p_lng))))) <= v_radius
         order by p.created_at desc
         limit v_limit
      ) posts;
  end if;

  -- Reels: mekân/bölge etiketi veya pin taşıyanlar. Video kartı gibi
  -- görünür; dokununca /reel/:id açılır.
  if 'reels' = any(p_layers) and v_filter in ('all', 'posts', 'videos', 'latest', 'nearby', 'reels') then
    select coalesce(jsonb_agg(item order by item -> 'meta' ->> 'created_at' desc), '[]'::jsonb)
      into v_reels
      from (
        select jsonb_build_object(
                 'kind', 'reel',
                 'id', r.id,
                 'lat', c.lat,
                 'lng', c.lng,
                 'title', coalesce(
                   nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''),
                   pr.username::text),
                 'avatar_path', pr.avatar_path,
                 'label', coalesce(r.map_label, left(r.caption, 60)),
                 'meta', jsonb_build_object(
                   'reel_id', r.id,
                   'author_id', r.author_id,
                   'author_username', pr.username::text,
                   'author_name', nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''),
                   'author_avatar', pr.avatar_path,
                   'verified', pr.is_verified,
                   'body', left(r.caption, 140),
                   'created_at', r.created_at,
                   'precise', c.precise,
                   'like_count', r.like_count,
                   'comment_count', r.comment_count,
                   'bucket', 'reels',
                   'media', case
                     when r.cover_path is not null
                       then jsonb_build_array(jsonb_build_object(
                         'path', r.cover_path, 'type', 'video'))
                     else '[]'::jsonb
                   end
                 )
               ) as item
          from public.reels r
          join public.profiles pr on pr.id = r.author_id
          cross join lateral (
            select coalesce(r.map_lat, pin2.lat, tag2.lat) as lat,
                   coalesce(r.map_lng, pin2.lng, tag2.lng) as lng,
                   (r.map_lat is not null or pin2.lat is not null) as precise
              from (select 1) _
              left join lateral (
                select pl.lat, pl.lng
                  from public.place_content_links l
                  join public.places pl on pl.id = l.place_id
                 where l.reel_id = r.id
                 limit 1
              ) pin2 on true
              left join lateral (
                select * from public.tz_geo_tag_coords('reel', r.id)
              ) tag2 on true
          ) c
         where r.moderation_status = 'visible'
           and r.status = 'ready'
           and pr.account_status = 'active'
           and public.can_view_profile_content(r.author_id)
           and not public.is_blocked(v_uid, r.author_id)
           and not public.safety_is_child_protected(r.author_id)
           and c.lat is not null
           and 6371 * acos(least(1, greatest(-1,
                 sin(radians(p_lat)) * sin(radians(c.lat))
                 + cos(radians(p_lat)) * cos(radians(c.lat))
                   * cos(radians(c.lng) - radians(p_lng))))) <= v_radius
         order by r.created_at desc
         limit v_limit
      ) reels;
  end if;

  -- Hikâyeler: yazar başına tek işaret; Şipşak hariç.
  if 'stories' = any(p_layers) and v_filter in ('all', 'stories', 'photos', 'videos', 'latest', 'nearby') then
    select coalesce(jsonb_agg(item order by item -> 'meta' ->> 'created_at' desc), '[]'::jsonb)
      into v_stories
      from (
        select distinct on (s.author_id)
               jsonb_build_object(
                 'kind', 'story',
                 'id', s.author_id,
                 'lat', c.lat,
                 'lng', c.lng,
                 'title', coalesce(
                   nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''),
                   pr.username::text),
                 'avatar_path', pr.avatar_path,
                 'meta', jsonb_build_object(
                   'author_id', s.author_id,
                   'author_username', pr.username::text,
                   'author_avatar', pr.avatar_path,
                   'verified', pr.is_verified,
                   'created_at', s.created_at,
                   'precise', c.precise,
                   'unseen', exists (
                     select 1 from public.stories s2
                     where s2.author_id = s.author_id
                       and s2.kind = 'story'
                       and s2.expires_at > now()
                       and s2.moderation_status = 'visible'
                       and not exists (
                         select 1 from public.story_views v
                         where v.story_id = s2.id and v.viewer_id = v_uid)
                   ),
                   'story_count', (
                     select count(*) from public.stories s3
                     where s3.author_id = s.author_id
                       and s3.kind = 'story'
                       and s3.expires_at > now()
                       and s3.moderation_status = 'visible'
                   )
                 )
               ) as item
          from public.stories s
          join public.profiles pr on pr.id = s.author_id
          cross join lateral (
            select coalesce(s.map_lat, tag.lat) as lat,
                   coalesce(s.map_lng, tag.lng) as lng,
                   (s.map_lat is not null) as precise
              from (select 1) _
              left join lateral (
                select * from public.tz_geo_tag_coords('story', s.id)
              ) tag on true
          ) c
         where s.kind = 'story'  -- Şipşak hariç
           and s.expires_at > now()
           and s.moderation_status = 'visible'
           and pr.account_status = 'active'
           and s.author_id <> v_uid
           and public.can_view_profile_content(s.author_id)
           and not public.is_blocked(v_uid, s.author_id)
           and c.lat is not null
           and (v_filter in ('all', 'stories', 'latest', 'nearby')
                or (v_filter = 'photos' and s.media_type = 'image')
                or (v_filter = 'videos' and s.media_type = 'video'))
           and 6371 * acos(least(1, greatest(-1,
                 sin(radians(p_lat)) * sin(radians(c.lat))
                 + cos(radians(p_lat)) * cos(radians(c.lat))
                   * cos(radians(c.lng) - radians(p_lng))))) <= v_radius
         order by s.author_id, s.created_at desc
         limit v_limit
      ) stories;
  end if;

  return jsonb_build_object('points', v_posts || v_reels || v_stories);
end;
$$;

revoke all on function public.map_social_explore(double precision, double precision, double precision, text[], text, integer) from public, anon;
grant execute on function public.map_social_explore(double precision, double precision, double precision, text[], text, integer) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Bölge listesi — reels dahil
-- ---------------------------------------------------------------------
create or replace function public.map_social_area(
  p_lat double precision,
  p_lng double precision,
  p_radius_km double precision default 3,
  p_limit integer default 40,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_radius double precision := least(greatest(coalesce(p_radius_km, 3), 0.1), 100);
  v_limit integer := least(greatest(coalesce(p_limit, 40), 5), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_items jsonb;
  v_total integer;
begin
  with unified as (
    select 'post'::text as type, p.id as ref_id, p.author_id,
           c.lat, c.lng, p.created_at,
           p.like_count, p.comment_count, p.body,
           (select m.storage_path from public.post_media m
             where m.post_id = p.id order by m.sort_order limit 1) as thumb,
           (select m.media_type from public.post_media m
             where m.post_id = p.id order by m.sort_order limit 1) as media_type,
           (select count(*) from public.post_media m where m.post_id = p.id) as media_count,
           'posts'::text as bucket
      from public.posts p
      cross join lateral (
        select coalesce(p.map_lat, pin.lat, tag.lat) as lat,
               coalesce(p.map_lng, pin.lng, tag.lng) as lng
          from (select 1) _
          left join lateral (
            select pl.lat, pl.lng
              from public.place_content_links l
              join public.places pl on pl.id = l.place_id
             where l.post_id = p.id limit 1
          ) pin on true
          left join lateral (select * from public.tz_geo_tag_coords('post', p.id)) tag on true
      ) c
     where p.moderation_status = 'visible'
       and public.can_view_post(p.id)
       and c.lat is not null
    union all
    select 'reel'::text, r.id, r.author_id,
           c.lat, c.lng, r.created_at,
           r.like_count, r.comment_count, r.caption,
           r.cover_path, 'video', 1, 'reels'::text
      from public.reels r
      cross join lateral (
        select coalesce(r.map_lat, pin.lat, tag.lat) as lat,
               coalesce(r.map_lng, pin.lng, tag.lng) as lng
          from (select 1) _
          left join lateral (
            select pl.lat, pl.lng
              from public.place_content_links l
              join public.places pl on pl.id = l.place_id
             where l.reel_id = r.id limit 1
          ) pin on true
          left join lateral (select * from public.tz_geo_tag_coords('reel', r.id)) tag on true
      ) c
     where r.moderation_status = 'visible'
       and r.status = 'ready'
       and public.can_view_profile_content(r.author_id)
       and not public.is_blocked(v_uid, r.author_id)
       and not public.safety_is_child_protected(r.author_id)
       and c.lat is not null
    union all
    select 'story'::text, s.id, s.author_id,
           coalesce(s.map_lat, tag.lat), coalesce(s.map_lng, tag.lng),
           s.created_at, 0, 0, s.caption,
           s.media_path, s.media_type, 1, 'stories'::text
      from public.stories s
      left join lateral (select * from public.tz_geo_tag_coords('story', s.id)) tag on true
     where s.kind = 'story'
       and s.expires_at > now()
       and s.moderation_status = 'visible'
       and (s.map_lat is not null or tag.lat is not null)
       and public.can_view_profile_content(s.author_id)
       and not public.is_blocked(v_uid, s.author_id)
  ),
  nearby as (
    select u.*, pr.username, pr.avatar_path, pr.first_name, pr.last_name, pr.is_verified,
           6371 * acos(least(1, greatest(-1,
             sin(radians(p_lat)) * sin(radians(u.lat))
             + cos(radians(p_lat)) * cos(radians(u.lat))
               * cos(radians(u.lng) - radians(p_lng))))) as distance_km
      from unified u
      join public.profiles pr on pr.id = u.author_id
     where pr.account_status = 'active'
  )
  select count(*), coalesce(jsonb_agg(row order by distance_km asc, created_at desc), '[]'::jsonb)
    into v_total, v_items
    from (
      select jsonb_build_object(
        'type', n.type, 'id', n.ref_id, 'author_id', n.author_id,
        'author_username', n.username::text,
        'author_name', nullif(trim(concat_ws(' ', n.first_name, n.last_name)), ''),
        'author_avatar', n.avatar_path, 'verified', n.is_verified,
        'lat', n.lat, 'lng', n.lng, 'distance_km', round(n.distance_km::numeric, 2),
        'created_at', n.created_at, 'body', left(n.body, 160),
        'thumb', n.thumb, 'media_type', n.media_type, 'media_count', n.media_count,
        'bucket', n.bucket,
        'like_count', n.like_count, 'comment_count', n.comment_count
      ) as row, n.distance_km, n.created_at
      from nearby n
     where n.distance_km <= v_radius
     order by n.distance_km asc, n.created_at desc
     limit v_limit offset v_offset
    ) t(row, distance_km, created_at);

  return jsonb_build_object('items', v_items, 'has_more',
    (select count(*) from nearby n where n.distance_km <= v_radius) > v_offset + v_limit);
end;
$$;

revoke all on function public.map_social_area(double precision, double precision, double precision, integer, integer) from public, anon;
grant execute on function public.map_social_area(double precision, double precision, double precision, integer, integer) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Isı haritası — konumlu reels de yoğunluğa katılır
-- ---------------------------------------------------------------------
create or replace function public.map_social_heat(
  p_lat double precision,
  p_lng double precision,
  p_radius_km double precision default 30
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_radius double precision := least(greatest(coalesce(p_radius_km, 30), 1), 200);
  v_cells jsonb;
begin
  -- ~900 m hücreler; her hücre yalnızca toplam sayı içerir (kullanıcı yok).
  with ev as (
    -- Konumlu gönderiler (son 30 gün) — zaten herkese açık veri
    select round(p.map_lat::numeric, 3) lat, round(p.map_lng::numeric, 3) lng, 1 w
      from public.posts p
     where p.map_lat is not null and p.moderation_status = 'visible'
       and p.created_at > now() - interval '30 days'
    union all
    select round(tag.lat::numeric, 3), round(tag.lng::numeric, 3), 1
      from public.posts p
      cross join lateral (select * from public.tz_geo_tag_coords('post', p.id)) tag
     where p.map_lat is null and tag.lat is not null
       and p.moderation_status = 'visible' and p.visibility = 'public'
       and p.created_at > now() - interval '30 days'
    union all
    -- Konumlu reels (son 30 gün)
    select round(c.lat::numeric, 3), round(c.lng::numeric, 3), 1
      from public.reels r
      cross join lateral (
        select coalesce(r.map_lat, tag.lat) as lat,
               coalesce(r.map_lng, tag.lng) as lng
          from (select 1) _
          left join lateral (select * from public.tz_geo_tag_coords('reel', r.id)) tag on true
      ) c
     where r.moderation_status = 'visible' and r.status = 'ready'
       and c.lat is not null
       and r.created_at > now() - interval '30 days'
    union all
    -- Aktif konumlu hikâyeler
    select round(coalesce(s.map_lat, tag.lat)::numeric, 3),
           round(coalesce(s.map_lng, tag.lng)::numeric, 3), 1
      from public.stories s
      cross join lateral (select * from public.tz_geo_tag_coords('story', s.id)) tag
     where s.kind = 'story' and s.expires_at > now()
       and s.moderation_status = 'visible'
       and (s.map_lat is not null or tag.lat is not null)
    union all
    -- Herkese açık konum paylaşımı (zaten ~1.1 km bulanık)
    select round(s.lat::numeric, 3), round(s.lng::numeric, 3), 1
      from public.map_location_sessions s
      join public.map_user_preferences prefs on prefs.user_id = s.owner_id
     where s.audience = 'everyone' and s.stopped_at is null
       and s.expires_at > now() and prefs.ghost_mode = false
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'lat', lat, 'lng', lng, 'count', cnt
         ) order by cnt desc), '[]'::jsonb)
    into v_cells
    from (
      select lat, lng, sum(w)::int cnt
        from ev
       where lat is not null
         and 6371 * acos(least(1, greatest(-1,
               sin(radians(p_lat)) * sin(radians(lat::double precision))
               + cos(radians(p_lat)) * cos(radians(lat::double precision))
                 * cos(radians(lng::double precision) - radians(p_lng))))) <= v_radius
       group by lat, lng
      having sum(w) >= 1
       limit 600
    ) c;

  return jsonb_build_object('cells', v_cells);
end;
$$;

revoke all on function public.map_social_heat(double precision, double precision, double precision) from public, anon;
grant execute on function public.map_social_heat(double precision, double precision, double precision) to authenticated;

-- ---------------------------------------------------------------------
-- 6. Bağlantı isteği bildirimleri
--
-- INSERT  → alıcıya 'follow' bildirimi (entity_type 'friend_request',
--           entity_id istek kimliği — bildirimden Kabul et/Reddet çalışır).
-- ACCEPT  → alıcının bekleyen bildirimi silinir + gönderene "kabul etti".
-- İptal/red → bekleyen bildirim silinir (bayat buton kalmasın).
-- ---------------------------------------------------------------------
create or replace function public.friend_requests_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_username text;
begin
  if tg_op = 'INSERT' then
    select username::text into v_username
      from public.profiles where id = new.sender_id;
    perform public.tz_notify(
      new.receiver_id, new.sender_id, 'follow',
      coalesce('@' || v_username, 'Bir kullanıcı') || ' sana bağlantı isteği gönderdi',
      nullif(new.message, ''),
      'friend_request', new.id::text,
      '/profile/' || coalesce(v_username, new.sender_id::text)
    );
    return new;
  end if;

  if tg_op = 'UPDATE' and old.status = 'pending' and new.status <> 'pending' then
    -- İstek çözüldü: alıcının bekleyen istek bildirimini temizle.
    delete from public.notifications
     where entity_type = 'friend_request'
       and entity_id = new.id::text
       and user_id = new.receiver_id;

    if new.status = 'accepted' then
      select username::text into v_username
        from public.profiles where id = new.receiver_id;
      perform public.tz_notify(
        new.sender_id, new.receiver_id, 'follow',
        coalesce('@' || v_username, 'Bir kullanıcı') || ' bağlantı isteğini kabul etti',
        null,
        'profile', new.receiver_id::text,
        '/profile/' || coalesce(v_username, new.receiver_id::text)
      );
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.friend_requests_notify() from public, anon, authenticated;

drop trigger if exists friend_requests_notify on public.friend_requests;
create trigger friend_requests_notify
  after insert or update of status on public.friend_requests
  for each row execute function public.friend_requests_notify();
