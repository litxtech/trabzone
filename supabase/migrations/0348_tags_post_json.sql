-- 0348: Post JSON'a konu/konum etiketleri + kategori keşif sayfaları.
--
-- 0276'nın gövdesine 'topics' ve 'location' alanları eklenir; böylece akış
-- kartları seçilen konu kategorilerini ve konum etiketini çip olarak
-- gösterebilir. Ayrıca konu kategorileri için keşif sayfası RPC'leri eklenir
-- (category_page + category_feed) — hashtag sayfalarıyla aynı kalıp.

begin;

create or replace function public.tz_post_json(p_post_id uuid, p_me uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', p.id,
    'author_id', p.author_id,
    'author_username', pr.username,
    'author_first_name', pr.first_name,
    'author_last_name', pr.last_name,
    'author_avatar_path', pr.avatar_path,
    'author_is_verified', pr.is_verified,
    'author_is_child_protected', public.safety_is_child_protected(p.author_id),
    'body', p.body,
    'visibility', p.visibility,
    'city', p.city,
    'moderation_status', p.moderation_status,
    'like_count', p.like_count,
    'comment_count', p.comment_count,
    'save_count', p.save_count,
    'share_count', p.share_count,
    'view_count', coalesce(c.unique_views, 0),
    'view_legacy_count', coalesce(c.legacy_views, 0),
    'is_edited', p.is_edited,
    'created_at', p.created_at,
    'updated_at', p.updated_at,
    'liked', exists (
      select 1 from public.post_likes l where l.post_id = p.id and l.user_id = p_me
    ),
    'saved', exists (
      select 1 from public.post_saves s where s.post_id = p.id and s.user_id = p_me
    ),
    'is_mine', p.author_id = p_me,
    'news', public.ai_news_post_meta(p.id),
    'source', public.news_source_post_meta(p.id),
    'live_news', public.tz_live_news_brief(p.id, p_me),
    'topics', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', cat.id,
            'slug', cat.slug,
            'name', cat.name,
            'icon', cat.icon,
            'tone', cat.tone
          )
          order by cat.sort_order, cat.name
        )
        from public.content_categories cc
          join public.tag_categories cat on cat.id = cc.category_id
        where cc.content_type = 'post'
          and cc.content_id = p.id
          and cat.is_active
      ),
      '[]'::jsonb
    ),
    'location', (
      select case
          when cl.city_id is not null
            then jsonb_build_object('kind', 'city', 'id', cl.city_id, 'name', ci.name)
          when cl.district_id is not null
            then jsonb_build_object('kind', 'district', 'id', cl.district_id, 'name', d.name)
          when cl.neighborhood_id is not null
            then jsonb_build_object('kind', 'neighborhood', 'id', cl.neighborhood_id, 'name', n.name)
          else null
        end
      from public.content_locations cl
        left join public.cities ci on ci.id = cl.city_id
        left join public.districts d on d.id = cl.district_id
        left join public.neighborhoods n on n.id = cl.neighborhood_id
      where cl.content_type = 'post'
        and cl.content_id = p.id
      limit 1
    ),
    'activity', (
      select jsonb_build_object(
        'id', a.post_id,
        'user_id', a.user_id,
        'items', a.items,
        'place_label', a.place_label,
        'place_id', a.place_id,
        'place_name', pl.name,
        'place_cover_path', pl.cover_path,
        'place_category', pc.name,
        'share_location', a.share_location,
        'duration_minutes', a.duration_minutes,
        'expires_at', a.expires_at,
        'ended_at', a.ended_at,
        'is_active', (a.ended_at is null and a.expires_at > now()),
        'join_count', a.join_count,
        'place_active_now', case
          when a.place_id is not null then public.place_active_now(a.place_id)
        end,
        'created_at', a.created_at,
        -- Koordinatlar yalnızca sahibine döner.
        'place_lat', case when p_me = a.user_id then a.place_lat end,
        'place_lng', case when p_me = a.user_id then a.place_lng end,
        'viewer_join_status', (
          select jr.status
            from public.activity_join_requests jr
           where jr.activity_post_id = a.post_id
             and jr.requester_id = p_me
             and jr.status in ('pending', 'accepted')
           order by jr.created_at desc
           limit 1
        ),
        'pending_requests', case when p_me = a.user_id then (
          select count(*)
            from public.activity_join_requests jr
           where jr.activity_post_id = a.post_id
             and jr.status = 'pending'
        ) end
      )
      from public.activities a
        left join public.places pl on pl.id = a.place_id
        left join public.place_categories pc on pc.id = pl.category_id
      where a.post_id = p.id
    ),
    'media', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', m.id,
            'storage_path', m.storage_path,
            'thumbnail_path', m.thumbnail_path,
            'media_type', m.media_type,
            'width', m.width,
            'height', m.height,
            'duration_ms', m.duration_ms,
            'display_fit', m.display_fit
          )
          order by m.sort_order, m.created_at
        )
        from public.post_media m
        where m.post_id = p.id
      ),
      '[]'::jsonb
    )
  )
  from public.posts p
    join public.profiles pr on pr.id = p.author_id
    left join public.content_view_counters c
      on c.content_type = 'post' and c.content_id = p.id
  where p.id = p_post_id;
$$;

-- ---------------------------------------------------------------------------
-- Konu kategorisi keşif sayfaları
-- ---------------------------------------------------------------------------

create or replace function public.tag_category_page(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', c.id,
    'slug', c.slug,
    'name', c.name,
    'icon', c.icon,
    'tone', c.tone,
    'post_count', (
      select count(*)
        from public.content_categories cc
          join public.posts p on p.id = cc.content_id
        where cc.category_id = c.id
          and cc.content_type = 'post'
          and p.moderation_status = 'visible'
    )
  )
  from public.tag_categories c
  where c.slug = lower(trim(p_slug))
    and c.is_active;
$$;

revoke all on function public.tag_category_page(text) from public, anon;
grant execute on function public.tag_category_page(text) to authenticated;

create or replace function public.tag_category_feed(
  p_slug   text,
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
  v_cat    uuid;
begin
  select c.id into v_cat
  from public.tag_categories c
  where c.slug = lower(trim(p_slug))
    and c.is_active;

  if v_cat is null then
    return jsonb_build_object('items', '[]'::jsonb, 'has_more', false, 'next_offset', null);
  end if;

  return (
    with base as (
      select p.id
      from public.content_categories cc
        join public.posts p on p.id = cc.content_id
        join public.profiles pr on pr.id = p.author_id
      where cc.category_id = v_cat
        and cc.content_type = 'post'
        and p.moderation_status = 'visible'
        and pr.account_status = 'active'
        and not public.is_blocked(v_uid, p.author_id)
        and (
          p.visibility = 'public'
          or p.author_id = v_uid
          or public.is_following(p.author_id)
        )
      order by p.created_at desc
      limit v_limit + 1
      offset v_offset
    ),
    page as (
      select id, row_number() over () as rn from base
    )
    select jsonb_build_object(
      'items', coalesce((
        select jsonb_agg(public.tz_post_json(id, v_uid) order by rn)
        from page where rn <= v_limit
      ), '[]'::jsonb),
      'has_more', (select count(*) > v_limit from page),
      'next_offset', case
        when (select count(*) > v_limit from page) then v_offset + v_limit
        else null
      end
    )
  );
end;
$$;

revoke all on function public.tag_category_feed(text, integer, integer) from public, anon;
grant execute on function public.tag_category_feed(text, integer, integer) to authenticated;

commit;
