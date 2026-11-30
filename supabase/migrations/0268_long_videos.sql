-- 0268_long_videos.sql — Uzun video platformu.
--
-- Reels'in yanına üçüncü içerik türü olarak uzun video eklenir. Etkileşim
-- modeli mevcut kalıpları izler: ayrı sayaç tabloları + senkron tetikleyiciler
-- + tz_notify bildirimleri. Etkileşimler posts modelini taklit eder; yeni bir
-- bildirim kanalı veya tablo açılmaz.
--
-- İzlenme kuralları (sunucu doğrulamalı):
-- - video_view_start yalnızca oynatma başladığında çağrılır; aynı izleyici
--   için 4 saatlik pencere içindeki tekrarlar sayılmaz.
-- - Tekil izleyici = (video_id, viewer_key) çifti. Girişli kullanıcıda
--   viewer_key = auth.uid(); anonimde istemcinin rastgele anahtarıdır. Ham IP
--   veya cihaz parmak izi saklanmaz.
-- - video_watch_ping delta'yı 30 sn ile sınırlar; geri sarma max_position'u
--   düşürmez; %90+ izleme tamamlanma sayılır.

-- ============================================================
-- Tablolar
-- ============================================================

create table if not exists public.videos (
  id                uuid primary key default gen_random_uuid(),
  author_id         uuid not null references public.profiles (id) on delete cascade,
  title             text not null,
  description       text,
  video_path        text not null,
  cover_path        text,
  duration_ms       integer,
  width             integer,
  height            integer,
  size_bytes        bigint,
  storage_bucket    text not null default 'videos',
  visibility        text not null default 'public'
                    check (visibility in ('public', 'followers', 'private', 'draft')),
  category          text not null default 'other',
  tags              text[] not null default '{}',
  status            text not null default 'ready'
                    check (status in ('uploading', 'ready', 'archived', 'deleted')),
  moderation_status text not null default 'visible',
  comments_locked   boolean not null default false,
  like_count        integer not null default 0,
  comment_count     integer not null default 0,
  save_count        integer not null default 0,
  share_count       integer not null default 0,
  view_count        bigint not null default 0,
  unique_viewer_count bigint not null default 0,
  total_watch_seconds bigint not null default 0,
  published_at      timestamptz not null default now(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists videos_author_idx on public.videos (author_id, created_at desc);
create index if not exists videos_feed_idx on public.videos (created_at desc)
  where status = 'ready' and moderation_status = 'visible' and visibility in ('public', 'followers');
create index if not exists videos_category_idx on public.videos (category, created_at desc)
  where status = 'ready' and moderation_status = 'visible';
create index if not exists videos_tags_idx on public.videos using gin (tags);

create table if not exists public.video_likes (
  video_id   uuid not null references public.videos (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (video_id, user_id)
);

create table if not exists public.video_saves (
  video_id   uuid not null references public.videos (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (video_id, user_id)
);

create table if not exists public.video_comments (
  id         uuid primary key default gen_random_uuid(),
  video_id   uuid not null references public.videos (id) on delete cascade,
  author_id  uuid not null references public.profiles (id) on delete cascade,
  parent_id  uuid references public.video_comments (id) on delete cascade,
  body       text not null check (char_length(body) between 1 and 2000),
  like_count integer not null default 0,
  is_edited  boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists video_comments_video_idx
  on public.video_comments (video_id, created_at asc) where deleted_at is null;

create table if not exists public.video_views (
  id              uuid primary key default gen_random_uuid(),
  video_id        uuid not null references public.videos (id) on delete cascade,
  viewer_id       uuid references public.profiles (id) on delete cascade,
  viewer_key      text not null,
  source          text not null default 'direct',
  first_seen_at   timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  view_count      integer not null default 1,
  watch_seconds   integer not null default 0,
  max_position_ms integer not null default 0,
  completed       boolean not null default false,
  unique (video_id, viewer_key)
);

create index if not exists video_views_video_idx on public.video_views (video_id);
create index if not exists video_views_viewer_idx on public.video_views (viewer_id)
  where viewer_id is not null;

create table if not exists public.video_progress (
  video_id    uuid not null references public.videos (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  position_ms integer not null default 0,
  updated_at  timestamptz not null default now(),
  primary key (video_id, user_id)
);

alter table public.videos enable row level security;
alter table public.video_likes enable row level security;
alter table public.video_saves enable row level security;
alter table public.video_comments enable row level security;
alter table public.video_views enable row level security;
alter table public.video_progress enable row level security;

-- Yazma işlemleri yalnızca security definer RPC'ler üzerinden yapılır;
-- tablolar doğrudan okunabilir (reels ile aynı desen).
drop policy if exists videos_select on public.videos;
create policy videos_select on public.videos for select using (true);
drop policy if exists video_likes_select on public.video_likes;
create policy video_likes_select on public.video_likes for select using (true);
drop policy if exists video_saves_select on public.video_saves;
create policy video_saves_select on public.video_saves for select using (true);
drop policy if exists video_comments_select on public.video_comments;
create policy video_comments_select on public.video_comments for select using (true);

-- ============================================================
-- Yardımcılar
-- ============================================================

create or replace function public.can_view_video(p_video_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.videos v
      join public.profiles pr on pr.id = v.author_id
    where v.id = p_video_id
      and v.status = 'ready'
      and v.moderation_status = 'visible'
      and pr.account_status = 'active'
      and not public.is_blocked(auth.uid(), v.author_id)
      and (
        v.author_id = auth.uid()
        or public.is_admin()
        or (
          not public.safety_is_child_protected(v.author_id)
          or public.are_friends(auth.uid(), v.author_id)
        )
      )
      and (
        v.visibility = 'public'
        or v.author_id = auth.uid()
        or public.is_admin()
        or (v.visibility = 'followers' and public.is_following(v.author_id))
        or (v.visibility = 'followers' and public.are_friends(auth.uid(), v.author_id))
      )
  );
$$;

create or replace function public.video_likes_sync_counter()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update public.videos set like_count = like_count + 1 where id = new.video_id;
    return new;
  end if;
  update public.videos set like_count = greatest(like_count - 1, 0) where id = old.video_id;
  return old;
end;
$$;

create or replace function public.video_saves_sync_counter()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update public.videos set save_count = save_count + 1 where id = new.video_id;
    return new;
  end if;
  update public.videos set save_count = greatest(save_count - 1, 0) where id = old.video_id;
  return old;
end;
$$;

create or replace function public.video_comments_sync_counter()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update public.videos set comment_count = comment_count + 1 where id = new.video_id;
    return new;
  end if;
  if tg_op = 'DELETE' or (tg_op = 'UPDATE' and old.deleted_at is null and new.deleted_at is not null) then
    update public.videos set comment_count = greatest(comment_count - 1, 0)
      where id = coalesce(old.video_id, new.video_id);
  end if;
  return coalesce(new, old);
end;
$$;

create or replace function public.videos_set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists video_likes_sync_counter on public.video_likes;
create trigger video_likes_sync_counter
  after insert or delete on public.video_likes
  for each row execute function public.video_likes_sync_counter();

drop trigger if exists video_saves_sync_counter on public.video_saves;
create trigger video_saves_sync_counter
  after insert or delete on public.video_saves
  for each row execute function public.video_saves_sync_counter();

drop trigger if exists video_comments_sync_counter on public.video_comments;
create trigger video_comments_sync_counter
  after insert or delete or update of deleted_at on public.video_comments
  for each row execute function public.video_comments_sync_counter();

drop trigger if exists videos_set_updated_at on public.videos;
create trigger videos_set_updated_at
  before update on public.videos
  for each row execute function public.videos_set_updated_at();

-- ============================================================
-- Kart satırı (liste + detay ortak jsonb)
-- ============================================================

create or replace function public.video_card_json(v public.videos)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', v.id,
    'author_id', v.author_id,
    'title', v.title,
    'description', v.description,
    'video_path', v.video_path,
    'cover_path', v.cover_path,
    'duration_ms', v.duration_ms,
    'width', v.width,
    'height', v.height,
    'size_bytes', v.size_bytes,
    'storage_bucket', v.storage_bucket,
    'visibility', v.visibility,
    'category', v.category,
    'tags', v.tags,
    'status', v.status,
    'comments_locked', v.comments_locked,
    'like_count', v.like_count,
    'comment_count', v.comment_count,
    'save_count', v.save_count,
    'share_count', v.share_count,
    'view_count', v.view_count,
    'published_at', v.published_at,
    'created_at', v.created_at,
    'is_mine', (v.author_id = auth.uid()),
    'profile', (
      select jsonb_build_object(
        'username', p.username,
        'first_name', p.first_name,
        'last_name', p.last_name,
        'avatar_path', p.avatar_path,
        'is_verified', p.is_verified
      )
      from public.profiles p where p.id = v.author_id
    )
  );
$$;

-- ============================================================
-- RPC'ler
-- ============================================================

create or replace function public.video_create(
  p_title        text,
  p_description  text default null,
  p_video_path   text default null,
  p_cover_path   text default null,
  p_duration_ms  integer default null,
  p_width        integer default null,
  p_height       integer default null,
  p_size_bytes   bigint default null,
  p_visibility   text default 'public',
  p_category     text default 'other',
  p_tags         text[] default '{}',
  p_status       text default 'ready'
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := public.tz_require_uid();
  v_row  public.videos;
begin
  perform public.safety_check_rate('video_create', 20, interval '1 day');

  if p_title is null or btrim(p_title) = '' then
    raise exception 'title_required' using errcode = '22023';
  end if;
  if p_video_path is null or btrim(p_video_path) = '' then
    raise exception 'video_path_required' using errcode = '22023';
  end if;
  if p_visibility not in ('public', 'followers', 'private', 'draft') then
    raise exception 'invalid_visibility' using errcode = '22023';
  end if;

  -- Aynı dosyanın mükerrer kaydını engelle (çift gönderim / spam).
  select * into v_row from public.videos v
   where v.author_id = v_uid and v.video_path = p_video_path
     and v.status <> 'deleted'
   limit 1;
  if found then
    return public.video_card_json(v_row);
  end if;

  insert into public.videos (
    author_id, title, description, video_path, cover_path, duration_ms,
    width, height, size_bytes, visibility, category, tags, status, published_at
  ) values (
    v_uid, left(btrim(p_title), 160), nullif(btrim(coalesce(p_description, '')), ''),
    p_video_path, p_cover_path, p_duration_ms, p_width, p_height, p_size_bytes,
    p_visibility, coalesce(nullif(p_category, ''), 'other'),
    coalesce(p_tags, '{}'),
    case when p_status = 'uploading' then 'uploading' else 'ready' end,
    now()
  )
  returning * into v_row;

  return public.video_card_json(v_row);
end;
$$;

create or replace function public.video_get(p_video_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_row public.videos;
begin
  if not public.can_view_video(p_video_id) then
    raise exception 'video_not_found' using errcode = '22023';
  end if;

  select * into v_row from public.videos where id = p_video_id;

  return public.video_card_json(v_row) || jsonb_build_object(
    'liked', exists (
      select 1 from public.video_likes l
      where l.video_id = p_video_id and l.user_id = v_uid),
    'saved', exists (
      select 1 from public.video_saves s
      where s.video_id = p_video_id and s.user_id = v_uid),
    'progress_ms', coalesce((
      select pr.position_ms from public.video_progress pr
      where pr.video_id = p_video_id and pr.user_id = v_uid), 0),
    'following_author', (v_uid is not null and public.is_following(v_row.author_id))
  );
end;
$$;

create or replace function public.video_list(
  p_sort     text default 'new',
  p_category text default null,
  p_query    text default null,
  p_author   uuid default null,
  p_cursor   integer default 0,
  p_limit    integer default 20
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_limit int  := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_off   int  := greatest(coalesce(p_cursor, 0), 0);
  v_items jsonb;
  v_more  boolean;
begin
  with base as (
    select v.*,
      -- Keşif puanı: etkileşim ağırlıklı + zamanla sönümlenen. Yalnızca
      -- görüntülenme kullanılmaz; küçük hesaplar da öne çıkabilir.
      (v.view_count
        + v.like_count * 8 + v.comment_count * 12 + v.save_count * 10
        + case when v.view_count > 0
            then least(v.total_watch_seconds::numeric / greatest(v.view_count,1) / 30.0, 10) * 20
            else 0 end)
        / power(extract(epoch from (now() - v.created_at)) / 3600.0 + 2.0, 1.15)
        as score
    from public.videos v
      join public.profiles pr on pr.id = v.author_id
    where v.status = 'ready'
      and v.moderation_status = 'visible'
      and pr.account_status = 'active'
      and (v.visibility = 'public'
           or v.author_id = v_uid
           or public.is_admin()
           or (v.visibility = 'followers'
               and (public.is_following(v.author_id) or public.are_friends(v_uid, v.author_id))))
      and not public.is_blocked(v_uid, v.author_id)
      and (not public.safety_is_child_protected(v.author_id)
           or v.author_id = v_uid
           or public.are_friends(v_uid, v.author_id))
      and (p_category is null or v.category = p_category)
      and (p_author is null or v.author_id = p_author)
      and (p_query is null
           or v.title ilike '%' || p_query || '%'
           or v.description ilike '%' || p_query || '%'
           or exists (select 1 from unnest(v.tags) t where t ilike p_query))
      and (p_sort <> 'following'
           or v.author_id = v_uid
           or public.is_following(v.author_id))
  ),
  page as (
    select *, row_number() over () as rn from (
      select * from base
      order by case when p_sort = 'new' then -extract(epoch from created_at) end asc,
               case when p_sort in ('popular', 'recommended', 'following')
                    then score end desc nulls last,
               created_at desc
      offset v_off limit v_limit + 1
    ) ranked
  )
  select coalesce(jsonb_agg(public.video_card_json(v.*) order by page.rn)
                  filter (where page.rn <= v_limit), '[]'::jsonb),
         bool_or(page.rn > v_limit)
    into v_items, v_more
    from page
    join public.videos v on v.id = page.id;

  return jsonb_build_object(
    'items', v_items,
    'next_cursor', case when v_more then v_off + v_limit else null end
  );
end;
$$;

create or replace function public.video_toggle_like(p_video_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid      uuid := public.tz_require_uid();
  v_author   uuid;
  v_liked    boolean;
  v_count    integer;
  v_username text;
begin
  if not public.can_view_video(p_video_id) then
    raise exception 'video_not_found' using errcode = '22023';
  end if;

  select v.author_id into v_author from public.videos v where v.id = p_video_id;

  if exists (select 1 from public.video_likes l where l.video_id = p_video_id and l.user_id = v_uid) then
    delete from public.video_likes l where l.video_id = p_video_id and l.user_id = v_uid;
    v_liked := false;
  else
    perform public.safety_check_rate('video_like', 600, interval '1 hour');
    insert into public.video_likes (video_id, user_id) values (p_video_id, v_uid)
      on conflict do nothing;
    v_liked := true;

    if v_author <> v_uid then
      select pr.username || ' videonu beğendi' into v_username
      from public.profiles pr where pr.id = v_uid;
      perform public.tz_notify(
        v_author, v_uid, 'like', coalesce(v_username, 'Videon beğenildi'), null,
        'video', p_video_id::text, '/video/' || p_video_id::text
      );
    end if;
  end if;

  select v.like_count into v_count from public.videos v where v.id = p_video_id;
  return jsonb_build_object('liked', v_liked, 'like_count', coalesce(v_count, 0));
end;
$$;

create or replace function public.video_toggle_save(p_video_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_saved boolean;
  v_count integer;
begin
  if not public.can_view_video(p_video_id) then
    raise exception 'video_not_found' using errcode = '22023';
  end if;

  if exists (select 1 from public.video_saves s where s.video_id = p_video_id and s.user_id = v_uid) then
    delete from public.video_saves s where s.video_id = p_video_id and s.user_id = v_uid;
    v_saved := false;
  else
    insert into public.video_saves (video_id, user_id) values (p_video_id, v_uid)
      on conflict do nothing;
    v_saved := true;
  end if;

  select v.save_count into v_count from public.videos v where v.id = p_video_id;
  return jsonb_build_object('saved', v_saved, 'save_count', coalesce(v_count, 0));
end;
$$;

create or replace function public.video_add_comment(
  p_video_id uuid,
  p_body     text,
  p_parent   uuid default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid      uuid := public.tz_require_uid();
  v_author   uuid;
  v_parent   uuid;
  v_row      public.video_comments;
  v_username text;
  v_notify   uuid;
begin
  if not public.can_view_video(p_video_id) then
    raise exception 'video_not_found' using errcode = '22023';
  end if;
  if exists (select 1 from public.videos v where v.id = p_video_id and v.comments_locked) then
    raise exception 'comments_locked' using errcode = '22023';
  end if;

  perform public.safety_check_rate('video_comment', 120, interval '1 hour');

  select v.author_id into v_author from public.videos v where v.id = p_video_id;

  -- Yanıt aynı videoya bağlanmak zorunda; başka videonun yorumuna zincirlenemez.
  if p_parent is not null then
    select c.id, c.author_id into v_parent, v_notify
      from public.video_comments c
      where c.id = p_parent and c.video_id = p_video_id and c.deleted_at is null;
    if v_parent is null then
      raise exception 'parent_not_found' using errcode = '22023';
    end if;
  end if;

  insert into public.video_comments (video_id, author_id, parent_id, body)
  values (p_video_id, v_uid, v_parent, left(btrim(p_body), 2000))
  returning * into v_row;

  select pr.username into v_username from public.profiles pr where pr.id = v_uid;

  -- Yanıt ise önce yorum sahibine, değilse video sahibine bildirim.
  v_notify := coalesce(v_notify, v_author);
  if v_notify is not null and v_notify <> v_uid then
    perform public.tz_notify(
      v_notify, v_uid, 'comment',
      coalesce(v_username || ' videonuza yorum yaptı', 'Videona yorum yapıldı'),
      left(v_row.body, 120),
      'video', p_video_id::text, '/video/' || p_video_id::text
    );
  end if;
  -- Yanıtta video sahibi de ayrıca bilgilendirilir (kendi yorumuna yanıt hariç).
  if v_parent is not null and v_author is not null and v_author <> v_uid and v_author <> v_notify then
    perform public.tz_notify(
      v_author, v_uid, 'comment',
      coalesce(v_username || ' videonuzdaki bir yoruma yanıt verdi', 'Videondaki yoruma yanıt geldi'),
      left(v_row.body, 120),
      'video', p_video_id::text, '/video/' || p_video_id::text
    );
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'video_id', v_row.video_id,
    'author_id', v_row.author_id,
    'parent_id', v_row.parent_id,
    'body', v_row.body,
    'created_at', v_row.created_at,
    'is_mine', true
  );
end;
$$;

create or replace function public.video_list_comments(
  p_video_id uuid,
  p_cursor   timestamptz default null,
  p_limit    integer default 30
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_limit int  := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_items jsonb;
  v_more  boolean;
begin
  if not public.can_view_video(p_video_id) then
    raise exception 'video_not_found' using errcode = '22023';
  end if;

  select jsonb_agg(item order by created_at asc), bool_or(is_extra)
    into v_items, v_more
  from (
    select jsonb_build_object(
             'id', c.id,
             'video_id', c.video_id,
             'author_id', c.author_id,
             'parent_id', c.parent_id,
             'body', c.body,
             'like_count', c.like_count,
             'is_edited', c.is_edited,
             'created_at', c.created_at,
             'is_mine', (c.author_id = v_uid),
             'profile', jsonb_build_object(
               'username', p.username,
               'first_name', p.first_name,
               'last_name', p.last_name,
               'avatar_path', p.avatar_path)) as item,
           c.created_at,
           (row_number() over (order by c.created_at asc) > v_limit) as is_extra
      from public.video_comments c
        join public.profiles p on p.id = c.author_id
      where c.video_id = p_video_id
        and c.deleted_at is null
        and (p_cursor is null or c.created_at > p_cursor)
      order by c.created_at asc
  ) q;

  return jsonb_build_object('items', coalesce(v_items, '[]'::jsonb), 'has_more', coalesce(v_more, false));
end;
$$;

create or replace function public.video_delete_comment(p_comment_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  update public.video_comments c
     set deleted_at = now()
   where c.id = p_comment_id
     and c.deleted_at is null
     and (c.author_id = v_uid
          or public.is_admin()
          or exists (select 1 from public.videos v
                     where v.id = c.video_id and v.author_id = v_uid));
  if not found then
    raise exception 'comment_not_found' using errcode = '22023';
  end if;
end;
$$;

create or replace function public.video_share(p_video_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_author uuid;
  v_count  integer;
begin
  if not public.can_view_video(p_video_id) then
    raise exception 'video_not_found' using errcode = '22023';
  end if;

  perform public.safety_check_rate('video_share', 120, interval '1 hour');

  update public.videos set share_count = share_count + 1 where id = p_video_id
  returning share_count, author_id into v_count, v_author;

  if v_author is not null and v_author <> v_uid then
    perform public.tz_notify(
      v_author, v_uid, 'mention', 'Videon paylaşıldı',
      null, 'video', p_video_id::text, '/video/' || p_video_id::text
    );
  end if;

  return jsonb_build_object('share_count', coalesce(v_count, 0));
end;
$$;

create or replace function public.video_update(
  p_video_id        uuid,
  p_title           text default null,
  p_description     text default null,
  p_cover_path      text default null,
  p_category        text default null,
  p_tags            text[] default null,
  p_visibility      text default null,
  p_comments_locked boolean default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_row public.videos;
begin
  update public.videos v set
    title           = coalesce(left(btrim(p_title), 160), v.title),
    description     = case when p_description is null then v.description
                           else nullif(btrim(p_description), '') end,
    cover_path      = coalesce(p_cover_path, v.cover_path),
    category        = coalesce(nullif(p_category, ''), v.category),
    tags            = coalesce(p_tags, v.tags),
    visibility      = coalesce(p_visibility, v.visibility),
    comments_locked = coalesce(p_comments_locked, v.comments_locked)
  where v.id = p_video_id
    and (v.author_id = v_uid or public.is_admin())
  returning * into v_row;

  if not found then
    raise exception 'video_not_found' using errcode = '22023';
  end if;

  return public.video_card_json(v_row);
end;
$$;

create or replace function public.video_delete(p_video_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  update public.videos v
     set status = 'deleted', moderation_status = 'hidden'
   where v.id = p_video_id
     and (v.author_id = v_uid or public.is_admin());
  if not found then
    raise exception 'video_not_found' using errcode = '22023';
  end if;
end;
$$;

create or replace function public.video_mine(
  p_cursor integer default 0,
  p_limit  integer default 20
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_limit int  := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_off   int  := greatest(coalesce(p_cursor, 0), 0);
  v_items jsonb;
  v_more  boolean;
begin
  select jsonb_agg(public.video_card_json(v.*) || jsonb_build_object(
           'unique_viewer_count', v.unique_viewer_count,
           'total_watch_seconds', v.total_watch_seconds)
         order by v.created_at desc)
    into v_items
  from (
    select v.* from public.videos v
    where v.author_id = v_uid and v.status <> 'deleted'
    order by v.created_at desc
    offset v_off limit v_limit + 1
  ) v;

  select count(*) > 0 into v_more
    from public.videos v
    where v.author_id = v_uid and v.status <> 'deleted'
    offset v_off + v_limit limit 1;

  return jsonb_build_object(
    'items', coalesce(v_items, '[]'::jsonb),
    'next_cursor', case when v_more then v_off + v_limit else null end
  );
end;
$$;

-- İzlenme başlatma: yalnızca oynatma başlayınca çağrılır. Aynı viewer_key
-- için 4 saatlik penceredeki tekrarlar sayılmaz; sayaç sunucuda artar.
create or replace function public.video_view_start(
  p_video_id   uuid,
  p_viewer_key text default null,
  p_source     text default 'direct'
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid    uuid := auth.uid();
  v_key    text := coalesce(v_uid::text, nullif(btrim(coalesce(p_viewer_key, '')), ''));
  v_row    public.video_views;
  v_counted boolean := false;
begin
  if not public.can_view_video(p_video_id) then
    raise exception 'video_not_found' using errcode = '22023';
  end if;
  if v_key is null then
    raise exception 'viewer_key_required' using errcode = '22023';
  end if;

  insert into public.video_views (video_id, viewer_id, viewer_key, source)
  values (p_video_id, v_uid, left(v_key, 80),
          left(coalesce(p_source, 'direct'), 24))
  on conflict (video_id, viewer_key) do nothing
  returning * into v_row;

  if found then
    -- Yeni tekil izleyici.
    v_counted := true;
    update public.videos
       set view_count = view_count + 1,
           unique_viewer_count = unique_viewer_count + 1
     where id = p_video_id;
  else
    -- Tekrar izleyen: yalnızca son görüntülemeden 4 saat sonra yeniden say.
    update public.video_views vv
       set last_seen_at = now(), view_count = vv.view_count + 1
     where vv.video_id = p_video_id and vv.viewer_key = left(v_key, 80)
       and vv.last_seen_at < now() - interval '4 hours'
    returning * into v_row;
    if found then
      v_counted := true;
      update public.videos set view_count = view_count + 1 where id = p_video_id;
    end if;
  end if;

  return jsonb_build_object('counted', v_counted);
end;
$$;

-- İzleme sinyali: delta 30 sn ile sınırlı; konum geri sarımda düşmez.
create or replace function public.video_watch_ping(
  p_video_id      uuid,
  p_viewer_key    text default null,
  p_position_ms   integer default 0,
  p_delta_seconds integer default 0
)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid      uuid := auth.uid();
  v_key      text := coalesce(v_uid::text, nullif(btrim(coalesce(p_viewer_key, '')), ''));
  v_delta    int  := least(greatest(coalesce(p_delta_seconds, 0), 0), 30);
  v_pos      int  := greatest(coalesce(p_position_ms, 0), 0);
  v_duration int;
begin
  if v_key is null then
    return;
  end if;

  select v.duration_ms into v_duration
    from public.videos v where v.id = p_video_id;

  update public.video_views vv
     set last_seen_at    = now(),
         watch_seconds   = vv.watch_seconds + v_delta,
         max_position_ms = greatest(vv.max_position_ms, v_pos),
         completed       = vv.completed
           or (v_duration is not null and v_pos >= v_duration * 0.9)
   where vv.video_id = p_video_id and vv.viewer_key = left(v_key, 80);

  -- İzleme oturumu henüz yoksa sessizce oluştur (ping'i düşürme).
  if not found then
    insert into public.video_views (video_id, viewer_id, viewer_key, watch_seconds, max_position_ms)
    values (p_video_id, v_uid, left(v_key, 80), v_delta, v_pos)
    on conflict (video_id, viewer_key) do update
      set last_seen_at    = now(),
          watch_seconds   = public.video_views.watch_seconds + v_delta,
          max_position_ms = greatest(public.video_views.max_position_ms, v_pos);
  end if;

  -- Toplam izlenme ve kaldığı yerden devam için ilerleme.
  if v_delta > 0 then
    update public.videos set total_watch_seconds = total_watch_seconds + v_delta
    where id = p_video_id;
  end if;

  if v_uid is not null then
    insert into public.video_progress (video_id, user_id, position_ms)
    values (p_video_id, v_uid, v_pos)
    on conflict (video_id, user_id) do update
      set position_ms = greatest(excluded.position_ms, public.video_progress.position_ms - 15000),
          updated_at = now();
  end if;
end;
$$;

-- Şikâyet hedef türüne 'video' eklenir (mevcut user_reports akışı aynen
-- kullanılır; yeni rapor sistemi açılmaz).
alter table public.user_reports drop constraint if exists user_reports_target_type_check;
alter table public.user_reports add constraint user_reports_target_type_check
  check (target_type = any (array[
    'user', 'profile', 'post', 'reel', 'video', 'comment', 'message',
    'map_share', 'live', 'call', 'room', 'story', 'other'
  ]));

-- Sahip/yönetici istatistikleri.
create or replace function public.video_stats(p_video_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := public.tz_require_uid();
  v_row  public.videos;
  v_data jsonb;
begin
  select * into v_row from public.videos v
   where v.id = p_video_id and v.status <> 'deleted';

  if not found or (v_row.author_id <> v_uid and not public.is_admin()) then
    raise exception 'video_not_found' using errcode = '22023';
  end if;

  select jsonb_build_object(
    'view_count', v_row.view_count,
    'unique_viewers', v_row.unique_viewer_count,
    'total_watch_seconds', v_row.total_watch_seconds,
    'avg_watch_seconds', coalesce(round(avg(vv.watch_seconds)), 0),
    'avg_watch_pct', case when v_row.duration_ms > 0
                       then round(avg(vv.max_position_ms::numeric / v_row.duration_ms) * 100, 1)
                       else 0 end,
    'completion_pct', round(
                       count(*) filter (where vv.completed)::numeric
                       / greatest(count(*), 1) * 100, 1),
    'drop_30s_pct', round(
                      count(*) filter (where vv.max_position_ms < 30000)::numeric
                      / greatest(count(*), 1) * 100, 1),
    -- 10 dilimlik elde tutma eğrisi: her dilime ulaşan oturum oranı.
    'retention', (
      select jsonb_agg(round(bucket_pct, 1) order by bucket)
      from (
        select bucket,
          count(*) filter (
            where vv.max_position_ms >= v_row.duration_ms * bucket / 10.0
          )::numeric / greatest(count(*), 1) * 100 as bucket_pct
        from generate_series(1, 10) bucket
        cross join public.video_views vv
        where vv.video_id = p_video_id
        group by bucket
      ) buckets),
    'views_today',   count(*) filter (where vv.last_seen_at >= date_trunc('day', now())),
    'views_week',    count(*) filter (where vv.last_seen_at >= date_trunc('week', now())),
    'views_month',   count(*) filter (where vv.last_seen_at >= date_trunc('month', now())),
    'sources', coalesce((
      select jsonb_object_agg(source, n)
      from (
        select vv2.source, sum(vv2.view_count) n
        from public.video_views vv2 where vv2.video_id = p_video_id
        group by vv2.source
      ) src), '{}'::jsonb),
    'like_count', v_row.like_count,
    'comment_count', v_row.comment_count,
    'save_count', v_row.save_count,
    'share_count', v_row.share_count
  ) into v_data
  from public.video_views vv
  where vv.video_id = p_video_id;

  return coalesce(v_data, '{}'::jsonb);
end;
$$;
