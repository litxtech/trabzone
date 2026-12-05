-- 0403_feed_list_keyset_cursor.sql
--
-- feed_list: 'popular' filtresinde sıralama (score desc) ile sayfalama
-- imleci (created_at < cursor) uyumsuzdu. Sınır satırından yeni gönderiler
-- sonraki sayfalara hiç ulaşamıyor (keşfette kayıp içerik), eski tarihli
-- yüksek skorlular ise sonraki sayfada tekrar ediyordu (çift kutu/boş hücre).
--
-- İmleç artık sıralama anahtarıyla birebir aynı bileşen: (score, created_at,
-- id). Eski 4 parametreli imza kaldırılır; yeni parametreler varsayılanlı
-- olduğu için eski istemcilerin 4 argümanlı çağrıları aynen çalışır ve
-- created_at-only eski davranışı korur.

drop function if exists public.feed_list(text, text, timestamptz, integer);

create or replace function public.feed_list(
  p_filter  text default 'all',
  p_city    text default null,
  p_cursor  timestamptz default null,
  p_limit   integer default 12,
  p_score   integer default null,
  p_post_id uuid default null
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
$$;

revoke all on function public.feed_list(text, text, timestamptz, integer, integer, uuid) from public, anon;
grant execute on function public.feed_list(text, text, timestamptz, integer, integer, uuid) to authenticated;
