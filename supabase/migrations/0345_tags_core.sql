-- 0345: Merkezi etiket sistemi — çekirdek tablolar, normalizasyon ve senkron
--
-- Tek merkezi altyapı:
--   tags                — kanonik hashtag kaydı (Türkçe-duyarlı normalize slug)
--   content_tags        — içerik ↔ hashtag bağlantısı (polimorfik)
--   mentions            — @kişi etiketleri (metin tabanlı)
--   tag_categories      — admin yönetimli konu kategorileri
--   content_categories  — içerik ↔ konu kategorisi
--   content_locations   — ilçe/mahalle/şehir düzeyi konum etiketi
--                         (mekân etiketi zaten place_content_links'te)
--   location_follows    — konum takibi
--   tag_follows         — hashtag/konu takibi + bildirim tercihi
--   media_tag_points    — görsel üzerinde kişi etiketi (normalize x/y)
--
-- Metin içi hashtag/mention çıkarımı sunucu trigger'larıyla yapılır: gönderi,
-- reel, hikâye/şipşak ve yorumların TÜM yazma yolları tek merkezden geçer.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- Tablolar
-- ---------------------------------------------------------------------------
create table if not exists public.tags (
  id             uuid primary key default gen_random_uuid(),
  slug           text not null,
  display        text not null,
  usage_count    integer not null default 0,
  follower_count integer not null default 0,
  last_used_at   timestamptz,
  is_banned      boolean not null default false,
  is_hidden      boolean not null default false,
  ban_reason     text,
  created_at     timestamptz not null default now(),
  constraint tags_slug_format check (slug ~ '^[a-z0-9_]{1,60}$'),
  constraint tags_display_length check (char_length(display) between 1 and 60)
);

create unique index if not exists tags_slug_key on public.tags (slug);
create index if not exists tags_usage_idx
  on public.tags (usage_count desc)
  where not is_banned and not is_hidden;

comment on table public.tags is
  'Kanonik hashtag kaydı. slug ASCII’ye katlanmış normalize biçim (#Uzungöl → uzungol); display ilk görülen özgün yazım.';

create table if not exists public.content_tags (
  tag_id       uuid not null references public.tags (id) on delete cascade,
  content_type text not null,
  content_id   uuid not null,
  created_at   timestamptz not null default now(),
  primary key (tag_id, content_type, content_id),
  constraint content_tags_type_check check (
    content_type in ('post', 'reel', 'story', 'post_comment', 'reel_comment')
  )
);

create index if not exists content_tags_content_idx
  on public.content_tags (content_type, content_id);
create index if not exists content_tags_tag_idx
  on public.content_tags (tag_id, content_type, created_at desc);

create table if not exists public.mentions (
  id           uuid primary key default gen_random_uuid(),
  content_type text not null,
  content_id   uuid not null,
  author_id    uuid not null references public.profiles (id) on delete cascade,
  mentioned_id uuid not null references public.profiles (id) on delete cascade,
  status       text not null default 'active',
  created_at   timestamptz not null default now(),
  removed_at   timestamptz,
  constraint mentions_type_check check (
    content_type in ('post', 'reel', 'story', 'post_comment', 'reel_comment')
  ),
  constraint mentions_status_check check (status in ('active', 'removed')),
  constraint mentions_unique unique (content_type, content_id, mentioned_id)
);

create index if not exists mentions_target_idx
  on public.mentions (mentioned_id, created_at desc);
create index if not exists mentions_content_idx
  on public.mentions (content_type, content_id)
  where status = 'active';

create table if not exists public.tag_categories (
  id         uuid primary key default gen_random_uuid(),
  slug       text not null unique,
  name       text not null,
  icon       text not null default 'pricetag-outline',
  tone       text not null default 'primary',
  sort_order integer not null default 0,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tag_categories_slug_check check (slug ~ '^[a-z0-9-]{2,48}$'),
  constraint tag_categories_name_check check (char_length(name) between 2 and 60),
  constraint tag_categories_tone_check check (
    tone in ('primary', 'accent', 'success', 'warning', 'danger', 'info')
  )
);

create table if not exists public.content_categories (
  category_id  uuid not null references public.tag_categories (id) on delete cascade,
  content_type text not null,
  content_id   uuid not null,
  created_at   timestamptz not null default now(),
  primary key (category_id, content_type, content_id),
  constraint content_categories_type_check check (content_type in ('post', 'reel', 'story'))
);

create index if not exists content_categories_content_idx
  on public.content_categories (content_type, content_id);
create index if not exists content_categories_category_idx
  on public.content_categories (category_id, content_type, created_at desc);

-- İlçe / mahalle / şehir düzeyi konum etiketi. İşletme/mekân etiketi için
-- mevcut place_content_links kullanılır; bu tablo ikinci bir altyapı DEĞİL,
-- mevcut coğrafi hiyerarşiye (cities/districts/neighborhoods) bağlanır.
create table if not exists public.content_locations (
  id              uuid primary key default gen_random_uuid(),
  content_type    text not null,
  content_id      uuid not null,
  city_id         uuid references public.cities (id) on delete cascade,
  district_id     bigint references public.districts (id) on delete cascade,
  neighborhood_id bigint references public.neighborhoods (id) on delete cascade,
  created_at      timestamptz not null default now(),
  constraint content_locations_type_check check (content_type in ('post', 'reel', 'story')),
  constraint content_locations_single_ref check (
    num_nonnulls(city_id, district_id, neighborhood_id) = 1
  ),
  constraint content_locations_one_per_content unique (content_type, content_id)
);

create index if not exists content_locations_district_idx
  on public.content_locations (district_id, created_at desc)
  where district_id is not null;
create index if not exists content_locations_hood_idx
  on public.content_locations (neighborhood_id, created_at desc)
  where neighborhood_id is not null;
create index if not exists content_locations_city_idx
  on public.content_locations (city_id, created_at desc)
  where city_id is not null;

create table if not exists public.location_follows (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id) on delete cascade,
  city_id         uuid references public.cities (id) on delete cascade,
  district_id     bigint references public.districts (id) on delete cascade,
  neighborhood_id bigint references public.neighborhoods (id) on delete cascade,
  place_id        uuid references public.places (id) on delete cascade,
  notify          boolean not null default false,
  created_at      timestamptz not null default now(),
  constraint location_follows_single_ref check (
    num_nonnulls(city_id, district_id, neighborhood_id, place_id) = 1
  )
);

create unique index if not exists location_follows_city_key
  on public.location_follows (user_id, city_id) where city_id is not null;
create unique index if not exists location_follows_district_key
  on public.location_follows (user_id, district_id) where district_id is not null;
create unique index if not exists location_follows_hood_key
  on public.location_follows (user_id, neighborhood_id) where neighborhood_id is not null;
create unique index if not exists location_follows_place_key
  on public.location_follows (user_id, place_id) where place_id is not null;

create table if not exists public.tag_follows (
  user_id          uuid not null references public.profiles (id) on delete cascade,
  tag_id           uuid not null references public.tags (id) on delete cascade,
  notify           boolean not null default false,
  muted            boolean not null default false,
  last_notified_at timestamptz,
  created_at       timestamptz not null default now(),
  primary key (user_id, tag_id)
);

create index if not exists tag_follows_tag_idx
  on public.tag_follows (tag_id) where notify;

-- Görsel üzerinde kişi etiketi; koordinatlar 0..1 normalize.
create table if not exists public.media_tag_points (
  id         uuid primary key default gen_random_uuid(),
  media_id   uuid not null references public.post_media (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  x          double precision not null,
  y          double precision not null,
  created_by uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint media_tag_points_xy_check check (x between 0 and 1 and y between 0 and 1),
  constraint media_tag_points_unique unique (media_id, user_id)
);

create index if not exists media_tag_points_media_idx
  on public.media_tag_points (media_id);
create index if not exists media_tag_points_user_idx
  on public.media_tag_points (user_id);

-- Mention tercihi: 'everyone' | 'following' (yalnızca takip ettiklerim) | 'nobody'
alter table public.profile_settings
  add column if not exists allow_mentions text not null default 'everyone';
alter table public.profile_settings
  drop constraint if exists profile_settings_mentions_check;
alter table public.profile_settings
  add constraint profile_settings_mentions_check
  check (allow_mentions in ('everyone', 'following', 'nobody'));

grant update (allow_mentions) on public.profile_settings to authenticated;

-- ---------------------------------------------------------------------------
-- Normalizasyon + metin ayrıştırma
-- ---------------------------------------------------------------------------

-- Türkçe-duyarlı slug: İ/I/ı ve diakritikler ASCII'ye katlanır, geçersiz
-- karakterler atılır. '#Uzungöl', '#uzungöl' ve '#UZUNGOL' → 'uzungol'.
create or replace function public.tz_tag_slug(p_raw text)
returns text
language sql
immutable
set search_path = public
as $$
  select nullif(
    left(
      regexp_replace(
        lower(translate(
          trim(coalesce(p_raw, '')),
          'İIıŞşĞğÜüÖöÇçÂâÎîÛûÊêÀàÁáÄäÈèÉéËëÌìÍíÏïÒòÓóÔôÕõÙùÚúÑñ',
          'iiissgguuooccaaiiuueeaaaaeeeeiiiiooooouuuunn'
        )),
        '[^a-z0-9_]', '', 'g'
      ),
      60
    ),
    ''
  );
$$;

comment on function public.tz_tag_slug(text) is
  'Hashtag normalize: Türkçe karakterler ASCII’ye katlanır, tek kanonik slug üretilir.';

-- Metindeki hashtag adayları: '#' sonrası harf/rakam/_ (Türkçe + Latin-1 dahil).
-- Kelime ortasındaki '#' sayılmaz (öncesinde sınır gerekir).
create or replace function public.tz_extract_hashtags(p_text text)
returns table (slug text, display text)
language sql
immutable
set search_path = public
as $$
  select distinct
    public.tz_tag_slug(m[2]) as slug,
    m[2] as display
  from regexp_matches(
    coalesce(p_text, ''),
    '(^|[^A-Za-z0-9_À-ÖØ-öø-ÿĞğİıŞş])#([A-Za-z0-9_À-ÖØ-öø-ÿĞğİıŞş]{1,60})',
    'g'
  ) as m
  where public.tz_tag_slug(m[2]) is not null;
$$;

-- Metindeki @kullanıcı adayları (username formatı: a-z0-9_. 3-24).
create or replace function public.tz_extract_mentions(p_text text)
returns setof text
language sql
immutable
set search_path = public
as $$
  select distinct lower(m[2])
  from regexp_matches(
    coalesce(p_text, ''),
    '(^|[^A-Za-z0-9_.])@([A-Za-z0-9_.]{3,24})',
    'g'
  ) as m;
$$;

-- ---------------------------------------------------------------------------
-- Merkezi senkron: içerik metni → hashtag bağları + mention kayıtları
-- ---------------------------------------------------------------------------
create or replace function public.tags_sync_content(
  p_content_type text,
  p_content_id   uuid,
  p_text         text,
  p_author       uuid,
  p_route        text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tag        record;
  v_tag_id     uuid;
  v_tag_banned boolean;
  v_username   text;
  v_target     uuid;
  v_pref       text;
  v_mention_id uuid;
  v_actor      text;
  v_notify_row record;
begin
  -- Hashtag bağlarını tazele (içerik silinmedikçe eski bağlar yeniden kurulur).
  delete from public.content_tags
  where content_type = p_content_type and content_id = p_content_id;

  -- Aktif mention'ları tazele; 'removed' (itiraz edilmiş) kayıtlar korunur —
  -- yazar metni düzenleyip aynı kişiyi yeniden etiketlese bile itiraz geçerli kalır.
  delete from public.mentions
  where content_type = p_content_type
    and content_id = p_content_id
    and status = 'active';

  if p_text is null then
    return;
  end if;

  select pr.username into v_actor from public.profiles pr where pr.id = p_author;

  -- Hashtag'ler: içerik başına en fazla 15 etiket (spam sınırı).
  for v_tag in
    select * from public.tz_extract_hashtags(p_text) limit 15
  loop
    insert into public.tags (slug, display, last_used_at)
    values (v_tag.slug, left(v_tag.display, 60), now())
    on conflict (slug) do update set last_used_at = now()
    returning id, is_banned into v_tag_id, v_tag_banned;

    if v_tag_banned then
      continue;
    end if;

    insert into public.content_tags (tag_id, content_type, content_id)
    values (v_tag_id, p_content_type, p_content_id)
    on conflict do nothing;
  end loop;

  -- Mention'lar: içerik başına en fazla 10 kişi.
  for v_username in
    select * from public.tz_extract_mentions(p_text) limit 10
  loop
    select pr.id into v_target
    from public.profiles pr
    where pr.username = v_username
      and pr.account_status = 'active'
      and pr.id <> p_author;

    if v_target is null then
      continue;
    end if;

    -- Engelleme iki yönde de mention'ı keser.
    if public.is_blocked(p_author, v_target) then
      continue;
    end if;

    select s.allow_mentions into v_pref
    from public.profile_settings s
    where s.user_id = v_target;

    if coalesce(v_pref, 'everyone') = 'nobody' then
      continue;
    end if;

    -- 'following': hedef, yazarı takip etmiyorsa etiket kurulmaz.
    if v_pref = 'following' and not exists (
      select 1 from public.user_follows f
      where f.follower_id = v_target and f.following_id = p_author
    ) then
      continue;
    end if;

    insert into public.mentions (content_type, content_id, author_id, mentioned_id)
    values (p_content_type, p_content_id, p_author, v_target)
    on conflict (content_type, content_id, mentioned_id) do nothing
    returning id into v_mention_id;

    if v_mention_id is not null then
      perform public.tz_notify(
        v_target,
        p_author,
        'mention',
        coalesce(v_actor, 'Bir kullanıcı') || ' seni etiketledi',
        left(p_text, 120),
        p_content_type,
        p_content_id::text,
        p_route
      );
    end if;
  end loop;

  -- Etiket takipçilerine bildirim: yalnızca notify açık takipçiler, 6 saatte
  -- en fazla bir kez, içerik başına en çok 25 kişi (fan-out sınırı).
  if p_content_type = 'post' and p_route is not null then
    for v_notify_row in
      select tf.user_id, t.slug, t.display
      from public.content_tags ct
        join public.tags t on t.id = ct.tag_id
        join public.tag_follows tf on tf.tag_id = ct.tag_id
      where ct.content_type = 'post'
        and ct.content_id = p_content_id
        and tf.notify
        and not tf.muted
        and tf.user_id <> p_author
        and (tf.last_notified_at is null or tf.last_notified_at < now() - interval '6 hours')
        and not t.is_banned
        and not t.is_hidden
      limit 25
    loop
      perform public.tz_notify(
        v_notify_row.user_id,
        p_author,
        'tag',
        '#' || v_notify_row.display || ' etiketinde yeni gönderi',
        coalesce(v_actor, 'Bir kullanıcı') || ' yeni bir gönderi paylaştı',
        'tag',
        v_notify_row.slug,
        '/tag/' || v_notify_row.slug
      );
      update public.tag_follows tf
         set last_notified_at = now()
       from public.tags t
       where tf.user_id = v_notify_row.user_id
         and tf.tag_id = t.id
         and t.slug = v_notify_row.slug;
    end loop;
  end if;
end;
$$;

revoke all on function public.tags_sync_content(text, uuid, text, uuid, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- usage_count / follower_count senkronu
-- ---------------------------------------------------------------------------
create or replace function public.tags_sync_counters()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.tags
       set usage_count = usage_count + 1, last_used_at = now()
     where id = new.tag_id;
    return new;
  end if;
  update public.tags
     set usage_count = greatest(usage_count - 1, 0)
   where id = old.tag_id;
  return old;
end;
$$;

drop trigger if exists content_tags_sync_counters on public.content_tags;
create trigger content_tags_sync_counters
  after insert or delete on public.content_tags
  for each row execute function public.tags_sync_counters();

create or replace function public.tag_follows_sync_counter()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.tags set follower_count = follower_count + 1 where id = new.tag_id;
    return new;
  end if;
  update public.tags
     set follower_count = greatest(follower_count - 1, 0)
   where id = old.tag_id;
  return old;
end;
$$;

drop trigger if exists tag_follows_sync_counter on public.tag_follows;
create trigger tag_follows_sync_counter
  after insert or delete on public.tag_follows
  for each row execute function public.tag_follows_sync_counter();

revoke all on function public.tags_sync_counters() from public, anon, authenticated;
revoke all on function public.tag_follows_sync_counter() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- İçerik trigger'ları: metin değişince senkron, silinince temizlik
-- ---------------------------------------------------------------------------
create or replace function public.tags_on_post()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    delete from public.content_tags where content_type = 'post' and content_id = old.id;
    delete from public.mentions where content_type = 'post' and content_id = old.id;
    delete from public.content_categories where content_type = 'post' and content_id = old.id;
    delete from public.content_locations where content_type = 'post' and content_id = old.id;
    return old;
  end if;
  perform public.tags_sync_content(
    'post', new.id, new.body, new.author_id, '/post/' || new.id::text
  );
  return new;
end;
$$;

drop trigger if exists tags_on_post on public.posts;
create trigger tags_on_post
  after insert or update of body or delete on public.posts
  for each row execute function public.tags_on_post();

create or replace function public.tags_on_reel()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    delete from public.content_tags where content_type = 'reel' and content_id = old.id;
    delete from public.mentions where content_type = 'reel' and content_id = old.id;
    delete from public.content_categories where content_type = 'reel' and content_id = old.id;
    delete from public.content_locations where content_type = 'reel' and content_id = old.id;
    return old;
  end if;
  perform public.tags_sync_content(
    'reel', new.id, new.caption, new.author_id, '/reel/' || new.id::text
  );
  return new;
end;
$$;

drop trigger if exists tags_on_reel on public.reels;
create trigger tags_on_reel
  after insert or update of caption or delete on public.reels
  for each row execute function public.tags_on_reel();

create or replace function public.tags_on_story()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    delete from public.content_tags where content_type = 'story' and content_id = old.id;
    delete from public.mentions where content_type = 'story' and content_id = old.id;
    delete from public.content_categories where content_type = 'story' and content_id = old.id;
    delete from public.content_locations where content_type = 'story' and content_id = old.id;
    return old;
  end if;
  perform public.tags_sync_content(
    'story', new.id, new.caption, new.author_id, null
  );
  return new;
end;
$$;

drop trigger if exists tags_on_story on public.stories;
create trigger tags_on_story
  after insert or update of caption or delete on public.stories
  for each row execute function public.tags_on_story();

create or replace function public.tags_on_post_comment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    delete from public.content_tags where content_type = 'post_comment' and content_id = old.id;
    delete from public.mentions where content_type = 'post_comment' and content_id = old.id;
    return old;
  end if;
  perform public.tags_sync_content(
    'post_comment', new.id, new.body, new.author_id,
    '/post/' || new.post_id::text || '?comment=' || new.id::text
  );
  return new;
end;
$$;

drop trigger if exists tags_on_post_comment on public.post_comments;
create trigger tags_on_post_comment
  after insert or update of body or delete on public.post_comments
  for each row execute function public.tags_on_post_comment();

create or replace function public.tags_on_reel_comment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    delete from public.content_tags where content_type = 'reel_comment' and content_id = old.id;
    delete from public.mentions where content_type = 'reel_comment' and content_id = old.id;
    return old;
  end if;
  perform public.tags_sync_content(
    'reel_comment', new.id, new.body, new.author_id,
    '/reel/' || new.reel_id::text
  );
  return new;
end;
$$;

drop trigger if exists tags_on_reel_comment on public.reel_comments;
create trigger tags_on_reel_comment
  after insert or update of body or delete on public.reel_comments
  for each row execute function public.tags_on_reel_comment();

revoke all on function public.tags_on_post() from public, anon, authenticated;
revoke all on function public.tags_on_reel() from public, anon, authenticated;
revoke all on function public.tags_on_story() from public, anon, authenticated;
revoke all on function public.tags_on_post_comment() from public, anon, authenticated;
revoke all on function public.tags_on_reel_comment() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 'tag' bildirim türü beyaz listeye eklenir
-- ---------------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'follow', 'like', 'comment', 'message', 'group_invite', 'order',
  'market_message', 'support', 'security', 'system', 'mention', 'tag',
  'ride', 'news', 'live_news', 'live_news_verified', 'live_news_moderation',
  'pharmacy', 'earthquake', 'sports',
  'accommodation_reservation', 'accommodation_message', 'accommodation_review',
  'accommodation_property', 'accommodation_staff', 'accommodation_complaint',
  'admin_new_user', 'admin_daily_signups',
  'new_member', 'new_member_digest',
  'live_invite', 'live_request', 'live_accept',
  -- Eski ses odası bildirim satırları tabloda duruyor; kaldırılan özellik
  -- geri gelmese de mevcut verileri bozmamak için listede tutulur.
  'room_invite', 'room_request', 'room_accept', 'room_cohost',
  'room_started', 'room_speaker', 'room_join'
));

create or replace function public.notification_kind_is_valid(p_kind text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(p_kind = any (array[
    'follow', 'like', 'comment', 'message', 'group_invite', 'order',
    'market_message', 'support', 'security', 'system', 'mention', 'tag',
    'ride', 'news', 'live_news', 'live_news_verified', 'live_news_moderation',
    'pharmacy', 'earthquake', 'sports',
    'accommodation_reservation', 'accommodation_message', 'accommodation_review',
    'accommodation_property', 'accommodation_staff', 'accommodation_complaint',
    'admin_new_user', 'admin_daily_signups',
    'new_member', 'new_member_digest',
    'live_invite', 'live_request', 'live_accept'
  ]::text[]), false);
$$;

revoke all on function public.notification_kind_is_valid(text) from public, anon, authenticated;

-- Şikâyet hedefleri: etiketler de raporlanabilsin.
alter table public.content_reports drop constraint if exists content_reports_target_check;
alter table public.content_reports add constraint content_reports_target_check check (
  target_type in (
    'place', 'place_media', 'place_review', 'real_estate_listing', 'real_estate_media',
    'tag'
  )
);

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.tags enable row level security;
alter table public.content_tags enable row level security;
alter table public.mentions enable row level security;
alter table public.tag_categories enable row level security;
alter table public.content_categories enable row level security;
alter table public.content_locations enable row level security;
alter table public.location_follows enable row level security;
alter table public.tag_follows enable row level security;
alter table public.media_tag_points enable row level security;

-- İçerik görünürlüğü: polimorfik bağların okunması içeriğin görülebilir
-- olmasına bağlı. Yazma yalnızca security-definer RPC/trigger yoluyla.
create or replace function public.tags_content_visible(p_content_type text, p_content_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case p_content_type
    when 'post' then public.can_view_post(p_content_id)
    when 'post_comment' then exists (
      select 1 from public.post_comments c
      where c.id = p_content_id and public.can_view_post(c.post_id)
    )
    when 'reel' then public.can_view_reel(p_content_id)
    when 'reel_comment' then exists (
      select 1 from public.reel_comments c
      where c.id = p_content_id and public.can_view_reel(c.reel_id)
    )
    when 'story' then exists (
      select 1 from public.stories s
      where s.id = p_content_id
        and s.moderation_status = 'visible'
        and s.expires_at > now()
        and public.can_view_profile_content(s.author_id)
    )
    else false
  end;
$$;

revoke all on function public.tags_content_visible(text, uuid) from public, anon;
grant execute on function public.tags_content_visible(text, uuid) to authenticated, service_role;

drop policy if exists tags_select on public.tags;
create policy tags_select on public.tags
  for select to authenticated
  using (not is_banned or public.is_admin());

drop policy if exists content_tags_select on public.content_tags;
create policy content_tags_select on public.content_tags
  for select to authenticated
  using (public.tags_content_visible(content_type, content_id));

drop policy if exists mentions_select on public.mentions;
create policy mentions_select on public.mentions
  for select to authenticated
  using (
    mentioned_id = auth.uid()
    or author_id = auth.uid()
    or (
      status = 'active'
      and public.tags_content_visible(content_type, content_id)
    )
  );

drop policy if exists tag_categories_select on public.tag_categories;
create policy tag_categories_select on public.tag_categories
  for select to authenticated
  using (is_active or public.is_admin());

drop policy if exists content_categories_select on public.content_categories;
create policy content_categories_select on public.content_categories
  for select to authenticated
  using (public.tags_content_visible(content_type, content_id));

drop policy if exists content_locations_select on public.content_locations;
create policy content_locations_select on public.content_locations
  for select to authenticated
  using (public.tags_content_visible(content_type, content_id));

drop policy if exists location_follows_own on public.location_follows;
create policy location_follows_own on public.location_follows
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists tag_follows_own on public.tag_follows;
create policy tag_follows_own on public.tag_follows
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists media_tag_points_select on public.media_tag_points;
create policy media_tag_points_select on public.media_tag_points
  for select to authenticated
  using (
    exists (
      select 1 from public.post_media m
      where m.id = media_id and public.can_view_post(m.post_id)
    )
  );

-- ---------------------------------------------------------------------------
-- Grants: salt-okuma; yazma RPC üzerinden
-- ---------------------------------------------------------------------------
revoke all on public.tags from anon, authenticated;
grant select on public.tags to authenticated;

revoke all on public.content_tags from anon, authenticated;
grant select on public.content_tags to authenticated;

revoke all on public.mentions from anon, authenticated;
grant select on public.mentions to authenticated;

revoke all on public.tag_categories from anon, authenticated;
grant select on public.tag_categories to authenticated;

revoke all on public.content_categories from anon, authenticated;
grant select on public.content_categories to authenticated;

revoke all on public.content_locations from anon, authenticated;
grant select on public.content_locations to authenticated;

revoke all on public.location_follows from anon, authenticated;
grant select on public.location_follows to authenticated;

revoke all on public.tag_follows from anon, authenticated;
grant select on public.tag_follows to authenticated;

revoke all on public.media_tag_points from anon, authenticated;
grant select on public.media_tag_points to authenticated;

notify pgrst, 'reload schema';
