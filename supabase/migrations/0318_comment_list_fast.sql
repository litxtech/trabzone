-- 0318: comment_list performansı — yorum kartı açılışını belirgin hızlandırır.
--
-- Eski sürüm sayfadaki her üst yorum ve gömülü yanıt için
-- tz_comment_with_replies → tz_comment_json çağırıyordu; 20 üst yorum +
-- 3'er yanıt ≈ 80 fonksiyon çağrısı, her biri çok sayıda alt sorgu
-- (beğeni, yanıt sayısı, medya, destekçi, kurucu, engel). Yoğun
-- gönderilerde RPC saniyeler sürüyor ve kart "yükleniyor"da kalıyordu.
--
-- Yeni sürüm aynı JSON şeklini kümeleme sorgularıyla (CTE + lateral)
-- tek seferde üretir: üst yorumlar, ilk 3 yanıt, medya, beğeniler ve
-- yanıt sayaçları ayrı alt sorgularda bir kez hesaplanır.
-- Maç (match) dalı sports_comment_list'e delege etmeye devam eder.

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
