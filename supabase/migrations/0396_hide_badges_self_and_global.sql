-- 0396 — Rozet gizleme tercihlerinin kullanıcı kendi ekranlarında ve
-- tüm platformda eksiksiz uygulanması.
--
-- 1. tz_is_founder: hide_founder_badge kontrolü eklenir (böylece tz_is_founder
--    kullanan her yer otomatik rozeti gizler).
-- 2. tz_show_founder_badge: tz_is_founder'ı yansıtır.
-- 3. tz_show_supporter_badge: OR / AND öncelik parantezi düzeltilir
--    ((sub or exp) and not hide).
-- 4. tz_profile_json: has_verified (ham hak) eklenir; is_verified ve
--    is_founder_badge_active gizleme ayarlarına tam uyar.
-- 5. get_profile_view: is_verified, is_supporter, is_founder tz_show_*
--    fonksiyonlarıyla hesaplanır.
-- 6. comment_list: author_is_verified tz_show_verified_badge ile hesaplanır.
-- 7. tz_reel_json: author_is_* alanları tz_show_* fonksiyonlarına bağlanır.
-- 8. story_list / story_list_for_user: is_verified tz_show_verified_badge ile hesaplanır.
-- 9. chat_list: peer_verified, peer_is_supporter, peer_is_founder tz_show_* ile hesaplanır.
-- 10. tz_message_json: sender_is_supporter, sender_is_founder tz_show_* ile hesaplanır.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1 & 2. Kurucu rozet helper'ları
-- ---------------------------------------------------------------------------
create or replace function public.tz_is_founder(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select p.is_founder_member
       and p.founder_badge_active
       and p.account_status <> 'deleted'
       and not coalesce(
         (select s.hide_founder_badge
            from public.profile_settings s
           where s.user_id = p_user_id),
         false
       )
    from public.profiles p
    where p.id = p_user_id
  ), false);
$$;

revoke all on function public.tz_is_founder(uuid) from public, anon;
grant execute on function public.tz_is_founder(uuid) to authenticated, service_role;

create or replace function public.tz_show_founder_badge(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.tz_is_founder(p_user_id);
$$;

revoke all on function public.tz_show_founder_badge(uuid) from public, anon;
grant execute on function public.tz_show_founder_badge(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Destekçi rozeti gösterim kontrolü (öncelik parantezi düzeltildi)
-- ---------------------------------------------------------------------------
create or replace function public.tz_show_supporter_badge(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (
         exists (
           select 1
             from public.premium_subscriptions sub
            where sub.user_id = p_user_id
              and sub.status in ('active', 'past_due', 'canceled')
              and sub.current_period_end is not null
              and sub.current_period_end > now()
         )
         or (pr.supporter_expires_at is not null and pr.supporter_expires_at > now())
       )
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
-- 4. tz_profile_json: has_verified + rozet gizleme alanları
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
    'has_verified', pr.is_verified,
    'is_founder_member', pr.is_founder_member,
    'founder_number', case when public.tz_show_founder_badge(pr.id) then pr.founder_number else null end,
    'founder_joined_at', case when public.tz_show_founder_badge(pr.id) then pr.founder_joined_at else null end,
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

-- ---------------------------------------------------------------------------
-- 5. get_profile_view: profilde gösterilecek rozetler gizleme ayarına uyar
-- ---------------------------------------------------------------------------
drop function if exists public.get_profile_view(text);
create or replace function public.get_profile_view(p_username text)
 returns table(
   id uuid,
   username citext,
   first_name text,
   last_name text,
   bio text,
   city text,
   district text,
   website text,
   avatar_path text,
   cover_path text,
   is_verified boolean,
   is_supporter boolean,
   is_founder boolean,
   founder_number integer,
   founder_joined_at timestamp with time zone,
   followers_count integer,
   following_count integer,
   posts_count integer,
   created_at timestamp with time zone,
   visibility text,
   restricted boolean,
   is_me boolean,
   i_follow boolean,
   follows_me boolean,
   is_friend boolean,
   friend_request_out uuid,
   friend_request_in uuid,
   blocked boolean,
   blocked_by_me boolean,
   accepts_friend_requests boolean,
   news_count integer,
   is_news_publisher boolean,
   news_notifications boolean,
   links jsonb
 )
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
  v_me        uuid := auth.uid();
  v_target    public.profiles%rowtype;
  v_settings  public.profile_settings%rowtype;
  v_restricted boolean := false;
  v_blocked   boolean := false;
  v_by_me     boolean := false;
  v_i_follow  boolean := false;
  v_follows_me boolean := false;
  v_friends   boolean := false;
  v_news_count integer := 0;
  v_publisher boolean := false;
  v_notify    boolean := true;
begin
  if v_me is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  select p.* into v_target
  from public.profiles p
  where p.username = lower(trim(p_username))
  limit 1;

  if not found then
    return;
  end if;

  v_blocked := public.is_blocked(v_me, v_target.id);
  v_by_me := exists (
    select 1 from public.user_blocks b
    where b.blocker_id = v_me and b.blocked_id = v_target.id
  );

  if v_blocked and not v_by_me then
    return;
  end if;

  select s.* into v_settings
  from public.profile_settings s
  where s.user_id = v_target.id;

  if not found then
    v_settings.profile_visibility := 'public';
    v_settings.show_city := true;
    v_settings.show_district := true;
    v_settings.allow_friend_requests := true;
  end if;

  if v_blocked then
    return query
    select
      v_target.id, v_target.username, null::text, null::text, null::text, null::text,
      null::text, null::text, null::text, null::text, false, false,
      false, null::integer, null::timestamp with time zone,
      0, 0, 0, v_target.created_at,
      v_settings.profile_visibility, true, v_target.id = v_me,
      false, false, false, null::uuid, null::uuid, true,
      true, false, 0, false, true, '[]'::jsonb;
    return;
  end if;

  v_i_follow := exists (
    select 1 from public.user_follows f
    where f.follower_id = v_me and f.following_id = v_target.id
  );

  v_follows_me := exists (
    select 1 from public.user_follows f
    where f.follower_id = v_target.id and f.following_id = v_me
  );

  v_friends := public.are_friends(v_me, v_target.id);

  v_restricted :=
    v_target.id <> v_me
    and (
      (v_settings.profile_visibility = 'private' and not v_friends)
      or (v_settings.profile_visibility = 'followers' and not v_i_follow and not v_friends)
    );

  v_publisher := lower(v_target.username::text) = 'trabzonehaber'
    or exists (
      select 1 from public.ai_news_settings s
      where s.id
        and coalesce(s.publisher_user_id, '00000000-0000-0000-0000-000000000000'::uuid) = v_target.id
    );

  v_notify := coalesce((
    select np.news from public.notification_preferences np where np.user_id = v_me
  ), true);

  if not v_restricted then
    select count(*)::integer into v_news_count
    from public.posts p
    where p.author_id = v_target.id
      and p.moderation_status = 'visible'
      and (
        exists (
          select 1 from public.ai_news_publications pu
          where pu.post_id = p.id and pu.status = 'published'
        )
        or exists (
          select 1 from public.news_publication_links l
          where l.post_id = p.id and l.status = 'published'
        )
      );
  end if;

  return query
  select
    v_target.id,
    v_target.username,
    v_target.first_name,
    v_target.last_name,
    case when v_restricted then null else v_target.bio end,
    case when v_restricted or not v_settings.show_city then null else v_target.city end,
    case when v_restricted or not v_settings.show_district then null else v_target.district end,
    case when v_restricted then null else v_target.website end,
    v_target.avatar_path,
    case when v_restricted then null else v_target.cover_path end,
    public.tz_show_verified_badge(v_target.id),
    public.tz_show_supporter_badge(v_target.id),
    public.tz_show_founder_badge(v_target.id),
    case when public.tz_show_founder_badge(v_target.id) then public.tz_founder_number(v_target.id) else null end,
    case when public.tz_show_founder_badge(v_target.id) then public.tz_founder_joined_at(v_target.id) else null end,
    v_target.followers_count,
    v_target.following_count,
    v_target.posts_count,
    v_target.created_at,
    v_settings.profile_visibility,
    v_restricted,
    v_target.id = v_me,
    v_i_follow,
    v_follows_me,
    v_friends,
    (
      select r.id from public.friend_requests r
      where r.sender_id = v_me and r.receiver_id = v_target.id and r.status = 'pending'
      limit 1
    ),
    (
      select r.id from public.friend_requests r
      where r.sender_id = v_target.id and r.receiver_id = v_me and r.status = 'pending'
      limit 1
    ),
    false,
    false,
    v_settings.allow_friend_requests,
    v_news_count,
    v_publisher,
    v_notify,
    case when v_restricted then '[]'::jsonb else v_target.links end;
end;
$function$;

revoke all on function public.get_profile_view(text) from public, anon;
grant execute on function public.get_profile_view(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. tz_reel_json: author_is_* rozet kontrolleri
-- ---------------------------------------------------------------------------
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
    'author_is_verified', public.tz_show_verified_badge(r.author_id),
    'author_is_supporter', public.tz_show_supporter_badge(r.author_id),
    'author_is_founder', public.tz_show_founder_badge(r.author_id),
    'author_is_staff', public.tz_show_staff_badge(r.author_id),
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

revoke all on function public.tz_reel_json(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. comment_list: author_is_verified tz_show_verified_badge ile hesaplanır
-- ---------------------------------------------------------------------------
create or replace function public.comment_list(
  p_content_type text,
  p_content_id uuid,
  p_sort text default 'newest',
  p_limit integer default 20,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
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
$$;

revoke all on function public.comment_list(text, uuid, text, integer, integer) from public, anon;
grant execute on function public.comment_list(text, uuid, text, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. story_list / story_list_for_user: is_verified tz_show_verified_badge ile
-- ---------------------------------------------------------------------------
create or replace function public.story_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'author_id', g.author_id,
            'username', g.username,
            'first_name', g.first_name,
            'last_name', g.last_name,
            'avatar_path', g.avatar_path,
            'is_verified', public.tz_show_verified_badge(g.author_id),
            'is_me', g.author_id = v_uid,
            'has_unseen', g.has_unseen,
            'latest_at', g.latest_at,
            'items', public.tz_story_items(g.author_id, v_uid)
          )
          order by (g.author_id = v_uid) desc, g.has_unseen desc, g.latest_at desc
        )
        from (
          select
            s.author_id,
            p.username,
            p.first_name,
            p.last_name,
            p.avatar_path,
            max(s.created_at) as latest_at,
            bool_or(
              not exists (
                select 1 from public.story_views v
                where v.story_id = s.id and v.viewer_id = v_uid
              )
            ) as has_unseen
          from public.stories s
            join public.profiles p on p.id = s.author_id
          where s.expires_at > now()
            and s.moderation_status = 'visible'
            and p.account_status = 'active'
            and not public.is_blocked(v_uid, s.author_id)
            and public.can_view_profile_content(s.author_id)
          group by s.author_id, p.username, p.first_name, p.last_name, p.avatar_path
          order by max(s.created_at) desc
          limit 40
        ) g
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.story_list() from public, anon;
grant execute on function public.story_list() to authenticated;

create or replace function public.story_list_for_user(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_row public.profiles%rowtype;
begin
  select * into v_row from public.profiles where id = p_user_id;

  if not found or not public.can_view_profile_content(p_user_id) then
    raise exception 'story_not_found' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'author_id', v_row.id,
    'username', v_row.username,
    'first_name', v_row.first_name,
    'last_name', v_row.last_name,
    'avatar_path', v_row.avatar_path,
    'is_verified', public.tz_show_verified_badge(v_row.id),
    'is_me', v_row.id = v_uid,
    'items', public.tz_story_items(v_row.id, v_uid)
  );
end;
$$;

revoke all on function public.story_list_for_user(uuid) from public, anon;
grant execute on function public.story_list_for_user(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. chat_list: peer_verified, peer_is_supporter, peer_is_founder tz_show_*
-- ---------------------------------------------------------------------------
create or replace function public.chat_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', c.id,
            'kind', c.kind,
            'title', case
              when c.kind = 'group' then c.title
              else coalesce(nullif(btrim(concat(peer.first_name, ' ', peer.last_name)), ''), peer.username)
            end,
            'avatar_path', case
              when c.kind = 'group' then c.avatar_path
              else peer.avatar_path
            end,
            'peer_id', peer.id,
            'peer_username', peer.username,
            'peer_verified', public.tz_show_verified_badge(peer.id),
            'peer_is_supporter', public.tz_show_supporter_badge(peer.id),
            'peer_is_founder', public.tz_show_founder_badge(peer.id),
            'last_message_at', c.last_message_at,
            'last_message_preview', c.last_message_preview,
            'last_message_sender_id', c.last_message_sender_id,
            'last_message_status', case
              when lm.id is null or lm.sender_id is distinct from v_uid then null
              when not exists (
                select 1
                from public.conversation_members om
                where om.conversation_id = c.id
                  and om.user_id <> v_uid
                  and om.left_at is null
                  and not exists (
                    select 1
                    from public.message_receipts r
                    where r.message_id = lm.id
                      and r.user_id = om.user_id
                  )
              ) then (
                case
                  when exists (
                    select 1
                    from public.conversation_members om
                    where om.conversation_id = c.id
                      and om.user_id <> v_uid
                      and om.left_at is null
                      and exists (
                        select 1
                        from public.message_receipts r
                        where r.message_id = lm.id
                          and r.user_id = om.user_id
                          and r.read_at is not null
                      )
                  ) then 'read'
                  else 'delivered'
                end
              )
              else 'sent'
            end,
            'is_muted', coalesce(cm.is_muted, false),
            'is_pinned', coalesce(cm.is_pinned, false),
            'unread_count', (
              select count(*)::integer
              from public.messages m
              where m.conversation_id = c.id
                and m.created_at > coalesce(cm.last_read_at, '1970-01-01'::timestamptz)
                and m.sender_id <> v_uid
                and m.deleted_at is null
            )
          )
          order by coalesce(cm.is_pinned, false) desc, c.last_message_at desc nulls last
        )
        from public.conversations c
          join public.conversation_members cm on cm.conversation_id = c.id and cm.user_id = v_uid and cm.left_at is null
          left join lateral (
            select p.*
            from public.conversation_members m
              join public.profiles p on p.id = m.user_id
            where m.conversation_id = c.id
              and m.user_id <> v_uid
              and m.left_at is null
            limit 1
          ) peer on c.kind = 'direct'
          left join lateral (
            select m.id, m.sender_id
            from public.messages m
            where m.conversation_id = c.id
              and m.deleted_at is null
            order by m.created_at desc
            limit 1
          ) lm on true
        where (
          c.kind <> 'direct'
          or peer.id is null
          or not public.is_blocked(v_uid, peer.id)
        )
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.chat_list() from public, anon;
grant execute on function public.chat_list() to authenticated;

-- ---------------------------------------------------------------------------
-- 10. tz_message_json: sender_is_supporter, sender_is_founder tz_show_*
-- ---------------------------------------------------------------------------
create or replace function public.tz_message_json(p_message_id uuid, p_me uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select jsonb_build_object(
    'id', m.id,
    'conversation_id', m.conversation_id,
    'sender_id', m.sender_id,
    'sender_username', p.username,
    'sender_first_name', p.first_name,
    'sender_last_name', p.last_name,
    'sender_avatar_path', p.avatar_path,
    'sender_is_supporter', public.tz_show_supporter_badge(m.sender_id),
    'sender_is_founder', public.tz_show_founder_badge(m.sender_id),
    'kind', case when m.deleted_at is null then m.kind else 'text' end,
    'body', case when m.deleted_at is null then m.body else null end,
    'media_path', case when m.deleted_at is null then m.media_path else null end,
    'media_meta', case when m.deleted_at is null then m.media_meta else '{}'::jsonb end,
    'media', case when m.deleted_at is null then coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', mm.id,
        'media_type', mm.media_type,
        'storage_path', mm.storage_path,
        'thumbnail_path', mm.thumbnail_path,
        'width', mm.width,
        'height', mm.height,
        'duration_ms', mm.duration_ms,
        'sort_order', mm.sort_order
      ) order by mm.sort_order)
      from public.message_media mm
      where mm.message_id = m.id
    ), '[]'::jsonb) else '[]'::jsonb end,
    'reply_to_id', m.reply_to_id,
    'created_at', m.created_at,
    'edited_at', m.edited_at,
    'is_mine', m.sender_id = p_me,
    'is_deleted', m.deleted_at is not null,
    'client_id', m.client_id,
    'status', case
      when m.sender_id <> p_me then null
      when not exists (
        select 1
        from public.conversation_members om
        where om.conversation_id = m.conversation_id
          and om.user_id <> p_me
          and om.left_at is null
          and not exists (
            select 1
            from public.message_receipts r
            where r.message_id = m.id
              and r.user_id = om.user_id
          )
      ) then (
        case
          when exists (
            select 1
            from public.conversation_members om
            where om.conversation_id = m.conversation_id
              and om.user_id <> p_me
              and om.left_at is null
              and exists (
                select 1
                from public.message_receipts r
                where r.message_id = m.id
                  and r.user_id = om.user_id
                  and r.read_at is not null
              )
          ) then 'read'
          else 'delivered'
        end
      )
      else 'sent'
    end
  )
  from public.messages m
    join public.profiles p on p.id = m.sender_id
  where m.id = p_message_id;
$function$;

revoke all on function public.tz_message_json(uuid, uuid) from public, anon;
grant execute on function public.tz_message_json(uuid, uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
