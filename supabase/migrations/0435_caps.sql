-- -----------------------------------------------------------------------------
-- 0435 — Trabzone CAPS: şablonlu caps üretim, keşif ve paylaşım platformu
--
-- Kullanıcılar yönetici tarafından yüklenen hazır şablonların üst/alt yazı
-- alanlarını düzenleyip PNG üretir; üretim cihazda (SVG → toDataURL) yapılır,
-- sonuç `caps` bucket'ına yüklenir ve `caps_posts` kaydı RPC ile açılır.
--
--   - caps_categories   : şablon + içerik kategorileri (tek liste)
--   - caps_templates    : yönetici şablon kütüphanesi (yazı alanları jsonb)
--   - caps_posts        : yayınlanan caps'ler (idempotency_key ile tekilleşir)
--   - caps_likes/saves/views/collections(+items)/comments
--   - RPC seti: feed (keşfet sıralaması), publish, etkileşim, yorum,
--     koleksiyon ve admin işlemleri
--   - safety_create_report: 'caps' hedef tipi eklendi
--   - feature_flags: module.caps + share.caps
-- -----------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- Kategoriler (şablon + içerik ortak listesi)
-- ---------------------------------------------------------------------------
create table if not exists public.caps_categories (
  key        text primary key,
  label_tr   text not null,
  icon       text not null default 'happy-outline',
  position   integer not null default 0,
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.caps_categories (key, label_tr, icon, position) values
  ('komik',        'Komik',          'happy-outline',          10),
  ('trabzon',      'Trabzon',        'boat-outline',           20),
  ('karadeniz',    'Karadeniz',      'leaf-outline',           30),
  ('futbol',       'Futbol',         'football-outline',       40),
  ('gunluk',       'Günlük Hayat',   'cafe-outline',           50),
  ('iliskiler',    'İlişkiler',      'heart-outline',          60),
  ('tepki',        'Tepki',          'thunderstorm-outline',   70),
  ('mizah-sozler', 'Mizahi Sözler',  'chatbox-ellipses-outline', 80),
  ('trend',        'Popüler Akımlar','trending-up-outline',    90),
  ('ozel-gunler',  'Özel Günler',    'calendar-outline',       100)
on conflict (key) do nothing;

alter table public.caps_categories enable row level security;

drop policy if exists caps_categories_read on public.caps_categories;
create policy caps_categories_read on public.caps_categories
  for select using (true);

-- ---------------------------------------------------------------------------
-- Şablon kütüphanesi
--
-- zones: metin alanları, göreli koordinat (0..1):
--   [{"key":"top","x":0.06,"y":0.04,"w":0.88,"h":0.30},
--    {"key":"bottom","x":0.06,"y":0.66,"w":0.88,"h":0.30}]
-- style: {"fill":"#fff","stroke":"#000","fontScale":1,"uppercase":true}
-- ---------------------------------------------------------------------------
create table if not exists public.caps_templates (
  id           uuid primary key default gen_random_uuid(),
  title        text not null,
  category_key text not null references public.caps_categories (key),
  image_path   text not null,
  width        integer,
  height       integer,
  zones        jsonb not null default '[]'::jsonb,
  style        jsonb not null default '{}'::jsonb,
  is_active    boolean not null default true,
  is_featured  boolean not null default false,
  usage_count  integer not null default 0,
  created_by   uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now()
);

create index if not exists caps_templates_active_idx
  on public.caps_templates (is_active, is_featured, category_key, created_at desc);

alter table public.caps_templates enable row level security;

drop policy if exists caps_templates_read on public.caps_templates;
create policy caps_templates_read on public.caps_templates
  for select using (is_active or public.has_permission('admin.manage'));

-- ---------------------------------------------------------------------------
-- Caps gönderileri
-- ---------------------------------------------------------------------------
create table if not exists public.caps_posts (
  id              uuid primary key default gen_random_uuid(),
  author_id       uuid not null references public.profiles (id) on delete cascade,
  template_id     uuid references public.caps_templates (id) on delete set null,
  image_path      text not null,
  thumb_path      text,
  width           integer,
  height          integer,
  caption         text not null default '',
  top_text        text not null default '',
  bottom_text     text not null default '',
  category_key    text references public.caps_categories (key),
  like_count      integer not null default 0,
  comment_count   integer not null default 0,
  save_count      integer not null default 0,
  share_count     integer not null default 0,
  view_count      integer not null default 0,
  repost_count    integer not null default 0,
  repost_of       uuid references public.caps_posts (id) on delete set null,
  status          text not null default 'active'
                  check (status in ('active', 'removed', 'deleted')),
  idempotency_key text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create unique index if not exists caps_posts_idem_uidx
  on public.caps_posts (idempotency_key) where idempotency_key is not null;
create index if not exists caps_posts_feed_idx
  on public.caps_posts (status, created_at desc);
create index if not exists caps_posts_author_idx
  on public.caps_posts (author_id, status, created_at desc);
create index if not exists caps_posts_category_idx
  on public.caps_posts (category_key, status, created_at desc);

alter table public.caps_posts enable row level security;

drop policy if exists caps_posts_read on public.caps_posts;
create policy caps_posts_read on public.caps_posts
  for select using (
    status = 'active'
    or author_id = auth.uid()
    or public.has_permission('admin.manage')
  );

drop policy if exists caps_posts_insert on public.caps_posts;
create policy caps_posts_insert on public.caps_posts
  for insert with check (author_id = auth.uid());

drop policy if exists caps_posts_update on public.caps_posts;
create policy caps_posts_update on public.caps_posts
  for update using (author_id = auth.uid() or public.has_permission('admin.manage'));

-- ---------------------------------------------------------------------------
-- Beğeni / kaydetme / görüntüleme / koleksiyon tabloları
-- ---------------------------------------------------------------------------
create table if not exists public.caps_likes (
  post_id    uuid not null references public.caps_posts (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create index if not exists caps_likes_user_idx on public.caps_likes (user_id, created_at desc);

alter table public.caps_likes enable row level security;
drop policy if exists caps_likes_rw on public.caps_likes;
create policy caps_likes_rw on public.caps_likes
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create table if not exists public.caps_saves (
  post_id    uuid not null references public.caps_posts (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create index if not exists caps_saves_user_idx on public.caps_saves (user_id, created_at desc);

alter table public.caps_saves enable row level security;
drop policy if exists caps_saves_rw on public.caps_saves;
create policy caps_saves_rw on public.caps_saves
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create table if not exists public.caps_views (
  post_id    uuid not null references public.caps_posts (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  viewed_at  timestamptz not null default now(),
  primary key (post_id, user_id)
);

alter table public.caps_views enable row level security;
drop policy if exists caps_views_rw on public.caps_views;
create policy caps_views_rw on public.caps_views
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create table if not exists public.caps_collections (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  name       text not null,
  is_public  boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists caps_collections_user_idx on public.caps_collections (user_id, created_at);

alter table public.caps_collections enable row level security;
drop policy if exists caps_collections_read on public.caps_collections;
create policy caps_collections_read on public.caps_collections
  for select using (is_public or user_id = auth.uid() or public.has_permission('admin.manage'));
drop policy if exists caps_collections_write on public.caps_collections;
create policy caps_collections_write on public.caps_collections
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create table if not exists public.caps_collection_items (
  collection_id uuid not null references public.caps_collections (id) on delete cascade,
  post_id       uuid not null references public.caps_posts (id) on delete cascade,
  created_at    timestamptz not null default now(),
  primary key (collection_id, post_id)
);

alter table public.caps_collection_items enable row level security;
drop policy if exists caps_collection_items_read on public.caps_collection_items;
create policy caps_collection_items_read on public.caps_collection_items
  for select using (
    exists (
      select 1 from public.caps_collections c
      where c.id = collection_id
        and (c.is_public or c.user_id = auth.uid() or public.has_permission('admin.manage'))
    )
  );
drop policy if exists caps_collection_items_write on public.caps_collection_items;
create policy caps_collection_items_write on public.caps_collection_items
  for all using (
    exists (select 1 from public.caps_collections c where c.id = collection_id and c.user_id = auth.uid())
  ) with check (
    exists (select 1 from public.caps_collections c where c.id = collection_id and c.user_id = auth.uid())
  );

-- ---------------------------------------------------------------------------
-- Yorumlar (post_comments deseninin caps sürümü; tek seviye yanıt)
-- ---------------------------------------------------------------------------
create table if not exists public.caps_comments (
  id                uuid primary key default gen_random_uuid(),
  post_id           uuid not null references public.caps_posts (id) on delete cascade,
  author_id         uuid not null references public.profiles (id) on delete cascade,
  parent_id         uuid references public.caps_comments (id) on delete cascade,
  body              text not null,
  like_count        integer not null default 0,
  moderation_status text not null default 'visible'
                    check (moderation_status in ('visible', 'hidden', 'deleted')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists caps_comments_post_idx
  on public.caps_comments (post_id, parent_id, created_at desc)
  where moderation_status = 'visible';

alter table public.caps_comments enable row level security;
drop policy if exists caps_comments_read on public.caps_comments;
create policy caps_comments_read on public.caps_comments
  for select using (moderation_status <> 'deleted');
drop policy if exists caps_comments_write on public.caps_comments;
create policy caps_comments_write on public.caps_comments
  for all using (author_id = auth.uid()) with check (author_id = auth.uid());

-- Yorumlar realtime: caps detayında canlı yorum akışı.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'caps_comments'
  ) then
    alter publication supabase_realtime add table public.caps_comments;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Yardımcı: caps yönetebilir mi? (şablon CRUD yalnızca admin.manage)
-- ---------------------------------------------------------------------------
create or replace function public.caps_can_manage()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.has_permission('admin.manage'), false)
      or coalesce(public.has_permission('content.view'), false);
$$;

revoke all on function public.caps_can_manage() from public, anon, authenticated;
grant execute on function public.caps_can_manage() to authenticated;

-- ---------------------------------------------------------------------------
-- Yardımcı: caps gönderi JSON (kart + detay ortak yükü)
-- ---------------------------------------------------------------------------
create or replace function public.caps_post_json(p_post_id uuid, p_me uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  p public.caps_posts;
  v_liked boolean;
  v_saved boolean;
  v_src public.caps_posts;
begin
  select * into p from public.caps_posts where id = p_post_id;
  if p.id is null then
    return null;
  end if;

  select exists (
    select 1 from public.caps_likes l where l.post_id = p.id and l.user_id = p_me
  ) into v_liked;
  select exists (
    select 1 from public.caps_saves s where s.post_id = p.id and s.user_id = p_me
  ) into v_saved;

  if p.repost_of is not null then
    select * into v_src from public.caps_posts where id = p.repost_of;
  end if;

  return jsonb_build_object(
    'id', p.id,
    'author_id', p.author_id,
    'author_username', (select pr.username::text from public.profiles pr where pr.id = p.author_id),
    'author_first_name', (select pr.first_name from public.profiles pr where pr.id = p.author_id),
    'author_last_name', (select pr.last_name from public.profiles pr where pr.id = p.author_id),
    'author_avatar_path', (select pr.avatar_path from public.profiles pr where pr.id = p.author_id),
    'author_is_verified', (select public.tz_show_verified_badge(p.author_id)),
    'template_id', p.template_id,
    'template_title', (select t.title from public.caps_templates t where t.id = p.template_id),
    'image_path', p.image_path,
    'thumb_path', coalesce(p.thumb_path, p.image_path),
    'width', p.width,
    'height', p.height,
    'caption', p.caption,
    'top_text', p.top_text,
    'bottom_text', p.bottom_text,
    'category_key', p.category_key,
    'like_count', p.like_count,
    'comment_count', p.comment_count,
    'save_count', p.save_count,
    'share_count', p.share_count,
    'view_count', p.view_count,
    'repost_count', p.repost_count,
    'status', p.status,
    'is_mine', p.author_id = p_me,
    'liked', v_liked,
    'saved', v_saved,
    'repost_of', p.repost_of,
    'original_author_username', case when v_src.id is not null
      then (select pr.username::text from public.profiles pr where pr.id = v_src.author_id)
      else null end,
    'created_at', p.created_at
  );
end;
$$;

revoke all on function public.caps_post_json(uuid, uuid) from public, anon, authenticated;
grant execute on function public.caps_post_json(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Listeler
-- ---------------------------------------------------------------------------
create or replace function public.caps_categories_list()
returns setof public.caps_categories
language sql
stable
security definer
set search_path = public
as $$
  select * from public.caps_categories where is_active order by position, key;
$$;

revoke all on function public.caps_categories_list() from public, anon, authenticated;
grant execute on function public.caps_categories_list() to authenticated;

create or replace function public.caps_templates_list(p_category text default null)
returns setof public.caps_templates
language sql
stable
security definer
set search_path = public
as $$
  select * from public.caps_templates t
  where t.is_active
    and (p_category is null or t.category_key = p_category)
  order by t.is_featured desc, t.usage_count desc, t.created_at desc;
$$;

revoke all on function public.caps_templates_list(text) from public, anon, authenticated;
grant execute on function public.caps_templates_list(text) to authenticated;

create or replace function public.caps_template_get(p_id uuid)
returns public.caps_templates
language sql
stable
security definer
set search_path = public
as $$
  select * from public.caps_templates where id = p_id and is_active;
$$;

revoke all on function public.caps_template_get(uuid) from public, anon, authenticated;
grant execute on function public.caps_template_get(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Keşfet akışı
--
-- Sıralama ('explore'): etkileşim puanı + tazelik çürümesi + görülmemiş
-- içerik ödülü + aynı üreticinin arka arkaya çıkmasını kesen sıradaş cezası.
-- 'new': kronolojik (cursor = created_at), 'top': salt etkileşim,
-- 'explore': puan (cursor = offset).
-- Dönüş: { items: caps_post_json[], next_cursor: text | null }
-- ---------------------------------------------------------------------------
create or replace function public.caps_feed(
  p_limit    int  default 24,
  p_cursor   text default null,
  p_category text default null,
  p_sort     text default 'explore',
  p_query    text default null,
  p_author   uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_limit int := least(greatest(coalesce(p_limit, 24), 1), 60);
  v_sort text := coalesce(nullif(p_sort, ''), 'explore');
  v_query text := nullif(trim(coalesce(p_query, '')), '');
  v_items jsonb;
  v_next text;
  v_count int;
  v_offset int := 0;
  v_ts timestamptz;
begin
  if v_sort not in ('explore', 'new', 'top') then
    v_sort := 'explore';
  end if;

  if v_sort = 'new' then
    v_ts := case when p_cursor ~ '^\d{4}-' then p_cursor::timestamptz else null end;

    with page as (
      select p.id, p.created_at
      from public.caps_posts p
      join public.profiles pr on pr.id = p.author_id
      where p.status = 'active'
        and (p_category is null or p.category_key = p_category)
        and (p_author is null or p.author_id = p_author)
        and (v_ts is null or p.created_at < v_ts)
        and (
          v_query is null
          or p.caption ilike '%' || v_query || '%'
          or p.top_text ilike '%' || v_query || '%'
          or p.bottom_text ilike '%' || v_query || '%'
          or pr.username ilike '%' || v_query || '%'
        )
        and not exists (
          select 1 from public.user_blocks b
          where (b.blocker_id = v_uid and b.blocked_id = p.author_id)
             or (b.blocker_id = p.author_id and b.blocked_id = v_uid)
        )
      order by p.created_at desc
      limit v_limit + 1
    )
    select coalesce(
             jsonb_agg(public.caps_post_json(page.id, v_uid) order by page.created_at desc),
             '[]'::jsonb)
      into v_items
    from page;

    select count(*) into v_count from jsonb_array_elements(v_items);
    -- cursor: son öğenin created_at'i (keyset)
    select (item->>'created_at')::timestamptz into v_ts
      from jsonb_array_elements(v_items) item
      order by (item->>'created_at')::timestamptz desc
      limit 1 offset greatest(v_count - 1, 0);
    v_next := case when v_count > v_limit then v_ts::text else null end;
    if v_count > v_limit then
      v_items := (select jsonb_agg(item) from (
        select item from jsonb_array_elements(v_items) item
        order by (item->>'created_at')::timestamptz desc
        limit v_limit
      ) s);
    end if;
  else
    v_offset := coalesce(nullif(p_cursor, '')::int, 0);

    with scored as (
      select p.id, p.author_id,
             (
               (p.like_count * 3 + p.comment_count * 4 + p.share_count * 5
                + p.save_count * 4 + p.view_count * 0.15 + 1.0)
               / (1.0 + extract(epoch from (now() - p.created_at)) / 3600.0 / 36.0)
             )
             * case when v_sort = 'top' then 1.0
                    when exists (select 1 from public.caps_views v
                                  where v.post_id = p.id and v.user_id = v_uid)
                    then 0.55 else 1.35 end
             as score
      from public.caps_posts p
      where p.status = 'active'
        and (p_category is null or p.category_key = p_category)
        and (p_author is null or p.author_id = p_author)
        and (
          v_query is null
          or p.caption ilike '%' || v_query || '%'
          or p.top_text ilike '%' || v_query || '%'
          or p.bottom_text ilike '%' || v_query || '%'
          or exists (select 1 from public.profiles pr
                      where pr.id = p.author_id and pr.username ilike '%' || v_query || '%')
        )
        and not exists (
          select 1 from public.user_blocks b
          where (b.blocker_id = v_uid and b.blocked_id = p.author_id)
             or (b.blocker_id = p.author_id and b.blocked_id = v_uid)
        )
    ),
    ranked as (
      select s.id, s.score,
             -- Aynı üreticinin ikinci ve sonraki caps'i sıralamada geriye itilir;
             -- keşfette aynı kişi arka arkaya görünmez.
             row_number() over (partition by s.author_id order by s.score desc)
             as author_rank
      from scored s
    ),
    page as (
      select r.id, r.score / r.author_rank as ord
      from ranked r
      order by r.score / r.author_rank desc
      limit v_limit + 1 offset v_offset
    )
    select coalesce(
             jsonb_agg(public.caps_post_json(page.id, v_uid) order by page.ord desc),
             '[]'::jsonb)
      into v_items
    from page;

    select count(*) into v_count from jsonb_array_elements(v_items);
    v_next := case when v_count > v_limit then (v_offset + v_limit)::text else null end;
    if v_count > v_limit then
      v_items := (select jsonb_agg(item) from (
        select item from jsonb_array_elements(v_items) item limit v_limit) s);
    end if;
  end if;

  return jsonb_build_object('items', v_items, 'next_cursor', v_next);
end;
$$;

revoke all on function public.caps_feed(int, text, text, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.caps_feed(int, text, text, text, text, uuid)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Tekil + görüntüleme
-- ---------------------------------------------------------------------------
create or replace function public.caps_get(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_post public.caps_posts;
begin
  select * into v_post from public.caps_posts where id = p_id;
  if v_post.id is null then
    raise exception 'caps_not_found' using errcode = 'P0002';
  end if;
  if v_post.status <> 'active'
     and v_post.author_id is distinct from v_uid
     and not public.has_permission('admin.manage') then
    raise exception 'caps_not_found' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.user_blocks b
    where (b.blocker_id = v_uid and b.blocked_id = v_post.author_id)
       or (b.blocker_id = v_post.author_id and b.blocked_id = v_uid)
  ) and v_post.author_id is distinct from v_uid then
    raise exception 'caps_not_found' using errcode = 'P0002';
  end if;
  return public.caps_post_json(p_id, v_uid);
end;
$$;

revoke all on function public.caps_get(uuid) from public, anon, authenticated;
grant execute on function public.caps_get(uuid) to authenticated;

create or replace function public.caps_view(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  insert into public.caps_views (post_id, user_id)
  values (p_id, v_uid)
  on conflict (post_id, user_id) do nothing;

  if found then
    update public.caps_posts
       set view_count = (select count(*) from public.caps_views where post_id = p_id)
     where id = p_id;
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.caps_view(uuid) from public, anon, authenticated;
grant execute on function public.caps_view(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Yayınlama (idempotent)
-- ---------------------------------------------------------------------------
create or replace function public.caps_publish(
  p_template_id    uuid,
  p_image_path     text,
  p_thumb_path     text default null,
  p_width          int default null,
  p_height         int default null,
  p_caption        text default '',
  p_top_text       text default '',
  p_bottom_text    text default '',
  p_category       text default null,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_template public.caps_templates;
  v_id uuid;
  v_existing uuid;
begin
  if not coalesce((select enabled from public.feature_flags where key = 'module.caps'), true) then
    raise exception 'feature_disabled' using errcode = '22023';
  end if;

  -- Mükerrer yayın: aynı idempotency anahtarı varsa mevcut kaydı döndür.
  if nullif(p_idempotency_key, '') is not null then
    select id into v_existing from public.caps_posts
     where idempotency_key = p_idempotency_key and author_id = v_uid;
    if v_existing is not null then
      return public.caps_post_json(v_existing, v_uid);
    end if;
  end if;

  select * into v_template from public.caps_templates
   where id = p_template_id and is_active;
  if v_template.id is null then
    raise exception 'template_not_found' using errcode = 'P0002';
  end if;

  perform public.tz_validate_media_path(p_image_path, v_uid);
  if nullif(p_thumb_path, '') is not null then
    perform public.tz_validate_media_path(p_thumb_path, v_uid);
  end if;

  if char_length(coalesce(p_caption, '')) > 500 then
    raise exception 'caption_too_long' using errcode = '22023';
  end if;
  if char_length(coalesce(p_top_text, '')) > 160
     or char_length(coalesce(p_bottom_text, '')) > 160 then
    raise exception 'text_too_long' using errcode = '22023';
  end if;

  perform public.safety_check_rate('caps_create', 60, interval '1 day');

  insert into public.caps_posts (
    author_id, template_id, image_path, thumb_path, width, height,
    caption, top_text, bottom_text, category_key, idempotency_key
  )
  values (
    v_uid, v_template.id, p_image_path, nullif(p_thumb_path, ''),
    p_width, p_height,
    left(coalesce(p_caption, ''), 500),
    left(coalesce(p_top_text, ''), 160),
    left(coalesce(p_bottom_text, ''), 160),
    coalesce(nullif(p_category, ''), v_template.category_key),
    nullif(p_idempotency_key, '')
  )
  returning id into v_id;

  update public.caps_templates
     set usage_count = usage_count + 1
   where id = v_template.id;

  return public.caps_post_json(v_id, v_uid);
end;
$$;

revoke all on function public.caps_publish(uuid, text, text, int, int, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.caps_publish(uuid, text, text, int, int, text, text, text, text, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Düzenle / sil / yeniden paylaş
-- ---------------------------------------------------------------------------
create or replace function public.caps_update(p_id uuid, p_caption text, p_category text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_post public.caps_posts;
begin
  select * into v_post from public.caps_posts where id = p_id and status <> 'deleted';
  if v_post.id is null then
    raise exception 'caps_not_found' using errcode = 'P0002';
  end if;
  if v_post.author_id <> v_uid and not public.has_permission('admin.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if char_length(coalesce(p_caption, '')) > 500 then
    raise exception 'caption_too_long' using errcode = '22023';
  end if;

  update public.caps_posts
     set caption = left(coalesce(p_caption, ''), 500),
         category_key = coalesce(nullif(p_category, ''), category_key),
         updated_at = now()
   where id = p_id;

  return public.caps_post_json(p_id, v_uid);
end;
$$;

revoke all on function public.caps_update(uuid, text, text) from public, anon, authenticated;
grant execute on function public.caps_update(uuid, text, text) to authenticated;

create or replace function public.caps_delete(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_post public.caps_posts;
begin
  select * into v_post from public.caps_posts where id = p_id;
  if v_post.id is null then
    raise exception 'caps_not_found' using errcode = 'P0002';
  end if;
  if v_post.author_id <> v_uid and not public.has_permission('admin.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.caps_posts set status = 'deleted', updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.caps_delete(uuid) from public, anon, authenticated;
grant execute on function public.caps_delete(uuid) to authenticated;

-- Yeniden paylaşım: orijinal görsel aynı kalır (tekrar yükleme yok);
-- repost_of orijinal kayda bağlanır, üretici bilgisi korunur.
create or replace function public.caps_repost(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_src public.caps_posts;
  v_root uuid;
  v_id uuid;
begin
  select * into v_src from public.caps_posts where id = p_id and status = 'active';
  if v_src.id is null then
    raise exception 'caps_not_found' using errcode = 'P0002';
  end if;
  if v_src.author_id = v_uid then
    raise exception 'cannot_repost_own' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.user_blocks b
    where (b.blocker_id = v_uid and b.blocked_id = v_src.author_id)
       or (b.blocker_id = v_src.author_id and b.blocked_id = v_uid)
  ) then
    raise exception 'caps_not_found' using errcode = 'P0002';
  end if;

  -- Zincir repost'ları köke bağla; orijinal üretici asla kaybolmaz.
  v_root := coalesce(v_src.repost_of, v_src.id);

  select p.id into v_id from public.caps_posts p
   where p.author_id = v_uid and p.repost_of = v_root and p.status = 'active';
  if v_id is not null then
    return public.caps_post_json(v_id, v_uid);
  end if;

  insert into public.caps_posts (
    author_id, template_id, image_path, thumb_path, width, height,
    caption, top_text, bottom_text, category_key, repost_of
  )
  values (
    v_uid, v_src.template_id, v_src.image_path, v_src.thumb_path,
    v_src.width, v_src.height, v_src.caption, v_src.top_text, v_src.bottom_text,
    v_src.category_key, v_root
  )
  returning id into v_id;

  update public.caps_posts
     set repost_count = repost_count + 1
   where id = v_root;

  perform public.tz_notify(
    (select author_id from public.caps_posts where id = v_root),
    v_uid, 'system', 'Caps’in yeniden paylaşıldı',
    'Bir kullanıcı caps’ini akışında paylaştı.',
    'caps', v_id::text, '/caps/' || v_id::text
  );

  return public.caps_post_json(v_id, v_uid);
end;
$$;

revoke all on function public.caps_repost(uuid) from public, anon, authenticated;
grant execute on function public.caps_repost(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Etkileşimler: beğeni / kaydet / paylaşım sayacı
-- ---------------------------------------------------------------------------
create or replace function public.caps_like_toggle(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_post public.caps_posts;
  v_liked boolean;
begin
  select * into v_post from public.caps_posts where id = p_id and status = 'active';
  if v_post.id is null then
    raise exception 'caps_not_found' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.user_blocks b
    where (b.blocker_id = v_uid and b.blocked_id = v_post.author_id)
       or (b.blocker_id = v_post.author_id and b.blocked_id = v_uid)
  ) then
    raise exception 'caps_not_found' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.caps_likes where post_id = p_id and user_id = v_uid) then
    delete from public.caps_likes where post_id = p_id and user_id = v_uid;
    v_liked := false;
  else
    insert into public.caps_likes (post_id, user_id) values (p_id, v_uid)
    on conflict (post_id, user_id) do nothing;
    v_liked := true;
  end if;

  update public.caps_posts
     set like_count = (select count(*) from public.caps_likes where post_id = p_id)
   where id = p_id
   returning like_count into v_post.like_count;

  if v_liked and v_post.author_id <> v_uid then
    perform public.tz_notify(
      v_post.author_id, v_uid, 'like', 'Caps’ini beğendi',
      'Caps gönderini beğendi.', 'caps', p_id::text, '/caps/' || p_id::text
    );
  end if;

  return jsonb_build_object('liked', v_liked, 'like_count', v_post.like_count);
end;
$$;

revoke all on function public.caps_like_toggle(uuid) from public, anon, authenticated;
grant execute on function public.caps_like_toggle(uuid) to authenticated;

create or replace function public.caps_save_toggle(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_saved boolean;
begin
  if not exists (select 1 from public.caps_posts where id = p_id and status = 'active') then
    raise exception 'caps_not_found' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.caps_saves where post_id = p_id and user_id = v_uid) then
    delete from public.caps_saves where post_id = p_id and user_id = v_uid;
    v_saved := false;
  else
    insert into public.caps_saves (post_id, user_id) values (p_id, v_uid)
    on conflict (post_id, user_id) do nothing;
    v_saved := true;
  end if;

  update public.caps_posts
     set save_count = (select count(*) from public.caps_saves where post_id = p_id)
   where id = p_id;

  return jsonb_build_object('saved', v_saved);
end;
$$;

revoke all on function public.caps_save_toggle(uuid) from public, anon, authenticated;
grant execute on function public.caps_save_toggle(uuid) to authenticated;

create or replace function public.caps_share(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  update public.caps_posts set share_count = share_count + 1
   where id = p_id and status = 'active';
  if not found then
    raise exception 'caps_not_found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.caps_share(uuid) from public, anon, authenticated;
grant execute on function public.caps_share(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Yorumlar
-- ---------------------------------------------------------------------------
create or replace function public.caps_comment_add(p_post uuid, p_body text, p_parent uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_post public.caps_posts;
  v_body text := nullif(trim(coalesce(p_body, '')), '');
  v_parent uuid := p_parent;
  v_parent_author uuid;
  v_parent_root uuid;
  v_id uuid;
  v_item jsonb;
begin
  select * into v_post from public.caps_posts where id = p_post and status = 'active';
  if v_post.id is null then
    raise exception 'caps_not_found' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.user_blocks b
    where (b.blocker_id = v_uid and b.blocked_id = v_post.author_id)
       or (b.blocker_id = v_post.author_id and b.blocked_id = v_uid)
  ) then
    raise exception 'caps_not_found' using errcode = 'P0002';
  end if;

  if v_body is null or char_length(v_body) = 0 or char_length(v_body) > 1000 then
    raise exception 'invalid_comment' using errcode = '22023';
  end if;

  if v_parent is not null then
    select c.author_id, c.parent_id into v_parent_author, v_parent_root
      from public.caps_comments c
     where c.id = p_parent and c.post_id = p_post and c.moderation_status = 'visible';
    if v_parent_author is null then
      raise exception 'invalid_parent' using errcode = '22023';
    end if;
    v_parent := coalesce(v_parent_root, p_parent);
  end if;

  perform public.safety_check_rate('comment_create', 120, interval '1 day');

  insert into public.caps_comments (post_id, author_id, parent_id, body)
  values (p_post, v_uid, v_parent, v_body)
  returning id into v_id;

  update public.caps_posts
     set comment_count = (
       select count(*) from public.caps_comments
        where post_id = p_post and moderation_status = 'visible')
   where id = p_post;

  if v_post.author_id <> v_uid then
    perform public.tz_notify(
      v_post.author_id, v_uid, 'comment', 'Caps’ine yorum yaptı',
      left(v_body, 120), 'caps', p_post::text, '/caps/' || p_post::text
    );
  end if;
  if v_parent_author is not null and v_parent_author <> v_uid and v_parent_author <> v_post.author_id then
    perform public.tz_notify(
      v_parent_author, v_uid, 'comment', 'Yorumuna yanıt verdi',
      left(v_body, 120), 'caps', p_post::text, '/caps/' || p_post::text
    );
  end if;

  return jsonb_build_object('id', v_id, 'post_id', p_post, 'parent_id', v_parent);
end;
$$;

revoke all on function public.caps_comment_add(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.caps_comment_add(uuid, text, uuid) to authenticated;

create or replace function public.caps_comments_list(p_post uuid, p_limit int default 30, p_cursor timestamptz default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_limit int := least(greatest(coalesce(p_limit, 30), 1), 60);
  v_items jsonb;
  v_count int;
  v_next timestamptz;
  v_admin boolean := coalesce(public.has_permission('admin.manage'), false);
begin
  if not exists (select 1 from public.caps_posts where id = p_post and status = 'active') then
    raise exception 'caps_not_found' using errcode = 'P0002';
  end if;

  with top as (
    select c.id
    from public.caps_comments c
    where c.post_id = p_post
      and c.parent_id is null
      and c.moderation_status = 'visible'
      and (p_cursor is null or c.created_at < p_cursor)
      and not exists (
        select 1 from public.user_blocks b
        where (b.blocker_id = v_uid and b.blocked_id = c.author_id)
           or (b.blocker_id = c.author_id and b.blocked_id = v_uid)
      )
    order by c.created_at desc
    limit v_limit + 1
  ),
  page as (
    select c.*, p.author_id as owner_id
    from public.caps_comments c
    join public.caps_posts p on p.id = c.post_id
    where c.id in (select id from top limit v_limit)
  ),
  rep as (
    select pg.id as top_id, r.*
    from page pg
    cross join lateral (
      select rc.* from public.caps_comments rc
      where rc.parent_id = pg.id and rc.moderation_status = 'visible'
      order by rc.created_at asc
      limit 3
    ) r
  ),
  rcount as (
    select r.parent_id, count(*)::int as cnt
    from public.caps_comments r
    where r.moderation_status = 'visible' and r.parent_id in (select id from page)
    group by r.parent_id
  )
  select coalesce(jsonb_agg(item order by top_created desc), '[]'::jsonb) into v_items
  from (
    select pg.created_at as top_created,
      jsonb_build_object(
        'id', pg.id,
        'post_id', pg.post_id,
        'parent_id', pg.parent_id,
        'body', pg.body,
        'created_at', pg.created_at,
        'like_count', pg.like_count,
        'is_mine', pg.author_id = v_uid,
        'can_delete', pg.author_id = v_uid or pg.owner_id = v_uid or v_admin,
        'reply_count', coalesce((select cnt from rcount where rcount.parent_id = pg.id), 0),
        'author_id', pg.author_id,
        'author_username', (select pr.username::text from public.profiles pr where pr.id = pg.author_id),
        'author_first_name', (select pr.first_name from public.profiles pr where pr.id = pg.author_id),
        'author_last_name', (select pr.last_name from public.profiles pr where pr.id = pg.author_id),
        'author_avatar_path', (select pr.avatar_path from public.profiles pr where pr.id = pg.author_id),
        'author_is_verified', public.tz_show_verified_badge(pg.author_id),
        'replies', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', rep.id,
            'post_id', rep.post_id,
            'parent_id', rep.parent_id,
            'body', rep.body,
            'created_at', rep.created_at,
            'like_count', rep.like_count,
            'is_mine', rep.author_id = v_uid,
            'can_delete', rep.author_id = v_uid or pg.owner_id = v_uid or v_admin,
            'reply_count', 0,
            'author_id', rep.author_id,
            'author_username', (select pr.username::text from public.profiles pr where pr.id = rep.author_id),
            'author_first_name', (select pr.first_name from public.profiles pr where pr.id = rep.author_id),
            'author_last_name', (select pr.last_name from public.profiles pr where pr.id = rep.author_id),
            'author_avatar_path', (select pr.avatar_path from public.profiles pr where pr.id = rep.author_id),
            'author_is_verified', public.tz_show_verified_badge(rep.author_id)
          ) order by rep.created_at asc)
          from rep where rep.top_id = pg.id
        ), '[]'::jsonb)
      ) as item
    from page pg
  ) s;

  select count(*) into v_count from jsonb_array_elements(v_items);
  select (item->>'created_at')::timestamptz into v_next
    from jsonb_array_elements(v_items) item
    order by (item->>'created_at')::timestamptz asc
    limit 1;

  return jsonb_build_object(
    'items', v_items,
    'next_cursor', case when v_count >= v_limit then v_next::text else null end
  );
end;
$$;

revoke all on function public.caps_comments_list(uuid, int, timestamptz)
  from public, anon, authenticated;
grant execute on function public.caps_comments_list(uuid, int, timestamptz)
  to authenticated;

create or replace function public.caps_comment_delete(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_comment public.caps_comments;
  v_owner uuid;
begin
  select * into v_comment from public.caps_comments where id = p_id;
  if v_comment.id is null then
    raise exception 'comment_not_found' using errcode = 'P0002';
  end if;
  select author_id into v_owner from public.caps_posts where id = v_comment.post_id;
  if v_comment.author_id <> v_uid and v_owner <> v_uid
     and not public.has_permission('admin.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.caps_comments set moderation_status = 'deleted', updated_at = now()
   where id = p_id;
  -- Yanıtları da gizle.
  update public.caps_comments set moderation_status = 'deleted', updated_at = now()
   where parent_id = p_id;

  update public.caps_posts
     set comment_count = (
       select count(*) from public.caps_comments
        where post_id = v_comment.post_id and moderation_status = 'visible')
   where id = v_comment.post_id;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.caps_comment_delete(uuid) from public, anon, authenticated;
grant execute on function public.caps_comment_delete(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Kullanıcı listeleri: kendi caps'leri + kaydedilenler
-- ---------------------------------------------------------------------------
create or replace function public.caps_mine(p_limit int default 24, p_cursor timestamptz default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_limit int := least(greatest(coalesce(p_limit, 24), 1), 60);
  v_items jsonb;
  v_count int;
  v_next timestamptz;
begin
  with page as (
    select id, created_at from public.caps_posts
    where author_id = v_uid and status <> 'deleted'
      and (p_cursor is null or created_at < p_cursor)
    order by created_at desc
    limit v_limit + 1
  )
  select coalesce(jsonb_agg(public.caps_post_json(page.id, v_uid) order by page.created_at desc), '[]'::jsonb)
    into v_items
  from page;

  select count(*) into v_count from jsonb_array_elements(v_items);
  select (item->>'created_at')::timestamptz into v_next
    from jsonb_array_elements(v_items) item
    order by (item->>'created_at')::timestamptz asc limit 1;

  if v_count > v_limit then
    v_items := (select jsonb_agg(item) from (
      select item from jsonb_array_elements(v_items) item
      order by (item->>'created_at')::timestamptz desc limit v_limit) s);
    return jsonb_build_object('items', v_items, 'next_cursor', v_next::text);
  end if;
  return jsonb_build_object('items', v_items, 'next_cursor', null);
end;
$$;

revoke all on function public.caps_mine(int, timestamptz) from public, anon, authenticated;
grant execute on function public.caps_mine(int, timestamptz) to authenticated;

create or replace function public.caps_saved_list(p_limit int default 24, p_cursor timestamptz default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_limit int := least(greatest(coalesce(p_limit, 24), 1), 60);
  v_items jsonb;
  v_count int;
  v_next timestamptz;
begin
  with page as (
    select s.post_id as id, s.created_at
    from public.caps_saves s
    join public.caps_posts p on p.id = s.post_id and p.status = 'active'
    where s.user_id = v_uid
      and (p_cursor is null or s.created_at < p_cursor)
    order by s.created_at desc
    limit v_limit + 1
  )
  select coalesce(jsonb_agg(public.caps_post_json(page.id, v_uid) order by page.created_at desc), '[]'::jsonb)
    into v_items
  from page;

  select count(*) into v_count from jsonb_array_elements(v_items);
  select (item->>'created_at')::timestamptz into v_next
    from jsonb_array_elements(v_items) item
    order by (item->>'created_at')::timestamptz asc limit 1;

  if v_count > v_limit then
    v_items := (select jsonb_agg(item) from (
      select item from jsonb_array_elements(v_items) item
      order by (item->>'created_at')::timestamptz desc limit v_limit) s);
    return jsonb_build_object('items', v_items, 'next_cursor', v_next::text);
  end if;
  return jsonb_build_object('items', v_items, 'next_cursor', null);
end;
$$;

revoke all on function public.caps_saved_list(int, timestamptz) from public, anon, authenticated;
grant execute on function public.caps_saved_list(int, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- Koleksiyonlar
-- ---------------------------------------------------------------------------
create or replace function public.caps_collections_mine()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id,
      'name', c.name,
      'is_public', c.is_public,
      'item_count', (select count(*) from public.caps_collection_items i where i.collection_id = c.id),
      'cover_path', (
        select p.thumb_path from public.caps_collection_items i
        join public.caps_posts p on p.id = i.post_id
        where i.collection_id = c.id
        order by i.created_at desc limit 1),
      'created_at', c.created_at
    ) order by c.created_at desc)
    from public.caps_collections c
    where c.user_id = v_uid
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.caps_collections_mine() from public, anon, authenticated;
grant execute on function public.caps_collections_mine() to authenticated;

create or replace function public.caps_collection_create(p_name text, p_public boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_name text := nullif(left(trim(coalesce(p_name, '')), 60), '');
  v_id uuid;
begin
  if v_name is null then
    raise exception 'invalid_name' using errcode = '22023';
  end if;
  if (select count(*) from public.caps_collections where user_id = v_uid) >= 40 then
    raise exception 'collection_limit' using errcode = '22023';
  end if;
  insert into public.caps_collections (user_id, name, is_public)
  values (v_uid, v_name, coalesce(p_public, false))
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'name', v_name, 'is_public', coalesce(p_public, false));
end;
$$;

revoke all on function public.caps_collection_create(text, boolean) from public, anon, authenticated;
grant execute on function public.caps_collection_create(text, boolean) to authenticated;

create or replace function public.caps_collection_update(p_id uuid, p_name text, p_public boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_name text := nullif(left(trim(coalesce(p_name, '')), 60), '');
begin
  update public.caps_collections
     set name = coalesce(v_name, name),
         is_public = coalesce(p_public, is_public)
   where id = p_id and user_id = v_uid;
  if not found then
    raise exception 'collection_not_found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.caps_collection_update(uuid, text, boolean)
  from public, anon, authenticated;
grant execute on function public.caps_collection_update(uuid, text, boolean) to authenticated;

create or replace function public.caps_collection_delete(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  delete from public.caps_collections where id = p_id and user_id = v_uid;
  if not found then
    raise exception 'collection_not_found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.caps_collection_delete(uuid) from public, anon, authenticated;
grant execute on function public.caps_collection_delete(uuid) to authenticated;

create or replace function public.caps_collection_add(p_collection uuid, p_post uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if not exists (
    select 1 from public.caps_collections where id = p_collection and user_id = v_uid
  ) then
    raise exception 'collection_not_found' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.caps_posts where id = p_post and status = 'active') then
    raise exception 'caps_not_found' using errcode = 'P0002';
  end if;

  insert into public.caps_collection_items (collection_id, post_id)
  values (p_collection, p_post)
  on conflict (collection_id, post_id) do nothing;

  -- Koleksiyona eklemek aynı zamanda kaydetmek demektir.
  insert into public.caps_saves (post_id, user_id) values (p_post, v_uid)
  on conflict (post_id, user_id) do nothing;
  update public.caps_posts
     set save_count = (select count(*) from public.caps_saves where post_id = p_post)
   where id = p_post;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.caps_collection_add(uuid, uuid) from public, anon, authenticated;
grant execute on function public.caps_collection_add(uuid, uuid) to authenticated;

create or replace function public.caps_collection_remove(p_collection uuid, p_post uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  delete from public.caps_collection_items i
   using public.caps_collections c
   where i.collection_id = c.id
     and i.collection_id = p_collection
     and i.post_id = p_post
     and c.user_id = v_uid;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.caps_collection_remove(uuid, uuid) from public, anon, authenticated;
grant execute on function public.caps_collection_remove(uuid, uuid) to authenticated;

create or replace function public.caps_collection_items(p_collection uuid, p_limit int default 24, p_cursor timestamptz default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_limit int := least(greatest(coalesce(p_limit, 24), 1), 60);
  v_items jsonb;
  v_count int;
  v_next timestamptz;
begin
  if not exists (
    select 1 from public.caps_collections c
    where c.id = p_collection
      and (c.is_public or c.user_id = v_uid or public.has_permission('admin.manage'))
  ) then
    raise exception 'collection_not_found' using errcode = 'P0002';
  end if;

  with page as (
    select i.post_id as id, i.created_at
    from public.caps_collection_items i
    join public.caps_posts p on p.id = i.post_id and p.status = 'active'
    where i.collection_id = p_collection
      and (p_cursor is null or i.created_at < p_cursor)
    order by i.created_at desc
    limit v_limit + 1
  )
  select coalesce(jsonb_agg(public.caps_post_json(page.id, v_uid) order by page.created_at desc), '[]'::jsonb)
    into v_items
  from page;

  select count(*) into v_count from jsonb_array_elements(v_items);
  select (item->>'created_at')::timestamptz into v_next
    from jsonb_array_elements(v_items) item
    order by (item->>'created_at')::timestamptz asc limit 1;

  if v_count > v_limit then
    v_items := (select jsonb_agg(item) from (
      select item from jsonb_array_elements(v_items) item
      order by (item->>'created_at')::timestamptz desc limit v_limit) s);
    return jsonb_build_object('items', v_items, 'next_cursor', v_next::text);
  end if;
  return jsonb_build_object('items', v_items, 'next_cursor', null);
end;
$$;

revoke all on function public.caps_collection_items(uuid, int, timestamptz)
  from public, anon, authenticated;
grant execute on function public.caps_collection_items(uuid, int, timestamptz)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Admin: şablon yönetimi
-- ---------------------------------------------------------------------------
create or replace function public.caps_admin_template_upsert(
  p_id        uuid default null,
  p_title     text default null,
  p_category  text default null,
  p_image     text default null,
  p_width     int default null,
  p_height    int default null,
  p_zones     jsonb default null,
  p_style     jsonb default null,
  p_active    boolean default null,
  p_featured  boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_id uuid := p_id;
begin
  if not public.has_permission('admin.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if v_id is null then
    if nullif(p_title, '') is null or nullif(p_category, '') is null
       or nullif(p_image, '') is null then
      raise exception 'invalid_input' using errcode = '22023';
    end if;
    if not exists (select 1 from public.caps_categories where key = p_category) then
      raise exception 'invalid_category' using errcode = '22023';
    end if;
    perform public.tz_validate_media_path(p_image, v_uid);
    insert into public.caps_templates (
      title, category_key, image_path, width, height, zones, style,
      is_active, is_featured, created_by
    )
    values (
      left(p_title, 80), p_category, p_image, p_width, p_height,
      coalesce(p_zones, '[]'::jsonb), coalesce(p_style, '{}'::jsonb),
      coalesce(p_active, true), coalesce(p_featured, false), v_uid
    )
    returning id into v_id;
  else
    update public.caps_templates
       set title = coalesce(nullif(p_title, ''), title),
           category_key = coalesce(nullif(p_category, ''), category_key),
           image_path = coalesce(nullif(p_image, ''), image_path),
           width = coalesce(p_width, width),
           height = coalesce(p_height, height),
           zones = coalesce(p_zones, zones),
           style = coalesce(p_style, style),
           is_active = coalesce(p_active, is_active),
           is_featured = coalesce(p_featured, is_featured)
     where id = v_id;
    if not found then
      raise exception 'template_not_found' using errcode = 'P0002';
    end if;
  end if;

  return jsonb_build_object('id', v_id);
end;
$$;

revoke all on function public.caps_admin_template_upsert(uuid, text, text, text, int, int, jsonb, jsonb, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.caps_admin_template_upsert(uuid, text, text, text, int, int, jsonb, jsonb, boolean, boolean)
  to authenticated;

create or replace function public.caps_admin_template_delete(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_permission('admin.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  delete from public.caps_templates where id = p_id;
  if not found then
    raise exception 'template_not_found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.caps_admin_template_delete(uuid) from public, anon, authenticated;
grant execute on function public.caps_admin_template_delete(uuid) to authenticated;

create or replace function public.caps_admin_templates(p_limit int default 60, p_cursor timestamptz default null)
returns setof public.caps_templates
language sql
stable
security definer
set search_path = public
as $$
  select * from public.caps_templates
  where public.has_permission('admin.manage')
    and (p_cursor is null or created_at < p_cursor)
  order by created_at desc
  limit least(greatest(coalesce(p_limit, 60), 1), 200);
$$;

revoke all on function public.caps_admin_templates(int, timestamptz) from public, anon, authenticated;
grant execute on function public.caps_admin_templates(int, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- Admin: içerik yönetimi + istatistik
-- ---------------------------------------------------------------------------
create or replace function public.caps_admin_posts(
  p_limit int default 40,
  p_cursor timestamptz default null,
  p_status text default 'active',
  p_author uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_limit int := least(greatest(coalesce(p_limit, 40), 1), 100);
  v_items jsonb;
begin
  if not public.caps_can_manage() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(public.caps_post_json(p.id, v_uid) order by p.created_at desc), '[]'::jsonb)
    into v_items
  from (
    select p2.id, p2.created_at from public.caps_posts p2
    where (p_status is null or p2.status = p_status)
      and (p_author is null or p2.author_id = p_author)
      and (p_cursor is null or p2.created_at < p_cursor)
    order by p2.created_at desc
    limit v_limit
  ) p;

  return jsonb_build_object('items', v_items);
end;
$$;

revoke all on function public.caps_admin_posts(int, timestamptz, text, uuid)
  from public, anon, authenticated;
grant execute on function public.caps_admin_posts(int, timestamptz, text, uuid)
  to authenticated;

create or replace function public.caps_admin_post_action(p_id uuid, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not (public.has_permission('admin.manage') or public.has_permission('content.action')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_action not in ('remove', 'restore', 'delete') then
    raise exception 'invalid_action' using errcode = '22023';
  end if;

  update public.caps_posts
     set status = case p_action
                    when 'remove' then 'removed'
                    when 'restore' then 'active'
                    else 'deleted' end,
         updated_at = now()
   where id = p_id;
  if not found then
    raise exception 'caps_not_found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.caps_admin_post_action(uuid, text) from public, anon, authenticated;
grant execute on function public.caps_admin_post_action(uuid, text) to authenticated;

create or replace function public.caps_admin_stats()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'total_posts', (select count(*) from public.caps_posts where status = 'active'),
    'today_posts', (select count(*) from public.caps_posts
                     where status = 'active' and created_at >= date_trunc('day', now())),
    'active_creators', (select count(distinct author_id) from public.caps_posts
                         where status = 'active'),
    'templates', (select count(*) from public.caps_templates),
    'active_templates', (select count(*) from public.caps_templates where is_active),
    'likes', (select count(*) from public.caps_likes),
    'comments', (select count(*) from public.caps_comments where moderation_status = 'visible'),
    'shares', (select coalesce(sum(share_count), 0) from public.caps_posts),
    'views', (select coalesce(sum(view_count), 0) from public.caps_posts),
    'top_templates', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'title', t.title, 'usage_count', t.usage_count
      ) order by t.usage_count desc)
      from (select * from public.caps_templates order by usage_count desc limit 5) t
    ), '[]'::jsonb)
  )
  where public.caps_can_manage();
$$;

revoke all on function public.caps_admin_stats() from public, anon, authenticated;
grant execute on function public.caps_admin_stats() to authenticated;

-- ---------------------------------------------------------------------------
-- Bildirim türü: caps repost 'system' ile gönderildiği için ek check gerekmez;
-- 'like'/'comment' mevcut türlerle uyumlu.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- safety_create_report: 'caps' hedef tipi eklendi (0428 gövdesi + caps)
-- ---------------------------------------------------------------------------
create or replace function public.safety_create_report(
  p_target_type text,
  p_target_id text,
  p_reason_code text,
  p_child_reason_code text default null,
  p_description text default null,
  p_target_user_id uuid default null,
  p_attachments jsonb default '[]'::jsonb,
  p_target_snapshot jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.safety_require_auth();
  v_target_type text := coalesce(nullif(trim(p_target_type), ''), 'other');
  v_target_id text := left(trim(coalesce(p_target_id, '')), 200);
  v_reason text := coalesce(nullif(trim(p_reason_code), ''), 'other');
  v_child_reason text := nullif(trim(coalesce(p_child_reason_code, '')), '');
  v_reason_row public.report_reason_catalog%rowtype;
  v_child_row public.report_reason_catalog%rowtype;
  v_is_child boolean := false;
  v_priority text := 'normal';
  v_sla timestamptz;
  v_report_id uuid;
  v_report_no text;
  v_attachments jsonb := coalesce(p_attachments, '[]'::jsonb);
  v_snapshot jsonb := coalesce(p_target_snapshot, '{}'::jsonb);
  v_severity text;
  v_case_id uuid;
begin
  if v_target_type not in ('user', 'profile', 'post', 'reel', 'video', 'comment', 'message',
                           'map_share', 'live', 'call', 'room', 'story', 'listing', 'caps', 'other') then
    raise exception 'invalid_target_type' using errcode = '22023';
  end if;

  if v_target_id = '' then
    raise exception 'missing_target' using errcode = '22023';
  end if;

  if jsonb_typeof(v_attachments) <> 'array' or jsonb_array_length(v_attachments) > 3 then
    raise exception 'invalid_attachments' using errcode = '22023';
  end if;

  if jsonb_typeof(v_snapshot) <> 'object' or pg_column_size(v_snapshot) > 8192 then
    raise exception 'invalid_snapshot' using errcode = '22023';
  end if;

  select * into v_reason_row from public.report_reason_catalog
  where code = v_reason and is_active and parent_code is null;
  if not found then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;

  if v_reason = 'child_safety' then
    v_is_child := true;

    if v_child_reason is null then
      raise exception 'missing_child_reason' using errcode = '22023';
    end if;

    select * into v_child_row from public.report_reason_catalog
    where code = v_child_reason and parent_code = 'child_safety' and is_active;
    if not found then
      raise exception 'invalid_child_reason' using errcode = '22023';
    end if;

    v_priority := v_child_row.default_priority;
  else
    v_priority := v_reason_row.default_priority;
  end if;

  if v_is_child then
    perform public.safety_check_rate('report_child', 30, interval '1 hour');
  else
    perform public.safety_check_rate('report_create', 20, interval '1 day');
  end if;

  if exists (
    select 1 from public.user_reports r
    where r.reporter_id = v_uid
      and r.target_type = v_target_type
      and r.target_id = v_target_id
      and r.reason_category = v_reason
      and r.created_at > now() - interval '24 hours'
      and r.status_code in ('received', 'under_review')
  ) then
    raise exception 'duplicate_report' using errcode = '22023';
  end if;

  v_sla := case
    when v_is_child and v_priority = 'critical' then now() + interval '30 minutes'
    when v_is_child then now() + interval '4 hours'
    else now() + interval '24 hours'
  end;

  insert into public.user_reports (
    reporter_id, target_type, target_id, reason_category, status, status_code,
    child_reason_code, is_child_safety, priority, sla_due_at,
    target_owner_id, target_snapshot, metadata_safe, description
  )
  values (
    v_uid, v_target_type, v_target_id, v_reason, 'open', 'received',
    v_child_reason, v_is_child, v_priority, v_sla,
    p_target_user_id, v_snapshot, jsonb_build_object('attachments', v_attachments),
    left(nullif(trim(coalesce(p_description, '')), ''), 2000)
  )
  returning id into v_report_id;

  update public.user_reports
     set report_no = case when v_is_child then 'CG-' else 'B-' end
       || to_char(now(), 'YYMM') || '-'
       || lpad(nextval('public.report_no_seq')::text, 6, '0')
   where id = v_report_id
  returning report_no into v_report_no;

  insert into public.report_actions (report_id, actor_id, actor_role, action_code)
  values (v_report_id, v_uid, 'user', 'report.created');

  if v_is_child then
    v_severity := case when v_priority = 'critical' then 'critical' else 'high' end;

    insert into public.child_safety_incidents (
      case_ref, severity, category, status, subject_ref, metadata_safe
    )
    values (
      v_report_no, v_severity, v_child_reason, 'open', v_target_id,
      jsonb_build_object('report_id', v_report_id, 'report_no', v_report_no)
    )
    returning id into v_case_id;
  end if;

  perform public.safety_notify(
    v_uid,
    case when v_is_child then 'child_report_received' else 'report_received' end,
    case when v_is_child then 'Bildiriminiz Alındı' else 'Bildiriminiz kaydedildi' end,
    case when v_is_child
      then 'Çocuk güvenliği bildiriminiz öncelikli inceleme sürecine yönlendirildi.'
      else 'Bildiriminiz kayıt altına alındı. İnceleme durumunu Başvurularım bölümünden takip edebilirsiniz.'
    end,
    'report', v_report_id::text
  );

  perform public.safety_log_activity(v_uid, 'report.submitted',
    jsonb_build_object('reason', left(v_reason, 64)), 'app');

  return jsonb_build_object(
    'id', v_report_id,
    'report_no', v_report_no,
    'target_type', v_target_type,
    'target_id', v_target_id,
    'reason_code', v_reason,
    'child_reason_code', v_child_reason,
    'is_child_safety', v_is_child,
    'priority', v_priority,
    'status_code', 'received',
    'sla_due_at', v_sla,
    'created_at', now(),
    'case_id', v_case_id
  );
end
$$;

revoke all on function public.safety_create_report(text, text, text, text, text, uuid, jsonb, jsonb)
  from public, anon;
grant execute on function public.safety_create_report(text, text, text, text, text, uuid, jsonb, jsonb)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Özellik bayrakları
-- ---------------------------------------------------------------------------
insert into public.feature_flags (key, label_tr, description_tr, category, enabled, is_public, critical) values
  ('module.caps', 'Caps', 'Caps merkezi, şablon galerisi, düzenleyici ve caps sayfalarını açar/kapatır.', 'modules', true, true, false),
  ('share.caps',  'Caps oluşturma', 'Paylaş menüsündeki caps oluşturma aksiyonunu gösterir/gizler.', 'compose', true, true, false)
on conflict (key) do update
  set label_tr = excluded.label_tr,
      description_tr = excluded.description_tr,
      category = excluded.category,
      is_public = excluded.is_public,
      critical = excluded.critical;
