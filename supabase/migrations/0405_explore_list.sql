-- ---------------------------------------------------------------------------
-- 0405 — Keşfet içerik seçimi + sıralama (arka plan; tasarım değişmez)
--
-- Önceki durum: keşfet ızgarası feed_list('popular') çekip istemcide eliyordu;
-- coğrafi öncelik, izlenme geçmişi, yazar/medya-türü dengeleme yoktu ve
-- 'popular' filtresi 30 günle sınırlıydı (eski içerik hiç gelmezdi).
--
-- Yeni sistem:
--   * Adaylar: görünür + feed yüzeyi + görsel medyalı gönderiler; aktivite,
--     canlı gelişme, AI haber ve kaynak-haber gönderileri elenir.
--   * Puan: (etkileşim + 1) × yarı-ömür azalması (72s) × coğrafi güçlendirme
--     × tazelik güçlendirmesi. Basit, açıklanabilir — ağır öneri yok.
--   * Coğrafya: Trabzon > Trabzon ilçeleri > Karadeniz > Türkiye geneli —
--     sert filtre değil, kademeli güçlendirme; içerik azlığında boş kalmaz.
--   * Çeşitlilik: author_rn (yazar başına sıra) aynı yazarın arka arkaya
--     gelmesini engeller; type_pos çiftleri fotoğraf/video dengesini kurar.
--   * Geçmiş: content_unique_views'de görülmüş gönderiler görülmemişlerin
--     arkasına düşer ama listeden silinmez (içerik azsa yine sunulur).
--   * Sayfalama: deterministik sıralama üzerinde offset; istemci id ile
--     tekilleştirir (skor kayması tekrarı zaten telafi ediliyor).
-- ---------------------------------------------------------------------------

-- Coğrafi güçlendirme: serbest metin city alanında kademeli puan.
create or replace function public.tz_explore_geo_boost(p_city text)
returns numeric
language sql
immutable
set search_path = public
as $$
  select case
    when p_city is null or btrim(p_city) = '' then 0.0
    when lower(btrim(p_city)) like '%trabzon%' then 1.0
    -- Trabzon ilçeleri (hem Türkçe karakterli hem ASCII yazımlar)
    when lower(btrim(p_city)) = any (array[
      'ortahisar','akçaabat','akcaabat','yomra','arsin','araklı','arakli','of',
      'sürmene','surmene','maçka','macka','vakfıkebir','vakfikebir','beşikdüzü',
      'besikduzu','tonya','çarşıbaşı','carsibasi','düzköy','duzkoy',
      'şalpazarı','salpazari','çaykara','caykara','dernekpazarı','dernekpazari',
      'köprübaşı','koprubasi','hayrat'
    ]) then 0.7
    -- Karadeniz bölgesi illeri
    when lower(btrim(p_city)) = any (array[
      'rize','artvin','giresun','ordu','samsun','gümüşhane','gumushane',
      'bayburt','sinop','kastamonu','zonguldak','bartın','bartin',
      'karabük','karabuk','çorum','corum','amasya','tokat','bolu',
      'düzce','duzce'
    ]) then 0.35
    else 0.0
  end;
$$;

-- Aday gönderi kuralı (izleyiciden bağımsız kısım): iki RPC de aynı filtreyi
-- paylaşır — 'post' tipindeki dış içerikler (aktivite/haber/gelişme) keşfete
-- hiç giremez.
create or replace function public.tz_is_explore_post(p public.posts)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p.moderation_status = 'visible'
    and p.surface = 'feed'
    and p.archived_at is null
    and exists (
      select 1 from public.post_media m
      where m.post_id = p.id and m.media_type in ('image', 'video')
    )
    and not exists (
      select 1 from public.activities a where a.post_id = p.id
    )
    and not exists (
      select 1 from public.live_news ln where ln.post_id = p.id
    )
    and not exists (
      select 1 from public.ai_news_publications np
      where np.post_id = p.id and np.status = 'published'
    )
    and not exists (
      select 1 from public.news_publication_links l
      where l.post_id = p.id and l.status = 'published'
    );
$$;

-- İzleyiciye bağlı görünürlük kapısı: feed_list'teki 'popular' koşullarıyla
-- aynı (aktif yazar, engel yok, görünürlük, çocuk koruması) + aday kuralı.
create or replace function public.tz_explore_visible(p public.posts, p_me uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.tz_is_explore_post(p)
    and exists (
      select 1 from public.profiles pr
      where pr.id = p.author_id and pr.account_status = 'active'
    )
    and not public.is_blocked(p_me, p.author_id)
    and (
      p.visibility = 'public'
      or p.author_id = p_me
      or public.is_following(p.author_id)
    )
    and (
      p.author_id = p_me
      or public.is_admin()
      or not public.safety_is_child_protected(p.author_id)
      or public.are_friends(p_me, p.author_id)
    );
$$;

-- Ana liste: sıralanmış sayfa + has_more + toplam aday sayısı.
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
    with scored as (
      select
        p.id,
        p.author_id,
        p.created_at,
        exists (
          select 1 from public.post_media m
          where m.post_id = p.id and m.media_type = 'video'
        ) as has_video,
        -- Basit puan: etkileşim × yarı-ömür (72s) × coğrafya × tazelik.
        -- Eski gönderi yasak değil: skoru düşer ama listede kalır.
        (
          (p.like_count + p.comment_count * 2 + p.save_count * 2) + 1
        )
          * power(
              0.5,
              greatest(
                extract(epoch from (now() - p.created_at)) / 3600.0, 0
              ) / 72.0
            )
          * (1 + public.tz_explore_geo_boost(p.city))
          * (1 + case
              when p.created_at > now() - interval '24 hours' then 0.8
              when p.created_at > now() - interval '7 days' then 0.3
              else 0
            end)
          as rank_score
      from public.posts p
      where public.tz_explore_visible(p, v_me)
    ),
    ranked as (
      select
        s.*,
        -- Yazar çeşitliliği: her yazarın en iyi gönderisi önce; aynı yazarın
        -- ikincisi ancak tüm yazarların ilki bittikten sonra gelir.
        row_number() over (
          partition by s.author_id
          order by s.rank_score desc, s.created_at desc, s.id desc
        ) as author_rn,
        -- Medya dengesi: tür içi sıra; çiftler halinde karıştırılır.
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

-- Arka plan yenilik sayacı: keşfet açıkken en son gösterilen gönderiden
-- yeni uygun içerik var mı diye sorar; istemci "Yeni gönderiler" hapını
-- gösterir (liste kaydırma sırasında aniden değişmez).
create or replace function public.explore_new_count(p_since timestamptz)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer
  from public.posts p
  where public.tz_explore_visible(p, public.tz_require_uid())
    and p.created_at > coalesce(p_since, '-infinity'::timestamptz);
$$;

revoke all on function public.tz_explore_geo_boost(text) from public, anon, authenticated;
revoke all on function public.tz_is_explore_post(posts) from public, anon, authenticated;
revoke all on function public.tz_explore_visible(posts, uuid) from public, anon, authenticated;
revoke all on function public.explore_list(integer, integer) from public, anon;
revoke all on function public.explore_new_count(timestamptz) from public, anon;
grant execute on function public.explore_list(integer, integer) to authenticated;
grant execute on function public.explore_new_count(timestamptz) to authenticated;
