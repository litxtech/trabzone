-- ---------------------------------------------------------------------------
-- 0399 — Popülerliğe Göre Sıralı Reels Akışı (En Çok Beğeni ve İzlenme)
-- ---------------------------------------------------------------------------
set search_path = public, extensions;

-- Eski timestamptz imzalı fonksiyonu kaldır
drop function if exists public.reels_list(timestamptz, integer);

-- Reels popülerlik indeksi
create index if not exists idx_reels_engagement
  on public.reels (((like_count * 2) + coalesce(view_count, 0)) desc, created_at desc)
  where moderation_status = 'visible' and status = 'ready';

-- reels_list fonksiyonunu popülerlik sıralamasına göre güncelle
-- İstemci p_cursor parametresini (timestamptz veya integer offset formatında) geçebilir.
-- Geriye uyumluluk: Eğer cursor ISO timestamp ise veya integer offset ise iki durumu da destekler.
create or replace function public.reels_list(
  p_cursor text default null,
  p_limit  integer default 6
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me    uuid := public.tz_require_uid();
  v_limit integer := least(greatest(coalesce(p_limit, 6), 1), 20);
  v_offset integer := 0;
begin
  -- Cursor sayısal ise offset olarak kullan
  if p_cursor is not null and p_cursor ~ '^\d+$' then
    v_offset := p_cursor::integer;
  elsif p_cursor is not null then
    -- Eski timestamp cursor gelirse sıfırdan başla veya uyumluluk sağla
    v_offset := 0;
  end if;

  return (
    with ranked as (
      select
        r.id,
        r.created_at,
        ((r.like_count * 2) + coalesce(r.view_count, 0)) as score,
        row_number() over (
          order by
            r.is_featured desc,
            ((r.like_count * 2) + coalesce(r.view_count, 0)) desc,
            r.created_at desc
        ) as rn
      from public.reels r
        join public.profiles pr on pr.id = r.author_id
      where r.moderation_status = 'visible'
        and r.status = 'ready'
        and pr.account_status = 'active'
        and not public.is_blocked(v_me, r.author_id)
        and (
          r.author_id = v_me
          or public.is_admin()
          or not public.safety_is_child_protected(r.author_id)
          or public.are_friends(v_me, r.author_id)
        )
      order by
        r.is_featured desc,
        ((r.like_count * 2) + coalesce(r.view_count, 0)) desc,
        r.created_at desc
      limit v_limit + 1
      offset v_offset
    ),
    page as (
      select rk.id, rk.score, rk.rn
      from ranked rk
      limit v_limit
    ),
    total as (
      select count(*) as cnt from ranked
    )
    select jsonb_build_object(
      'items', coalesce(
        (
          select jsonb_agg(public.tz_reel_json(p.id, v_me) order by p.rn)
          from page p
        ),
        '[]'::jsonb
      ),
      'next_cursor', case
        when (select cnt from total) > v_limit then (v_offset + v_limit)::text
        else null
      end,
      'has_more', (select cnt from total) > v_limit
    )
  );
end;
$$;

revoke all on function public.reels_list(text, integer) from public, anon;
grant execute on function public.reels_list(text, integer) to authenticated;
