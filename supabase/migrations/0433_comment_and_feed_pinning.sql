-- 0433: Sabitleme (pin) altyapısı
--
-- İki ayrı mekanizma:
--   * Yorum sabitleme: gönderi sahibi (veya admin) kendi gönderisinin
--     üst-seviye yorumlarını listenin başına sabitler; gönderi başına
--     en fazla 4 sabitli yorum. comment_pin / comment_unpin.
--   * Akış sabitleme: admin/yetkili bir gönderiyi 'all' akışının başına
--     sabitler; isteğe bağlı saat bazlı süre (p_hours null = süresiz).
--     Süre dolunca gönderi organik sıraya geri döner. feed_pin/feed_unpin.
--
-- tz_post_json 'pinned' bayrağı döner; feed_list 'all' ilk sayfasında
-- 'pinned' dizisi döner ve temel listeden sabitliler hariç tutulur;
-- comment_list ve feed_list_comments sabitli yorumları en üstte sıralar.

alter table public.posts
  add column if not exists pinned_at timestamptz,
  add column if not exists pinned_until timestamptz,
  add column if not exists pinned_by uuid references public.profiles (id) on delete set null;

alter table public.post_comments
  add column if not exists pinned_at timestamptz;

create index if not exists posts_feed_pinned_idx
  on public.posts (pinned_at desc)
  where pinned_at is not null;

create index if not exists post_comments_pinned_idx
  on public.post_comments (post_id)
  where pinned_at is not null;

CREATE OR REPLACE FUNCTION public.tz_post_json(p_post_id uuid, p_me uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'id', p.id,
    'author_id', p.author_id,
    'author_username', pr.username,
    'author_first_name', pr.first_name,
    'author_last_name', pr.last_name,
    'author_avatar_path', pr.avatar_path,
    'author_is_verified', public.tz_show_verified_badge(p.author_id),
    'author_is_staff', public.tz_show_staff_badge(p.author_id),
    'author_is_child_protected', public.safety_is_child_protected(p.author_id),
    'author_is_founder', public.tz_show_founder_badge(p.author_id),
    'author_is_supporter', public.tz_show_supporter_badge(p.author_id),
    'body', p.body,
    'visibility', p.visibility,
    'surface', p.surface,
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
    'pinned', (p.pinned_at is not null and (p.pinned_until is null or p.pinned_until > now())),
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
    'is_repost', p.is_repost,
    'repost_of_id', p.repost_of_id,
    'repost_of', case
      when p.repost_of_id is not null
           and public.can_view_post(p.repost_of_id)
        then public.tz_post_json(p.repost_of_id, p_me)
      else null
    end,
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
            'display_fit', m.display_fit,
            'waveform', m.waveform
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
$function$;


CREATE OR REPLACE FUNCTION public.feed_list(p_filter text DEFAULT 'all'::text, p_city text DEFAULT NULL::text, p_cursor timestamp with time zone DEFAULT NULL::timestamp with time zone, p_limit integer DEFAULT 12, p_score integer DEFAULT NULL::integer, p_post_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_me    uuid := public.tz_require_uid();
  v_limit integer := least(greatest(coalesce(p_limit, 12), 1), 30);
  v_filter text := coalesce(nullif(trim(p_filter), ''), 'all');
begin
  if v_filter not in ('all', 'following', 'nearby', 'popular', 'news') then
    raise exception 'invalid_filter' using errcode = '22023';
  end if;

  return (
    with base as (
      select
        p.id,
        p.created_at,
        (p.like_count + p.comment_count * 2 + p.save_count * 2) as score
      from public.posts p
        join public.profiles pr on pr.id = p.author_id
      where p.moderation_status = 'visible'
        and p.surface = 'feed'
        and p.archived_at is null
        -- Sabitlenmiş gönderiler 'all' akışında ayrı 'pinned' bölümünde
        -- döner; organik sıralamada tekrar etmesinler. Süresi dolan pinler
        -- normal akışa geri düşer. Diğer filtrelerde organik kalırlar.
        and (
          v_filter <> 'all'
          or p.pinned_at is null
          or (p.pinned_until is not null and p.pinned_until <= now())
        )
        and pr.account_status = 'active'
        and not public.is_blocked(v_me, p.author_id)
        and (
          p.visibility = 'public'
          or p.author_id = v_me
          or public.is_following(p.author_id)
        )
        and (
          p.author_id = v_me
          or public.is_admin()
          or not public.safety_is_child_protected(p.author_id)
          or public.are_friends(v_me, p.author_id)
        )
        and not exists (
          select 1 from public.live_news ln
          where ln.post_id = p.id
            and not ('feed' = any (ln.publish_targets))
        )
        and not exists (
          select 1 from public.activities a
          where a.post_id = p.id
            and a.hide_from_profile
        )
        and (
          v_filter <> 'following'
          or p.author_id = v_me
          or public.is_following(p.author_id)
        )
        and (
          v_filter <> 'nearby'
          or p_city is null
          or (p.city is not null and lower(trim(p.city)) = lower(trim(p_city)))
        )
        and (v_filter <> 'popular' or p.created_at > now() - interval '30 days')
        and (
          v_filter <> 'news'
          or exists (
            select 1 from public.ai_news_publications pub
            where pub.post_id = p.id and pub.status = 'published'
          )
        )
    ),
    page_rows as (
      select b.id, b.created_at, b.score
      from base b
      where
        -- Keyset imleci: önceki sayfanın son satırının sıralama anahtarından
        -- "sonraki" kayıtlar. 'popular' için (score, created_at, id) üçlüsü;
        -- diğer filtrelerde (created_at, id) ikilisi — eş zamanlı gönderiler
        -- artık sınırda atlanmaz. Eski istemciler p_score/p_post_id göndermez;
        -- p_score null ise created_at-only eski davranış korunur.
        p_cursor is null
        or (
          v_filter = 'popular'
          and p_score is not null
          and (b.score, b.created_at, b.id) < (p_score, p_cursor, p_post_id)
        )
        or (
          (v_filter <> 'popular' or p_score is null)
          and (
            b.created_at < p_cursor
            or (p_post_id is not null and b.created_at = p_cursor and b.id < p_post_id)
          )
        )
      order by
        case when v_filter = 'popular' then b.score end desc nulls last,
        b.created_at desc,
        b.id desc
      limit v_limit + 1
    ),
    numbered as (
      select
        r.id,
        r.created_at,
        r.score,
        row_number() over (
          order by
            case when v_filter = 'popular' then r.score end desc nulls last,
            r.created_at desc,
            r.id desc
        ) as rn
      from page_rows r
    )
    select jsonb_build_object(
      'pinned', case
        when v_filter = 'all' and p_cursor is null then coalesce(
          (
            select jsonb_agg(public.tz_post_json(x.id, v_me) order by x.pinned_at desc)
            from (
              select pp.id, pp.pinned_at
              from public.posts pp
                join public.profiles ppr on ppr.id = pp.author_id
              where pp.pinned_at is not null
                and (pp.pinned_until is null or pp.pinned_until > now())
                and pp.moderation_status = 'visible'
                and pp.surface = 'feed'
                and pp.archived_at is null
                and ppr.account_status = 'active'
                and not public.is_blocked(v_me, pp.author_id)
                and (
                  pp.visibility = 'public'
                  or pp.author_id = v_me
                  or public.is_following(pp.author_id)
                )
                and (
                  pp.author_id = v_me
                  or public.is_admin()
                  or not public.safety_is_child_protected(pp.author_id)
                  or public.are_friends(v_me, pp.author_id)
                )
              order by pp.pinned_at desc
              limit 20
            ) x
          ),
          '[]'::jsonb
        )
        else '[]'::jsonb
      end,
      'items', coalesce(
        (
          select jsonb_agg(public.tz_post_json(n.id, v_me) order by n.rn)
          from numbered n
          where n.rn <= v_limit
        ),
        '[]'::jsonb
      ),
      'next_cursor', (select n.created_at from numbered n where n.rn = v_limit),
      'next_score',  (select n.score from numbered n where n.rn = v_limit),
      'next_id',     (select n.id from numbered n where n.rn = v_limit),
      'has_more', (select count(*) from numbered) > v_limit
    )
  );
end;
$function$;


CREATE OR REPLACE FUNCTION public.comment_list(p_content_type text, p_content_id uuid, p_sort text DEFAULT 'newest'::text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_type text := lower(coalesce(nullif(trim(p_content_type), ''), 'post'));
  v_sort text := lower(coalesce(nullif(trim(p_sort), ''), 'newest'));
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_total integer := 0;
  v_items jsonb := '[]'::jsonb;
  v_has_more boolean := false;
  v_is_admin boolean := public.is_admin();
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  if v_sort not in ('supporters', 'newest') then
    raise exception 'invalid_sort' using errcode = '22023';
  end if;

  if v_type = 'match' then
    return public.sports_comment_list(p_content_id, v_uid, p_limit, v_offset);
  end if;

  if v_type not in ('post', 'reel') then
    raise exception 'invalid_content_type' using errcode = '22023';
  end if;

  if v_type = 'post' and not public.can_view_post(p_content_id) then
    raise exception 'content_not_found' using errcode = '22023';
  end if;
  if v_type = 'reel' and not public.can_view_reel(p_content_id) then
    raise exception 'content_not_found' using errcode = '22023';
  end if;

  if v_type = 'post' then
    select coalesce(jsonb_agg(item order by ord, top_created desc), '[]'::jsonb)
      into v_items
    from (
      with top as (
        select c.id, c.created_at,
               case when c.pinned_at is not null then -1
               when v_sort = 'supporters' and (
                      (pr.supporter_expires_at is not null and pr.supporter_expires_at > now())
                      or exists (
                        select 1 from public.premium_subscriptions s
                        where s.user_id = c.author_id
                          and s.status in ('active', 'past_due', 'canceled')
                          and s.current_period_end is not null
                          and s.current_period_end > now()
                      )
                    ) then 0 else 1 end as ord
        from public.post_comments c
        join public.profiles pr on pr.id = c.author_id
        where c.post_id = p_content_id
          and c.parent_id is null
          and c.moderation_status = 'visible'
          and not exists (
            select 1 from public.user_blocks b
            where (b.blocker_id = v_uid and b.blocked_id = c.author_id)
               or (b.blocker_id = c.author_id and b.blocked_id = v_uid)
          )
        order by ord, c.created_at desc
        limit v_limit + 1 offset v_offset
      ),
      page as (
        select t.ord, t.created_at as top_created,
               c.id, c.post_id, c.parent_id, c.body, c.created_at, c.updated_at,
               c.edited_at, c.like_count, c.author_id, c.moderation_status, c.pinned_at,
               p.author_id as owner_id,
               pr.username as author_username,
               pr.first_name as author_first_name,
               pr.last_name as author_last_name,
               pr.avatar_path as author_avatar_path,
               public.tz_show_verified_badge(pr.id) as author_is_verified,
               pr.supporter_expires_at,
               pr.is_founder_member, pr.founder_badge_active, pr.account_status
        from top t
        join public.post_comments c on c.id = t.id
        join public.profiles pr on pr.id = c.author_id
        join public.posts p on p.id = c.post_id
      ),
      rep as (
        select pg.id as top_id, r.*
        from page pg
        cross join lateral (
          select rc.*
          from public.post_comments rc
          where rc.parent_id = pg.id
            and rc.moderation_status = 'visible'
            and not exists (
              select 1 from public.user_blocks b
              where (b.blocker_id = v_uid and b.blocked_id = rc.author_id)
                 or (b.blocker_id = rc.author_id and b.blocked_id = v_uid)
            )
          order by rc.created_at asc
          limit 3
        ) r
      ),
      ids as (
        select id from page
        union
        select id from rep
      ),
      med as (
        select m.comment_id,
               jsonb_agg(
                 jsonb_build_object(
                   'id', m.id,
                   'media_type', m.media_type,
                   'storage_path', m.storage_path,
                   'thumbnail_path', m.thumbnail_path,
                   'width', m.width,
                   'height', m.height,
                   'duration_ms', m.duration_ms,
                   'sort_order', m.sort_order
                 ) order by m.sort_order
               ) as j
        from public.comment_media m
        where m.content_type = 'post'
          and m.comment_id in (select id from ids)
        group by m.comment_id
      ),
      liked as (
        select l.comment_id
        from public.comment_likes l
        where l.content_type = 'post'
          and l.user_id = v_uid
          and l.comment_id in (select id from ids)
      ),
      rcount as (
        select r.parent_id, count(*)::int as cnt
        from public.post_comments r
        where r.moderation_status = 'visible'
          and r.parent_id in (select id from ids)
        group by r.parent_id
      ),
      repj as (
        select rep.top_id as parent_id,
               jsonb_agg(
                 jsonb_build_object(
                   'id', rep.id,
                   'content_type', 'post',
                   'content_id', rep.post_id,
                   'parent_id', rep.parent_id,
                   'body', rep.body,
                   'created_at', rep.created_at,
                   'updated_at', rep.updated_at,
                   'edited_at', rep.edited_at,
                   'like_count', rep.like_count,
                   'liked', rep.id in (select comment_id from liked),
                   'reply_count', coalesce(
                     (select cnt from rcount where rcount.parent_id = rep.id), 0),
                   'is_mine', rep.author_id = v_uid,
                   'can_edit', rep.author_id = v_uid,
                   'can_delete', rep.author_id = v_uid or pg.owner_id = v_uid or v_is_admin,
                   'moderation_status', rep.moderation_status,
                   'author_id', rpr.id,
                   'author_username', rpr.username,
                   'author_first_name', rpr.first_name,
                   'author_last_name', rpr.last_name,
                   'author_avatar_path', rpr.avatar_path,
                   'author_is_verified', public.tz_show_verified_badge(rpr.id),
                   'author_is_supporter', public.tz_show_supporter_badge(rpr.id),
                   'author_is_founder', public.tz_show_founder_badge(rpr.id),
                   'author_is_staff', public.tz_show_staff_badge(rpr.id),
                   'media', coalesce(
                     (select j from med where med.comment_id = rep.id), '[]'::jsonb)
                 ) order by rep.created_at asc
               ) as j
        from rep
        join page pg on pg.id = rep.top_id
        join public.profiles rpr on rpr.id = rep.author_id
        group by rep.top_id
      )
      select jsonb_build_object(
        'id', pg.id,
        'content_type', 'post',
        'content_id', pg.post_id,
        'parent_id', pg.parent_id,
        'body', pg.body,
        'created_at', pg.created_at,
        'updated_at', pg.updated_at,
        'edited_at', pg.edited_at,
        'like_count', pg.like_count,
        'liked', pg.id in (select comment_id from liked),
        'reply_count', coalesce(
          (select cnt from rcount where rcount.parent_id = pg.id), 0),
        'is_mine', pg.author_id = v_uid,
        'can_edit', pg.author_id = v_uid,
        'can_delete', pg.author_id = v_uid or pg.owner_id = v_uid or v_is_admin,
        'pinned', pg.pinned_at is not null,
        'can_pin', pg.owner_id = v_uid or v_is_admin,
        'moderation_status', pg.moderation_status,
        'author_id', pg.author_id,
        'author_username', pg.author_username,
        'author_first_name', pg.author_first_name,
        'author_last_name', pg.author_last_name,
        'author_avatar_path', pg.author_avatar_path,
        'author_is_verified', pg.author_is_verified,
        'author_is_supporter', public.tz_show_supporter_badge(pg.author_id),
        'author_is_founder', public.tz_show_founder_badge(pg.author_id),
        'author_is_staff', public.tz_show_staff_badge(pg.author_id),
        'replies', coalesce((select j from repj where repj.parent_id = pg.id), '[]'::jsonb),
        'media', coalesce((select j from med where med.comment_id = pg.id), '[]'::jsonb)
      ) as item, pg.ord, pg.top_created
      from page pg
    ) sub;

    select count(*)::integer into v_total
    from public.post_comments c
    where c.post_id = p_content_id
      and c.moderation_status = 'visible'
      and not exists (
        select 1 from public.user_blocks b
        where (b.blocker_id = v_uid and b.blocked_id = c.author_id)
           or (b.blocker_id = c.author_id and b.blocked_id = v_uid)
      );

  else
    select coalesce(jsonb_agg(item order by ord, top_created desc), '[]'::jsonb)
      into v_items
    from (
      with top as (
        select c.id, c.created_at,
               case when v_sort = 'supporters' and (
                      (pr.supporter_expires_at is not null and pr.supporter_expires_at > now())
                      or exists (
                        select 1 from public.premium_subscriptions s
                        where s.user_id = c.author_id
                          and s.status in ('active', 'past_due', 'canceled')
                          and s.current_period_end is not null
                          and s.current_period_end > now()
                      )
                    ) then 0 else 1 end as ord
        from public.reel_comments c
        join public.profiles pr on pr.id = c.author_id
        where c.reel_id = p_content_id
          and c.parent_id is null
          and c.moderation_status = 'visible'
          and not exists (
            select 1 from public.user_blocks b
            where (b.blocker_id = v_uid and b.blocked_id = c.author_id)
               or (b.blocker_id = c.author_id and b.blocked_id = v_uid)
          )
        order by ord, c.created_at desc
        limit v_limit + 1 offset v_offset
      ),
      page as (
        select t.ord, t.created_at as top_created,
               c.id, c.reel_id, c.parent_id, c.body, c.created_at, c.updated_at,
               c.edited_at, c.like_count, c.author_id, c.moderation_status,
               r.author_id as owner_id,
               pr.username as author_username,
               pr.first_name as author_first_name,
               pr.last_name as author_last_name,
               pr.avatar_path as author_avatar_path,
               public.tz_show_verified_badge(pr.id) as author_is_verified,
               pr.supporter_expires_at,
               pr.is_founder_member, pr.founder_badge_active, pr.account_status
        from top t
        join public.reel_comments c on c.id = t.id
        join public.profiles pr on pr.id = c.author_id
        join public.reels r on r.id = c.reel_id
      ),
      rep as (
        select pg.id as top_id, r.*
        from page pg
        cross join lateral (
          select rc.*
          from public.reel_comments rc
          where rc.parent_id = pg.id
            and rc.moderation_status = 'visible'
            and not exists (
              select 1 from public.user_blocks b
              where (b.blocker_id = v_uid and b.blocked_id = rc.author_id)
                 or (b.blocker_id = rc.author_id and b.blocked_id = v_uid)
            )
          order by rc.created_at asc
          limit 3
        ) r
      ),
      ids as (
        select id from page
        union
        select id from rep
      ),
      med as (
        select m.comment_id,
               jsonb_agg(
                 jsonb_build_object(
                   'id', m.id,
                   'media_type', m.media_type,
                   'storage_path', m.storage_path,
                   'thumbnail_path', m.thumbnail_path,
                   'width', m.width,
                   'height', m.height,
                   'duration_ms', m.duration_ms,
                   'sort_order', m.sort_order
                 ) order by m.sort_order
               ) as j
        from public.comment_media m
        where m.content_type = 'reel'
          and m.comment_id in (select id from ids)
        group by m.comment_id
      ),
      liked as (
        select l.comment_id
        from public.comment_likes l
        where l.content_type = 'reel'
          and l.user_id = v_uid
          and l.comment_id in (select id from ids)
      ),
      rcount as (
        select r.parent_id, count(*)::int as cnt
        from public.reel_comments r
        where r.moderation_status = 'visible'
          and r.parent_id in (select id from ids)
        group by r.parent_id
      ),
      repj as (
        select rep.top_id as parent_id,
               jsonb_agg(
                 jsonb_build_object(
                   'id', rep.id,
                   'content_type', 'reel',
                   'content_id', rep.reel_id,
                   'parent_id', rep.parent_id,
                   'body', rep.body,
                   'created_at', rep.created_at,
                   'updated_at', rep.updated_at,
                   'edited_at', rep.edited_at,
                   'like_count', rep.like_count,
                   'liked', rep.id in (select comment_id from liked),
                   'reply_count', coalesce(
                     (select cnt from rcount where rcount.parent_id = rep.id), 0),
                   'is_mine', rep.author_id = v_uid,
                   'can_edit', rep.author_id = v_uid,
                   'can_delete', rep.author_id = v_uid or pg.owner_id = v_uid or v_is_admin,
                   'moderation_status', rep.moderation_status,
                   'author_id', rpr.id,
                   'author_username', rpr.username,
                   'author_first_name', rpr.first_name,
                   'author_last_name', rpr.last_name,
                   'author_avatar_path', rpr.avatar_path,
                   'author_is_verified', public.tz_show_verified_badge(rpr.id),
                   'author_is_supporter', public.tz_show_supporter_badge(rpr.id),
                   'author_is_founder', public.tz_show_founder_badge(rpr.id),
                   'author_is_staff', public.tz_show_staff_badge(rpr.id),
                   'media', coalesce(
                     (select j from med where med.comment_id = rep.id), '[]'::jsonb)
                 ) order by rep.created_at asc
               ) as j
        from rep
        join page pg on pg.id = rep.top_id
        join public.profiles rpr on rpr.id = rep.author_id
        group by rep.top_id
      )
      select jsonb_build_object(
        'id', pg.id,
        'content_type', 'reel',
        'content_id', pg.reel_id,
        'parent_id', pg.parent_id,
        'body', pg.body,
        'created_at', pg.created_at,
        'updated_at', pg.updated_at,
        'edited_at', pg.edited_at,
        'like_count', pg.like_count,
        'liked', pg.id in (select comment_id from liked),
        'reply_count', coalesce(
          (select cnt from rcount where rcount.parent_id = pg.id), 0),
        'is_mine', pg.author_id = v_uid,
        'can_edit', pg.author_id = v_uid,
        'can_delete', pg.author_id = v_uid or pg.owner_id = v_uid or v_is_admin,
        'moderation_status', pg.moderation_status,
        'author_id', pg.author_id,
        'author_username', pg.author_username,
        'author_first_name', pg.author_first_name,
        'author_last_name', pg.author_last_name,
        'author_avatar_path', pg.author_avatar_path,
        'author_is_verified', pg.author_is_verified,
        'author_is_supporter', public.tz_show_supporter_badge(pg.author_id),
        'author_is_founder', public.tz_show_founder_badge(pg.author_id),
        'author_is_staff', public.tz_show_staff_badge(pg.author_id),
        'replies', coalesce((select j from repj where repj.parent_id = pg.id), '[]'::jsonb),
        'media', coalesce((select j from med where med.comment_id = pg.id), '[]'::jsonb)
      ) as item, pg.ord, pg.top_created
      from page pg
    ) sub;

    select count(*)::integer into v_total
    from public.reel_comments c
    where c.reel_id = p_content_id
      and c.moderation_status = 'visible'
      and not exists (
        select 1 from public.user_blocks b
        where (b.blocker_id = v_uid and b.blocked_id = c.author_id)
           or (b.blocker_id = c.author_id and b.blocked_id = v_uid)
      );
  end if;

  if jsonb_array_length(v_items) > v_limit then
    v_has_more := true;
    v_items := (
      select jsonb_agg(elem)
      from (
        select elem
        from jsonb_array_elements(v_items) with ordinality as t(elem, ord)
        where ord <= v_limit
      ) s
    );
  end if;

  return jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'has_more', v_has_more,
    'offset', v_offset,
    'limit', v_limit
  );
end;
$function$;


CREATE OR REPLACE FUNCTION public.feed_list_comments(p_post_id uuid, p_limit integer DEFAULT 40, p_offset integer DEFAULT 0, p_sort text DEFAULT 'supporters'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid    uuid := public.tz_require_uid();
  v_limit  integer := least(greatest(coalesce(p_limit, 40), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_owner  uuid;
  v_sort   text := coalesce(nullif(trim(p_sort), ''), 'supporters');
begin
  if v_sort not in ('supporters', 'newest') then
    raise exception 'invalid_sort' using errcode = '22023';
  end if;

  if not public.can_view_post(p_post_id) then
    raise exception 'post_not_found' using errcode = '22023';
  end if;

  select p.author_id into v_owner from public.posts p where p.id = p_post_id;

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', c.id,
            'post_id', c.post_id,
            'parent_id', c.parent_id,
            'body', c.body,
            'created_at', c.created_at,
            'is_mine', c.author_id = v_uid,
            'can_delete', c.author_id = v_uid or v_owner = v_uid or public.is_admin(),
            'pinned', c.pinned_at is not null,
            'can_pin', v_owner = v_uid or public.is_admin(),
            'author_id', pr.id,
            'author_username', pr.username,
            'author_first_name', pr.first_name,
            'author_last_name', pr.last_name,
            'author_avatar_path', pr.avatar_path,
            'author_is_verified', pr.is_verified,
            'author_is_supporter', public.tz_is_supporter(pr.id),
            'author_is_founder', public.tz_is_founder(pr.id)
          )
          order by c.ord, c.created_at desc
        )
        from (
          select pc.*,
                 case when pc.pinned_at is not null then -1
                 when v_sort = 'supporters' and public.tz_is_supporter(pc.author_id)
                      then 0 else 1 end as ord
          from public.post_comments pc
          where pc.post_id = p_post_id
            and not public.is_blocked(v_uid, pc.author_id)
          order by ord, pc.created_at desc
          limit v_limit offset v_offset
        ) c
          join public.profiles pr on pr.id = c.author_id
      ),
      '[]'::jsonb
    )
  );
end;
$function$;


-- ---------------------------------------------------------------
-- Yorum sabitleme: gönderi sahibi ya da admin; yalnız üst seviye;
-- gönderi başına en fazla 4.
-- ---------------------------------------------------------------
create or replace function public.comment_pin(p_comment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_c     public.post_comments%rowtype;
  v_owner uuid;
  v_count integer;
begin
  select * into v_c
  from public.post_comments
  where id = p_comment_id
    and moderation_status = 'visible';
  if not found then
    raise exception 'comment_not_found' using errcode = '22023';
  end if;

  if v_c.parent_id is not null then
    raise exception 'invalid_comment' using errcode = '22023';
  end if;

  select p.author_id into v_owner
  from public.posts p
  where p.id = v_c.post_id;

  if v_owner is distinct from v_uid and not public.is_admin() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if v_c.pinned_at is null then
    select count(*)::integer into v_count
    from public.post_comments pc
    where pc.post_id = v_c.post_id
      and pc.parent_id is null
      and pc.pinned_at is not null
      and pc.moderation_status = 'visible';
    if v_count >= 4 then
      raise exception 'pin_limit' using errcode = '22023';
    end if;
    update public.post_comments set pinned_at = now() where id = v_c.id;
  end if;

  return jsonb_build_object('ok', true, 'pinned', true);
end;
$$;

create or replace function public.comment_unpin(p_comment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_c     public.post_comments%rowtype;
  v_owner uuid;
begin
  select * into v_c
  from public.post_comments
  where id = p_comment_id;
  if not found then
    raise exception 'comment_not_found' using errcode = '22023';
  end if;

  select p.author_id into v_owner
  from public.posts p
  where p.id = v_c.post_id;

  if v_owner is distinct from v_uid and not public.is_admin() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  update public.post_comments set pinned_at = null where id = v_c.id;
  return jsonb_build_object('ok', true, 'pinned', false);
end;
$$;

-- ---------------------------------------------------------------
-- Akış sabitleme: yalnız admin/yetkili. p_hours null -> süresiz;
-- aksi halde saat bazlı (1 .. 24*90 arasına kırpılır).
-- ---------------------------------------------------------------
create or replace function public.feed_pin(p_post_id uuid, p_hours integer default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_p     public.posts%rowtype;
  v_until timestamptz;
begin
  if not public.is_admin() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  select * into v_p
  from public.posts
  where id = p_post_id
    and moderation_status = 'visible'
    and archived_at is null
    and surface = 'feed';
  if not found then
    raise exception 'post_not_found' using errcode = '22023';
  end if;

  v_until := case
    when p_hours is null then null
    else now() + make_interval(hours => least(greatest(p_hours, 1), 24 * 90))
  end;

  update public.posts
  set pinned_at = now(),
      pinned_until = v_until,
      pinned_by = v_uid
  where id = v_p.id;

  return jsonb_build_object('ok', true, 'pinned', true, 'pinned_until', v_until);
end;
$$;

create or replace function public.feed_unpin(p_post_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if not public.is_admin() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  update public.posts
  set pinned_at = null,
      pinned_until = null,
      pinned_by = null
  where id = p_post_id;
  if not found then
    raise exception 'post_not_found' using errcode = '22023';
  end if;

  return jsonb_build_object('ok', true, 'pinned', false);
end;
$$;
