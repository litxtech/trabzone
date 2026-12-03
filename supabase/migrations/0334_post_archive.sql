-- ---------------------------------------------------------------------------
-- Gönderi arşivi (Instagram tarzı)
--
--  * posts.archived_at: arşivlenen gönderi profil ızgarasından ve akıştan
--    düşer; sahibi "Arşiv" sekmesinden geri alabilir.
--  * feed_set_post_archived: yalnızca yazar arşiv durumunu değiştirir.
--  * feed_profile_posts: 'archive' kind'ı sahibin arşiv listesini döner;
--    diğer kind'larda arşivlenenler hariç tutulur.
--  * feed_list: arşivlenen gönderiler akışa düşmez.
-- ---------------------------------------------------------------------------

begin;

alter table public.posts
  add column if not exists archived_at timestamptz;

create index if not exists posts_archived_idx
  on public.posts (author_id, archived_at desc)
  where archived_at is not null;

-- ---------------------------------------------------------------------------
-- Arşivle / arşivden çıkar
-- ---------------------------------------------------------------------------
create or replace function public.feed_set_post_archived(
  p_post_id  uuid,
  p_archived boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if not exists (
    select 1 from public.posts p
    where p.id = p_post_id and p.author_id = v_uid
  ) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  update public.posts
     set archived_at = case when p_archived then now() else null end
   where id = p_post_id;

  return public.tz_post_json(p_post_id, v_uid);
end;
$$;

revoke all on function public.feed_set_post_archived(uuid, boolean) from public, anon;
grant execute on function public.feed_set_post_archived(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- feed_profile_posts: arşiv filtresi + 'archive' kind'ı
-- ---------------------------------------------------------------------------
create or replace function public.feed_profile_posts(
  p_username text,
  p_kind     text default 'posts',
  p_limit    integer default 18,
  p_offset   integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_author uuid;
  v_limit  integer := least(greatest(coalesce(p_limit, 18), 1), 40);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_kind   text := coalesce(nullif(trim(p_kind), ''), 'posts');
begin
  select p.id into v_author
  from public.profiles p
  where p.username = lower(trim(p_username));

  if v_author is null or public.is_blocked(v_uid, v_author) then
    return jsonb_build_object('items', '[]'::jsonb);
  end if;

  if not public.can_view_profile_content(v_author) then
    raise exception 'profile_restricted' using errcode = '42501';
  end if;

  if v_kind not in ('posts', 'media', 'news', 'archive') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;

  -- Arşiv listesi yalnızca sahibine gösterilir.
  if v_kind = 'archive' and v_author <> v_uid then
    return jsonb_build_object('items', '[]'::jsonb);
  end if;

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(public.tz_post_json(x.id, v_uid) order by x.created_at desc)
        from (
          select p.id, p.created_at
          from public.posts p
          where p.author_id = v_author
            and p.moderation_status = 'visible'
            and (p.visibility = 'public' or v_author = v_uid or public.is_following(v_author))
            and (
              v_author = v_uid
              or public.is_admin()
              or not public.safety_is_child_protected(v_author)
              or public.are_friends(v_uid, v_author)
            )
            and (
              v_author = v_uid
              or not exists (
                select 1 from public.activities a
                 where a.post_id = p.id and a.hide_from_profile
              )
            )
            -- Arşiv: yalnızca sahibin arşiv listesi; diğer sekmelerde
            -- arşivlenen gönderiler görünmez.
            and (
              case when v_kind = 'archive' then p.archived_at is not null
                   else p.archived_at is null end
            )
            and (
              v_kind in ('posts', 'archive')
              or (v_kind = 'media' and exists (
                select 1 from public.post_media m where m.post_id = p.id
              ))
              or (v_kind = 'news' and (
                exists (
                  select 1 from public.ai_news_publications pub
                  where pub.post_id = p.id and pub.status = 'published'
                )
                or exists (
                  select 1 from public.news_publication_links l
                  where l.post_id = p.id and l.status = 'published'
                )
              ))
            )
          order by p.created_at desc
          limit v_limit offset v_offset
        ) x
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.feed_profile_posts(text, text, integer, integer) from public, anon;
grant execute on function public.feed_profile_posts(text, text, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- feed_list: arşivlenen gönderiler akışa düşmez (0273 tanımı + archived_at
-- koşulu)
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

commit;
