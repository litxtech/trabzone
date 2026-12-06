-- 0414: "Hareketler" merkezi — kullanıcının kendi etkileşim geçmişi.
--
-- Tek tip öğe biçimi döndüren salt-okunur listeleme RPC'leri ve yalnızca
-- çağıranın kendi kayıtlarına dokunan toplu işlem RPC'leri. Yeni tablo yok;
-- mevcut post/reel/video etkileşim tabloları ve `content_unique_views`
-- görüntüleme günlüğü kullanılır.
--
-- Öğe biçimi (tüm listelerde aynı):
--   kind            'post' | 'reel' | 'video'
--   content_id      içerik uuid
--   ref_id          yorum id'si (yalnızca yorum listesinde dolu)
--   body            yorum metni veya içerik özeti
--   reply_to        yanıtlanan yorumun özeti (varsa)
--   at              işlem zamanı (beğenme/kaydetme/izleme/yorum tarihi)
--   edited          yorum düzenlendi mi
--   owner_username  içerik sahibi kullanıcı adı
--   owner_name      içerik sahibi görünen adı
--   owner_avatar_path
--   thumb_bucket    'posts' | 'reels' | 'videos' (istemci publicMediaUrl)
--   thumb_path      küçük önizleme yolu
--   media_kind      'image' | 'video' | 'audio' | null (rozet için)

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- Yardımcı: gönderi küçük önizlemesi (ilk medya; video ise kapak tercihi)
-- ---------------------------------------------------------------------------
create or replace function public.tz_post_thumb(p_post_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (
      select jsonb_build_object(
        'thumb_bucket', 'posts',
        'thumb_path', coalesce(m.thumbnail_path, m.storage_path),
        'media_kind', m.media_type
      )
      from public.post_media m
      where m.post_id = p_post_id
      order by m.sort_order asc
      limit 1
    ),
    '{}'::jsonb
  );
$$;

-- ---------------------------------------------------------------------------
-- 1) Yorumlarım — post + reel + video yorumlarım, tek liste
-- ---------------------------------------------------------------------------
create or replace function public.my_activity_comments(
  p_limit  integer default 40,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_limit int  := greatest(1, least(coalesce(p_limit, 40), 100));
  v_off   int  := greatest(0, coalesce(p_offset, 0));
  v_items jsonb;
  v_total int;
begin
  with mine as (
    select 'post'::text as kind,
           c.id as ref_id,
           c.post_id as content_id,
           c.body,
           c.parent_id,
           c.created_at,
           c.edited_at,
           p.author_id as owner_id
    from public.post_comments c
      join public.posts p on p.id = c.post_id
    where c.author_id = v_uid

    union all

    select 'reel',
           c.id,
           c.reel_id,
           c.body,
           c.parent_id,
           c.created_at,
           c.edited_at,
           r.author_id
    from public.reel_comments c
      join public.reels r on r.id = c.reel_id
    where c.author_id = v_uid

    union all

    select 'video',
           c.id,
           c.video_id,
           c.body,
           c.parent_id,
           c.created_at,
           null::timestamptz,
           v.author_id
    from public.video_comments c
      join public.videos v on v.id = c.video_id
    where c.author_id = v_uid
      and c.deleted_at is null
  ),
  counted as (
    select count(*) as n from mine
  ),
  page as (
    select * from mine order by created_at desc
    limit v_limit offset v_off
  )
  select
    coalesce(jsonb_agg(
      jsonb_build_object(
        'kind', pg.kind,
        'ref_id', pg.ref_id,
        'content_id', pg.content_id,
        'body', pg.body,
        'reply_to', (
          case pg.kind
            when 'post' then (select left(pc.body, 140) from public.post_comments pc where pc.id = pg.parent_id)
            when 'reel' then (select left(rc.body, 140) from public.reel_comments rc where rc.id = pg.parent_id)
            else (select left(vc.body, 140) from public.video_comments vc where vc.id = pg.parent_id)
          end
        ),
        'at', pg.created_at,
        'edited', pg.edited_at is not null,
        'owner_username', pr.username,
        'owner_name', trim(concat_ws(' ', pr.first_name, pr.last_name)),
        'owner_avatar_path', pr.avatar_path,
        'thumb_bucket', coalesce(thumb.obj ->> 'thumb_bucket', fb.thumb_bucket),
        'thumb_path', coalesce(thumb.obj ->> 'thumb_path', fb.thumb_path),
        'media_kind', coalesce(thumb.obj ->> 'media_kind', fb.media_kind)
      )
      order by pg.created_at desc
    ), '[]'::jsonb),
    (select n from counted)
  into v_items, v_total
  from page pg
    left join public.profiles pr on pr.id = pg.owner_id
    left join lateral (
      select public.tz_post_thumb(pg.content_id) as obj
      where pg.kind = 'post'
    ) thumb on true
    left join lateral (
      select case pg.kind
        when 'reel' then (select r.storage_bucket from public.reels r where r.id = pg.content_id)
        when 'video' then (select v.storage_bucket from public.videos v where v.id = pg.content_id)
        else null
      end as thumb_bucket,
      case pg.kind
        when 'reel' then (select r.cover_path from public.reels r where r.id = pg.content_id)
        when 'video' then (select v.cover_path from public.videos v where v.id = pg.content_id)
        else null
      end as thumb_path,
      case when pg.kind in ('reel','video') then 'video' else null end as media_kind
    ) fb on pg.kind in ('reel','video');

  return jsonb_build_object('items', v_items, 'total', coalesce(v_total, 0));
end;
$$;

-- ---------------------------------------------------------------------------
-- 2) Beğenilerim — beğendiğim post + reel + video içerikleri
-- ---------------------------------------------------------------------------
create or replace function public.my_activity_likes(
  p_limit  integer default 60,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_limit int  := greatest(1, least(coalesce(p_limit, 60), 150));
  v_off   int  := greatest(0, coalesce(p_offset, 0));
  v_items jsonb;
  v_total int;
begin
  with mine as (
    select 'post'::text as kind, l.post_id as content_id, l.created_at as at,
           p.author_id as owner_id, left(p.body, 160) as body
    from public.post_likes l join public.posts p on p.id = l.post_id
    where l.user_id = v_uid

    union all

    select 'reel', l.reel_id, l.created_at, r.author_id, left(r.caption, 160)
    from public.reel_likes l join public.reels r on r.id = l.reel_id
    where l.user_id = v_uid

    union all

    select 'video', l.video_id, l.created_at, v.author_id, left(v.title, 160)
    from public.video_likes l join public.videos v on v.id = l.video_id
    where l.user_id = v_uid
  ),
  counted as (select count(*) as n from mine),
  page as (select * from mine order by at desc limit v_limit offset v_off)
  select
    coalesce(jsonb_agg(
      jsonb_build_object(
        'kind', pg.kind,
        'content_id', pg.content_id,
        'body', pg.body,
        'at', pg.at,
        'owner_username', pr.username,
        'owner_name', trim(concat_ws(' ', pr.first_name, pr.last_name)),
        'owner_avatar_path', pr.avatar_path,
        'thumb_bucket', coalesce(thumb.obj ->> 'thumb_bucket', fb.thumb_bucket),
        'thumb_path', coalesce(thumb.obj ->> 'thumb_path', fb.thumb_path),
        'media_kind', coalesce(thumb.obj ->> 'media_kind', fb.media_kind)
      )
      order by pg.at desc
    ), '[]'::jsonb),
    (select n from counted)
  into v_items, v_total
  from page pg
    left join public.profiles pr on pr.id = pg.owner_id
    left join lateral (
      select public.tz_post_thumb(pg.content_id) as obj
      where pg.kind = 'post'
    ) thumb on true
    left join lateral (
      select case pg.kind
        when 'reel' then (select r.storage_bucket from public.reels r where r.id = pg.content_id)
        when 'video' then (select v.storage_bucket from public.videos v where v.id = pg.content_id)
        else null
      end as thumb_bucket,
      case pg.kind
        when 'reel' then (select r.cover_path from public.reels r where r.id = pg.content_id)
        when 'video' then (select v.cover_path from public.videos v where v.id = pg.content_id)
        else null
      end as thumb_path,
      case when pg.kind in ('reel','video') then 'video' else null end as media_kind
    ) fb on pg.kind in ('reel','video');

  return jsonb_build_object('items', v_items, 'total', coalesce(v_total, 0));
end;
$$;

-- ---------------------------------------------------------------------------
-- 3) Kaydedilenler — kaydettiğim post + reel + video içerikleri
-- ---------------------------------------------------------------------------
create or replace function public.my_activity_saved(
  p_limit  integer default 60,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_limit int  := greatest(1, least(coalesce(p_limit, 60), 150));
  v_off   int  := greatest(0, coalesce(p_offset, 0));
  v_items jsonb;
  v_total int;
begin
  with mine as (
    select 'post'::text as kind, s.post_id as content_id, s.created_at as at,
           p.author_id as owner_id, left(p.body, 160) as body
    from public.post_saves s join public.posts p on p.id = s.post_id
    where s.user_id = v_uid

    union all

    select 'reel', s.reel_id, s.created_at, r.author_id, left(r.caption, 160)
    from public.reel_saves s join public.reels r on r.id = s.reel_id
    where s.user_id = v_uid

    union all

    select 'video', s.video_id, s.created_at, v.author_id, left(v.title, 160)
    from public.video_saves s join public.videos v on v.id = s.video_id
    where s.user_id = v_uid
  ),
  counted as (select count(*) as n from mine),
  page as (select * from mine order by at desc limit v_limit offset v_off)
  select
    coalesce(jsonb_agg(
      jsonb_build_object(
        'kind', pg.kind,
        'content_id', pg.content_id,
        'body', pg.body,
        'at', pg.at,
        'owner_username', pr.username,
        'owner_name', trim(concat_ws(' ', pr.first_name, pr.last_name)),
        'owner_avatar_path', pr.avatar_path,
        'thumb_bucket', coalesce(thumb.obj ->> 'thumb_bucket', fb.thumb_bucket),
        'thumb_path', coalesce(thumb.obj ->> 'thumb_path', fb.thumb_path),
        'media_kind', coalesce(thumb.obj ->> 'media_kind', fb.media_kind)
      )
      order by pg.at desc
    ), '[]'::jsonb),
    (select n from counted)
  into v_items, v_total
  from page pg
    left join public.profiles pr on pr.id = pg.owner_id
    left join lateral (
      select public.tz_post_thumb(pg.content_id) as obj
      where pg.kind = 'post'
    ) thumb on true
    left join lateral (
      select case pg.kind
        when 'reel' then (select r.storage_bucket from public.reels r where r.id = pg.content_id)
        when 'video' then (select v.storage_bucket from public.videos v where v.id = pg.content_id)
        else null
      end as thumb_bucket,
      case pg.kind
        when 'reel' then (select r.cover_path from public.reels r where r.id = pg.content_id)
        when 'video' then (select v.cover_path from public.videos v where v.id = pg.content_id)
        else null
      end as thumb_path,
      case when pg.kind in ('reel','video') then 'video' else null end as media_kind
    ) fb on pg.kind in ('reel','video');

  return jsonb_build_object('items', v_items, 'total', coalesce(v_total, 0));
end;
$$;

-- ---------------------------------------------------------------------------
-- 4) İzlediklerim — gerçekten kaydedilen görüntüleme geçmişi.
--    Kaynaklar: content_unique_views (post/reel unique görüntüleme) +
--    reel_views (eski reel kayıtları) + video_views (uzun video, son izleme).
-- ---------------------------------------------------------------------------
create or replace function public.my_activity_views(
  p_limit  integer default 60,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_limit int  := greatest(1, least(coalesce(p_limit, 60), 150));
  v_off   int  := greatest(0, coalesce(p_offset, 0));
  v_items jsonb;
  v_total int;
begin
  with mine as (
    -- Tekil görüntüleme günlüğü (post + reel)
    select u.content_type as kind, u.content_id, u.first_viewed_at as at
    from public.content_unique_views u
    where u.viewer_user_id = v_uid
      and u.content_type in ('post', 'reel')

    union all

    -- content_unique_views öncesi reel kayıtları (çift göstermemek için)
    select 'reel', rv.reel_id, rv.viewed_at
    from public.reel_views rv
    where rv.viewer_id = v_uid
      and not exists (
        select 1 from public.content_unique_views u
        where u.viewer_user_id = v_uid
          and u.content_type = 'reel'
          and u.content_id = rv.reel_id
      )

    union all

    -- Uzun video izlemeleri (son izleme zamanı)
    select 'video', vv.video_id, vv.last_seen_at
    from public.video_views vv
    where vv.viewer_id = v_uid
  ),
  joined as (
    select m.kind, m.content_id, m.at,
           case m.kind
             when 'post' then (select p.author_id from public.posts p where p.id = m.content_id)
             when 'reel' then (select r.author_id from public.reels r where r.id = m.content_id)
             else (select v.author_id from public.videos v where v.id = m.content_id)
           end as owner_id,
           case m.kind
             when 'post' then (select left(p.body, 160) from public.posts p where p.id = m.content_id)
             when 'reel' then (select left(r.caption, 160) from public.reels r where r.id = m.content_id)
             else (select left(v.title, 160) from public.videos v where v.id = m.content_id)
           end as body
    from mine m
  ),
  alive as (
    -- Silinmiş içerikler listede boş satır bırakmasın.
    select * from joined where owner_id is not null
  ),
  counted as (select count(*) as n from alive),
  page as (select * from alive order by at desc limit v_limit offset v_off)
  select
    coalesce(jsonb_agg(
      jsonb_build_object(
        'kind', pg.kind,
        'content_id', pg.content_id,
        'body', pg.body,
        'at', pg.at,
        'owner_username', pr.username,
        'owner_name', trim(concat_ws(' ', pr.first_name, pr.last_name)),
        'owner_avatar_path', pr.avatar_path,
        'thumb_bucket', coalesce(thumb.obj ->> 'thumb_bucket', fb.thumb_bucket),
        'thumb_path', coalesce(thumb.obj ->> 'thumb_path', fb.thumb_path),
        'media_kind', coalesce(thumb.obj ->> 'media_kind', fb.media_kind)
      )
      order by pg.at desc
    ), '[]'::jsonb),
    (select n from counted)
  into v_items, v_total
  from page pg
    left join public.profiles pr on pr.id = pg.owner_id
    left join lateral (
      select public.tz_post_thumb(pg.content_id) as obj
      where pg.kind = 'post'
    ) thumb on true
    left join lateral (
      select case pg.kind
        when 'reel' then (select r.storage_bucket from public.reels r where r.id = pg.content_id)
        when 'video' then (select v.storage_bucket from public.videos v where v.id = pg.content_id)
        else null
      end as thumb_bucket,
      case pg.kind
        when 'reel' then (select r.cover_path from public.reels r where r.id = pg.content_id)
        when 'video' then (select v.cover_path from public.videos v where v.id = pg.content_id)
        else null
      end as thumb_path,
      case when pg.kind in ('reel','video') then 'video' else null end as media_kind
    ) fb on pg.kind in ('reel','video');

  return jsonb_build_object('items', v_items, 'total', coalesce(v_total, 0));
end;
$$;

-- ---------------------------------------------------------------------------
-- 5) Yeniden paylaşımlarım — is_repost gönderilerim
-- ---------------------------------------------------------------------------
create or replace function public.my_activity_reposts(
  p_limit  integer default 60,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_limit int  := greatest(1, least(coalesce(p_limit, 60), 150));
  v_off   int  := greatest(0, coalesce(p_offset, 0));
  v_items jsonb;
  v_total int;
begin
  with mine as (
    select p.id as content_id, p.created_at as at, left(p.body, 160) as body,
           src.id as src_id, src.author_id as owner_id,
           left(src.body, 160) as src_body
    from public.posts p
      left join public.posts src on src.id = p.repost_of_id
    where p.author_id = v_uid and p.is_repost
  ),
  counted as (select count(*) as n from mine),
  page as (select * from mine order by at desc limit v_limit offset v_off)
  select
    coalesce(jsonb_agg(
      jsonb_build_object(
        'kind', 'post',
        'content_id', pg.content_id,
        'body', coalesce(pg.body, pg.src_body),
        'at', pg.at,
        'owner_username', pr.username,
        'owner_name', trim(concat_ws(' ', pr.first_name, pr.last_name)),
        'owner_avatar_path', pr.avatar_path,
        'thumb_bucket', thumb.obj ->> 'thumb_bucket',
        'thumb_path', thumb.obj ->> 'thumb_path',
        'media_kind', thumb.obj ->> 'media_kind'
      )
      order by pg.at desc
    ), '[]'::jsonb),
    (select n from counted)
  into v_items, v_total
  from page pg
    left join public.profiles pr on pr.id = pg.owner_id
    left join lateral (
      select public.tz_post_thumb(coalesce(pg.src_id, pg.content_id)) as obj
    ) thumb on true;

  return jsonb_build_object('items', v_items, 'total', coalesce(v_total, 0));
end;
$$;

-- ---------------------------------------------------------------------------
-- 6) Toplu beğeni geri alma — yalnızca çağıranın satırları silinir.
--    p_items: [{"kind":"post|reel|video","id":"uuid"}, ...]
--    posts sayacı tetikleyicisiz tutulduğu için elle azaltılır; reel/video
--    sayaçları sync tetikleyicileriyle düşer.
-- ---------------------------------------------------------------------------
create or replace function public.my_activity_unlike(p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := public.tz_require_uid();
  v_post    uuid[] := '{}';
  v_reel    uuid[] := '{}';
  v_video   uuid[] := '{}';
  v_removed int := 0;
  v_n       int;
begin
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' then
    raise exception 'invalid_items' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 500 then
    raise exception 'too_many_items' using errcode = '22023';
  end if;

  select coalesce(array_agg((e ->> 'id')::uuid), '{}')
    into v_post
  from jsonb_array_elements(p_items) e
  where e ->> 'kind' = 'post';

  select coalesce(array_agg((e ->> 'id')::uuid), '{}')
    into v_reel
  from jsonb_array_elements(p_items) e
  where e ->> 'kind' = 'reel';

  select coalesce(array_agg((e ->> 'id')::uuid), '{}')
    into v_video
  from jsonb_array_elements(p_items) e
  where e ->> 'kind' = 'video';

  -- Silinecek post beğenisi sayısı sayaç düzeltmesinden önce alınır.
  select count(*) into v_n
  from public.post_likes l
  where l.user_id = v_uid and l.post_id = any(v_post);
  v_removed := v_removed + v_n;

  with del as (
    delete from public.post_likes l
    where l.user_id = v_uid and l.post_id = any(v_post)
    returning l.post_id
  ),
  dec as (
    select post_id, count(*) as n from del group by post_id
  )
  update public.posts p
     set like_count = greatest(p.like_count - dec.n, 0)
    from dec
   where p.id = dec.post_id;

  delete from public.reel_likes l where l.user_id = v_uid and l.reel_id = any(v_reel);
  get diagnostics v_n = row_count;
  v_removed := v_removed + v_n;

  delete from public.video_likes l where l.user_id = v_uid and l.video_id = any(v_video);
  get diagnostics v_n = row_count;
  v_removed := v_removed + v_n;

  return jsonb_build_object('removed', v_removed);
end;
$$;

-- ---------------------------------------------------------------------------
-- 7) Toplu kayıttan kaldırma — yalnızca çağıranın satırları.
-- ---------------------------------------------------------------------------
create or replace function public.my_activity_unsave(p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := public.tz_require_uid();
  v_post    uuid[] := '{}';
  v_reel    uuid[] := '{}';
  v_video   uuid[] := '{}';
  v_removed int := 0;
  v_n       int;
begin
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' then
    raise exception 'invalid_items' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 500 then
    raise exception 'too_many_items' using errcode = '22023';
  end if;

  select coalesce(array_agg((e ->> 'id')::uuid), '{}')
    into v_post
  from jsonb_array_elements(p_items) e
  where e ->> 'kind' = 'post';
  select coalesce(array_agg((e ->> 'id')::uuid), '{}')
    into v_reel
  from jsonb_array_elements(p_items) e
  where e ->> 'kind' = 'reel';
  select coalesce(array_agg((e ->> 'id')::uuid), '{}')
    into v_video
  from jsonb_array_elements(p_items) e
  where e ->> 'kind' = 'video';

  select count(*) into v_n
  from public.post_saves s
  where s.user_id = v_uid and s.post_id = any(v_post);
  v_removed := v_removed + v_n;

  with del as (
    delete from public.post_saves s
    where s.user_id = v_uid and s.post_id = any(v_post)
    returning s.post_id
  ),
  dec as (
    select post_id, count(*) as n from del group by post_id
  )
  update public.posts p
     set save_count = greatest(p.save_count - dec.n, 0)
    from dec
   where p.id = dec.post_id;

  delete from public.reel_saves s where s.user_id = v_uid and s.reel_id = any(v_reel);
  get diagnostics v_n = row_count;
  v_removed := v_removed + v_n;

  delete from public.video_saves s where s.user_id = v_uid and s.video_id = any(v_video);
  get diagnostics v_n = row_count;
  v_removed := v_removed + v_n;

  return jsonb_build_object('removed', v_removed);
end;
$$;

-- ---------------------------------------------------------------------------
-- 8) Toplu yorum silme — yalnızca kendi yorumlarım (içerik sahibi yetkisi
--    burada kasıtlı olarak verilmez; bu ekran kullanıcının kendi geçmişi).
--    video yorumları soft-delete (deleted_at) izler.
-- ---------------------------------------------------------------------------
create or replace function public.my_activity_delete_comments(p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := public.tz_require_uid();
  v_post    uuid[] := '{}';
  v_reel    uuid[] := '{}';
  v_video   uuid[] := '{}';
  v_removed int := 0;
  v_failed  int := 0;
  v_n       int;
  v_req     int;
begin
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' then
    raise exception 'invalid_items' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 500 then
    raise exception 'too_many_items' using errcode = '22023';
  end if;
  v_req := jsonb_array_length(p_items);

  select coalesce(array_agg((e ->> 'id')::uuid), '{}')
    into v_post
  from jsonb_array_elements(p_items) e
  where e ->> 'kind' = 'post';
  select coalesce(array_agg((e ->> 'id')::uuid), '{}')
    into v_reel
  from jsonb_array_elements(p_items) e
  where e ->> 'kind' = 'reel';
  select coalesce(array_agg((e ->> 'id')::uuid), '{}')
    into v_video
  from jsonb_array_elements(p_items) e
  where e ->> 'kind' = 'video';

  delete from public.post_comments c
   where c.id = any(v_post) and c.author_id = v_uid;
  get diagnostics v_n = row_count;
  v_removed := v_removed + v_n;

  delete from public.reel_comments c
   where c.id = any(v_reel) and c.author_id = v_uid;
  get diagnostics v_n = row_count;
  v_removed := v_removed + v_n;

  update public.video_comments c
     set deleted_at = now()
   where c.id = any(v_video)
     and c.author_id = v_uid
     and c.deleted_at is null;
  get diagnostics v_n = row_count;
  v_removed := v_removed + v_n;

  v_failed := greatest(v_req - v_removed, 0);
  return jsonb_build_object('removed', v_removed, 'failed', v_failed);
end;
$$;

-- ---------------------------------------------------------------------------
-- 9) İzleme geçmişi temizleme — p_items null ise tüm geçmiş silinir.
--    Yalnızca çağıranın görüntüleyen satırları kaldırılır; sayaç özetleri
--    (content_view_counters / view_count) geçmişe dönük tutulduğu için
--    içerik sayaçlarına dokunulmaz.
-- ---------------------------------------------------------------------------
create or replace function public.my_activity_clear_views(p_items jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := public.tz_require_uid();
  v_removed int := 0;
  v_n       int;
  v_post    uuid[] := '{}';
  v_reel    uuid[] := '{}';
  v_video   uuid[] := '{}';
begin
  if p_items is null then
    delete from public.content_unique_views u where u.viewer_user_id = v_uid;
    get diagnostics v_n = row_count;
    v_removed := v_removed + v_n;

    delete from public.reel_views rv where rv.viewer_id = v_uid;
    get diagnostics v_n = row_count;
    v_removed := v_removed + v_n;

    delete from public.video_views vv where vv.viewer_id = v_uid;
    get diagnostics v_n = row_count;
    v_removed := v_removed + v_n;

    return jsonb_build_object('removed', v_removed);
  end if;

  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 500 then
    raise exception 'invalid_items' using errcode = '22023';
  end if;

  select coalesce(array_agg((e ->> 'id')::uuid), '{}')
    into v_post
  from jsonb_array_elements(p_items) e
  where e ->> 'kind' = 'post';
  select coalesce(array_agg((e ->> 'id')::uuid), '{}')
    into v_reel
  from jsonb_array_elements(p_items) e
  where e ->> 'kind' = 'reel';
  select coalesce(array_agg((e ->> 'id')::uuid), '{}')
    into v_video
  from jsonb_array_elements(p_items) e
  where e ->> 'kind' = 'video';

  delete from public.content_unique_views u
   where u.viewer_user_id = v_uid
     and ((u.content_type = 'post' and u.content_id = any(v_post))
       or (u.content_type = 'reel' and u.content_id = any(v_reel)));
  get diagnostics v_n = row_count;
  v_removed := v_removed + v_n;

  delete from public.reel_views rv
   where rv.viewer_id = v_uid and rv.reel_id = any(v_reel);
  get diagnostics v_n = row_count;
  v_removed := v_removed + v_n;

  delete from public.video_views vv
   where vv.viewer_id = v_uid and vv.video_id = any(v_video);
  get diagnostics v_n = row_count;
  v_removed := v_removed + v_n;

  return jsonb_build_object('removed', v_removed);
end;
$$;

-- ---------------------------------------------------------------------------
-- 10) Yeniden paylaşım kaldırma — kendi repost gönderilerini siler.
-- ---------------------------------------------------------------------------
create or replace function public.my_activity_delete_posts(p_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := public.tz_require_uid();
  v_removed int := 0;
begin
  if p_ids is null or cardinality(p_ids) = 0 then
    return jsonb_build_object('removed', 0, 'failed', 0);
  end if;
  if cardinality(p_ids) > 500 then
    raise exception 'too_many_items' using errcode = '22023';
  end if;

  -- Yalnızca kendi repost'ları: normal gönderileri bu uçtan silmeye izin yok.
  delete from public.posts p
   where p.id = any(p_ids)
     and p.author_id = v_uid
     and p.is_repost;
  get diagnostics v_removed = row_count;

  return jsonb_build_object(
    'removed', v_removed,
    'failed', greatest(cardinality(p_ids) - v_removed, 0)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Yetkiler
-- ---------------------------------------------------------------------------
revoke all on function public.tz_post_thumb(uuid) from public, anon, authenticated;

revoke all on function public.my_activity_comments(integer, integer) from public, anon;
revoke all on function public.my_activity_likes(integer, integer) from public, anon;
revoke all on function public.my_activity_saved(integer, integer) from public, anon;
revoke all on function public.my_activity_views(integer, integer) from public, anon;
revoke all on function public.my_activity_reposts(integer, integer) from public, anon;
revoke all on function public.my_activity_unlike(jsonb) from public, anon;
revoke all on function public.my_activity_unsave(jsonb) from public, anon;
revoke all on function public.my_activity_delete_comments(jsonb) from public, anon;
revoke all on function public.my_activity_clear_views(jsonb) from public, anon;
revoke all on function public.my_activity_delete_posts(uuid[]) from public, anon;

grant execute on function public.my_activity_comments(integer, integer) to authenticated;
grant execute on function public.my_activity_likes(integer, integer) to authenticated;
grant execute on function public.my_activity_saved(integer, integer) to authenticated;
grant execute on function public.my_activity_views(integer, integer) to authenticated;
grant execute on function public.my_activity_reposts(integer, integer) to authenticated;
grant execute on function public.my_activity_unlike(jsonb) to authenticated;
grant execute on function public.my_activity_unsave(jsonb) to authenticated;
grant execute on function public.my_activity_delete_comments(jsonb) to authenticated;
grant execute on function public.my_activity_clear_views(jsonb) to authenticated;
grant execute on function public.my_activity_delete_posts(uuid[]) to authenticated;
