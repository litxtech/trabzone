-- 0368: konum sayfasi artik tum icerigi listeler (gonderi + reels) ve
-- tz_reel_json konum cipinin gezilebilmesi icin {kind,id,name} doner.
--
-- 1) tz_reel_json: 'location' nesnesi — mekan (place) > geo etiketi
--    (mahalle/ilce/sehir). location_label / location_precise korunur.
-- 2) location_feed: post ve reels'i created_at sirasina gore birlestirir;
--    her oge 'content_type' tasir.
-- 3) location_page: post_count post+reels toplamidir.

create or replace function public.tz_reel_json(p_reel_id uuid, p_me uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select jsonb_build_object(
    'id', r.id,
    'author_id', r.author_id,
    'author_username', pr.username,
    'author_first_name', pr.first_name,
    'author_last_name', pr.last_name,
    'author_avatar_path', pr.avatar_path,
    'author_is_verified', pr.is_verified,
    'author_is_supporter', public.tz_is_supporter(r.author_id),
    'author_is_founder', public.tz_is_founder(r.author_id),
    'video_path', r.video_path,
    'cover_path', r.cover_path,
    'storage_bucket', r.storage_bucket,
    'live_news_id', r.live_news_id,
    'live_news', public.tz_live_news_brief(r.live_news_id, p_me),
    'caption', r.caption,
    'audio_title', r.audio_title,
    'duration_ms', r.duration_ms,
    'width', r.width,
    'height', r.height,
    'like_count', r.like_count,
    'comment_count', r.comment_count,
    'save_count', r.save_count,
    'share_count', r.share_count,
    'view_count', coalesce(c.unique_views, r.view_count),
    'status', r.status,
    'is_edited', r.is_edited,
    'created_at', r.created_at,
    'location_label', coalesce(
      nullif(r.map_label, ''),
      (select pl.name
         from public.place_content_links l
         join public.places pl on pl.id = l.place_id
        where l.reel_id = r.id
        limit 1),
      (select trim(both ', ' from
                concat_ws(', ', n.name, d.name, c.name))
         from public.content_locations cl
         left join public.neighborhoods n on n.id = cl.neighborhood_id
         left join public.districts d on d.id = cl.district_id
         left join public.cities c on c.id = cl.city_id
        where cl.content_type = 'reel' and cl.content_id = r.id
        limit 1)
    ),
    'location_precise', (r.map_lat is not null or exists (
      select 1 from public.place_content_links l where l.reel_id = r.id)),
    -- Gezilebilir konum nesnesi: mekan once, sonra geo etiketi.
    'location', coalesce(
      (select jsonb_build_object('kind', 'place', 'id', pl.id::text,
                                 'name', pl.name)
         from public.place_content_links l
         join public.places pl on pl.id = l.place_id
        where l.reel_id = r.id
        limit 1),
      (select case
                when cl.neighborhood_id is not null then
                  jsonb_build_object('kind', 'neighborhood',
                                     'id', cl.neighborhood_id::text,
                                     'name', n.name || ', ' || d.name)
                when cl.district_id is not null then
                  jsonb_build_object('kind', 'district',
                                     'id', cl.district_id::text,
                                     'name', d.name || ', ' || c.name)
                when cl.city_id is not null then
                  jsonb_build_object('kind', 'city',
                                     'id', cl.city_id::text,
                                     'name', c.name)
              end
         from public.content_locations cl
         left join public.neighborhoods n on n.id = cl.neighborhood_id
         -- Mahalle -> ilce -> sehir zinciri: district satirinda
         -- cl.city_id null'dur, sehir d.city_id uzerinden gelir.
         left join public.districts d on d.id = coalesce(cl.district_id, n.district_id)
         left join public.cities c on c.id = coalesce(cl.city_id, d.city_id)
        where cl.content_type = 'reel' and cl.content_id = r.id
        limit 1)
    ),
    'liked', exists (
      select 1 from public.reel_likes l where l.reel_id = r.id and l.user_id = p_me
    ),
    'saved', exists (
      select 1 from public.reel_saves s where s.reel_id = r.id and s.user_id = p_me
    ),
    'is_mine', r.author_id = p_me,
    'following_author', public.is_following(r.author_id)
  )
  from public.reels r
    join public.profiles pr on pr.id = r.author_id
    left join public.content_view_counters c
      on c.content_type = 'post' and c.content_id = r.live_news_id
  where r.id = p_reel_id;
$function$;

-- ---------------------------------------------------------------------
-- 2. location_feed — post + reels birlesik akis
-- ---------------------------------------------------------------------
create or replace function public.location_feed(
  p_kind   text,
  p_id     text,
  p_offset integer default 0,
  p_limit  integer default 12
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_limit  integer := least(greatest(coalesce(p_limit, 12), 1), 30);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if p_kind not in ('district', 'neighborhood', 'city', 'place') or p_id is null then
    raise exception 'invalid_location' using errcode = '22023';
  end if;

  return (
    with base as (
      select c.content_id as id, c.content_type, c.created_at
      from (
        select cl.content_id, 'post'::text as content_type, p.created_at
        from public.posts p
          join public.profiles pr on pr.id = p.author_id
          join public.content_locations cl
            on cl.content_type = 'post' and cl.content_id = p.id
        where p.moderation_status = 'visible'
          and pr.account_status = 'active'
          and not public.is_blocked(v_uid, p.author_id)
          and (
            p.visibility = 'public'
            or p.author_id = v_uid
            or public.is_following(p.author_id)
          )
          and (
            (p_kind = 'district' and cl.district_id = p_id::bigint)
            or (p_kind = 'neighborhood' and cl.neighborhood_id = p_id::bigint)
            or (p_kind = 'city' and cl.city_id = p_id::uuid)
          )
        union all
        select pcl.post_id, 'post'::text, p.created_at
        from public.posts p
          join public.profiles pr on pr.id = p.author_id
          join public.place_content_links pcl on pcl.post_id = p.id
        where p_kind = 'place'
          and pcl.place_id = p_id::uuid
          and p.moderation_status = 'visible'
          and pr.account_status = 'active'
          and not public.is_blocked(v_uid, p.author_id)
          and (
            p.visibility = 'public'
            or p.author_id = v_uid
            or public.is_following(p.author_id)
          )
        union all
        select cl.content_id, 'reel'::text, r.created_at
        from public.reels r
          join public.profiles pr on pr.id = r.author_id
          join public.content_locations cl
            on cl.content_type = 'reel' and cl.content_id = r.id
        where r.moderation_status = 'visible'
          and r.status = 'ready'
          and pr.account_status = 'active'
          and not public.is_blocked(v_uid, r.author_id)
          and (
            (p_kind = 'district' and cl.district_id = p_id::bigint)
            or (p_kind = 'neighborhood' and cl.neighborhood_id = p_id::bigint)
            or (p_kind = 'city' and cl.city_id = p_id::uuid)
          )
        union all
        select pcl.reel_id, 'reel'::text, r.created_at
        from public.reels r
          join public.profiles pr on pr.id = r.author_id
          join public.place_content_links pcl on pcl.reel_id = r.id
        where p_kind = 'place'
          and pcl.place_id = p_id::uuid
          and r.moderation_status = 'visible'
          and r.status = 'ready'
          and pr.account_status = 'active'
          and not public.is_blocked(v_uid, r.author_id)
      ) c
      order by c.created_at desc
      limit v_limit + 1
      offset v_offset
    ),
    numbered as (
      select b.id, b.content_type, row_number() over () as rn from base b
    )
    select jsonb_build_object(
      'items', coalesce((
        select jsonb_agg(
          case n.content_type
            when 'reel'
              then jsonb_build_object('content_type', 'reel')
                   || public.tz_reel_json(n.id, v_uid)
            else jsonb_build_object('content_type', 'post')
                   || public.tz_post_json(n.id, v_uid)
          end
          order by n.rn)
        from numbered n where n.rn <= v_limit
      ), '[]'::jsonb),
      'has_more', (select count(*) from numbered) > v_limit,
      'next_offset', case
        when (select count(*) from numbered) > v_limit then v_offset + v_limit
        else null
      end
    )
  );
end;
$$;

revoke all on function public.location_feed(text, text, integer, integer) from public, anon;
grant execute on function public.location_feed(text, text, integer, integer) to authenticated;

-- ---------------------------------------------------------------------
-- 3. location_page — sayac post+reels toplami
-- ---------------------------------------------------------------------
create or replace function public.location_page(p_kind text, p_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid  uuid := public.tz_require_uid();
  v_name text;
begin
  if p_kind = 'district' then
    select d.name || ', ' || c.name into v_name
    from public.districts d join public.cities c on c.id = d.city_id
    where d.id = p_id::bigint;
  elsif p_kind = 'neighborhood' then
    select n.name || ', ' || d.name || ' / ' || c.name into v_name
    from public.neighborhoods n
      join public.districts d on d.id = n.district_id
      join public.cities c on c.id = d.city_id
    where n.id = p_id::bigint;
  elsif p_kind = 'city' then
    select c.name into v_name from public.cities c where c.id = p_id::uuid;
  elsif p_kind = 'place' then
    select p.name || ', ' || d.name into v_name
    from public.places p join public.districts d on d.id = p.district_id
    where p.id = p_id::uuid and p.status = 'published';
  else
    raise exception 'invalid_location_kind' using errcode = '22023';
  end if;

  if v_name is null then
    return null;
  end if;

  return jsonb_build_object(
    'kind', p_kind,
    'id', p_id,
    'name', v_name,
    'post_count', (
      select count(*) from (
        select cl.content_id
        from public.content_locations cl
          join public.posts p on p.id = cl.content_id
        where cl.content_type = 'post'
          and p.moderation_status = 'visible'
          and (
            (p_kind = 'district' and cl.district_id = p_id::bigint)
            or (p_kind = 'neighborhood' and cl.neighborhood_id = p_id::bigint)
            or (p_kind = 'city' and cl.city_id = p_id::uuid)
          )
        union all
        select pcl.post_id
        from public.place_content_links pcl
          join public.posts p on p.id = pcl.post_id
        where p_kind = 'place'
          and pcl.place_id = p_id::uuid
          and p.moderation_status = 'visible'
        union all
        select cl.content_id
        from public.content_locations cl
          join public.reels r on r.id = cl.content_id
        where cl.content_type = 'reel'
          and r.moderation_status = 'visible'
          and r.status = 'ready'
          and (
            (p_kind = 'district' and cl.district_id = p_id::bigint)
            or (p_kind = 'neighborhood' and cl.neighborhood_id = p_id::bigint)
            or (p_kind = 'city' and cl.city_id = p_id::uuid)
          )
        union all
        select pcl.reel_id
        from public.place_content_links pcl
          join public.reels r on r.id = pcl.reel_id
        where p_kind = 'place'
          and pcl.place_id = p_id::uuid
          and r.moderation_status = 'visible'
          and r.status = 'ready'
      ) counted
    ),
    'is_following', exists (
      select 1 from public.location_follows lf
      where lf.user_id = v_uid
        and (
          (p_kind = 'district' and lf.district_id = p_id::bigint)
          or (p_kind = 'neighborhood' and lf.neighborhood_id = p_id::bigint)
          or (p_kind = 'city' and lf.city_id = p_id::uuid)
          or (p_kind = 'place' and lf.place_id = p_id::uuid)
        )
    )
  );
end;
$$;

revoke all on function public.location_page(text, text) from public, anon;
grant execute on function public.location_page(text, text) to authenticated;