-- 0274: Mekân sosyal sayfası ("Ben Buradayım" 2.0)
--
-- Mevcut yapı genişletilir: place_media.post_id (mekân fotoğrafı = post,
-- beğeni/yorum/şikâyet bedava), place_follows (mekân takibi), ve sayfa
-- RPC'leri: sosyal detay, hareketlilik istatistiği, fotoğraf galerisi,
-- mekân fotoğrafı ekleme, mekân paylaşımları, keşif modları.

begin;

-- ---------------------------------------------------------------------------
-- place_media.post_id: kullanıcı mekân fotoğrafı bir post olarak yaşar
-- ---------------------------------------------------------------------------
alter table public.place_media
  add column if not exists post_id uuid references public.posts (id) on delete cascade;

create index if not exists place_media_post_idx on public.place_media (post_id);

-- ---------------------------------------------------------------------------
-- place_follows: mekânı takip etme
-- ---------------------------------------------------------------------------
create table if not exists public.place_follows (
  place_id   uuid not null references public.places (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (place_id, user_id)
);

alter table public.place_follows enable row level security;
-- Tüm okuma/yazma RPC üzerinden; doğrudan erişim kapalı.

-- ---------------------------------------------------------------------------
-- place_social_detail: sayfa başlığı + sayaçlar tek turda
-- ---------------------------------------------------------------------------
create or replace function public.place_social_detail(p_place_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me    uuid := public.tz_require_uid();
  v_p     public.places%rowtype;
  v_cat   text;
  v_cslug text;
  v_dist  text;
  v_city  text;
begin
  select * into v_p from public.places where id = p_place_id and status = 'published';
  if not found then
    raise exception 'place_not_found' using errcode = 'P0002';
  end if;

  select c.name, c.slug into v_cat, v_cslug
    from public.place_categories c where c.id = v_p.category_id;
  select d.name into v_dist from public.districts d where d.id = v_p.district_id;
  select ci.name into v_city from public.cities ci where ci.id = v_p.city_id;

  return jsonb_build_object(
    'id', v_p.id,
    'name', v_p.name,
    'slug', v_p.slug,
    'category_slug', v_cslug,
    'category_name', v_cat,
    'district', v_dist,
    'city', v_city,
    'address', case when v_p.address_public then v_p.address else null end,
    'lat', v_p.lat,
    'lng', v_p.lng,
    'is_verified', v_p.is_verified,
    'rating', v_p.rating_avg,
    'review_count', v_p.review_count,
    'cover_path', v_p.cover_path,
    'opening_hours', v_p.opening_hours,
    'active_now', (
      select count(*)::int
        from public.activities a
        join public.posts ap on ap.id = a.post_id
        join public.profiles apr on apr.id = a.user_id
       where a.place_id = v_p.id
         and a.ended_at is null
         and a.expires_at > now()
         and ap.moderation_status = 'visible'
         and apr.account_status = 'active'
         and not public.is_blocked(v_me, a.user_id)
         and (ap.visibility = 'public' or ap.author_id = v_me or public.is_following(ap.author_id))
    ),
    'checkins_today', (
      select count(*)::int
        from public.activities a
        join public.posts ap on ap.id = a.post_id
       where a.place_id = v_p.id and ap.moderation_status = 'visible'
         and a.created_at >= date_trunc('day', now())
    ),
    'checkins_7d', (
      select count(*)::int
        from public.activities a
        join public.posts ap on ap.id = a.post_id
       where a.place_id = v_p.id and ap.moderation_status = 'visible'
         and a.created_at >= now() - interval '7 days'
    ),
    'checkins_30d', (
      select count(*)::int
        from public.activities a
        join public.posts ap on ap.id = a.post_id
       where a.place_id = v_p.id and ap.moderation_status = 'visible'
         and a.created_at >= now() - interval '30 days'
    ),
    'checkins_total', (
      select count(*)::int
        from public.activities a
        join public.posts ap on ap.id = a.post_id
       where a.place_id = v_p.id and ap.moderation_status = 'visible'
    ),
    'last_checkin_at', (
      select max(a.created_at)
        from public.activities a
        join public.posts ap on ap.id = a.post_id
       where a.place_id = v_p.id and ap.moderation_status = 'visible'
    ),
    'photos_count', (
      select count(*)::int
        from public.place_media m
       where m.place_id = v_p.id and m.status = 'approved' and m.kind = 'image'
    ),
    'followers_count', (
      select count(*)::int from public.place_follows f where f.place_id = v_p.id
    ),
    'viewer_follows', exists (
      select 1 from public.place_follows f
       where f.place_id = v_p.id and f.user_id = v_me
    )
  );
end;
$$;

revoke all on function public.place_social_detail(uuid) from public, anon;
grant execute on function public.place_social_detail(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- place_activity_stats: saatlik + günlük hareketlilik (gerçek veri)
-- ---------------------------------------------------------------------------
create or replace function public.place_activity_stats(p_place_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me    uuid := public.tz_require_uid();
  v_total integer;
begin
  if not exists (select 1 from public.places where id = p_place_id and status = 'published') then
    raise exception 'place_not_found' using errcode = 'P0002';
  end if;

  select count(*)::int into v_total
    from public.activities a
    join public.posts ap on ap.id = a.post_id
   where a.place_id = p_place_id and ap.moderation_status = 'visible'
     and a.created_at >= now() - interval '90 days';

  return jsonb_build_object(
    'place_id', p_place_id,
    'sample_90d', v_total,
    -- Spec dilimleri: 09-12, 12-15, 15-18, 18-21, 21+ (+ gece için 00-09)
    'hourly', (
      select jsonb_agg(jsonb_build_object('bucket', b.bucket, 'count', b.cnt) order by b.ord)
      from (
        select b.bucket, b.ord, coalesce((
          select count(*)::int from public.activities a
            join public.posts ap on ap.id = a.post_id
           where a.place_id = p_place_id and ap.moderation_status = 'visible'
             and a.created_at >= now() - interval '90 days'
             and extract(hour from a.created_at) >= b.h_from
             and extract(hour from a.created_at) < b.h_to
        ), 0) as cnt
        from (values
          ('00-09', 0, 9, 0),
          ('09-12', 9, 12, 1),
          ('12-15', 12, 15, 2),
          ('15-18', 15, 18, 3),
          ('18-21', 18, 21, 4),
          ('21+', 21, 24, 5)
        ) b(bucket, h_from, h_to, ord)
      ) b
    ),
    'weekly', (
      select jsonb_agg(jsonb_build_object('day', d.dow, 'count', d.cnt) order by d.dow)
      from (
        select d.dow, coalesce((
          select count(*)::int from public.activities a
            join public.posts ap on ap.id = a.post_id
           where a.place_id = p_place_id and ap.moderation_status = 'visible'
             and a.created_at >= now() - interval '90 days'
             and extract(isodow from a.created_at) = d.dow
        ), 0) as cnt
        from generate_series(1, 7) d(dow)
      ) d
    )
  );
end;
$$;

revoke all on function public.place_activity_stats(uuid) from public, anon;
grant execute on function public.place_activity_stats(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- place_media_list: mekân fotoğraf galerisi (onaylı, yeni→eski)
-- ---------------------------------------------------------------------------
create or replace function public.place_media_list(
  p_place_id uuid,
  p_cursor   timestamptz default null,
  p_limit    integer default 30
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me    uuid := public.tz_require_uid();
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 60);
  v_items jsonb;
  v_next  timestamptz;
begin
  if not exists (select 1 from public.places where id = p_place_id and status = 'published') then
    raise exception 'place_not_found' using errcode = 'P0002';
  end if;

  with base as (
    select m.id, m.post_id, m.storage_path, m.thumb_path, m.caption,
           m.width, m.height, m.kind, m.created_at,
           pr.username, pr.first_name, pr.last_name, pr.avatar_path,
           m.uploader_id = v_me as mine,
           po.like_count, po.comment_count
      from public.place_media m
      join public.profiles pr on pr.id = m.uploader_id
      left join public.posts po on po.id = m.post_id
     where m.place_id = p_place_id
       and m.status = 'approved'
       and (p_cursor is null or m.created_at < p_cursor)
       and not public.is_blocked(v_me, m.uploader_id)
     order by m.created_at desc
     limit v_limit + 1
  ),
  numbered as (
    select b.*, row_number() over (order by b.created_at desc) as rn from base b
  )
  select
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', n.id, 'post_id', n.post_id, 'storage_path', n.storage_path,
        'thumb_path', n.thumb_path, 'caption', n.caption,
        'width', n.width, 'height', n.height, 'kind', n.kind,
        'username', n.username, 'first_name', n.first_name, 'last_name', n.last_name,
        'avatar_path', n.avatar_path, 'mine', n.mine,
        'like_count', n.like_count, 'comment_count', n.comment_count,
        'created_at', n.created_at
      ) order by n.rn)
      from numbered n where n.rn <= v_limit
    ), '[]'::jsonb),
    (select max(n.created_at) from numbered n where n.rn <= v_limit)
  into v_items, v_next;

  return jsonb_build_object('items', v_items, 'next_cursor', v_next);
end;
$$;

revoke all on function public.place_media_list(uuid, timestamptz, integer) from public, anon;
grant execute on function public.place_media_list(uuid, timestamptz, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- place_media_add: kullanıcı mekân fotoğrafı = post + place_media bağları.
-- Medya öğeleri feed_create_post formatında gelir; her fotoğraf için ayrı
-- place_media satırı post_id'ye bağlanır (sosyal işlemler post üzerinden).
-- ---------------------------------------------------------------------------
create or replace function public.place_media_add(
  p_place_id uuid,
  p_caption  text default null,
  p_media    jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := public.tz_require_uid();
  v_post_id uuid;
  v_caption text := nullif(trim(coalesce(p_caption, '')), '');
  v_photos  integer := 0;
  v_item    jsonb;
begin
  if not exists (select 1 from public.places where id = p_place_id and status = 'published') then
    raise exception 'place_not_found' using errcode = 'P0002';
  end if;

  -- Yalnızca görsel kabul edilir; en az bir fotoğraf zorunlu.
  select count(*) into v_photos
    from jsonb_array_elements(coalesce(p_media, '[]'::jsonb)) m
   where m ->> 'media_type' = 'image';
  if v_photos = 0 then
    raise exception 'media_required' using errcode = '22023';
  end if;
  if v_photos > 10 then
    raise exception 'too_many_media' using errcode = '22023';
  end if;

  perform public.safety_check_rate('place_media_add', 20, interval '1 day');

  -- Açıklama boşsa gövde mekân bağlamından üretilir (feed boş gövde istemez).
  v_post_id := (public.feed_create_post(
    coalesce(v_caption, '📍 Mekân fotoğrafı'),
    p_media, 'public', null
  ) ->> 'id')::uuid;

  for v_item in
    select m.value
      from jsonb_array_elements(p_media) m
      join public.post_media pm
        on pm.post_id = v_post_id
       and pm.storage_path = m.value ->> 'storage_path'
  loop
    insert into public.place_media (
      place_id, uploader_id, kind, storage_path, thumb_path, caption,
      width, height, sort_order, status, post_id
    ) values (
      p_place_id, v_uid, 'image', v_item ->> 'storage_path',
      v_item ->> 'thumbnail_path', left(v_caption, 300),
      nullif(v_item ->> 'width', '')::int, nullif(v_item ->> 'height', '')::int,
      0, 'approved', v_post_id
    );
  end loop;

  perform public.safety_log_activity(v_uid, 'place.media_added',
    jsonb_build_object('place_id', p_place_id, 'post_id', v_post_id, 'photos', v_photos), 'app');

  return jsonb_build_object('post_id', v_post_id, 'photos', v_photos);
end;
$$;

revoke all on function public.place_media_add(uuid, text, jsonb) from public, anon;
grant execute on function public.place_media_add(uuid, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- place_posts: mekândaki sosyal paylaşımlar (check-in'ler + fotoğraf
-- paylaşımları tek akışta, yeni→eski)
-- ---------------------------------------------------------------------------
create or replace function public.place_posts(
  p_place_id uuid,
  p_cursor   timestamptz default null,
  p_limit    integer default 12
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
  v_items jsonb;
  v_next  timestamptz;
begin
  if not exists (select 1 from public.places where id = p_place_id and status = 'published') then
    raise exception 'place_not_found' using errcode = 'P0002';
  end if;

  with base as (
    select p.id, p.created_at
      from public.posts p
      join public.profiles pr on pr.id = p.author_id
     where p.moderation_status = 'visible'
       and pr.account_status = 'active'
       and not public.is_blocked(v_me, p.author_id)
       and (p.visibility = 'public' or p.author_id = v_me or public.is_following(p.author_id))
       and (
         exists (select 1 from public.activities a where a.post_id = p.id and a.place_id = p_place_id)
         or exists (select 1 from public.place_media m where m.post_id = p.id and m.place_id = p_place_id)
       )
       and (p_cursor is null or p.created_at < p_cursor)
     order by p.created_at desc
     limit v_limit + 1
  ),
  numbered as (
    select b.*, row_number() over (order by b.created_at desc) as rn from base b
  )
  select
    coalesce((
      select jsonb_agg(public.tz_post_json(n.id, v_me) order by n.rn)
      from numbered n where n.rn <= v_limit
    ), '[]'::jsonb),
    (select max(n.created_at) from numbered n where n.rn <= v_limit)
  into v_items, v_next;

  return jsonb_build_object('items', v_items, 'next_cursor', v_next);
end;
$$;

revoke all on function public.place_posts(uuid, timestamptz, integer) from public, anon;
grant execute on function public.place_posts(uuid, timestamptz, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- place_follow_toggle: mekân takibi
-- ---------------------------------------------------------------------------
create or replace function public.place_follow_toggle(p_place_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid       uuid := public.tz_require_uid();
  v_following boolean;
begin
  if not exists (select 1 from public.places where id = p_place_id and status = 'published') then
    raise exception 'place_not_found' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.place_follows where place_id = p_place_id and user_id = v_uid) then
    delete from public.place_follows where place_id = p_place_id and user_id = v_uid;
    v_following := false;
  else
    insert into public.place_follows (place_id, user_id) values (p_place_id, v_uid);
    v_following := true;
  end if;

  return jsonb_build_object(
    'following', v_following,
    'followers_count', (select count(*)::int from public.place_follows where place_id = p_place_id)
  );
end;
$$;

revoke all on function public.place_follow_toggle(uuid) from public, anon;
grant execute on function public.place_follow_toggle(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- place_discovery: mekân keşif modları (near/active/new/popular/friends)
-- ---------------------------------------------------------------------------
create or replace function public.place_discovery(
  p_lat        double precision default null,
  p_lng        double precision default null,
  p_mode       text default 'near',
  p_radius_m   integer default 10000,
  p_limit      integer default 30
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_me     uuid := public.tz_require_uid();
  v_mode   text := coalesce(nullif(trim(p_mode), ''), 'near');
  v_limit  integer := least(greatest(coalesce(p_limit, 30), 1), 60);
  v_radius integer := least(greatest(coalesce(p_radius_m, 10000), 500), 40000);
  v_center geography;
begin
  if v_mode not in ('near', 'active', 'new', 'popular', 'friends') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  if p_lat is not null and p_lng is not null
     and p_lat between -90 and 90 and p_lng between -180 and 180 then
    v_center := st_setsrid(st_makepoint(p_lng, p_lat), 4326)::geography;
  end if;

  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(item order by t.sort_key asc nulls last, t.created_at desc)
      from (
        select jsonb_build_object(
          'id', p.id, 'name', p.name,
          'category_slug', c.slug, 'category_name', c.name, 'icon', c.icon,
          'district', d.name,
          'lat', p.lat, 'lng', p.lng,
          'distance_m', case when v_center is not null
            then round(st_distance(p.geog, v_center))::int end,
          'is_verified', p.is_verified,
          'rating', p.rating_avg, 'review_count', p.review_count,
          'cover_path', p.cover_path,
          'checkins_total', stats.total,
          'active_now', stats.active,
          'friends_here', stats.friends,
          'last_checkin_at', stats.last_at
        ) as item,
        case v_mode
          when 'active' then -stats.active
          when 'new' then -extract(epoch from p.created_at)::int
          when 'popular' then -stats.total
          when 'friends' then -stats.friends
          else case when v_center is not null then round(st_distance(p.geog, v_center))::int end
        end as sort_key,
        p.created_at
        from public.places p
        left join public.place_categories c on c.id = p.category_id
        left join public.districts d on d.id = p.district_id
        cross join lateral (
          select
            count(*) filter (where ap.moderation_status = 'visible')::int as total,
            count(*) filter (
              where a.ended_at is null and a.expires_at > now()
                and ap.moderation_status = 'visible'
                and apr.account_status = 'active'
                and not public.is_blocked(v_me, a.user_id)
                and (ap.visibility = 'public' or ap.author_id = v_me or public.is_following(ap.author_id))
            )::int as active,
            count(*) filter (
              where a.ended_at is null and a.expires_at > now()
                and ap.moderation_status = 'visible'
                and apr.account_status = 'active'
                and not public.is_blocked(v_me, a.user_id)
                and (ap.visibility = 'public' or ap.author_id = v_me or public.is_following(ap.author_id))
                and public.is_following(a.user_id)
            )::int as friends,
            max(a.created_at) filter (where ap.moderation_status = 'visible') as last_at
          from public.activities a
          join public.posts ap on ap.id = a.post_id
          join public.profiles apr on apr.id = a.user_id
          where a.place_id = p.id
        ) stats
        where p.status = 'published'
          and (v_center is null or st_dwithin(p.geog, v_center, v_radius))
          and (
            v_mode <> 'friends'
            or exists (
              select 1 from public.activities a
                join public.posts ap on ap.id = a.post_id
               where a.place_id = p.id
                 and a.ended_at is null and a.expires_at > now()
                 and ap.moderation_status = 'visible'
                 and (ap.visibility = 'public' or ap.author_id = v_me)
                 and not public.is_blocked(v_me, a.user_id)
                 and public.is_following(a.user_id)
            )
          )
        order by 2 asc nulls last
        limit v_limit
      ) t
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.place_discovery(double precision, double precision, text, integer, integer) from public, anon;
grant execute on function public.place_discovery(double precision, double precision, text, integer, integer) to authenticated;

commit;
