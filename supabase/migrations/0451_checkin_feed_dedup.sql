-- 0451: Check-in görünümünde kişi başına sınır
--
-- Çoklu mekân check-in'i (0449) sonrası bir kullanıcı aynı anda birden
-- fazla yerde görünebilir. Bu spam değil ama feed ve liste akışını
-- basmasın diye görünüm kuralları:
--
--   feed_list:      aynı yazarın aynı anda en yeni 2 aktif check-in
--                   gönderisi görünür; fazlası organik akışa girmez.
--                   Kendi gönderileri muaf. Check-in bitince/eskiyince
--                   gönderi normal akışa döner.
--   activity_list:  check-in'ler sayfasında kişi başına tek satır —
--                   sıralamaya göre temsil eden check-in (new/friends:
--                   en yeni, nearby: en yakın). Kendi check-in'leri muaf.
--
-- Mekân sayfaları, harita pinleri ve "burada olanlar" listeleri
-- etkilenmez — orada çoklu görünüm istenen davranıştır.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. feed_list: aktif check-in'lerde yazar başına en yeni 2 kart
-- ---------------------------------------------------------------------------

create or replace function public.feed_list(
  p_filter text default 'all'::text,
  p_city   text default null::text,
  p_cursor timestamptz default null,
  p_limit  integer default 12,
  p_score  integer default null,
  p_post_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  v_me    uuid := public.tz_require_uid();
  v_limit integer := least(greatest(coalesce(p_limit, 12), 1), 30);
  v_filter text := coalesce(nullif(trim(p_filter), ''), 'all');
begin
  if v_filter not in ('all', 'following', 'nearby', 'popular', 'news') then
    raise exception 'invalid_filter' using errcode = '22023';
  end if;

  return (
    with active_checkins as (
      -- Aynı anda aktif check-in gönderileri: yazar başına en yeni 2'si
      -- feed'de kalır. Pencere fonksiyonu tek seferde hesaplanır.
      select
        ac.post_id,
        row_number() over (
          partition by ac.user_id
          order by ac.created_at desc
        ) as rn
      from public.activities ac
        join public.posts ap on ap.id = ac.post_id
      where ac.ended_at is null
        and ac.expires_at > now()
        and ap.moderation_status = 'visible'
        and ap.surface = 'feed'
        and ap.archived_at is null
    ),
    base as (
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
        -- Check-in yoğunluğu: yazarın en yeni 2 aktif check-in gönderisi
        -- dışında organik akışa girme. Kendi gönderileri muaf.
        and (
          p.author_id = v_me
          or not exists (
            select 1
            from active_checkins aci
            where aci.post_id = p.id
              and aci.rn > 2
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

-- ---------------------------------------------------------------------------
-- 2. activity_list: check-in'ler sayfasında kişi başına tek satır
-- ---------------------------------------------------------------------------

create or replace function public.activity_list(
  p_sort   text default 'new'::text,
  p_limit  integer default 12,
  p_cursor timestamptz default null,
  p_lat    double precision default null,
  p_lng    double precision default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  v_me    uuid := public.tz_require_uid();
  v_limit integer := least(greatest(coalesce(p_limit, 12), 1), 30);
  v_sort  text := coalesce(nullif(trim(p_sort), ''), 'new');
  v_items jsonb;
  v_next  timestamptz;
begin
  if v_sort not in ('new', 'friends', 'nearby') then
    raise exception 'invalid_filter' using errcode = '22023';
  end if;

  with ranked as (
    -- Görünürlük süzgecinden geçen tüm aktif check-in'ler; her kullanıcı
    -- için sıralamadaki ilk satır temsilci olur (new/friends: en yeni,
    -- nearby: koordinat varsa en yakın). user_rn = 1 dışında listeye girmez.
    select
      a.post_id,
      a.user_id,
      a.created_at,
      case when v_sort = 'nearby' and p_lat is not null and p_lng is not null and a.place_lat is not null
           then (a.place_lat - p_lat) * (a.place_lat - p_lat)
              + (a.place_lng - p_lng) * (a.place_lng - p_lng)
      end as dist2,
      row_number() over (
        partition by a.user_id
        order by
          case when v_sort = 'nearby' and p_lat is not null and p_lng is not null and a.place_lat is not null
               then (a.place_lat - p_lat) * (a.place_lat - p_lat)
                  + (a.place_lng - p_lng) * (a.place_lng - p_lng)
          end asc nulls last,
          a.created_at desc
      ) as user_rn
    from public.activities a
      join public.posts p on p.id = a.post_id
      join public.profiles pr on pr.id = a.user_id
    where a.ended_at is null
      and a.expires_at > now()
      and p.moderation_status = 'visible'
      and pr.account_status = 'active'
      and not public.is_blocked(v_me, a.user_id)
      and (
        p.visibility = 'public'
        or p.author_id = v_me
        or public.is_following(p.author_id)
      )
  ),
  base as (
    select r.post_id, r.created_at, r.dist2
    from ranked r
    where (p_cursor is null or r.created_at < p_cursor)
      and (
        v_sort <> 'friends'
        or r.user_id = v_me
        or public.is_following(r.user_id)
      )
      -- Kişi başına tek satır; kullanıcının kendi check-in'leri muaf.
      and (r.user_id = v_me or r.user_rn = 1)
    order by
      r.dist2 asc nulls last,
      r.created_at desc
    limit v_limit + 1
  ),
  numbered as (
    select b.*, row_number() over (
      order by b.dist2 asc nulls last,
               b.created_at desc
    ) as rn
    from base b
  )
  select
    coalesce((
      select jsonb_agg(public.activity_json(n.post_id, v_me) order by n.rn)
      from numbered n where n.rn <= v_limit
    ), '[]'::jsonb),
    (select max(n.created_at) from numbered n where n.rn <= v_limit)
  into v_items, v_next;

  return jsonb_build_object('items', v_items, 'next_cursor', v_next);
end;
$function$;
