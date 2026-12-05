-- ---------------------------------------------------------------------------
-- 0365 — Topluluk Masası
--
-- Tek ve ortak paylaşım alanı. Oda/kategori/özel sohbet yoktur; tüm üyeler
-- aynı akışa yazar. Paylaşımlar `posts` tablosunda `surface='community'`
-- işaretiyle tutulur: yorumlar (post_comments), beğeni/kaydetme, bildirimler,
-- moderasyon ve profil akışı mevcut altyapıyla aynen çalışır.
--
--   • community_post_create: destekçi (abonelik) şartı YOK — masada herkes
--     yazabilir. Görünürlük daima 'public'tir; konu/konum etiketi alınmaz.
--   • comment_add: hedef gönderi 'community' ise destekçi kapısı atlanır.
--   • feed_list / tag_feed: topluluk gönderileri ana akışa ve etiket
--     sayfalarına düşmez; yalnızca community_feed_list'te listelenir.
--   • feed_update_post: topluluk gönderisinin görünürlüğü 'public' sabit
--     kalır; konu/konum değişikliği uygulanmaz.
--   • author_is_staff: gönderi ve yorum JSON'larına platform yetkilisi
--     rozeti için eklendi (moderator/admin/super_admin, backend doğrulamalı).
--   • Bilgilendirme kartı: user_preferences.community_intro_seen_at hesaba
--     bağlı tutulur — cihazdan bağımsız tek seferlik gösterim.
-- ---------------------------------------------------------------------------

begin;

-- ---------------------------------------------------------------------------
-- 1. Yüzey kolonu + kalıcı bilgilendirme durumu
-- ---------------------------------------------------------------------------
alter table public.posts
  add column if not exists surface text not null default 'feed';

alter table public.posts
  drop constraint if exists posts_surface_check,
  add constraint posts_surface_check check (surface in ('feed', 'community'));

-- Topluluk gönderileri herkese açık ortak alandadır; 'followers'a çekilemez.
alter table public.posts
  drop constraint if exists posts_community_visibility_check,
  add constraint posts_community_visibility_check
    check (surface <> 'community' or visibility = 'public');

create index if not exists posts_community_idx
  on public.posts (created_at desc)
  where surface = 'community' and moderation_status = 'visible' and archived_at is null;

alter table public.user_preferences
  add column if not exists community_intro_seen_at timestamptz;

-- ---------------------------------------------------------------------------
-- 2. Platform yetkilisi yardımcısı (yetkili rozeti; istemci rolüne güvenilmez)
-- ---------------------------------------------------------------------------
create or replace function public.tz_is_staff(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.user_role_assignments a
    where a.user_id = p_user_id
      and a.role_key in ('moderator', 'admin', 'super_admin')
      and (a.expires_at is null or a.expires_at > now())
  );
$$;

revoke all on function public.tz_is_staff(uuid) from public, anon;
grant execute on function public.tz_is_staff(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. tz_post_json — 0348 gövdesi + 'surface' + 'author_is_staff'
-- ---------------------------------------------------------------------------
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
    'author_is_staff', public.tz_is_staff(p.author_id),
    'author_is_child_protected', public.safety_is_child_protected(p.author_id),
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
-- 4. tz_comment_json — 0250 gövdesi + post/reel dallarına 'author_is_staff'
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tz_comment_json(p_content_type text, p_comment_id uuid, p_me uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v jsonb;
begin
  if p_content_type = 'match' then
    return public.sports_comment_json(p_comment_id, p_me);
  end if;

  if p_content_type = 'post' then
    select jsonb_build_object(
      'id', c.id,
      'content_type', 'post',
      'content_id', c.post_id,
      'parent_id', c.parent_id,
      'body', c.body,
      'created_at', c.created_at,
      'updated_at', c.updated_at,
      'edited_at', c.edited_at,
      'like_count', c.like_count,
      'liked', exists (
        select 1 from public.comment_likes l
        where l.comment_id = c.id and l.content_type = 'post' and l.user_id = p_me
      ),
      'reply_count', (
        select count(*) from public.post_comments r
        where r.parent_id = c.id and r.moderation_status = 'visible'
      ),
      'is_mine', c.author_id = p_me,
      'can_edit', c.author_id = p_me,
      'can_delete', c.author_id = p_me or p.author_id = p_me or public.is_admin(),
      'moderation_status', c.moderation_status,
      'author_id', pr.id,
      'author_username', pr.username,
      'author_first_name', pr.first_name,
      'author_last_name', pr.last_name,
      'author_avatar_path', pr.avatar_path,
      'author_is_verified', pr.is_verified,
      'author_is_supporter', public.tz_is_supporter(pr.id),
      'author_is_founder', public.tz_is_founder(pr.id),
      'author_is_staff', public.tz_is_staff(pr.id),
      'media', coalesce((
        select jsonb_agg(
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
        )
        from public.comment_media m
        where m.content_type = 'post' and m.comment_id = c.id
      ), '[]'::jsonb)
    )
    into v
    from public.post_comments c
      join public.profiles pr on pr.id = c.author_id
      join public.posts p on p.id = c.post_id
    where c.id = p_comment_id;

    return v;
  end if;

  if p_content_type = 'reel' then
    select jsonb_build_object(
      'id', c.id,
      'content_type', 'reel',
      'content_id', c.reel_id,
      'parent_id', c.parent_id,
      'body', c.body,
      'created_at', c.created_at,
      'updated_at', c.updated_at,
      'edited_at', c.edited_at,
      'like_count', c.like_count,
      'liked', exists (
        select 1 from public.comment_likes l
        where l.comment_id = c.id and l.content_type = 'reel' and l.user_id = p_me
      ),
      'reply_count', (
        select count(*) from public.reel_comments r
        where r.parent_id = c.id and r.moderation_status = 'visible'
      ),
      'is_mine', c.author_id = p_me,
      'can_edit', c.author_id = p_me,
      'can_delete', c.author_id = p_me or r.author_id = p_me or public.is_admin(),
      'moderation_status', c.moderation_status,
      'author_id', pr.id,
      'author_username', pr.username,
      'author_first_name', pr.first_name,
      'author_last_name', pr.last_name,
      'author_avatar_path', pr.avatar_path,
      'author_is_verified', pr.is_verified,
      'author_is_supporter', public.tz_is_supporter(pr.id),
      'author_is_founder', public.tz_is_founder(pr.id),
      'author_is_staff', public.tz_is_staff(pr.id),
      'media', coalesce((
        select jsonb_agg(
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
        )
        from public.comment_media m
        where m.content_type = 'reel' and m.comment_id = c.id
      ), '[]'::jsonb)
    )
    into v
    from public.reel_comments c
      join public.profiles pr on pr.id = c.author_id
      join public.reels r on r.id = c.reel_id
    where c.id = p_comment_id;
  end if;

  return v;
end;
$function$;

revoke all on function public.tz_comment_json(text, uuid, uuid) from public, anon;
grant execute on function public.tz_comment_json(text, uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. comment_list — 0318 gövdesi + 'author_is_staff' (post/reel, üst + yanıt)
-- ---------------------------------------------------------------------------
create or replace function public.comment_list(
  p_content_type text,
  p_content_id   uuid,
  p_limit        integer default 20,
  p_offset       integer default 0,
  p_sort         text default 'supporters'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid       uuid := public.tz_require_uid();
  v_type      text := coalesce(nullif(trim(p_content_type), ''), 'post');
  v_limit     integer := least(greatest(coalesce(p_limit, 20), 1), 60);
  v_offset    integer := greatest(coalesce(p_offset, 0), 0);
  v_sort      text := coalesce(nullif(trim(p_sort), ''), 'supporters');
  v_is_admin  boolean := public.is_admin();
  v_items     jsonb;
  v_more      boolean := false;
begin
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

  -- İki dal aynı planı kullanır; tablo/kolon farkları aşağıdaki iki blokta
  -- açıkça yazılır. Üst yorum kimlikleri önce seçilir; JSON üretimi tüm
  -- sayfa + yanıtlar için kümeleme sorgularıyla yapılır.

  if v_type = 'post' then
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
               c.edited_at, c.like_count, c.author_id, c.moderation_status,
               p.author_id as owner_id,
               pr.username as author_username,
               pr.first_name as author_first_name,
               pr.last_name as author_last_name,
               pr.avatar_path as author_avatar_path,
               pr.is_verified as author_is_verified,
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
                   'author_is_verified', rpr.is_verified,
                   'author_is_supporter', coalesce(
                     (rpr.supporter_expires_at is not null and rpr.supporter_expires_at > now())
                     or exists (
                       select 1 from public.premium_subscriptions s
                       where s.user_id = rpr.id
                         and s.status in ('active', 'past_due', 'canceled')
                         and s.current_period_end is not null
                         and s.current_period_end > now()
                     ), false),
                   'author_is_founder', coalesce(
                     rpr.is_founder_member and rpr.founder_badge_active
                     and rpr.account_status <> 'deleted', false),
                   'author_is_staff', public.tz_is_staff(rpr.id),
                   'media', coalesce(
                     (select j from med where med.comment_id = rep.id), '[]'::jsonb)
                 )
                 order by rep.created_at asc
               ) as j
        from rep
        join public.profiles rpr on rpr.id = rep.author_id
        join page pg on pg.id = rep.top_id
        group by rep.top_id
      )
      select pg.ord,
             pg.top_created,
             jsonb_build_object(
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
               'moderation_status', pg.moderation_status,
               'author_id', pg.author_id,
               'author_username', pg.author_username,
               'author_first_name', pg.author_first_name,
               'author_last_name', pg.author_last_name,
               'author_avatar_path', pg.author_avatar_path,
               'author_is_verified', pg.author_is_verified,
               'author_is_supporter', coalesce(
                 (pg.supporter_expires_at is not null and pg.supporter_expires_at > now())
                 or exists (
                   select 1 from public.premium_subscriptions s
                   where s.user_id = pg.author_id
                     and s.status in ('active', 'past_due', 'canceled')
                     and s.current_period_end is not null
                     and s.current_period_end > now()
                 ), false),
               'author_is_founder', coalesce(
                 pg.is_founder_member and pg.founder_badge_active
                 and pg.account_status <> 'deleted', false),
               'author_is_staff', public.tz_is_staff(pg.author_id),
               'media', coalesce(
                 (select j from med where med.comment_id = pg.id), '[]'::jsonb),
               'replies', coalesce(
                 (select j from repj where repj.parent_id = pg.id), '[]'::jsonb)
             ) as item
      from page pg
    ) x(ord, top_created, item);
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
               pr.is_verified as author_is_verified,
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
                   'author_is_verified', rpr.is_verified,
                   'author_is_supporter', coalesce(
                     (rpr.supporter_expires_at is not null and rpr.supporter_expires_at > now())
                     or exists (
                       select 1 from public.premium_subscriptions s
                       where s.user_id = rpr.id
                         and s.status in ('active', 'past_due', 'canceled')
                         and s.current_period_end is not null
                         and s.current_period_end > now()
                     ), false),
                   'author_is_founder', coalesce(
                     rpr.is_founder_member and rpr.founder_badge_active
                     and rpr.account_status <> 'deleted', false),
                   'author_is_staff', public.tz_is_staff(rpr.id),
                   'media', coalesce(
                     (select j from med where med.comment_id = rep.id), '[]'::jsonb)
                 )
                 order by rep.created_at asc
               ) as j
        from rep
        join public.profiles rpr on rpr.id = rep.author_id
        join page pg on pg.id = rep.top_id
        group by rep.top_id
      )
      select pg.ord,
             pg.top_created,
             jsonb_build_object(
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
               'author_is_supporter', coalesce(
                 (pg.supporter_expires_at is not null and pg.supporter_expires_at > now())
                 or exists (
                   select 1 from public.premium_subscriptions s
                   where s.user_id = pg.author_id
                     and s.status in ('active', 'past_due', 'canceled')
                     and s.current_period_end is not null
                     and s.current_period_end > now()
                 ), false),
               'author_is_founder', coalesce(
                 pg.is_founder_member and pg.founder_badge_active
                 and pg.account_status <> 'deleted', false),
               'author_is_staff', public.tz_is_staff(pg.author_id),
               'media', coalesce(
                 (select j from med where med.comment_id = pg.id), '[]'::jsonb),
               'replies', coalesce(
                 (select j from repj where repj.parent_id = pg.id), '[]'::jsonb)
             ) as item
      from page pg
    ) x(ord, top_created, item);
  end if;

  v_more := jsonb_array_length(v_items) > v_limit;
  if v_more then
    select coalesce(jsonb_agg(value order by ord), '[]'::jsonb)
      into v_items
    from (
      select value, ord
      from jsonb_array_elements(v_items) with ordinality as t(value, ord)
      order by ord
      limit v_limit
    ) trimmed;
  end if;

  return jsonb_build_object('items', coalesce(v_items, '[]'::jsonb), 'has_more', v_more);
end;
$$;

revoke all on function public.comment_list(text, uuid, integer, integer, text) from public, anon;
grant execute on function public.comment_list(text, uuid, integer, integer, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 6. comment_add — 0331 gövdesi; tek fark: 'community' hedefli post
--    yorumlarında destekçi kapısı atlanır (masada herkes konuşabilir).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.comment_add(p_content_type text, p_content_id uuid, p_body text, p_parent uuid DEFAULT NULL::uuid, p_media jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid        uuid := public.tz_require_uid();
  v_type       text := coalesce(nullif(trim(p_content_type), ''), 'post');
  v_body       text := nullif(trim(coalesce(p_body, '')), '');
  v_media      jsonb := coalesce(p_media, '[]'::jsonb);
  v_owner      uuid;
  v_locked     boolean := false;
  v_surface    text := 'feed';
  v_parent     uuid := p_parent;
  v_parent_author uuid;
  v_parent_root uuid;
  v_policy     text;
  v_id         uuid;
  v_actor      text;
  v_count      integer;
  v_route      text;
  v_item       jsonb;
  v_i          integer := 0;
  v_media_item jsonb;
begin
  if v_type = 'match' then
    perform public.tz_require_supporter(v_uid);
    return public.sports_comment_add(p_content_id, p_body, p_parent, p_media, v_uid);
  end if;

  if v_type not in ('post', 'reel') then
    raise exception 'invalid_content_type' using errcode = '22023';
  end if;

  -- Hedef gönderi topluluk yüzeyindeyse destekçi şartı aranmaz.
  if v_type = 'post' then
    select p.author_id, p.comments_locked, coalesce(p.surface, 'feed')
      into v_owner, v_locked, v_surface
    from public.posts p where p.id = p_content_id;
  end if;

  if v_surface <> 'community' then
    perform public.tz_require_supporter(v_uid);
  end if;

  if jsonb_typeof(v_media) <> 'array' or jsonb_array_length(v_media) > 4 then
    raise exception 'invalid_media' using errcode = '22023';
  end if;

  if (v_body is null or char_length(v_body) = 0) and jsonb_array_length(v_media) = 0 then
    raise exception 'invalid_comment' using errcode = '22023';
  end if;
  if v_body is not null and char_length(v_body) > 1000 then
    raise exception 'invalid_comment' using errcode = '22023';
  end if;

  if v_type = 'post' then
    if not public.can_view_post(p_content_id) then
      raise exception 'content_not_found' using errcode = '22023';
    end if;
    v_route := '/post/' || p_content_id::text;
  else
    if not public.can_view_reel(p_content_id) then
      raise exception 'content_not_found' using errcode = '22023';
    end if;
    select r.author_id, r.comments_locked into v_owner, v_locked
    from public.reels r where r.id = p_content_id;
    v_route := '/reel/' || p_content_id::text;
  end if;

  if v_locked and v_owner <> v_uid then
    raise exception 'comments_locked' using errcode = '42501';
  end if;

  select c.comment_policy into v_policy
  from public.child_protection_settings c
  where c.user_id = v_owner;

  if found and v_owner <> v_uid then
    if v_policy = 'nobody' then
      raise exception 'comments_disabled' using errcode = '42501';
    end if;
    if v_policy = 'friends' and not public.are_friends(v_uid, v_owner) then
      raise exception 'comments_friends_only' using errcode = '42501';
    end if;
  end if;

  if v_parent is not null then
    if v_type = 'post' then
      select c.author_id, c.parent_id into v_parent_author, v_parent_root
      from public.post_comments c
      where c.id = p_parent and c.post_id = p_content_id and c.moderation_status = 'visible';

      if v_parent_author is null then
        raise exception 'invalid_parent' using errcode = '22023';
      end if;
      v_parent := coalesce(v_parent_root, p_parent);
    else
      select c.author_id, c.parent_id into v_parent_author, v_parent_root
      from public.reel_comments c
      where c.id = p_parent and c.reel_id = p_content_id and c.moderation_status = 'visible';

      if v_parent_author is null then
        raise exception 'invalid_parent' using errcode = '22023';
      end if;
      v_parent := coalesce(v_parent_root, p_parent);
    end if;
  end if;

  perform public.safety_check_rate('comment_create', 120, interval '1 day');

  if v_type = 'post' then
    insert into public.post_comments (post_id, author_id, parent_id, body)
    values (p_content_id, v_uid, v_parent, coalesce(v_body, ''))
    returning id into v_id;
  else
    insert into public.reel_comments (reel_id, author_id, parent_id, body)
    values (p_content_id, v_uid, v_parent, coalesce(v_body, ''))
    returning id into v_id;
  end if;

  for v_media_item in select * from jsonb_array_elements(v_media)
  loop
    if jsonb_typeof(v_media_item) <> 'object' then
      raise exception 'invalid_media' using errcode = '22023';
    end if;

    perform public.tz_validate_media_path(v_media_item->>'storage_path', v_uid);
    if nullif(v_media_item->>'thumbnail_path', '') is not null then
      perform public.tz_validate_media_path(v_media_item->>'thumbnail_path', v_uid);
    end if;

    insert into public.comment_media (
      comment_id, content_type, media_type, storage_path, thumbnail_path,
      width, height, duration_ms, sort_order
    )
    values (
      v_id,
      v_type,
      case when v_media_item->>'media_type' = 'video' then 'video' else 'image' end,
      v_media_item->>'storage_path',
      nullif(v_media_item->>'thumbnail_path', ''),
      nullif(v_media_item->>'width', '')::integer,
      nullif(v_media_item->>'height', '')::integer,
      nullif(v_media_item->>'duration_ms', '')::integer,
      v_i
    );
    v_i := v_i + 1;
  end loop;

  select pr.username into v_actor from public.profiles pr where pr.id = v_uid;

  if v_owner <> v_uid then
    perform public.tz_notify(
      v_owner,
      v_uid,
      'comment',
      coalesce(v_actor, 'Yeni yorum'),
      left(coalesce(v_body, 'Medya'), 120),
      v_type,
      p_content_id::text,
      v_route || '?comment=' || v_id::text
    );
  end if;

  -- Yanıt bildirimi `comment` türüyle gönderilir: `comment_reply` notifications_kind_check
  -- listesinde olmadığından önceki sürümde yanıt eklemek hata veriyordu.
  if v_parent_author is not null and v_parent_author <> v_uid and v_parent_author <> v_owner then
    perform public.tz_notify(
      v_parent_author,
      v_uid,
      'comment',
      coalesce(v_actor, 'Bir kullanıcı') || ' yorumuna yanıt verdi',
      left(coalesce(v_body, 'Medya'), 120),
      v_type,
      p_content_id::text,
      v_route || '?comment=' || v_id::text
    );
  end if;

  v_item := public.tz_comment_with_replies(v_type, v_id, v_uid, 3);
  return v_item;
end;
$function$;

revoke all on function public.comment_add(text, uuid, text, uuid, jsonb) from public, anon;
grant execute on function public.comment_add(text, uuid, text, uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. feed_update_post — 0349 gövdesi + topluluk gönderisi koruması:
--    görünürlük 'public' sabit; konu/konum etiketi yazılamaz.
-- ---------------------------------------------------------------------------
create or replace function public.feed_update_post(
  p_post_id    uuid,
  p_body       text default null,
  p_visibility text default null,
  p_topics     uuid[] default null,
  p_location   jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := public.tz_require_uid();
  v_body     text := nullif(trim(coalesce(p_body, '')), '');
  v_vis      text := nullif(trim(coalesce(p_visibility, '')), '');
  v_surface  text := 'feed';
  v_loc_kind text;
  v_loc_id   bigint;
begin
  if not exists (select 1 from public.posts p where p.id = p_post_id and p.author_id = v_uid) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  select coalesce(p.surface, 'feed') into v_surface
  from public.posts p where p.id = p_post_id;

  if v_body is null and not exists (
    select 1 from public.post_media m where m.post_id = p_post_id
  ) then
    raise exception 'empty_post' using errcode = '22023';
  end if;

  if v_body is not null and char_length(v_body) > 2000 then
    raise exception 'body_too_long' using errcode = '22023';
  end if;

  if v_vis is not null and v_vis not in ('public', 'followers') then
    raise exception 'invalid_visibility' using errcode = '22023';
  end if;

  if public.safety_is_child_protected(v_uid) then
    v_vis := 'followers';
    p_location := null; -- çocuk hesapta konum etiketi değiştirilemez (dokunma)
  end if;

  -- Topluluk Masası gönderisi: ortak alanda kalır, görünürlük ve
  -- konu/konum etiketi değiştirilemez.
  if v_surface = 'community' then
    v_vis := 'public';
    p_topics := null;
    p_location := null;
  end if;

  update public.posts
     set body = v_body,
         visibility = coalesce(v_vis, visibility),
         is_edited = true
   where id = p_post_id;

  -- Konu kategorileri: yalnızca açıkça gönderildiyse yenile (en fazla 3).
  if p_topics is not null then
    delete from public.content_categories
     where content_type = 'post' and content_id = p_post_id;
    insert into public.content_categories (category_id, content_type, content_id)
    select c.id, 'post', p_post_id
    from public.tag_categories c
    where c.id = any (p_topics)
      and c.is_active
    limit 3;
  end if;

  -- Konum etiketi: null → dokunma, '{}' → kaldır, {"kind","id"} → yaz.
  if jsonb_typeof(coalesce(p_location, 'null'::jsonb)) = 'object' then
    v_loc_kind := p_location ->> 'kind';
    if v_loc_kind is null then
      delete from public.content_locations
       where content_type = 'post' and content_id = p_post_id;
    else
      delete from public.content_locations
       where content_type = 'post' and content_id = p_post_id;
      begin
        v_loc_id := nullif(p_location ->> 'id', '')::bigint;
      exception when others then
        v_loc_id := null;
      end;

      if v_loc_kind = 'city' then
        begin
          if exists (select 1 from public.cities c where c.id = (p_location ->> 'id')::uuid) then
            insert into public.content_locations (content_type, content_id, city_id)
            values ('post', p_post_id, (p_location ->> 'id')::uuid);
          end if;
        exception when others then null;
        end;
      elsif v_loc_id is not null then
        if v_loc_kind = 'district' and exists (select 1 from public.districts d where d.id = v_loc_id) then
          insert into public.content_locations (content_type, content_id, district_id)
          values ('post', p_post_id, v_loc_id);
        elsif v_loc_kind = 'neighborhood' and exists (select 1 from public.neighborhoods n where n.id = v_loc_id) then
          insert into public.content_locations (content_type, content_id, neighborhood_id)
          values ('post', p_post_id, v_loc_id);
        end if;
      end if;
    end if;
  end if;

  return public.tz_post_json(p_post_id, v_uid);
end;
$$;

revoke all on function public.feed_update_post(uuid, text, text, uuid[], jsonb)
  from public, anon;
grant execute on function public.feed_update_post(uuid, text, text, uuid[], jsonb)
  to authenticated;

-- ---------------------------------------------------------------------------
-- 8. feed_list — 0334 gövdesi + topluluk gönderileri ana akışa düşmez
-- ---------------------------------------------------------------------------
create or replace function public.feed_list(
  p_filter text default 'all',
  p_city   text default null,
  p_cursor timestamptz default null,
  p_limit  integer default 12
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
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
        and (p_cursor is null or p.created_at < p_cursor)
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
      order by
        case when v_filter = 'popular' then
          (p.like_count + p.comment_count * 2 + p.save_count * 2)
        end desc nulls last,
        p.created_at desc
      limit v_limit + 1
    ),
    numbered as (
      select
        b.id,
        b.created_at,
        row_number() over (
          order by
            case when v_filter = 'popular' then b.score end desc nulls last,
            b.created_at desc
        ) as rn
      from base b
    )
    select jsonb_build_object(
      'items', coalesce(
        (
          select jsonb_agg(public.tz_post_json(n.id, v_me) order by n.rn)
          from numbered n
          where n.rn <= v_limit
        ),
        '[]'::jsonb
      ),
      'next_cursor', (select n.created_at from numbered n where n.rn = v_limit),
      'has_more', (select count(*) from numbered) > v_limit
    )
  );
end;
$$;

revoke all on function public.feed_list(text, text, timestamptz, integer) from public, anon;
grant execute on function public.feed_list(text, text, timestamptz, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. tag_feed — 0346 gövdesi + topluluk gönderileri etiket sayfalarına düşmez
-- ---------------------------------------------------------------------------
create or replace function public.tag_feed(
  p_slug   text,
  p_tab    text default 'latest',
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
  v_tab    text := coalesce(nullif(trim(p_tab), ''), 'latest');
  v_slug   text := public.tz_tag_slug(p_slug);
  v_tag_id uuid;
begin
  if v_tab not in ('popular', 'latest', 'photos', 'videos') then
    raise exception 'invalid_tab' using errcode = '22023';
  end if;
  if v_slug is null then
    return jsonb_build_object('items', '[]'::jsonb, 'has_more', false, 'next_offset', null);
  end if;

  select t.id into v_tag_id
  from public.tags t
  where t.slug = v_slug and not t.is_banned;

  if v_tag_id is null then
    return jsonb_build_object('items', '[]'::jsonb, 'has_more', false, 'next_offset', null);
  end if;

  return (
    with base as (
      select
        p.id,
        p.created_at,
        (p.like_count + p.comment_count * 2 + p.save_count * 2) as score
      from public.content_tags ct
        join public.posts p on p.id = ct.content_id
        join public.profiles pr on pr.id = p.author_id
      where ct.tag_id = v_tag_id
        and ct.content_type = 'post'
        and p.moderation_status = 'visible'
        and p.surface = 'feed'
        and pr.account_status = 'active'
        and not public.is_blocked(v_uid, p.author_id)
        and (
          p.visibility = 'public'
          or p.author_id = v_uid
          or public.is_following(p.author_id)
        )
        and (
          v_tab in ('latest', 'popular')
          or exists (
            select 1 from public.post_media m
            where m.post_id = p.id
              and m.media_type = case v_tab when 'photos' then 'image' else 'video' end
          )
        )
        and (v_tab <> 'popular' or p.created_at > now() - interval '30 days')
      order by
        case when v_tab = 'popular' then (p.like_count + p.comment_count * 2 + p.save_count * 2) end desc nulls last,
        p.created_at desc
      limit v_limit + 1
      offset v_offset
    ),
    numbered as (
      select
        b.id,
        row_number() over (
          order by
            case when v_tab = 'popular' then b.score end desc nulls last,
            b.created_at desc
        ) as rn
      from base b
    )
    select jsonb_build_object(
      'items', coalesce((
        select jsonb_agg(public.tz_post_json(n.id, v_uid) order by n.rn)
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

revoke all on function public.tag_feed(text, text, integer, integer) from public, anon;
grant execute on function public.tag_feed(text, text, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. community_post_create — herkese açık ortak alan paylaşımı.
--     feed_create_post'un destekçi kapısı burada YOKTUR; görünürlük her
--     zaman 'public', yüzey 'community'. Konu/konum etiketi alınmaz.
-- ---------------------------------------------------------------------------
create or replace function public.community_post_create(
  p_body  text  default null,
  p_media jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := public.tz_require_uid();
  v_body     text := nullif(trim(coalesce(p_body, '')), '');
  v_media    jsonb := coalesce(p_media, '[]'::jsonb);
  v_item     jsonb;
  v_count    integer := 0;
  v_post_id  uuid;
  v_type     text;
  v_thumb    text;
  v_index    integer := 0;
begin
  -- Kısıtlı (çocuk) hesaplar ortak alana herkese açık içerik yazamaz.
  if public.safety_is_child_protected(v_uid) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if v_body is not null and char_length(v_body) > 2000 then
    raise exception 'body_too_long' using errcode = '22023';
  end if;

  if jsonb_typeof(v_media) <> 'array' then
    raise exception 'invalid_media' using errcode = '22023';
  end if;

  v_count := jsonb_array_length(v_media);
  if v_count > 4 then
    raise exception 'too_many_media' using errcode = '22023';
  end if;

  if v_body is null and v_count = 0 then
    raise exception 'empty_post' using errcode = '22023';
  end if;

  perform public.safety_check_rate('post_create', 20, interval '1 day');

  insert into public.posts (author_id, body, visibility, city, surface)
  values (v_uid, v_body, 'public', null, 'community')
  returning id into v_post_id;

  for v_item in select * from jsonb_array_elements(v_media)
  loop
    v_type := v_item ->> 'media_type';
    if v_type not in ('image', 'video') then
      raise exception 'invalid_media_type' using errcode = '22023';
    end if;

    perform public.tz_validate_media_path(v_item ->> 'storage_path', v_uid);

    v_thumb := nullif(trim(coalesce(v_item ->> 'thumbnail_path', '')), '');
    if v_thumb is not null then
      perform public.tz_validate_media_path(v_thumb, v_uid);
    end if;

    insert into public.post_media (
      post_id, storage_path, thumbnail_path, media_type, width, height, duration_ms, sort_order
    )
    values (
      v_post_id,
      v_item ->> 'storage_path',
      v_thumb,
      v_type,
      nullif(v_item ->> 'width', '')::integer,
      nullif(v_item ->> 'height', '')::integer,
      nullif(v_item ->> 'duration_ms', '')::integer,
      v_index
    );

    v_index := v_index + 1;
  end loop;

  return jsonb_build_object('id', v_post_id);
end;
$$;

revoke all on function public.community_post_create(text, jsonb) from public, anon;
grant execute on function public.community_post_create(text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 11. community_feed_list — tek ortak akış; imleç sayfalama feed_list ile aynı
-- ---------------------------------------------------------------------------
create or replace function public.community_feed_list(
  p_cursor timestamptz default null,
  p_limit  integer default 16
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me    uuid := public.tz_require_uid();
  v_limit integer := least(greatest(coalesce(p_limit, 16), 1), 30);
begin
  return (
    with base as (
      select
        p.id,
        p.created_at
      from public.posts p
        join public.profiles pr on pr.id = p.author_id
      where p.surface = 'community'
        and p.moderation_status = 'visible'
        and p.archived_at is null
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
        and (p_cursor is null or p.created_at < p_cursor)
      order by p.created_at desc
      limit v_limit + 1
    ),
    numbered as (
      select
        b.id,
        b.created_at,
        row_number() over (order by b.created_at desc) as rn
      from base b
    )
    select jsonb_build_object(
      'items', coalesce(
        (
          select jsonb_agg(public.tz_post_json(n.id, v_me) order by n.rn)
          from numbered n
          where n.rn <= v_limit
        ),
        '[]'::jsonb
      ),
      'next_cursor', (select n.created_at from numbered n where n.rn = v_limit),
      'has_more', (select count(*) from numbered) > v_limit
    )
  );
end;
$$;

revoke all on function public.community_feed_list(timestamptz, integer) from public, anon;
grant execute on function public.community_feed_list(timestamptz, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 12. Özellik bayrağı + hamburger menü öğesi
-- ---------------------------------------------------------------------------
insert into public.feature_flags (key, label_tr, description_tr, category, enabled, is_public, critical) values
  ('module.community', 'Topluluk Masası', 'Menüdeki Topluluk Masası girişini ve ortak topluluk akışını açar/kapatır.', 'modules', true, true, false)
on conflict (key) do update
  set label_tr = excluded.label_tr,
      description_tr = excluded.description_tr,
      category = excluded.category,
      is_public = excluded.is_public,
      critical = excluded.critical;

-- Kayıtlı menü yapılandırmasına öğeyi ekle (varsa atlanır); istemci
-- `order` alanına göre dizer — "Topluluk" bölümünde Konsey'in üstünde.
update public.app_settings
set value = jsonb_set(
  value,
  '{items}',
  (value -> 'items') ||
  $$[{"id":"community","section":"topluluk","type":"link","label":"Topluluk Masası","hint":"Fikirlerini paylaş, topluluğa katıl.","icon":"chatbubbles-outline","href":"/topluluk-masasi","module":"community","order":55}]$$::jsonb
)
where key = 'drawer.menu'
  and not exists (
    select 1
    from jsonb_array_elements(value -> 'items') as item
    where item ->> 'id' = 'community'
  );

notify pgrst, 'reload schema';

commit;
