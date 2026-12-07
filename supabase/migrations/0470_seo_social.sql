-- 0470_seo_social.sql
-- Herkese açık gönderi ve Reels'lerin arama motorlarında indekslenebilmesi
-- için anonimin çağırabildiği, yalnızca herkese açık içeriği döndüren RPC'ler.
--
-- `feed_get_post` / `reel_get` authenticated ister; `share_card` ise yalnızca
-- paylaşım kartı için kısa önizleme üretir. Bu fonksiyonlar `/post/:id` ve
-- `/reel/:id` sunucu tarafı render'ının ve `sitemap-social.xml`'in ihtiyaç
-- duyduğu tam içeriği verir.
--
-- Kapsam dışı bırakılanlar (zaten kendi kanonik SEO sayfası olanlar):
--   * AI haber gönderileri        -> /haber/:slug
--   * kaynak haber gönderileri    -> /haber/:slug
--   * canlı gelişme gönderileri   -> /anlik-haber/:id
--   * canlı gelişmeye bağlı reel'ler -> /anlik-haber/:id
--   * repost'lar                   -> özgün gönderinin /post/:id sayfası
--   * child-protected yazarlar    -> can_view_post gereği yalnızca arkadaşlara

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Tek gönderi (SEO render)
-- ---------------------------------------------------------------------------
create or replace function public.seo_social_post(p_post_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, extensions
as $$
  select jsonb_build_object(
    'id', p.id,
    'author_name', nullif(btrim(concat_ws(' ', pr.first_name, pr.last_name)), ''),
    'author_username', pr.username::text,
    'author_avatar_path', pr.avatar_path,
    'body', p.body,
    'city', p.city,
    'surface', p.surface,
    'is_edited', p.is_edited,
    'created_at', p.created_at,
    'updated_at', p.updated_at,
    'like_count', p.like_count,
    'comment_count', p.comment_count,
    'share_count', p.share_count,
    'place_label', (
      select a.place_label
      from public.activities a
      where a.post_id = p.id
      limit 1
    ),
    'media', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'media_type', m.media_type,
            'storage_path', m.storage_path,
            'thumbnail_path', m.thumbnail_path,
            'width', m.width,
            'height', m.height,
            'duration_ms', m.duration_ms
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
  where p.id = p_post_id
    and p.visibility = 'public'
    and p.moderation_status = 'visible'
    and p.archived_at is null
    and p.is_repost = false
    and pr.account_status = 'active'
    and not public.safety_is_child_protected(pr.id)
    and not exists (
      select 1
      from public.profile_settings s
      where s.user_id = pr.id
        and s.profile_visibility <> 'public'
    )
    and not exists (
      select 1 from public.live_news ln where ln.post_id = p.id
    )
    and not exists (
      select 1
      from public.ai_news_publications ap
      where ap.post_id = p.id
        and ap.status = 'published'
    )
    and not exists (
      select 1
      from public.news_publication_links npl
      where npl.post_id = p.id
        and npl.status = 'published'
    )
  limit 1;
$$;

revoke all on function public.seo_social_post(uuid) from public, anon, authenticated;
grant execute on function public.seo_social_post(uuid) to anon, authenticated, service_role;

comment on function public.seo_social_post(uuid) is
  'SEO/önizleme: herkese açık gönderinin tüm içeriği. Özel/kaldırılmış/repost/haber içeriğinde null.';

-- ---------------------------------------------------------------------------
-- 2. Tek reel (SEO render)
-- ---------------------------------------------------------------------------
create or replace function public.seo_social_reel(p_reel_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, extensions
as $$
  select jsonb_build_object(
    'id', r.id,
    'author_name', nullif(btrim(concat_ws(' ', pr.first_name, pr.last_name)), ''),
    'author_username', pr.username::text,
    'author_avatar_path', pr.avatar_path,
    'caption', r.caption,
    'audio_title', r.audio_title,
    'video_path', r.video_path,
    'cover_path', r.cover_path,
    'storage_bucket', r.storage_bucket,
    'duration_ms', r.duration_ms,
    'width', r.width,
    'height', r.height,
    'view_count', r.view_count,
    'like_count', r.like_count,
    'comment_count', r.comment_count,
    'is_edited', r.is_edited,
    'created_at', r.created_at,
    'updated_at', r.updated_at
  )
  from public.reels r
    join public.profiles pr on pr.id = r.author_id
  where r.id = p_reel_id
    and r.moderation_status = 'visible'
    and r.status = 'ready'
    and r.live_news_id is null
    and pr.account_status = 'active'
    and not public.safety_is_child_protected(pr.id)
    and not exists (
      select 1
      from public.profile_settings s
      where s.user_id = pr.id
        and s.profile_visibility <> 'public'
    )
  limit 1;
$$;

revoke all on function public.seo_social_reel(uuid) from public, anon, authenticated;
grant execute on function public.seo_social_reel(uuid) to anon, authenticated, service_role;

comment on function public.seo_social_reel(uuid) is
  'SEO/önizleme: yayındaki Reels videosunun herkese açık alanları. Bulunamazsa null.';

-- ---------------------------------------------------------------------------
-- 3. Sitemap için herkese açık gönderi/reel adresleri
-- ---------------------------------------------------------------------------
create or replace function public.seo_social_urls(
  p_limit integer default 5000,
  p_offset integer default 0
)
returns table (kind text, content_id uuid, updated_at timestamptz)
language sql
stable
security definer
set search_path = public, extensions
as $$
  with rows as (
    select
      'post'::text as kind,
      p.id as content_id,
      coalesce(p.updated_at, p.created_at) as updated_at,
      p.created_at as sort_at
    from public.posts p
      join public.profiles pr on pr.id = p.author_id
    where p.visibility = 'public'
      and p.moderation_status = 'visible'
      and p.archived_at is null
      and p.is_repost = false
      and pr.account_status = 'active'
      and not public.safety_is_child_protected(pr.id)
      and not exists (
        select 1
        from public.profile_settings s
        where s.user_id = pr.id
          and s.profile_visibility <> 'public'
      )
      and not exists (
        select 1 from public.live_news ln where ln.post_id = p.id
      )
      and not exists (
        select 1
        from public.ai_news_publications ap
        where ap.post_id = p.id
          and ap.status = 'published'
      )
      and not exists (
        select 1
        from public.news_publication_links npl
        where npl.post_id = p.id
          and npl.status = 'published'
      )
    union all
    select
      'reel'::text as kind,
      r.id as content_id,
      coalesce(r.updated_at, r.created_at) as updated_at,
      r.created_at as sort_at
    from public.reels r
      join public.profiles pr on pr.id = r.author_id
    where r.moderation_status = 'visible'
      and r.status = 'ready'
      and r.live_news_id is null
      and pr.account_status = 'active'
      and not public.safety_is_child_protected(pr.id)
      and not exists (
        select 1
        from public.profile_settings s
        where s.user_id = pr.id
          and s.profile_visibility <> 'public'
      )
  )
  select kind, content_id, updated_at
  from rows
  order by sort_at desc nulls last, content_id
  limit least(greatest(coalesce(p_limit, 5000), 1), 20000)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

revoke all on function public.seo_social_urls(integer, integer) from public, anon, authenticated;
grant execute on function public.seo_social_urls(integer, integer) to anon, authenticated, service_role;

comment on function public.seo_social_urls(integer, integer) is
  'Sitemap: herkese açık gönderi ve reel adresleri (kind, id, updated_at).';
