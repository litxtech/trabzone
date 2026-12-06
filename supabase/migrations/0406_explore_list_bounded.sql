-- ---------------------------------------------------------------------------
-- 0406 — explore_list: aday kümesine üst sınır (maliyet kontrolü)
--
-- 0405'teki sürüm her sayfa çağrısında posts tablosunun tamamını tarayıp
-- satır başına görünürlük/aday fonksiyon yoklamaları yapıyordu; tablo
-- büyüdükçe çağrı maliyeti doğrusal şişer. Artık görünür+feed+arşivsiz
-- gönderiler en yeni 2000 ile sınırlanıp puanlama o kümede yapılır —
-- çağrı başına iş sabitlenir; 2000'i aşan platformlarda bile keşfet dolu
-- kalır. Yeni içerikler her zaman kümenin başına girer.
-- ---------------------------------------------------------------------------

create or replace function public.explore_list(
  p_limit  integer default 24,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me     uuid    := public.tz_require_uid();
  v_limit  integer := least(greatest(coalesce(p_limit, 24), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  return (
    with cand as (
      -- Maliyet tavanı: yalnızca en yeni 2000 feed gönderisi aday havuzu;
      -- kolon filtreleri + created_at indeksi taraması ucuzdur, pahalı
      -- fonksiyon yoklamaları yalnızca bu kümede çalışır.
      select p.*
      from public.posts p
      where p.moderation_status = 'visible'
        and p.surface = 'feed'
        and p.archived_at is null
      order by p.created_at desc
      limit 2000
    ),
    scored as (
      select
        c.id,
        c.author_id,
        c.created_at,
        exists (
          select 1 from public.post_media m
          where m.post_id = c.id and m.media_type = 'video'
        ) as has_video,
        -- Basit puan: etkileşim × yarı-ömür (72s) × coğrafya × tazelik.
        (
          (c.like_count + c.comment_count * 2 + c.save_count * 2) + 1
        )
          * power(
              0.5,
              greatest(
                extract(epoch from (now() - c.created_at)) / 3600.0, 0
              ) / 72.0
            )
          * (1 + public.tz_explore_geo_boost(c.city))
          * (1 + case
              when c.created_at > now() - interval '24 hours' then 0.8
              when c.created_at > now() - interval '7 days' then 0.3
              else 0
            end)
          as rank_score
      from cand c
      where public.tz_explore_visible(c, v_me)
    ),
    ranked as (
      select
        s.*,
        row_number() over (
          partition by s.author_id
          order by s.rank_score desc, s.created_at desc, s.id desc
        ) as author_rn,
        row_number() over (
          partition by s.has_video
          order by s.rank_score desc, s.created_at desc, s.id desc
        ) as type_pos,
        v_me is not null
          and exists (
            select 1 from public.content_unique_views uv
            where uv.content_type = 'post'
              and uv.content_id = s.id
              and uv.viewer_user_id = v_me
          ) as seen
      from scored s
    ),
    ordered as (
      select
        r.id,
        row_number() over (
          order by
            r.seen,
            r.author_rn,
            ceil(r.type_pos::numeric / 2),
            r.rank_score desc,
            r.created_at desc,
            r.id desc
        ) as pos
      from ranked r
    )
    select jsonb_build_object(
      'items', coalesce(
        (
          select jsonb_agg(public.tz_post_json(o.id, v_me) order by o.pos)
          from ordered o
          where o.pos > v_offset and o.pos <= v_offset + v_limit
        ),
        '[]'::jsonb
      ),
      'has_more', exists (
        select 1 from ordered o where o.pos > v_offset + v_limit
      ),
      'total', (select count(*) from ordered)
    )
  );
end;
$$;
