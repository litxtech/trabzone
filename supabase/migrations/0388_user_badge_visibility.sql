-- ---------------------------------------------------------------------------
-- 0388 — Kullanıcı rozet görünürlük tercihleri
--
-- * profile_settings.hide_founder_badge: kurucu üyeler kendi rozetlerini
--   gizleyebilir.
-- * profile_settings.hide_supporter_badge: destekçiler kendi rozetlerini
--   gizleyebilir.
-- * tz_show_founder_badge / tz_show_supporter_badge: rozetin gösterilip
--   gösterilmeyeceğini hesaplayan helper'lar.
-- * tz_post_json / tz_comment_json / comment_list: author_is_founder ve
--   author_is_supporter artık etkili değer döner.
-- ---------------------------------------------------------------------------
set search_path = public, extensions;

alter table public.profile_settings
  add column if not exists hide_founder_badge boolean not null default false,
  add column if not exists hide_supporter_badge boolean not null default false,
  add column if not exists hide_verified_badge boolean not null default false;

create or replace function public.tz_show_verified_badge(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select pr.is_verified
     and not coalesce(
       (select s.hide_verified_badge
          from public.profile_settings s
         where s.user_id = p_user_id),
       false
     )
  from public.profiles pr
  where pr.id = p_user_id;
$$;

revoke all on function public.tz_show_verified_badge(uuid) from public, anon;
grant execute on function public.tz_show_verified_badge(uuid) to authenticated, service_role;

create or replace function public.tz_show_founder_badge(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select pr.is_founder_member
     and not coalesce(
       (select s.hide_founder_badge
          from public.profile_settings s
         where s.user_id = p_user_id),
       false
     )
  from public.profiles pr
  where pr.id = p_user_id;
$$;

revoke all on function public.tz_show_founder_badge(uuid) from public, anon;
grant execute on function public.tz_show_founder_badge(uuid) to authenticated, service_role;

create or replace function public.tz_show_supporter_badge(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
         select 1
           from public.premium_subscriptions sub
          where sub.user_id = p_user_id
            and sub.status in ('active', 'past_due', 'canceled')
            and sub.current_period_end is not null
            and sub.current_period_end > now()
       )
     or (pr.supporter_expires_at is not null and pr.supporter_expires_at > now())
     and not coalesce(
       (select s.hide_supporter_badge
          from public.profile_settings s
         where s.user_id = p_user_id),
       false
     )
  from public.profiles pr
  where pr.id = p_user_id;
$$;

revoke all on function public.tz_show_supporter_badge(uuid) from public, anon;
grant execute on function public.tz_show_supporter_badge(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- tz_post_json: 0386 gövdesi + founder/supporter helper'lar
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
$$;

-- ---------------------------------------------------------------------------
-- tz_comment_json: 0386 gövdesi + founder/supporter helper'lar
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
      'author_is_verified', public.tz_show_verified_badge(pr.id),
      'author_is_supporter', public.tz_show_supporter_badge(pr.id),
      'author_is_founder', public.tz_show_founder_badge(pr.id),
      'author_is_staff', public.tz_show_staff_badge(pr.id),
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
      'author_is_verified', public.tz_show_verified_badge(pr.id),
      'author_is_supporter', public.tz_show_supporter_badge(pr.id),
      'author_is_founder', public.tz_show_founder_badge(pr.id),
      'author_is_staff', public.tz_show_staff_badge(pr.id),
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
-- comment_list: 0386 gövdesi + founder/supporter helper'lar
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
                   'author_is_supporter', public.tz_show_supporter_badge(rpr.id),
                   'author_is_founder', public.tz_show_founder_badge(rpr.id),
                   'author_is_staff', public.tz_show_staff_badge(rpr.id),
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
               'author_is_supporter', public.tz_show_supporter_badge(pg.author_id),
               'author_is_founder', public.tz_show_founder_badge(pg.author_id),
               'author_is_staff', public.tz_show_staff_badge(pg.author_id),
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
                   'author_is_supporter', public.tz_show_supporter_badge(rpr.id),
                   'author_is_founder', public.tz_show_founder_badge(rpr.id),
                   'author_is_staff', public.tz_show_staff_badge(rpr.id),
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
               'author_is_supporter', public.tz_show_supporter_badge(pg.author_id),
               'author_is_founder', public.tz_show_founder_badge(pg.author_id),
               'author_is_staff', public.tz_show_staff_badge(pg.author_id),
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
-- tz_profile_json: kendi profilini alırken rozet gizleme tercihlerine uyar
-- ---------------------------------------------------------------------------
create or replace function public.tz_profile_json(p_user_id uuid, p_me uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', pr.id,
    'username', pr.username,
    'first_name', pr.first_name,
    'last_name', pr.last_name,
    'bio', pr.bio,
    'city', pr.city,
    'district', pr.district,
    'website', pr.website,
    'links', pr.links,
    'avatar_path', pr.avatar_path,
    'cover_path', pr.cover_path,
    'is_verified', public.tz_show_verified_badge(pr.id),
    'is_founder_member', pr.is_founder_member,
    'founder_number', pr.founder_number,
    'founder_joined_at', pr.founder_joined_at,
    'onboarding_completed', pr.onboarding_completed,
    'account_status', pr.account_status,
    'followers_count', pr.followers_count,
    'following_count', pr.following_count,
    'posts_count', pr.posts_count,
    'created_at', pr.created_at,
    'is_staff', public.tz_show_staff_badge(pr.id),
    'is_supporter', public.tz_show_supporter_badge(pr.id),
    'is_founder_badge_active', public.tz_show_founder_badge(pr.id)
  )
  from public.profiles pr
  where pr.id = p_user_id;
$$;

revoke all on function public.tz_profile_json(uuid, uuid) from public, anon;
grant execute on function public.tz_profile_json(uuid, uuid) to authenticated, service_role;
