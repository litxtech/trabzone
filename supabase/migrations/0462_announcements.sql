-- =====================================================================
-- 0462 — Duyurular (announcements) modülü
--
-- Bildirimler sayfasındaki "Duyurular" sekmesini besleyen, yönetimin
-- zengin içerikli (blok tabanlı) duyuru hazırlayıp tek kullanıcıya veya
-- hedef kitlelere yayınlamasını sağlayan sistem.
--
--   announcements            → duyurunun kendisi (başlık, alt başlık,
--                              blok içerik, kapak, hedef kitle, durum)
--   announcement_recipients  → kullanıcı başına teslimat + etkileşim
--                              durumu (görüntüleme/okuma/tamamlama)
--   announcement_events      → tıklama, paylaşım, geri bildirim olayları
--   announcement_revisions   → yayınlanmış duyurudaki değişikliklerin
--                              önceki hâlinin anlık görüntüsü
--
-- Push tarafı mevcut hatta bağlanır: yayın anında `notifications`
-- satırları (kind='announcement') yazılır; `notifications_push_enqueue`
-- tetikleyicisi cihaz başına `push_deliveries` üretir ve push-dispatch
-- worker'ı Expo'ya gönderir. Uygulama içi duyuru kaydı (recipients)
-- push'tan bağımsızdır — push_enabled=false olsa bile duyuru listede
-- görünür.
--
-- Yetki: tüm tablolar RLS'li ve istemciye kapalı; erişim yalnızca
-- SECURITY DEFINER RPC'ler üzerinden (`announce.view` / `announce.manage`).
-- =====================================================================
begin;

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. İzinler, rol atamaları ve özellik bayrağı
-- ---------------------------------------------------------------------------
insert into public.admin_permissions (code, description_tr) values
  ('announce.view',   'Duyuruları, hedef kitlelerini ve okuma analitiklerini görüntüleme'),
  ('announce.manage', 'Duyuru oluşturma, düzenleme, yayınlama ve arşivleme')
on conflict (code) do update set description_tr = excluded.description_tr;

insert into public.admin_role_permissions (role_key, permission_code)
select v.role_key, v.permission_code
from (values
  ('admin', 'announce.view'), ('admin', 'announce.manage'),
  ('moderator', 'announce.view')
) as v(role_key, permission_code)
where exists (select 1 from public.roles r where r.key = v.role_key)
on conflict do nothing;

insert into public.feature_flags (key, label_tr, description_tr, category, enabled, is_public, critical) values
  ('module.announcements', 'Duyurular', 'Bildirimler ekranındaki Duyurular sekmesini ve duyuru detay ekranlarını açar/kapatır.', 'modules', true, true, false)
on conflict (key) do update
  set label_tr = excluded.label_tr,
      description_tr = excluded.description_tr,
      category = excluded.category,
      is_public = excluded.is_public;

-- ---------------------------------------------------------------------------
-- 2. notifications: kind genişletme
--    ('caps_saved' 0454'te eklenmişti ama kind_check listesine girmemişti;
--     bu liste yeniden yazılırken eksik kalmaması için birlikte eklenir.
--     `announcement_id` kolonu bölüm 3'te, announcements tablosu
--     oluşturulduktan sonra eklenir.)
-- ---------------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind = any (array[
    'follow','like','comment','message','group_invite','order','market_message',
    'support','security','system','mention','tag','ride','news','live_news',
    'live_news_verified','live_news_moderation','pharmacy','earthquake','sports',
    'accommodation_reservation','accommodation_message','accommodation_review',
    'accommodation_property','accommodation_staff','accommodation_complaint',
    'admin_new_user','admin_daily_signups','new_member','new_member_digest',
    'live_invite','live_request','live_accept','community','community_post',
    'room_invite','room_request','room_accept','room_cohost','room_started',
    'room_speaker','room_join','konsey_join','konsey_hot','help',
    'activity_join_request','activity_join_accept','activity_join_decline',
    'activity_join_cancel','caps_saved','announcement'
  ]));

-- Duyuru push'ları sistem bildirimi önceliğinde ve yüksek önemli kanalda
-- (`alerts`) dağıtılsın: duyurular kullanıcı için tek seferlik, önemli
-- iletişimlerdir; sosyal akış gürültüsüne gömülmemeli.
create or replace function public.push_enqueue_from_notification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prefs        public.notification_preferences%rowtype;
  v_has_prefs    boolean;
  v_suppress     text;
  v_priority     smallint;
  v_hour         integer;
begin
  -- Deprem ve maç bildirimlerinin kendi teslimat hatları vardır.
  if new.kind is null or new.kind in ('earthquake', 'sports') then
    return new;
  end if;

  select * into v_prefs from public.notification_preferences where user_id = new.user_id;
  v_has_prefs := found;

  if v_has_prefs and not v_prefs.push_enabled then
    return new;
  end if;

  -- Aynı gönderi için kısa sürede tekrar beğeni üretilirse tek push yeter.
  if new.kind in ('like', 'follow') and new.entity_id is not null then
    if exists (
      select 1
        from public.push_deliveries d
        join public.notifications n on n.id = d.notification_id
       where d.user_id = new.user_id
         and n.kind = new.kind
         and n.entity_id = new.entity_id
         and d.created_at > now() - interval '45 seconds'
    ) then
      v_suppress := 'coalesced';
    end if;
  end if;

  if v_suppress is null and v_has_prefs and v_prefs.quiet_hours_enabled and new.kind <> 'security' then
    v_hour := extract(hour from now() at time zone 'Europe/Istanbul')::integer;
    if (v_prefs.quiet_start_hour < v_prefs.quiet_end_hour
          and v_hour >= v_prefs.quiet_start_hour and v_hour < v_prefs.quiet_end_hour)
       or (v_prefs.quiet_start_hour > v_prefs.quiet_end_hour
          and (v_hour >= v_prefs.quiet_start_hour or v_hour < v_prefs.quiet_end_hour)) then
      v_suppress := 'quiet_hours';
    end if;
  end if;

  v_priority := case
    when new.kind = 'security' then 1::smallint
    when new.kind in ('order', 'support', 'system', 'announcement') then 3::smallint
    when new.kind in ('message', 'market_message', 'mention', 'group_invite') then 4::smallint
    else 6::smallint
  end;

  insert into public.push_deliveries (notification_id, user_id, device_id, status, priority, suppressed_reason)
  select new.id, new.user_id, d.id,
         case when v_suppress is null then 'pending' else 'suppressed' end,
         v_priority, v_suppress
    from public.user_devices d
   where d.user_id = new.user_id
     and d.push_token is not null
     and d.invalidated_at is null
     and d.notifications_enabled
     and d.social_enabled
  on conflict (notification_id, device_id) do nothing;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Tablolar
-- ---------------------------------------------------------------------------
create table if not exists public.announcements (
  id            uuid primary key default gen_random_uuid(),
  title         text not null,
  subtitle      text,
  type          text not null default 'general'
                check (type in ('general','app_update','important','maintenance',
                                'event','campaign','feature','personal')),
  content       jsonb not null default '[]'::jsonb,
  excerpt       text,
  cover_image   text,
  cover_alt     text,
  audience      jsonb not null default '{"type":"all"}'::jsonb,
  status        text not null default 'draft'
                check (status in ('draft','scheduled','published','paused','archived')),
  pinned        boolean not null default false,
  publish_at    timestamptz,
  expires_at    timestamptz,
  push_enabled  boolean not null default true,
  push_title    text,
  push_body     text,
  version       integer not null default 1,
  target_count  integer not null default 0,
  last_error    text,
  created_by    uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  published_at  timestamptz,
  paused_at     timestamptz,
  constraint announcements_title_length check (char_length(title) between 1 and 160),
  constraint announcements_subtitle_length check (subtitle is null or char_length(subtitle) <= 300)
);

create index if not exists announcements_status_publish_idx
  on public.announcements (status, publish_at) where status in ('scheduled','published');
create index if not exists announcements_created_idx
  on public.announcements (created_at desc);

-- Bildirim satırının duyuruya bağlantısı (push tetikleyicisi bunu kullanmaz;
-- yalnızca analitik/keşif içindir).
alter table public.notifications
  add column if not exists announcement_id uuid references public.announcements (id) on delete set null;

create index if not exists notifications_announcement_idx
  on public.notifications (announcement_id) where announcement_id is not null;

-- Kullanıcı başına teslimat ve okuma durumu. Bir duyuru aynı kullanıcıya
-- bir kez materialize edilir; tekrar gönderim denemeleri bu kısıtla
-- engellenir.
create table if not exists public.announcement_recipients (
  announcement_id  uuid not null references public.announcements(id) on delete cascade,
  user_id          uuid not null references public.profiles(id) on delete cascade,
  delivered_at     timestamptz not null default now(),
  viewed_at        timestamptz,
  read_at          timestamptz,
  completed_at     timestamptz,
  last_viewed_at   timestamptz,
  hidden_at        timestamptz,
  favorited_at     timestamptz,
  marked_unread_at timestamptz,
  primary key (announcement_id, user_id)
);

create index if not exists announcement_recipients_user_idx
  on public.announcement_recipients (user_id, announcement_id);
create index if not exists announcement_recipients_state_idx
  on public.announcement_recipients (announcement_id, viewed_at)
  where viewed_at is null;

-- Etkileşim olayları: görüntüleme/okuma/tamamlama ilk-occurrence için
-- recipients sütunlarında tutulur; bu tablo ağırlıklı olarak tıklama,
-- paylaşım ve geri bildirim gibi tekrar edebilen olayları saklar.
create table if not exists public.announcement_events (
  id              bigint generated always as identity primary key,
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  event           text not null
                  check (event in ('viewed','read','completed','link_click','shared','feedback')),
  link_key        text,
  link_url        text,
  meta            jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now()
);

create index if not exists announcement_events_announcement_idx
  on public.announcement_events (announcement_id, event, created_at desc);
create index if not exists announcement_events_user_idx
  on public.announcement_events (user_id, created_at desc);
create index if not exists announcement_events_link_idx
  on public.announcement_events (announcement_id, link_url)
  where event = 'link_click';

-- viewed/read/completed tek seferlik olaylardır; yarış durumlarında bile
-- yinelenen satır üretilemez.
create unique index if not exists announcement_events_once_idx
  on public.announcement_events (announcement_id, user_id, event)
  where event in ('viewed', 'read', 'completed');

-- Yayınlanmış duyurunun her düzenlemesinde değişiklik öncesi hâlin anlık
-- görüntüsü. `version` düzenleme öncesi sürümü gösterir.
create table if not exists public.announcement_revisions (
  id              uuid primary key default gen_random_uuid(),
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  version         integer not null,
  snapshot        jsonb not null,
  change_note     text,
  created_by      uuid references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  unique (announcement_id, version)
);

alter table public.announcements enable row level security;
alter table public.announcement_recipients enable row level security;
alter table public.announcement_events enable row level security;
alter table public.announcement_revisions enable row level security;

revoke all on public.announcements from anon, authenticated;
revoke all on public.announcement_recipients from anon, authenticated;
revoke all on public.announcement_events from anon, authenticated;
revoke all on public.announcement_revisions from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. İçerik doğrulama ve özet yardımcıları
-- ---------------------------------------------------------------------------
-- Blok tabanlı içerik şeması:
--   paragraph {text}                      — `**kalın**`, `*italik*`, `[ad](url)`
--   heading   {text, level:2|3}
--   quote     {text}
--   list      {ordered:boolean, items:[{text}]}
--   image     {src, alt?, caption?, size?:small|medium|large}
--   divider   {}
--   button    {label, url, style?:primary|secondary|outline}
-- `src`/`url` alanları https?:// dış bağlantı, '/' ile başlayan uygulama
-- içi rota veya `<sahip>/r2/<dosya>` depo yolu olabilir; başka hiçbir
-- şema (javascript:, data: vb.) kabul edilmez.
create or replace function public.tz_announcement_link_ok(p_url text)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select p_url is not null
     and length(p_url) <= 1000
     and (
       p_url ~ '^https?://[^\s]+$'
       or p_url ~ '^mailto:[^\s]+$'
       or (p_url ~ '^/[A-Za-z0-9][A-Za-z0-9/_.~?=&%#:+-]*$' and p_url !~ '^//')
     );
$$;

create or replace function public.tz_announcement_content_error(p_content jsonb)
returns text
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_block jsonb;
  v_item  jsonb;
  v_type  text;
  v_count integer := 0;
  v_images integer := 0;
  v_url   text;
begin
  if p_content is null or jsonb_typeof(p_content) <> 'array' then
    return 'content_not_array';
  end if;
  if jsonb_array_length(p_content) < 1 or jsonb_array_length(p_content) > 100 then
    return 'content_block_count_invalid';
  end if;
  if octet_length(p_content::text) > 262144 then
    return 'content_too_large';
  end if;

  for v_block in select value from jsonb_array_elements(p_content) loop
    v_count := v_count + 1;
    if jsonb_typeof(v_block) <> 'object' then
      return 'block_invalid';
    end if;
    v_type := v_block->>'type';

    if v_type in ('paragraph', 'heading', 'quote') then
      if jsonb_typeof(v_block->'text') <> 'string'
         or length(v_block->>'text') < 1
         or length(v_block->>'text') > (case when v_type = 'heading' then 300 else 20000 end) then
        return 'block_text_invalid';
      end if;
      if v_type = 'heading' and coalesce(v_block->>'level', '2') not in ('2', '3') then
        return 'block_level_invalid';
      end if;
      -- Satır içi `[etiket](url)` bağlantıları aynı güvenlik kurallarından
      -- geçmeli; şema dışı hedefler burada reddedilir.
      for v_url in
        select (m.match)[2]
        from regexp_matches(v_block->>'text', '\[[^\]]{1,120}\]\(([^)\s]{1,1000})\)', 'g') as m(match)
      loop
        if not public.tz_announcement_link_ok(v_url) then
          return 'block_link_invalid';
        end if;
      end loop;

    elsif v_type = 'list' then
      if jsonb_typeof(v_block->'items') <> 'array'
         or jsonb_array_length(v_block->'items') < 1
         or jsonb_array_length(v_block->'items') > 50 then
        return 'list_items_invalid';
      end if;
      for v_item in select value from jsonb_array_elements(v_block->'items') loop
        if jsonb_typeof(v_item) <> 'object'
           or jsonb_typeof(v_item->'text') <> 'string'
           or length(v_item->>'text') < 1
           or length(v_item->>'text') > 2000 then
          return 'list_item_invalid';
        end if;
        for v_url in
          select (m.match)[2]
          from regexp_matches(v_item->>'text', '\[[^\]]{1,120}\]\(([^)\s]{1,1000})\)', 'g') as m(match)
        loop
          if not public.tz_announcement_link_ok(v_url) then
            return 'list_link_invalid';
          end if;
        end loop;
      end loop;

    elsif v_type = 'image' then
      v_images := v_images + 1;
      if v_images > 20 then
        return 'too_many_images';
      end if;
      v_url := v_block->>'src';
      if v_url is null or length(v_url) > 1200 then
        return 'image_src_invalid';
      end if;
      if not (
        v_url ~ '^https?://[^\s]+$'
        or v_url ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}/r2/[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$'
      ) then
        return 'image_src_invalid';
      end if;
      if length(coalesce(v_block->>'alt', '')) > 300
         or length(coalesce(v_block->>'caption', '')) > 500 then
        return 'image_meta_invalid';
      end if;
      if coalesce(v_block->>'size', 'medium') not in ('small', 'medium', 'large') then
        return 'image_size_invalid';
      end if;

    elsif v_type = 'button' then
      if jsonb_typeof(v_block->'label') <> 'string'
         or length(v_block->>'label') < 1
         or length(v_block->>'label') > 120 then
        return 'button_label_invalid';
      end if;
      if not public.tz_announcement_link_ok(v_block->>'url') then
        return 'button_url_invalid';
      end if;
      if coalesce(v_block->>'style', 'primary') not in ('primary', 'secondary', 'outline') then
        return 'button_style_invalid';
      end if;

    elsif v_type = 'divider' then
      null; -- alan yok

    else
      return 'block_type_invalid';
    end if;
  end loop;

  return null;
end;
$$;

revoke all on function public.tz_announcement_link_ok(text) from public, anon, authenticated;
revoke all on function public.tz_announcement_content_error(jsonb) from public, anon, authenticated;

-- Kartlarda ve bildirimlerde görünen kısa metin: içerikteki ilk metin
-- bloklarından en fazla `p_max` karakter.
create or replace function public.tz_announcement_excerpt(p_content jsonb, p_max integer default 220)
returns text
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_block jsonb;
  v_item  jsonb;
  v_piece text;
  v_out   text := '';
begin
  if p_content is null or jsonb_typeof(p_content) <> 'array' then
    return null;
  end if;

  for v_block in select value from jsonb_array_elements(p_content) loop
    v_piece := null;
    case v_block->>'type'
      when 'paragraph' then v_piece := v_block->>'text';
      when 'heading'   then v_piece := v_block->>'text';
      when 'quote'     then v_piece := v_block->>'text';
      when 'list' then
        select string_agg(coalesce(i->>'text', ''), ' ' order by ord)
          into v_piece
          from jsonb_array_elements(coalesce(v_block->'items', '[]'::jsonb))
               with ordinality as t(i, ord);
      when 'button' then v_piece := v_block->>'label';
      else v_piece := null;
    end case;

    if v_piece is not null and length(trim(v_piece)) > 0 then
      v_piece := trim(regexp_replace(v_piece, '\s+', ' ', 'g'));
      v_out := case when v_out = '' then v_piece else v_out || ' ' || v_piece end;
      if length(v_out) >= p_max then
        return left(v_out, p_max);
      end if;
    end if;
  end loop;

  return nullif(v_out, '');
end;
$$;

revoke all on function public.tz_announcement_excerpt(jsonb, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Hedef kitle çözümleme
--    Mevcut kampanya türleri `tz_campaign_audience`'e devredilir; duyuruya
--    özel türler burada tanımlıdır:
--      users       → value: virgüllü UUID listesi veya JSON dizi metni
--      district    → profiles.district (ilçe)
--      app_version → user_devices.app_version tam eşleşme
-- ---------------------------------------------------------------------------
create or replace function public.tz_announcement_audience(p_audience jsonb)
returns setof uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_type  text := lower(coalesce(p_audience->>'type', 'all'));
  v_value text := nullif(btrim(coalesce(p_audience->>'value', '')), '');
begin
  if p_audience is null or jsonb_typeof(p_audience) <> 'object' then
    raise exception 'invalid_audience' using errcode = '22023';
  end if;

  if v_type = 'users' then
    if v_value is null then
      raise exception 'audience_value_required' using errcode = '22023';
    end if;
    return query
      select p.id
      from public.profiles p
      where p.account_status = 'active'
        and p.id::text in (
          select distinct lower((m.match)[1])
          from regexp_matches(
            v_value,
            '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}',
            'g'
          ) as m(match)
        )
      limit 50000;

  elsif v_type = 'district' then
    if v_value is null then
      raise exception 'audience_value_required' using errcode = '22023';
    end if;
    return query
      select p.id from public.profiles p
      where p.account_status = 'active'
        and p.district ilike v_value
      limit 50000;

  elsif v_type = 'app_version' then
    if v_value is null then
      raise exception 'audience_value_required' using errcode = '22023';
    end if;
    return query
      select distinct d.user_id
      from public.user_devices d
      join public.profiles p on p.id = d.user_id
      where d.app_version = v_value
        and p.account_status = 'active'
      limit 50000;

  else
    return query select * from public.tz_campaign_audience(p_audience);
  end if;
end;
$$;

revoke all on function public.tz_announcement_audience(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Yayın çekirdeği: hedef kitleyi recipients'a yazar, push bildirimlerini
--    kuyruğa sokar. İdempotenttir — aynı duyuru ikinci kez çağrılırsa yeni
--    alıcı ve bildirim üretmez.
-- ---------------------------------------------------------------------------
create or replace function public.tz_announcement_publish_core(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_a       public.announcements%rowtype;
  v_recipients integer := 0;
  v_notices    integer := 0;
  v_push_title text;
  v_push_body  text;
begin
  select * into v_a from public.announcements where id = p_id for update;
  if not found then
    raise exception 'announcement_not_found' using errcode = 'P0002';
  end if;
  if v_a.status not in ('draft', 'scheduled') then
    raise exception 'announcement_not_publishable' using errcode = '22023';
  end if;

  -- Hedef kitle tek seferde materialize edilir; unique kısıt sayesinde
  -- kısmi kalan bir yayın güvenle tekrarlanabilir.
  insert into public.announcement_recipients (announcement_id, user_id)
  select p_id, u
  from public.tz_announcement_audience(v_a.audience) u
  on conflict (announcement_id, user_id) do nothing;

  update public.announcements
     set target_count = (select count(*) from public.announcement_recipients where announcement_id = p_id),
         status = 'published',
         published_at = coalesce(published_at, now()),
         publish_at = null,
         last_error = null,
         updated_at = now()
   where id = p_id;

  select count(*) into v_recipients
    from public.announcement_recipients where announcement_id = p_id;

  -- Push isteğe bağlıdır; uygulama içi kayıt (recipients) her durumda
  -- oluşmuştur. Bildirim satırları tetikleyici üzerinden cihaz başına
  -- push_deliveries üretir; tercihler ve sessiz saatler orada uygulanır.
  if v_a.push_enabled then
    v_push_title := left(coalesce(nullif(btrim(v_a.push_title), ''), v_a.title), 160);
    v_push_body  := left(coalesce(
      nullif(btrim(v_a.push_body), ''),
      nullif(btrim(v_a.subtitle), ''),
      v_a.excerpt,
      ''), 400);

    insert into public.notifications
      (user_id, actor_id, kind, title, body, entity_type, entity_id, route, announcement_id)
    select r.user_id, null, 'announcement', v_push_title, v_push_body,
           'announcement', p_id::text, '/announcement/' || p_id::text, p_id
      from public.announcement_recipients r
     where r.announcement_id = p_id
       and not exists (
         select 1 from public.notifications n
          where n.user_id = r.user_id
            and n.entity_type = 'announcement'
            and n.entity_id = p_id::text
       )
    on conflict do nothing;

    get diagnostics v_notices = row_count;
  end if;

  return jsonb_build_object(
    'id', p_id,
    'status', 'published',
    'recipients', v_recipients,
    'notifications', v_notices
  );
end;
$$;

revoke all on function public.tz_announcement_publish_core(uuid) from public, anon, authenticated;

-- Zamanı gelen planlı duyuruları yayınlar (pg_cron giriş noktası).
create or replace function public.announcement_publish_due()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id    uuid;
  v_count integer := 0;
begin
  for v_id in
    select id from public.announcements
    where status = 'scheduled' and publish_at is not null and publish_at <= now()
    order by publish_at
    limit 10
  loop
    begin
      perform public.tz_announcement_publish_core(v_id);
      v_count := v_count + 1;
    exception when others then
      update public.announcements
         set status = 'draft',
             last_error = left(sqlerrm, 400),
             updated_at = now()
       where id = v_id;
    end;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.announcement_publish_due() from public, anon, authenticated;
grant execute on function public.announcement_publish_due() to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.schedule(
        'announcements-publish-tick',
        '* * * * *',
        $cron$select public.announcement_publish_due();$cron$
      );
    exception when others then
      raise notice 'cron schedule skipped: %', sqlerrm;
    end;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Yönetici RPC'leri
-- ---------------------------------------------------------------------------
create or replace function public.admin_announcements_list(
  p_status text default null,
  p_type   text default null,
  p_search text default null,
  p_limit  integer default 25,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_admin  uuid := public.tz_admin_require('announce.view', false);
  v_limit  integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_total  bigint;
  v_items  jsonb;
begin
  select count(*) into v_total
  from public.announcements a
  where (p_status is null or a.status = p_status)
    and (p_type is null or a.type = p_type)
    and (p_search is null
         or a.title ilike '%' || p_search || '%'
         or a.subtitle ilike '%' || p_search || '%');

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id,
    'title', x.title,
    'subtitle', x.subtitle,
    'type', x.type,
    'excerpt', x.excerpt,
    'cover_image', x.cover_image,
    'audience', x.audience,
    'status', x.status,
    'pinned', x.pinned,
    'publish_at', x.publish_at,
    'expires_at', x.expires_at,
    'push_enabled', x.push_enabled,
    'version', x.version,
    'target_count', x.target_count,
    'viewed_count', x.viewed_count,
    'read_count', x.read_count,
    'created_by_name', x.created_by_name,
    'created_at', x.created_at,
    'updated_at', x.updated_at,
    'published_at', x.published_at
  ) order by x.created_at desc), '[]'::jsonb)
  into v_items
  from (
    select a.*,
           p.display_name as created_by_name,
           (select count(*) from public.announcement_recipients r
             where r.announcement_id = a.id and r.viewed_at is not null) as viewed_count,
           (select count(*) from public.announcement_recipients r
             where r.announcement_id = a.id and r.read_at is not null) as read_count
    from public.announcements a
    left join public.profiles p on p.id = a.created_by
    where (p_status is null or a.status = p_status)
      and (p_type is null or a.type = p_type)
      and (p_search is null
           or a.title ilike '%' || p_search || '%'
           or a.subtitle ilike '%' || p_search || '%')
    order by a.created_at desc
    limit v_limit offset v_offset
  ) x;

  return jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset,
    'stats', jsonb_build_object(
      'draft',     (select count(*) from public.announcements where status = 'draft'),
      'scheduled', (select count(*) from public.announcements where status = 'scheduled'),
      'published', (select count(*) from public.announcements where status = 'published'),
      'paused',    (select count(*) from public.announcements where status = 'paused'),
      'published_30d', (select count(*) from public.announcements
                          where status in ('published','paused','archived')
                            and published_at >= now() - interval '30 days')
    )
  );
end;
$$;

create or replace function public.admin_announcement_get(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_admin uuid := public.tz_admin_require('announce.view', false);
  v_a     public.announcements%rowtype;
  v_stats jsonb;
  v_push  jsonb;
  v_revisions jsonb;
begin
  select * into v_a from public.announcements where id = p_id;
  if not found then
    raise exception 'announcement_not_found' using errcode = 'P0002';
  end if;

  select jsonb_build_object(
    'recipients',   count(*),
    'viewed',       count(*) filter (where r.viewed_at is not null),
    'read',         count(*) filter (where r.read_at is not null),
    'completed',    count(*) filter (where r.completed_at is not null),
    'clicked_users', (select count(distinct e.user_id) from public.announcement_events e
                       where e.announcement_id = p_id and e.event = 'link_click'),
    'click_events', (select count(*) from public.announcement_events e
                      where e.announcement_id = p_id and e.event = 'link_click'),
    'unread',       count(*) filter (where r.viewed_at is null),
    'favorites',    count(*) filter (where r.favorited_at is not null),
    'hidden',       count(*) filter (where r.hidden_at is not null)
  ) into v_stats
  from public.announcement_recipients r
  where r.announcement_id = p_id;

  select jsonb_build_object(
    'notifications', count(n.id),
    'pending',  count(*) filter (where d.status in ('pending','sending')),
    'sent',     count(*) filter (where d.status = 'sent'),
    'delivered',count(*) filter (where d.status = 'delivered'),
    'failed',   count(*) filter (where d.status in ('failed','invalid_token','expired')),
    'suppressed', count(*) filter (where d.status = 'suppressed')
  ) into v_push
  from public.notifications n
  left join public.push_deliveries d on d.notification_id = n.id
  where n.announcement_id = p_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'version', v.version,
    'created_at', v.created_at,
    'created_by_name', p.display_name,
    'change_note', v.change_note
  ) order by v.version desc), '[]'::jsonb)
  into v_revisions
  from public.announcement_revisions v
  left join public.profiles p on p.id = v.created_by
  where v.announcement_id = p_id;

  return jsonb_build_object(
    'id', v_a.id,
    'title', v_a.title,
    'subtitle', v_a.subtitle,
    'type', v_a.type,
    'content', v_a.content,
    'excerpt', v_a.excerpt,
    'cover_image', v_a.cover_image,
    'cover_alt', v_a.cover_alt,
    'audience', v_a.audience,
    'status', v_a.status,
    'pinned', v_a.pinned,
    'publish_at', v_a.publish_at,
    'expires_at', v_a.expires_at,
    'push_enabled', v_a.push_enabled,
    'push_title', v_a.push_title,
    'push_body', v_a.push_body,
    'version', v_a.version,
    'target_count', v_a.target_count,
    'last_error', v_a.last_error,
    'created_by', v_a.created_by,
    'created_by_name', (select p.display_name from public.profiles p where p.id = v_a.created_by),
    'created_at', v_a.created_at,
    'updated_at', v_a.updated_at,
    'published_at', v_a.published_at,
    'paused_at', v_a.paused_at,
    'stats', v_stats,
    'push', v_push,
    'revisions', v_revisions
  );
end;
$$;

create or replace function public.admin_announcement_save(
  p_id            uuid,
  p_title         text,
  p_subtitle      text,
  p_type          text,
  p_content       jsonb,
  p_cover_image   text,
  p_cover_alt     text,
  p_audience      jsonb,
  p_publish_at    timestamptz,
  p_expires_at    timestamptz,
  p_pinned        boolean,
  p_push_enabled  boolean,
  p_push_title    text,
  p_push_body     text,
  p_reason        text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_admin    uuid := public.tz_admin_require('announce.manage', false);
  v_title   text := btrim(coalesce(p_title, ''));
  v_subtitle text := nullif(btrim(coalesce(p_subtitle, '')), '');
  v_type    text := lower(coalesce(nullif(btrim(p_type), ''), 'general'));
  v_cover   text := nullif(btrim(coalesce(p_cover_image, '')), '');
  v_cover_alt text := nullif(btrim(coalesce(p_cover_alt, '')), '');
  v_push_title text := nullif(btrim(coalesce(p_push_title, '')), '');
  v_push_body  text := nullif(btrim(coalesce(p_push_body, '')), '');
  v_reason  text := nullif(btrim(coalesce(p_reason, '')), '');
  v_existing public.announcements%rowtype;
  v_content_error text;
  v_target  integer := 0;
  v_snapshot jsonb;
begin
  if length(v_title) < 3 or length(v_title) > 160 then
    raise exception 'title_length_invalid' using errcode = '22023';
  end if;
  if v_subtitle is not null and length(v_subtitle) > 300 then
    raise exception 'subtitle_too_long' using errcode = '22023';
  end if;
  if v_type not in ('general','app_update','important','maintenance',
                    'event','campaign','feature','personal') then
    raise exception 'type_invalid' using errcode = '22023';
  end if;
  if p_audience is null or jsonb_typeof(p_audience) <> 'object' or not (p_audience ? 'type') then
    raise exception 'audience_required' using errcode = '22023';
  end if;
  if p_expires_at is not null and p_publish_at is not null and p_expires_at <= p_publish_at then
    raise exception 'end_before_start' using errcode = '22023';
  end if;
  if v_cover is not null and not (
       v_cover ~ '^https?://[^\s]+$'
       or v_cover ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}/r2/[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$') then
    raise exception 'image_url_invalid' using errcode = '22023';
  end if;
  if v_reason is not null and length(v_reason) < 3 then
    raise exception 'reason_too_short' using errcode = '22023';
  end if;

  v_content_error := public.tz_announcement_content_error(p_content);
  if v_content_error is not null then
    raise exception '%', v_content_error using errcode = '22023';
  end if;

  if p_id is not null then
    select * into v_existing from public.announcements where id = p_id for update;
    if not found then
      raise exception 'announcement_not_found' using errcode = 'P0002';
    end if;
    if v_existing.status = 'archived' then
      raise exception 'announcement_archived' using errcode = '22023';
    end if;
    -- Yayınlanmış duyurunun hedef kitlesi değiştirilmez; yeni kitle için
    -- yeni duyuru gerekir. Bu, gönderim kayıtlarının tutarlılığını korur.
    if v_existing.status in ('published', 'paused')
       and v_existing.audience is distinct from p_audience then
      raise exception 'audience_locked_after_publish' using errcode = '22023';
    end if;
  end if;

  select count(*) into v_target from public.tz_announcement_audience(p_audience);

  if p_id is null then
    insert into public.announcements
      (title, subtitle, type, content, excerpt, cover_image, cover_alt, audience,
       status, publish_at, expires_at, pinned, push_enabled, push_title, push_body,
       target_count, created_by)
    values
      (v_title, v_subtitle, v_type, p_content,
       public.tz_announcement_excerpt(p_content),
       v_cover, v_cover_alt, p_audience,
       'draft',
       null,
       p_expires_at, coalesce(p_pinned, false), coalesce(p_push_enabled, true),
       v_push_title, v_push_body, v_target, v_admin)
    returning id into p_id;
  else
    -- Yayınlanmış/ duraklatılmış duyuru düzenlenirse değişiklik öncesi hâl
    -- sürüm geçmişine yazılır.
    if v_existing.status in ('published', 'paused') then
      v_snapshot := jsonb_build_object(
        'title', v_existing.title, 'subtitle', v_existing.subtitle,
        'type', v_existing.type, 'content', v_existing.content,
        'cover_image', v_existing.cover_image, 'cover_alt', v_existing.cover_alt,
        'audience', v_existing.audience,
        'expires_at', v_existing.expires_at,
        'push_enabled', v_existing.push_enabled,
        'push_title', v_existing.push_title, 'push_body', v_existing.push_body
      );
      insert into public.announcement_revisions
        (announcement_id, version, snapshot, change_note, created_by)
      values (p_id, v_existing.version, v_snapshot, v_reason, v_admin)
      on conflict (announcement_id, version) do nothing;
    end if;

    update public.announcements
       set title = v_title,
           subtitle = v_subtitle,
           type = v_type,
           content = p_content,
           excerpt = public.tz_announcement_excerpt(p_content),
           cover_image = v_cover,
           cover_alt = v_cover_alt,
           audience = p_audience,
           publish_at = case
             when status = 'scheduled' and p_publish_at is not null then p_publish_at
             else publish_at end,
           expires_at = p_expires_at,
           pinned = coalesce(p_pinned, pinned),
           push_enabled = coalesce(p_push_enabled, push_enabled),
           push_title = v_push_title,
           push_body = v_push_body,
           target_count = case when status in ('draft','scheduled') then v_target else target_count end,
           version = case when status in ('published','paused') then version + 1 else version end,
           last_error = null,
           updated_at = now()
     where id = p_id;
  end if;

  perform public.tz_admin_audit(
    'announcement.save', 'Duyuru kaydedildi', 'announcement', p_id::text,
    jsonb_build_object('title', v_title, 'type', v_type, 'audience', p_audience,
                       'recipients', v_target)
      || case when v_reason is not null then jsonb_build_object('reason', v_reason) else '{}'::jsonb end,
    'success'
  );

  return public.admin_announcement_get(p_id);
end;
$$;

create or replace function public.admin_announcement_publish(
  p_id     uuid,
  p_at     timestamptz default null,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_admin uuid := public.tz_admin_require('announce.manage', true);
  v_a     public.announcements%rowtype;
  v_result jsonb;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if v_reason is not null and length(v_reason) < 3 then
    raise exception 'reason_too_short' using errcode = '22023';
  end if;

  select * into v_a from public.announcements where id = p_id for update;
  if not found then
    raise exception 'announcement_not_found' using errcode = 'P0002';
  end if;
  if v_a.status not in ('draft', 'scheduled') then
    raise exception 'announcement_state_invalid' using errcode = '22023';
  end if;

  if p_at is not null and p_at > now() + interval '1 minute' then
    update public.announcements
       set status = 'scheduled', publish_at = p_at, last_error = null, updated_at = now()
     where id = p_id;

    perform public.tz_admin_audit(
      'announcement.schedule', 'Duyuru yayın için planlandı', 'announcement', p_id::text,
      jsonb_build_object('publish_at', p_at)
        || case when v_reason is not null then jsonb_build_object('reason', v_reason) else '{}'::jsonb end,
      'success'
    );
  else
    v_result := public.tz_announcement_publish_core(p_id);

    perform public.tz_admin_audit(
      'announcement.publish', 'Duyuru yayınlandı', 'announcement', p_id::text,
      jsonb_build_object('recipients', v_result->'recipients',
                         'notifications', v_result->'notifications')
        || case when v_reason is not null then jsonb_build_object('reason', v_reason) else '{}'::jsonb end,
      'success'
    );
  end if;

  return public.admin_announcement_get(p_id);
end;
$$;

create or replace function public.admin_announcement_pause(p_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_admin uuid := public.tz_admin_require('announce.manage', false);
  v_a public.announcements%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into v_a from public.announcements where id = p_id for update;
  if not found then raise exception 'announcement_not_found' using errcode = 'P0002'; end if;
  if v_a.status <> 'published' then
    raise exception 'announcement_state_invalid' using errcode = '22023';
  end if;

  update public.announcements
     set status = 'paused', paused_at = now(), updated_at = now()
   where id = p_id;

  perform public.tz_admin_audit(
    'announcement.pause', 'Duyuru duraklatıldı', 'announcement', p_id::text,
    jsonb_build_object('title', v_a.title)
      || case when v_reason is not null then jsonb_build_object('reason', v_reason) else '{}'::jsonb end,
    'success'
  );

  return public.admin_announcement_get(p_id);
end;
$$;

create or replace function public.admin_announcement_resume(p_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_admin uuid := public.tz_admin_require('announce.manage', false);
  v_a public.announcements%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into v_a from public.announcements where id = p_id for update;
  if not found then raise exception 'announcement_not_found' using errcode = 'P0002'; end if;
  if v_a.status <> 'paused' then
    raise exception 'announcement_state_invalid' using errcode = '22023';
  end if;
  if v_a.expires_at is not null and v_a.expires_at <= now() then
    raise exception 'announcement_expired' using errcode = '22023';
  end if;

  update public.announcements
     set status = 'published', paused_at = null, updated_at = now()
   where id = p_id;

  perform public.tz_admin_audit(
    'announcement.resume', 'Duyuru yeniden yayınlandı', 'announcement', p_id::text,
    jsonb_build_object('title', v_a.title)
      || case when v_reason is not null then jsonb_build_object('reason', v_reason) else '{}'::jsonb end,
    'success'
  );

  return public.admin_announcement_get(p_id);
end;
$$;

create or replace function public.admin_announcement_archive(p_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_admin uuid := public.tz_admin_require('announce.manage', true);
  v_a public.announcements%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  select * into v_a from public.announcements where id = p_id for update;
  if not found then raise exception 'announcement_not_found' using errcode = 'P0002'; end if;
  if v_a.status = 'archived' then
    raise exception 'announcement_state_invalid' using errcode = '22023';
  end if;

  update public.announcements
     set status = 'archived', updated_at = now()
   where id = p_id;

  perform public.tz_admin_audit(
    'announcement.archive', 'Duyuru arşivlendi', 'announcement', p_id::text,
    jsonb_build_object('title', v_a.title, 'previous_status', v_a.status, 'reason', v_reason),
    'success'
  );

  return public.admin_announcement_get(p_id);
end;
$$;

create or replace function public.admin_announcement_pin(p_id uuid, p_pinned boolean, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_admin uuid := public.tz_admin_require('announce.manage', false);
  v_a public.announcements%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into v_a from public.announcements where id = p_id for update;
  if not found then raise exception 'announcement_not_found' using errcode = 'P0002'; end if;
  if v_a.status = 'archived' then
    raise exception 'announcement_state_invalid' using errcode = '22023';
  end if;

  update public.announcements set pinned = coalesce(p_pinned, pinned), updated_at = now()
   where id = p_id;

  perform public.tz_admin_audit(
    'announcement.pin', 'Duyuru sabitleme değiştirildi', 'announcement', p_id::text,
    jsonb_build_object('title', v_a.title, 'pinned', p_pinned)
      || case when v_reason is not null then jsonb_build_object('reason', v_reason) else '{}'::jsonb end,
    'success'
  );

  return public.admin_announcement_get(p_id);
end;
$$;

create or replace function public.admin_announcement_delete(p_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_admin uuid := public.tz_admin_require('announce.manage', false);
  v_a public.announcements%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into v_a from public.announcements where id = p_id for update;
  if not found then raise exception 'announcement_not_found' using errcode = 'P0002'; end if;
  if v_a.status not in ('draft', 'scheduled') then
    raise exception 'announcement_cannot_be_deleted' using errcode = '22023';
  end if;

  delete from public.announcements where id = p_id;

  perform public.tz_admin_audit(
    'announcement.delete', 'Duyuru taslağı silindi', 'announcement', p_id::text,
    jsonb_build_object('title', v_a.title)
      || case when v_reason is not null then jsonb_build_object('reason', v_reason) else '{}'::jsonb end,
    'success'
  );

  return jsonb_build_object('id', p_id, 'deleted', true);
end;
$$;

-- Yayınlanmış duyuru için tekrar push bildirimi. Alıcılar zaten
-- materialize edilmiştir; yalnızca bildirim satırları yeniden yazılır.
create or replace function public.admin_announcement_repush(p_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_admin uuid := public.tz_admin_require('announce.manage', true);
  v_a public.announcements%rowtype;
  v_notices integer := 0;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_push_title text;
  v_push_body  text;
begin
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  select * into v_a from public.announcements where id = p_id for update;
  if not found then raise exception 'announcement_not_found' using errcode = 'P0002'; end if;
  if v_a.status <> 'published' or v_a.expires_at is not null and v_a.expires_at <= now() then
    raise exception 'announcement_state_invalid' using errcode = '22023';
  end if;
  if not v_a.push_enabled then
    raise exception 'push_disabled' using errcode = '22023';
  end if;

  v_push_title := left(coalesce(nullif(btrim(v_a.push_title), ''), v_a.title), 160);
  v_push_body  := left(coalesce(
    nullif(btrim(v_a.push_body), ''),
    nullif(btrim(v_a.subtitle), ''),
    v_a.excerpt,
    ''), 400);

  insert into public.notifications
    (user_id, actor_id, kind, title, body, entity_type, entity_id, route, announcement_id)
  select r.user_id, null, 'announcement', v_push_title, v_push_body,
         'announcement', p_id::text, '/announcement/' || p_id::text, p_id
    from public.announcement_recipients r
   where r.announcement_id = p_id
     and r.hidden_at is null;

  get diagnostics v_notices = row_count;

  perform public.tz_admin_audit(
    'announcement.repush', 'Duyuru için tekrar bildirim gönderildi', 'announcement', p_id::text,
    jsonb_build_object('notifications', v_notices, 'reason', v_reason),
    'success'
  );

  return jsonb_build_object('id', p_id, 'notifications', v_notices);
end;
$$;

-- Hedef kitle önizlemesi (kampanya önizlemesiyle aynı sözleşme).
create or replace function public.admin_announcement_audience_preview(p_audience jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_admin uuid := public.tz_admin_require('announce.view', false);
  v_count integer;
begin
  select count(*) into v_count from public.tz_announcement_audience(p_audience);
  return jsonb_build_object('count', v_count, 'capped', v_count >= 50000);
end;
$$;

-- Alıcı listesi: kullanıcı, zaman damgaları, tıklanan bağlantılar, push durumu.
create or replace function public.admin_announcement_recipients(
  p_id     uuid,
  p_filter text default 'all',
  p_query  text default null,
  p_limit  integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_admin  uuid := public.tz_admin_require('announce.view', false);
  v_limit  integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_filter text := lower(coalesce(nullif(btrim(p_filter), ''), 'all'));
  v_query  text := nullif(btrim(coalesce(p_query, '')), '');
  v_total  bigint;
  v_items  jsonb;
begin
  if not exists (select 1 from public.announcements where id = p_id) then
    raise exception 'announcement_not_found' using errcode = 'P0002';
  end if;

  select count(*) into v_total
  from public.announcement_recipients r
  join public.profiles p on p.id = r.user_id
  where r.announcement_id = p_id
    and (v_filter = 'all'
         or (v_filter = 'not_opened' and r.viewed_at is null)
         or (v_filter = 'viewed' and r.viewed_at is not null and r.read_at is null)
         or (v_filter = 'read' and r.read_at is not null)
         or (v_filter = 'completed' and r.completed_at is not null)
         or (v_filter = 'clicked' and exists (
               select 1 from public.announcement_events e
                where e.announcement_id = r.announcement_id
                  and e.user_id = r.user_id and e.event = 'link_click'))
         or (v_filter = 'favorites' and r.favorited_at is not null)
         or (v_filter = 'hidden' and r.hidden_at is not null))
    and (v_query is null
         or p.username::text ilike '%' || v_query || '%'
         or coalesce(p.display_name, '') ilike '%' || v_query || '%'
         or (p.first_name || ' ' || p.last_name) ilike '%' || v_query || '%');

  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', x.user_id,
    'username', x.username,
    'display_name', x.display_name,
    'first_name', x.first_name,
    'last_name', x.last_name,
    'avatar_path', x.avatar_path,
    'delivered_at', x.delivered_at,
    'viewed_at', x.viewed_at,
    'read_at', x.read_at,
    'completed_at', x.completed_at,
    'favorited', x.favorited_at is not null,
    'hidden', x.hidden_at is not null,
    'marked_unread', x.marked_unread_at is not null,
    'clicked_links', x.clicked_links,
    'push_status', x.push_status
  ) order by x.delivered_at desc), '[]'::jsonb)
  into v_items
  from (
    select r.user_id, p.username::text as username, p.display_name,
           p.first_name, p.last_name, p.avatar_path,
           r.delivered_at, r.viewed_at, r.read_at, r.completed_at,
           r.favorited_at, r.hidden_at, r.marked_unread_at,
           coalesce((
             select jsonb_agg(distinct e.link_url order by e.link_url)
             from public.announcement_events e
             where e.announcement_id = r.announcement_id
               and e.user_id = r.user_id
               and e.event = 'link_click'
               and e.link_url is not null
           ), '[]'::jsonb) as clicked_links,
           (select string_agg(distinct d.status, ',')
              from public.notifications n
              join public.push_deliveries d on d.notification_id = n.id
             where n.announcement_id = r.announcement_id
               and n.user_id = r.user_id) as push_status
    from public.announcement_recipients r
    join public.profiles p on p.id = r.user_id
    where r.announcement_id = p_id
      and (v_filter = 'all'
           or (v_filter = 'not_opened' and r.viewed_at is null)
           or (v_filter = 'viewed' and r.viewed_at is not null and r.read_at is null)
           or (v_filter = 'read' and r.read_at is not null)
           or (v_filter = 'completed' and r.completed_at is not null)
           or (v_filter = 'clicked' and exists (
                 select 1 from public.announcement_events e
                  where e.announcement_id = r.announcement_id
                    and e.user_id = r.user_id and e.event = 'link_click'))
           or (v_filter = 'favorites' and r.favorited_at is not null)
           or (v_filter = 'hidden' and r.hidden_at is not null))
      and (v_query is null
           or p.username::text ilike '%' || v_query || '%'
           or coalesce(p.display_name, '') ilike '%' || v_query || '%'
           or (p.first_name || ' ' || p.last_name) ilike '%' || v_query || '%')
    order by r.delivered_at desc
    limit v_limit offset v_offset
  ) x;

  return jsonb_build_object('items', v_items, 'total', v_total, 'limit', v_limit, 'offset', v_offset);
end;
$$;

-- Bağlantı bazlı tıklama istatistikleri.
create or replace function public.admin_announcement_link_stats(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_admin uuid := public.tz_admin_require('announce.view', false);
begin
  if not exists (select 1 from public.announcements where id = p_id) then
    raise exception 'announcement_not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object('items', coalesce((
    select jsonb_agg(jsonb_build_object(
      'url', x.link_url,
      'clicks', x.clicks,
      'users', x.users,
      'last_click', x.last_click
    ) order by x.clicks desc, x.last_click desc)
    from (
      select e.link_url,
             count(*) as clicks,
             count(distinct e.user_id) as users,
             max(e.created_at) as last_click
        from public.announcement_events e
       where e.announcement_id = p_id
         and e.event = 'link_click'
         and e.link_url is not null
       group by e.link_url
    ) x
  ), '[]'::jsonb));
end;
$$;

-- Sürüm geçmişi: her kayıt düzenleme öncesi hâlin anlık görüntüsüdür.
create or replace function public.admin_announcement_revision_get(p_id uuid, p_version integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_admin uuid := public.tz_admin_require('announce.view', false);
  v_rev public.announcement_revisions%rowtype;
begin
  select * into v_rev
    from public.announcement_revisions
   where announcement_id = p_id and version = p_version;
  if not found then
    raise exception 'revision_not_found' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'version', v_rev.version,
    'snapshot', v_rev.snapshot,
    'change_note', v_rev.change_note,
    'created_at', v_rev.created_at,
    'created_by_name', (select p.display_name from public.profiles p where p.id = v_rev.created_by)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Kullanıcı RPC'leri
-- ---------------------------------------------------------------------------
-- Liste: cursor (keyset) pagination. Sıralama: sabitlenenler önce,
-- sonra yayın tarihi (yeni→eski), eşitlikte id.
-- p_tab: 'all' | 'unread' | 'saved'
create or replace function public.announcements_list(
  p_cursor text default null,
  p_limit  integer default 20,
  p_tab    text default 'all'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid      uuid := public.tz_require_uid();
  v_limit    integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_tab      text := lower(coalesce(nullif(btrim(p_tab), ''), 'all'));
  v_pin_rank integer := 1;
  v_ts       timestamptz;
  v_id       uuid;
  v_items    jsonb;
  v_has_more boolean := false;
  v_last     record;
begin
  if p_cursor is not null and p_cursor <> '' then
    begin
      v_pin_rank := case when split_part(p_cursor, '|', 1) = '0' then 0 else 1 end;
      v_ts := nullif(split_part(p_cursor, '|', 2), '')::timestamptz;
      v_id := nullif(split_part(p_cursor, '|', 3), '')::uuid;
      if v_ts is null or v_id is null then
        v_pin_rank := null; v_ts := null; v_id := null;
      end if;
    exception when others then
      v_pin_rank := null; v_ts := null; v_id := null;
    end;
  end if;

  with base as (
    select r.user_id, r.viewed_at, r.read_at, r.completed_at,
           r.favorited_at, r.marked_unread_at,
           a.id, a.title, a.subtitle, a.type, a.excerpt, a.cover_image,
           a.published_at, a.pinned,
           (case when a.pinned then 0 else 1 end) as pin_rank,
           coalesce(p.display_name, 'Trabzone Ekibi') as author_name
    from public.announcement_recipients r
    join public.announcements a on a.id = r.announcement_id
    left join public.profiles p on p.id = a.created_by
    where r.user_id = v_uid
      and a.status = 'published'
      and (a.expires_at is null or a.expires_at > now())
      and r.hidden_at is null
      and (v_tab = 'all'
           or (v_tab = 'unread' and (r.viewed_at is null or r.marked_unread_at is not null))
           or (v_tab = 'saved' and r.favorited_at is not null))
  ),
  page as (
    select * from base b
    where v_pin_rank is null
       or (b.pin_rank > v_pin_rank)
       or (b.pin_rank = v_pin_rank and b.published_at < v_ts)
       or (b.pin_rank = v_pin_rank and b.published_at = v_ts and b.id < v_id)
    order by b.pin_rank asc, b.published_at desc, b.id desc
    limit v_limit + 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id,
    'title', x.title,
    'subtitle', x.subtitle,
    'type', x.type,
    'excerpt', x.excerpt,
    'cover_image', x.cover_image,
    'author_name', x.author_name,
    'published_at', x.published_at,
    'pinned', x.pinned,
    'viewed', x.viewed_at is not null,
    'read', x.read_at is not null,
    'completed', x.completed_at is not null,
    'favorited', x.favorited_at is not null,
    'unread', (x.viewed_at is null or x.marked_unread_at is not null)
  ) order by x.pin_rank asc, x.published_at desc, x.id desc)
    filter (where x.rn <= v_limit), '[]'::jsonb),
    count(*) > v_limit
  into v_items, v_has_more
  from (
    select p.*, row_number() over (order by p.pin_rank asc, p.published_at desc, p.id desc) as rn
    from page p
  ) x;

  -- Son görünen öğeden devam imleci üret.
  select * into v_last
  from (
    select b.pin_rank, b.published_at, b.id
    from base b
    where v_pin_rank is null
       or (b.pin_rank > v_pin_rank)
       or (b.pin_rank = v_pin_rank and b.published_at < v_ts)
       or (b.pin_rank = v_pin_rank and b.published_at = v_ts and b.id < v_id)
    order by b.pin_rank asc, b.published_at desc, b.id desc
    limit v_limit
    offset greatest(v_limit - 1, 0)
  ) t;

  return jsonb_build_object(
    'items', v_items,
    'next_cursor', case
      when v_has_more and v_last.id is not null
      then v_last.pin_rank::text || '|' || v_last.published_at::text || '|' || v_last.id::text
      else null end,
    'has_more', v_has_more
  );
end;
$$;

-- Detay: içeriği döndürür ve ilk görüntülenmeyi kaydeder. Tekrar açılışlar
-- `last_viewed_at`'i günceller ve kullanıcının "okunmadı" işaretini kaldırır.
create or replace function public.announcement_get(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_a   public.announcements%rowtype;
  v_r   public.announcement_recipients%rowtype;
begin
  select * into v_a from public.announcements where id = p_id;
  if not found or v_a.status <> 'published'
     or (v_a.expires_at is not null and v_a.expires_at <= now()) then
    raise exception 'announcement_unavailable' using errcode = 'P0002';
  end if;

  select * into v_r
    from public.announcement_recipients
   where announcement_id = p_id and user_id = v_uid;
  if not found then
    raise exception 'announcement_not_found' using errcode = 'P0002';
  end if;

  if v_r.viewed_at is null then
    insert into public.announcement_events (announcement_id, user_id, event)
    values (p_id, v_uid, 'viewed')
    on conflict do nothing;
  end if;

  -- `announcement_events_once_idx` kısmi unique index'i 'viewed' için de
  -- geçerlidir; üstteki ViewedAt kontrolü zaten tek seferliği sağlar.

  update public.announcement_recipients
     set viewed_at = coalesce(viewed_at, now()),
         last_viewed_at = now(),
         marked_unread_at = null
   where announcement_id = p_id and user_id = v_uid;

  return jsonb_build_object(
    'id', v_a.id,
    'title', v_a.title,
    'subtitle', v_a.subtitle,
    'type', v_a.type,
    'content', v_a.content,
    'cover_image', v_a.cover_image,
    'cover_alt', v_a.cover_alt,
    'published_at', v_a.published_at,
    'expires_at', v_a.expires_at,
    'author_name', coalesce((select p.display_name from public.profiles p where p.id = v_a.created_by), 'Trabzone Ekibi'),
    'pinned', v_a.pinned,
    'state', jsonb_build_object(
      'viewed', true,
      'read', v_r.read_at is not null,
      'completed', v_r.completed_at is not null,
      'favorited', v_r.favorited_at is not null,
      'hidden', v_r.hidden_at is not null
    )
  );
end;
$$;

-- Etkileşim olayları: read/completed ilk seferde işlenir; link_click
-- tekrar edebilir (kısa pencere içinde aynı tuşa çift kayıt engellenir).
create or replace function public.announcement_track(
  p_id        uuid,
  p_event     text,
  p_link_key  text default null,
  p_link_url  text default null,
  p_meta      jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_event text := lower(coalesce(nullif(btrim(p_event), ''), ''));
  v_r   public.announcement_recipients%rowtype;
  v_a_status text;
  v_recorded boolean := false;
begin
  select r.* into v_r
    from public.announcement_recipients r
    join public.announcements a on a.id = r.announcement_id
   where r.announcement_id = p_id and r.user_id = v_uid
     and a.status = 'published'
     and (a.expires_at is null or a.expires_at > now());
  if not found then
    raise exception 'announcement_not_found' using errcode = 'P0002';
  end if;

  if v_event = 'read' then
    if v_r.read_at is null then
      update public.announcement_recipients
         set read_at = now()
       where announcement_id = p_id and user_id = v_uid;
      insert into public.announcement_events (announcement_id, user_id, event)
      values (p_id, v_uid, 'read')
      on conflict do nothing;
      v_recorded := true;
    end if;

  elsif v_event = 'completed' then
    if v_r.completed_at is null then
      update public.announcement_recipients
         set completed_at = now()
       where announcement_id = p_id and user_id = v_uid;
      insert into public.announcement_events (announcement_id, user_id, event)
      values (p_id, v_uid, 'completed')
      on conflict do nothing;
      v_recorded := true;
    end if;

  elsif v_event = 'link_click' then
    if p_link_key is null or length(p_link_key) > 80 then
      raise exception 'link_key_invalid' using errcode = '22023';
    end if;
    if p_link_url is null or not public.tz_announcement_link_ok(p_link_url) then
      raise exception 'link_url_invalid' using errcode = '22023';
    end if;
    -- Çift dokunuş/yeniden render kaynaklı çift kayıtları süzer.
    if exists (
      select 1 from public.announcement_events e
       where e.announcement_id = p_id and e.user_id = v_uid
         and e.event = 'link_click' and e.link_key = p_link_key
         and e.created_at > now() - interval '3 seconds'
    ) then
      return jsonb_build_object('recorded', false);
    end if;
    insert into public.announcement_events
      (announcement_id, user_id, event, link_key, link_url, meta)
    values (p_id, v_uid, 'link_click', left(p_link_key, 80), left(p_link_url, 1000),
            coalesce(p_meta, '{}'::jsonb));
    v_recorded := true;

  elsif v_event = 'shared' then
    insert into public.announcement_events (announcement_id, user_id, event, meta)
    values (p_id, v_uid, 'shared', coalesce(p_meta, '{}'::jsonb));
    v_recorded := true;

  elsif v_event = 'feedback' then
    if p_meta is null or jsonb_typeof(p_meta) <> 'object'
       or length(coalesce(p_meta->>'text', '')) > 500 then
      raise exception 'feedback_invalid' using errcode = '22023';
    end if;
    insert into public.announcement_events (announcement_id, user_id, event, meta)
    values (p_id, v_uid, 'feedback', p_meta);
    v_recorded := true;

  else
    raise exception 'invalid_event' using errcode = '22023';
  end if;

  return jsonb_build_object('recorded', v_recorded);
end;
$$;

-- Kullanıcı durum kontrolleri: favori, gizleme, okunmadı işareti.
-- Geçmiş olay kayıtları (announcement_events) bu değişikliklerden
-- etkilenmez; recipients üzerindeki zaman damgaları "güncel durum"u tutar.
create or replace function public.announcement_set_state(
  p_id       uuid,
  p_favorite boolean default null,
  p_hidden   boolean default null,
  p_unread   boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_r   public.announcement_recipients%rowtype;
begin
  update public.announcement_recipients r
     set favorited_at = case
           when p_favorite is null then r.favorited_at
           when p_favorite then coalesce(r.favorited_at, now())
           else null end,
         hidden_at = case
           when p_hidden is null then r.hidden_at
           when p_hidden then coalesce(r.hidden_at, now())
           else null end,
         marked_unread_at = case
           when p_unread is null then r.marked_unread_at
           when p_unread then now()
           else null end
   where r.announcement_id = p_id and r.user_id = v_uid
     and exists (
       select 1 from public.announcements a
        where a.id = r.announcement_id and a.status = 'published'
     )
  returning * into v_r;

  if not found then
    raise exception 'announcement_not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'favorited', v_r.favorited_at is not null,
    'hidden', v_r.hidden_at is not null,
    'marked_unread', v_r.marked_unread_at is not null
  );
end;
$$;

create or replace function public.announcements_unread_count()
returns integer
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  return (
    select count(*)::integer
    from public.announcement_recipients r
    join public.announcements a on a.id = r.announcement_id
    where r.user_id = v_uid
      and a.status = 'published'
      and (a.expires_at is null or a.expires_at > now())
      and r.hidden_at is null
      and (r.viewed_at is null or r.marked_unread_at is not null)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. Grants
-- ---------------------------------------------------------------------------
grant execute on function public.admin_announcements_list(text, text, text, integer, integer) to authenticated;
grant execute on function public.admin_announcement_get(uuid) to authenticated;
grant execute on function public.admin_announcement_save(uuid, text, text, text, jsonb, text, text, jsonb, timestamptz, timestamptz, boolean, boolean, text, text, text) to authenticated;
grant execute on function public.admin_announcement_publish(uuid, timestamptz, text) to authenticated;
grant execute on function public.admin_announcement_pause(uuid, text) to authenticated;
grant execute on function public.admin_announcement_resume(uuid, text) to authenticated;
grant execute on function public.admin_announcement_archive(uuid, text) to authenticated;
grant execute on function public.admin_announcement_pin(uuid, boolean, text) to authenticated;
grant execute on function public.admin_announcement_delete(uuid, text) to authenticated;
grant execute on function public.admin_announcement_repush(uuid, text) to authenticated;
grant execute on function public.admin_announcement_audience_preview(jsonb) to authenticated;
grant execute on function public.admin_announcement_recipients(uuid, text, text, integer, integer) to authenticated;
grant execute on function public.admin_announcement_link_stats(uuid) to authenticated;
grant execute on function public.admin_announcement_revision_get(uuid, integer) to authenticated;

grant execute on function public.announcements_list(text, integer, text) to authenticated;
grant execute on function public.announcement_get(uuid) to authenticated;
grant execute on function public.announcement_track(uuid, text, text, text, jsonb) to authenticated;
grant execute on function public.announcement_set_state(uuid, boolean, boolean, boolean) to authenticated;
grant execute on function public.announcements_unread_count() to authenticated;

commit;
