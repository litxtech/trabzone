-- =====================================================================
-- 0435 — Dost Zorda: topluluk yardımlaşma ve çözüm takip sistemi
--
-- Zor durumda kalan üyelerin topluluğa güvenli yardım çağrısı açtığı,
-- diğer üyelerin teklif sunduğu ve çözümün çift taraflı teyitle
-- doğrulandığı modül. Mevcut altyapı yeniden kullanılır:
--
--   * Bildirimler  → public.tz_notify + push kuyruğu (kind 'help')
--   * Mesajlaşma   → chat_start_direct (yeni tablo yok)
--   * Engelleme    → public.user_blocks / public.is_blocked
--   * Şikâyet      → public.safety_create_report ('help_request' tipi)
--   * Denetim      → public.tz_admin_audit / admin_audit_logs
--   * Yetki        → admin_permissions ('help.view', 'help.moderate')
--
-- Tüm tablolar RLS açık; istemci doğrudan tabloya erişemez. Okuma/yazma
-- yalnızca SECURITY DEFINER RPC'ler üzerinden, sunucuda yeniden
-- doğrulanan kurallarla yapılır.
--
-- Gizlilik: kesin koordinatlar (lat/lng) yalnızca çağrı sahibi, kabul
-- edilmiş yardımcı ve yetkili yönetici görür. Herkese açık çıktılarda
-- yalnızca ~1 km ızgaraya yuvarlanmış approx_* alanları (share_mode
-- izin veriyorsa) ve ilçe/şehir döner.
-- =====================================================================

set search_path = public, extensions;

-- ---------------------------------------------------------------------
-- 0. Bildirim türü: 'help' (çağrı, teklif ve teşekkür bildirimleri)
-- ---------------------------------------------------------------------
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
  'community', 'community_post',
  'room_invite', 'room_request', 'room_accept', 'room_cohost',
  'room_started', 'room_speaker', 'room_join',
  'konsey_join', 'konsey_hot',
  'help'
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
    'live_invite', 'live_request', 'live_accept',
    'community', 'community_post',
    'room_invite', 'room_request', 'room_accept', 'room_cohost',
    'room_started', 'room_speaker', 'room_join',
    'konsey_join', 'konsey_hot',
    'help'
  ]::text[]), false);
$$;

revoke all on function public.notification_kind_is_valid(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 1. Özellik bayrağı ve yönetici izinleri
-- ---------------------------------------------------------------------
insert into public.feature_flags (key, label_tr, description_tr, category, enabled, is_public, critical) values
  ('module.help', 'Dost Zorda', 'Dost Zorda topluluk yardımlaşma modülünü ve menü girişini gösterir/gizler.', 'modules', true, true, false)
on conflict (key) do update
  set label_tr = excluded.label_tr,
      description_tr = excluded.description_tr,
      category = excluded.category,
      is_public = excluded.is_public,
      critical = excluded.critical;

insert into public.admin_permissions (code, description_tr) values
  ('help.view',     'Dost Zorda çağrı, teklif ve çözüm kayıtlarını görüntüleme'),
  ('help.moderate', 'Dost Zorda çağrı kapatma, inceleme, kısıtlama ve teşekkür duyurusu yönetimi')
on conflict (code) do update set description_tr = excluded.description_tr;

insert into public.admin_role_permissions (role_key, permission_code)
select v.role_key, v.permission_code
from (values
  ('admin', 'help.view'), ('admin', 'help.moderate'),
  ('moderator', 'help.view'), ('moderator', 'help.moderate'),
  ('support_agent', 'help.view'),
  ('security_officer', 'help.view'), ('security_officer', 'help.moderate'),
  ('analyst', 'help.view')
) as v(role_key, permission_code)
where exists (select 1 from public.roles r where r.key = v.role_key)
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 2. Yardım çağrıları
-- ---------------------------------------------------------------------
create table if not exists public.help_requests (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id) on delete cascade,
  -- İstemci üretimli tekil anahtar: çift dokunuş/yeniden deneme aynı
  -- çağrıyı iki kez açmaz.
  client_key      uuid,
  category        text not null,
  sub_kind        text,
  title           text not null,
  description     text,
  details         jsonb not null default '{}'::jsonb,
  urgency         text not null default 'normal',
  status          text not null default 'open',
  city            text,
  district        text,
  -- Kesin konum yalnızca sahip + kabul edilen yardımcı + yönetici görür.
  lat             numeric(9,6),
  lng             numeric(9,6),
  -- ~1 km ızgaraya yuvarlanmış konum; paylaşım moduna göre topluluğa açılır.
  approx_lat      numeric(9,6),
  approx_lng      numeric(9,6),
  share_mode      text not null default 'approx',
  meetup_point    text,
  audience        text not null default 'district',
  contact_pref    text not null default 'chat',
  photo_paths     text[] not null default '{}',
  offer_count     integer not null default 0,
  accepted_offer_id uuid,
  requester_confirmed_at timestamptz,
  helper_confirmed_at    timestamptz,
  resolved_at     timestamptz,
  closed_at       timestamptz,
  cancelled_at    timestamptz,
  expires_at      timestamptz not null default now() + interval '24 hours',
  close_reason    text,
  admin_note      text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint help_requests_category_check check (
    category in ('vehicle','shelter','transport','essentials','health','safety','other')
  ),
  constraint help_requests_urgency_check check (
    urgency in ('low','normal','high','critical')
  ),
  constraint help_requests_status_check check (
    status in ('draft','open','in_progress','resolved','closed','cancelled','expired','review','admin_closed')
  ),
  constraint help_requests_share_mode_check check (
    share_mode in ('district','approx','accepted','meetup')
  ),
  constraint help_requests_audience_check check (
    audience in ('nearby','district','city','community')
  ),
  constraint help_requests_contact_check check (
    contact_pref in ('chat','any')
  ),
  constraint help_requests_title_length check (char_length(title) between 3 and 120),
  constraint help_requests_description_length check (description is null or char_length(description) <= 800),
  constraint help_requests_meetup_length check (meetup_point is null or char_length(meetup_point) <= 200),
  constraint help_requests_photos check (cardinality(photo_paths) <= 4),
  constraint help_requests_coords check (
    (lat is null and lng is null)
    or (lat between -90 and 90 and lng between -180 and 180)
  )
);

create unique index if not exists help_requests_client_key_key
  on public.help_requests (client_key) where client_key is not null;
create index if not exists help_requests_owner_idx
  on public.help_requests (user_id, created_at desc);
create index if not exists help_requests_feed_idx
  on public.help_requests (status, created_at desc);
create index if not exists help_requests_region_idx
  on public.help_requests (city, district, status);
create index if not exists help_requests_expiry_idx
  on public.help_requests (expires_at) where status in ('open','in_progress');

create trigger help_requests_updated_at before update on public.help_requests
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- 3. Yardım teklifleri
-- ---------------------------------------------------------------------
create table if not exists public.help_offers (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references public.help_requests (id) on delete cascade,
  helper_id   uuid not null references public.profiles (id) on delete cascade,
  kind        text not null default 'general',
  message     text,
  eta_minutes integer,
  contact_pref text not null default 'chat',
  status      text not null default 'pending',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint help_offers_unique unique (request_id, helper_id),
  constraint help_offers_no_self check (helper_id is not null),
  constraint help_offers_status_check check (
    status in ('pending','accepted','declined','withdrawn','completed')
  ),
  constraint help_offers_message_length check (message is null or char_length(message) <= 400),
  constraint help_offers_kind_length check (char_length(kind) between 1 and 60),
  constraint help_offers_eta_check check (eta_minutes is null or (eta_minutes >= 0 and eta_minutes <= 2880))
);

-- Tek çağrıda aynı anda yalnızca bir kabul edilmiş teklif olabilir.
create unique index if not exists help_offers_one_accepted
  on public.help_offers (request_id) where status = 'accepted';
create index if not exists help_offers_request_idx
  on public.help_offers (request_id, created_at);
create index if not exists help_offers_helper_idx
  on public.help_offers (helper_id, created_at desc);

create trigger help_offers_updated_at before update on public.help_offers
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- 4. Çözüm takip olayları (ilerleme ekranı + denetim izi)
-- ---------------------------------------------------------------------
create table if not exists public.help_events (
  id         bigint generated always as identity primary key,
  request_id uuid not null references public.help_requests (id) on delete cascade,
  actor_id   uuid references public.profiles (id) on delete set null,
  event      text not null,
  meta       jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists help_events_request_idx
  on public.help_events (request_id, id);

-- ---------------------------------------------------------------------
-- 5. Yardım sonrası değerlendirme (yalnızca gerçek süreç katılımcıları)
-- ---------------------------------------------------------------------
create table if not exists public.help_reviews (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references public.help_requests (id) on delete cascade,
  reviewer_id uuid not null references public.profiles (id) on delete cascade,
  reviewee_id uuid references public.profiles (id) on delete cascade,
  helped      boolean not null,
  rating      smallint,
  comment     text,
  created_at  timestamptz not null default now(),
  constraint help_reviews_unique unique (request_id, reviewer_id),
  constraint help_reviews_no_self check (reviewer_id <> reviewee_id),
  constraint help_reviews_rating_check check (rating is null or (rating between 1 and 5)),
  constraint help_reviews_comment_length check (comment is null or char_length(comment) <= 300)
);

-- ---------------------------------------------------------------------
-- 6. Topluluk teşekkür duyuruları
--    request_id UNIQUE → aynı çağrı için ikinci duyuru üretilemez
--    (idempotency). Gönderim durumu ayrıca izlenir; hata durumunda
--    çağrı 'resolved' kalır, duyuru güvenle yeniden denenir.
-- ---------------------------------------------------------------------
create table if not exists public.help_notices (
  id         uuid primary key default gen_random_uuid(),
  request_id uuid not null unique references public.help_requests (id) on delete cascade,
  audience   text not null default 'district',
  status     text not null default 'pending',
  recipients integer not null default 0,
  error      text,
  suppressed_by uuid references public.profiles (id) on delete set null,
  suppress_reason text,
  created_at timestamptz not null default now(),
  sent_at    timestamptz,
  constraint help_notices_status_check check (status in ('pending','sent','failed','suppressed'))
);

create index if not exists help_notices_pending_idx
  on public.help_notices (created_at) where status in ('pending','failed');

-- ---------------------------------------------------------------------
-- 7. RLS — doğrudan erişim yok; her şey RPC üzerinden
-- ---------------------------------------------------------------------
alter table public.help_requests enable row level security;
alter table public.help_offers   enable row level security;
alter table public.help_events   enable row level security;
alter table public.help_reviews  enable row level security;
alter table public.help_notices  enable row level security;

revoke all on public.help_requests from anon, authenticated;
revoke all on public.help_offers   from anon, authenticated;
revoke all on public.help_events   from anon, authenticated;
revoke all on public.help_reviews  from anon, authenticated;
revoke all on public.help_notices  from anon, authenticated;

-- ---------------------------------------------------------------------
-- 8. Yardımcılar
-- ---------------------------------------------------------------------

-- Olay kaydı; ana işlemi asla bozmaz.
create or replace function public.help_log_event(
  p_request_id uuid,
  p_actor_id uuid,
  p_event text,
  p_meta jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.help_events (request_id, actor_id, event, meta)
  values (p_request_id, p_actor_id, left(coalesce(p_event, 'event'), 60), coalesce(p_meta, '{}'::jsonb));
exception
  when others then null;
end;
$$;

revoke all on function public.help_log_event(uuid, uuid, text, jsonb) from public, anon, authenticated;

-- Çağrının hedef kitlesine bildirim dağıtır; alıcı sayısını döner.
-- Konum ve kişisel bilgi gövdede yer almaz; yalnızca kategori + ilçe.
create or replace function public.help_notify_audience(
  p_request_id uuid,
  p_actor_id uuid,
  p_title text,
  p_body text,
  p_route text,
  p_cap integer default 150
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.help_requests%rowtype;
  v_cap int := least(greatest(coalesce(p_cap, 150), 1), 500);
  v_rec record;
  v_count int := 0;
begin
  select * into v_req from public.help_requests where id = p_request_id;
  if not found then
    return 0;
  end if;

  for v_rec in
    select p.id
      from public.profiles p
     where p.account_status = 'active'
       and p.id <> v_req.user_id
       and not public.is_blocked(p.id, v_req.user_id)
       and (
         v_req.audience = 'community'
         or (v_req.audience = 'city' and p.city is not null and p.city = v_req.city)
         or (
           v_req.audience in ('district','nearby')
           and p.city is not null and p.city = v_req.city
           and p.district is not null and p.district = v_req.district
         )
       )
     order by p.created_at desc
     limit v_cap
  loop
    perform public.tz_notify(
      v_rec.id, p_actor_id, 'help', p_title, p_body,
      'help_request', p_request_id::text, p_route
    );
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.help_notify_audience(uuid, uuid, text, text, text, integer)
  from public, anon, authenticated;

-- Çağrı kartlarında herkese açık güvenli alanlar.
create or replace function public.help_request_public_json(
  r public.help_requests,
  p_user_id uuid,
  p_show_exact boolean default false
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_show_coords boolean;
begin
  -- approx koordinatlar 'district' modunda tamamen gizli; 'accepted' ve
  -- 'meetup' modlarında herkese açık kart yaklaşık alanı gösterir.
  v_show_coords := r.share_mode in ('approx','accepted','meetup');

  return jsonb_build_object(
    'id', r.id,
    'user_id', r.user_id,
    'category', r.category,
    'sub_kind', r.sub_kind,
    'title', r.title,
    'description', r.description,
    'details', case when r.user_id = p_user_id or p_show_exact then r.details else '{}'::jsonb end,
    'urgency', r.urgency,
    'status', r.status,
    'city', r.city,
    'district', r.district,
    'share_mode', r.share_mode,
    'approx_lat', case when v_show_coords then r.approx_lat else null end,
    'approx_lng', case when v_show_coords then r.approx_lng else null end,
    'lat', case when p_show_exact then r.lat else null end,
    'lng', case when p_show_exact then r.lng else null end,
    'meetup_point', case when p_show_exact then r.meetup_point else null end,
    'audience', r.audience,
    'contact_pref', r.contact_pref,
    'photo_paths', r.photo_paths,
    'offer_count', r.offer_count,
    'accepted_offer_id', r.accepted_offer_id,
    'requester_confirmed_at', r.requester_confirmed_at,
    'helper_confirmed_at', r.helper_confirmed_at,
    'resolved_at', r.resolved_at,
    'expires_at', r.expires_at,
    'created_at', r.created_at
  );
end;
$$;

revoke all on function public.help_request_public_json(public.help_requests, uuid, boolean)
  from public, anon, authenticated;

-- Süresi dolan açık çağrıları kapatır; tembel çağrı (keşif/listeleme
-- sırasında) veya cron ile çalışır. Sahibine yeniden yayınlama seçeneği
-- sunan bildirim gönderir.
create or replace function public.help_expire_stale()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r record;
  v_count int := 0;
begin
  for v_r in
    select id, user_id from public.help_requests
     where status in ('open','in_progress') and expires_at < now()
     limit 200
  loop
    update public.help_requests
       set status = 'expired', closed_at = now()
     where id = v_r.id and status in ('open','in_progress');
    if found then
      perform public.help_log_event(v_r.id, null, 'expired');
      perform public.tz_notify(v_r.user_id, null, 'help',
        'Yardım çağrının süresi doldu',
        'Çağrını yeniden yayınlayabilir veya kapatabilirsin.',
        'help_request', v_r.id::text, '/help/request/' || v_r.id::text);
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.help_expire_stale() from public, anon, authenticated;
grant execute on function public.help_expire_stale() to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 9. Çağrı oluşturma
-- ---------------------------------------------------------------------
create or replace function public.help_create_request(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_category text;
  v_sub_kind text;
  v_title text;
  v_description text;
  v_urgency text;
  v_share_mode text;
  v_audience text;
  v_contact_pref text;
  v_city text;
  v_district text;
  v_lat numeric;
  v_lng numeric;
  v_meetup text;
  v_details jsonb;
  v_photos text[];
  v_client_key uuid;
  v_hours int;
  v_id uuid;
  v_recipients int := 0;
  v_open_count int;
  v_daily int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.profiles where id = v_uid and account_status in ('suspended','deleted')
  ) then
    raise exception 'account_not_allowed' using errcode = '42501';
  end if;

  v_client_key := nullif(p_payload ->> 'client_key', '')::uuid;

  -- İdempotency: aynı istemci anahtarıyla gelen tekrar mevcut çağrıyı döner.
  if v_client_key is not null then
    select id into v_id from public.help_requests
     where client_key = v_client_key and user_id = v_uid;
    if found then
      return jsonb_build_object('id', v_id, 'idempotent', true);
    end if;
  end if;

  v_category := lower(coalesce(nullif(trim(p_payload ->> 'category'), ''), 'other'));
  if v_category not in ('vehicle','shelter','transport','essentials','health','safety','other') then
    raise exception 'invalid_category' using errcode = '22023';
  end if;

  v_sub_kind := left(nullif(trim(coalesce(p_payload ->> 'sub_kind', '')), ''), 60);
  v_title := left(trim(coalesce(p_payload ->> 'title', '')), 120);
  v_description := left(nullif(trim(coalesce(p_payload ->> 'description', '')), ''), 800);

  if char_length(v_title) < 3 then
    raise exception 'title_required' using errcode = '22023';
  end if;

  v_urgency := lower(coalesce(nullif(trim(p_payload ->> 'urgency'), ''), 'normal'));
  if v_urgency not in ('low','normal','high','critical') then
    raise exception 'invalid_urgency' using errcode = '22023';
  end if;

  v_share_mode := lower(coalesce(nullif(trim(p_payload ->> 'share_mode'), ''), 'approx'));
  if v_share_mode not in ('district','approx','accepted','meetup') then
    raise exception 'invalid_share_mode' using errcode = '22023';
  end if;

  v_audience := lower(coalesce(nullif(trim(p_payload ->> 'audience'), ''), 'district'));
  if v_audience not in ('nearby','district','city','community') then
    raise exception 'invalid_audience' using errcode = '22023';
  end if;

  v_contact_pref := lower(coalesce(nullif(trim(p_payload ->> 'contact_pref'), ''), 'chat'));
  if v_contact_pref not in ('chat','any') then
    raise exception 'invalid_contact_pref' using errcode = '22023';
  end if;

  v_city := left(nullif(trim(coalesce(p_payload ->> 'city', '')), ''), 80);
  v_district := left(nullif(trim(coalesce(p_payload ->> 'district', '')), ''), 80);
  v_meetup := left(nullif(trim(coalesce(p_payload ->> 'meetup_point', '')), ''), 200);
  v_details := coalesce(nullif(p_payload -> 'details', 'null'::jsonb), '{}'::jsonb);
  if jsonb_typeof(v_details) <> 'object' or pg_column_size(v_details) > 4096 then
    raise exception 'invalid_details' using errcode = '22023';
  end if;

  v_lat := nullif(p_payload ->> 'lat', '')::numeric;
  v_lng := nullif(p_payload ->> 'lng', '')::numeric;
  if (v_lat is null) <> (v_lng is null) then
    raise exception 'invalid_location' using errcode = '22023';
  end if;
  if v_lat is not null and (v_lat not between -90 and 90 or v_lng not between -180 and 180) then
    raise exception 'invalid_location' using errcode = '22023';
  end if;

  select coalesce(array_agg(x), '{}'::text[]) into v_photos
    from (select left(e, 400) as x from jsonb_array_elements_text(
            coalesce(nullif(p_payload -> 'photo_paths', 'null'::jsonb), '[]'::jsonb)) e limit 4) q;

  -- Oran sınırları: en fazla 3 açık çağrı, günde 8 yeni çağrı.
  select count(*) into v_open_count from public.help_requests
   where user_id = v_uid and status in ('open','in_progress');
  if v_open_count >= 3 then
    raise exception 'too_many_open' using errcode = '22023';
  end if;

  select count(*) into v_daily from public.help_requests
   where user_id = v_uid and created_at > now() - interval '24 hours';
  if v_daily >= 8 then
    raise exception 'rate_limited' using errcode = '22023';
  end if;

  -- Tekrarlanan çağrı kontrolü: aynı kategori + alt tür hâlâ açıksa yeni
  -- çağrı yerine mevcut çağrıyı döndür.
  select id into v_id from public.help_requests
   where user_id = v_uid and category = v_category
     and coalesce(sub_kind, '') = coalesce(v_sub_kind, '')
     and status in ('open','in_progress')
   order by created_at desc limit 1;
  if found then
    return jsonb_build_object('id', v_id, 'duplicate', true);
  end if;

  v_hours := least(greatest(coalesce((p_payload ->> 'ttl_hours')::int, 24), 1), 168);

  insert into public.help_requests (
    user_id, client_key, category, sub_kind, title, description, details,
    urgency, status, city, district, lat, lng, approx_lat, approx_lng,
    share_mode, meetup_point, audience, contact_pref, photo_paths, expires_at
  ) values (
    v_uid, v_client_key, v_category, v_sub_kind, v_title, v_description, v_details,
    v_urgency, 'open', v_city, v_district, v_lat, v_lng,
    round(v_lat, 2), round(v_lng, 2),
    v_share_mode, v_meetup, v_audience, v_contact_pref, v_photos,
    now() + make_interval(hours => v_hours)
  ) returning id into v_id;

  perform public.help_log_event(v_id, v_uid, 'created',
    jsonb_build_object('category', v_category, 'audience', v_audience));
  perform public.help_log_event(v_id, v_uid, 'published');

  -- Hedef kitleye kontrollü dağıtım: gövdede konum/kişisel veri yok.
  v_recipients := public.help_notify_audience(
    v_id, v_uid,
    'Yardım çağrısı: ' || v_title,
    coalesce(v_district, v_city, 'Trabzon') || ' civarında bir dostumuz destek bekliyor.',
    '/help/request/' || v_id::text,
    case when v_audience = 'community' then 300 else 150 end
  );

  return jsonb_build_object('id', v_id, 'recipients', v_recipients);
end;
$$;

revoke all on function public.help_create_request(jsonb) from public, anon;
grant execute on function public.help_create_request(jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 10. Keşif ve detay
-- ---------------------------------------------------------------------
create or replace function public.help_discover(
  p_category text default null,
  p_district text default null,
  p_city text default null,
  p_limit integer default 20,
  p_cursor timestamptz default null,
  p_cursor_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_limit int := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_items jsonb;
  v_next timestamptz;
  v_next_id uuid;
begin
  perform public.help_expire_stale();

  select coalesce(jsonb_agg(item), '[]'::jsonb) into v_items
  from (
    select public.help_request_public_json(r, v_uid, false)
        || jsonb_build_object(
             'requester', jsonb_build_object(
               'username', p.username, 'first_name', p.first_name,
               'avatar_path', p.avatar_path, 'is_verified', p.is_verified
             ),
             'is_mine', r.user_id = v_uid
           ) as item,
           r.created_at, r.id
      from public.help_requests r
      join public.profiles p on p.id = r.user_id
     where r.status in ('open','in_progress')
       and (p_category is null or p_category = '' or r.category = p_category)
       and (p_city is null or p_city = '' or r.city = p_city)
       and (p_district is null or p_district = '' or r.district = p_district)
       and (v_uid is null or not public.is_blocked(v_uid, r.user_id))
       and (p_cursor is null
            or (r.created_at, r.id) < (p_cursor, coalesce(p_cursor_id, '00000000-0000-0000-0000-000000000000'::uuid)))
     order by r.created_at desc, r.id desc
     limit v_limit + 1
  ) q;

  -- Sonraki sayfa imleci: döndürülen (kırpılmış) son kaydın konumu.
  if jsonb_array_length(v_items) > v_limit then
    v_items := (select jsonb_agg(x) from (select x from jsonb_array_elements(v_items) x limit v_limit) t);
  end if;
  if jsonb_array_length(v_items) = v_limit then
    v_next := (v_items -> (jsonb_array_length(v_items) - 1)) ->> 'created_at';
    v_next_id := ((v_items -> (jsonb_array_length(v_items) - 1)) ->> 'id')::uuid;
  end if;

  return jsonb_build_object('items', coalesce(v_items, '[]'::jsonb),
                            'next_cursor', v_next, 'next_cursor_id', v_next_id);
end;
$$;

revoke all on function public.help_discover(text, text, text, integer, timestamptz, uuid)
  from public, anon;
grant execute on function public.help_discover(text, text, text, integer, timestamptz, uuid)
  to authenticated;

create or replace function public.help_request_detail(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_r public.help_requests%rowtype;
  v_is_owner boolean;
  v_is_helper boolean;
  v_is_admin boolean;
  v_exact boolean;
  v_offers jsonb := '[]'::jsonb;
  v_my_offer jsonb;
  v_accepted jsonb;
  v_reviewed boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select * into v_r from public.help_requests where id = p_request_id;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;

  v_is_owner := v_r.user_id = v_uid;
  v_is_helper := exists (
    select 1 from public.help_offers o
     where o.request_id = v_r.id and o.helper_id = v_uid and o.status = 'accepted'
  );
  v_is_admin := public.has_permission('help.view');

  if v_r.status in ('draft','admin_closed') and not (v_is_owner or v_is_admin) then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;
  if not (v_is_owner or v_is_admin) and public.is_blocked(v_uid, v_r.user_id) then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;

  v_exact := v_is_owner or v_is_admin
    or (v_is_helper and v_r.share_mode in ('accepted','meetup','approx'));

  if v_is_owner or v_is_admin then
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', o.id, 'helper_id', o.helper_id, 'kind', o.kind, 'message', o.message,
        'eta_minutes', o.eta_minutes, 'status', o.status, 'created_at', o.created_at,
        'helper', jsonb_build_object(
          'username', hp.username, 'first_name', hp.first_name, 'last_name', hp.last_name,
          'avatar_path', hp.avatar_path, 'is_verified', hp.is_verified,
          'member_since', hp.created_at, 'followers_count', hp.followers_count
        )
      ) order by o.created_at), '[]'::jsonb)
      into v_offers
      from public.help_offers o
      join public.profiles hp on hp.id = o.helper_id
     where o.request_id = v_r.id;
  end if;

  select jsonb_build_object(
      'id', o.id, 'kind', o.kind, 'message', o.message, 'eta_minutes', o.eta_minutes,
      'status', o.status, 'created_at', o.created_at
    ) into v_my_offer
    from public.help_offers o
   where o.request_id = v_r.id and o.helper_id = v_uid
   order by o.created_at desc limit 1;

  select jsonb_build_object(
      'id', o.id, 'helper_id', o.helper_id,
      'helper', jsonb_build_object(
        'username', hp.username, 'first_name', hp.first_name,
        'avatar_path', hp.avatar_path, 'is_verified', hp.is_verified
      )
    ) into v_accepted
    from public.help_offers o
    join public.profiles hp on hp.id = o.helper_id
   where o.request_id = v_r.id and o.status = 'accepted' limit 1;

  select exists (
    select 1 from public.help_reviews v
     where v.request_id = v_r.id and v.reviewer_id = v_uid
  ) into v_reviewed;

  return public.help_request_public_json(v_r, v_uid, v_exact)
    || jsonb_build_object(
      'requester', (
        select jsonb_build_object(
          'id', p.id, 'username', p.username, 'first_name', p.first_name,
          'avatar_path', p.avatar_path, 'is_verified', p.is_verified,
          'member_since', p.created_at
        ) from public.profiles p where p.id = v_r.user_id
      ),
      'is_mine', v_is_owner,
      'is_accepted_helper', v_is_helper,
      'offers', v_offers,
      'my_offer', v_my_offer,
      'accepted_offer', v_accepted,
      'my_review_done', v_reviewed,
      'can_report', not v_is_owner
    );
end;
$$;

revoke all on function public.help_request_detail(uuid) from public, anon;
grant execute on function public.help_request_detail(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 11. Kişisel listeler
-- ---------------------------------------------------------------------
create or replace function public.help_my_requests(p_scope text default 'active')
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_items jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(item order by item ->> 'created_at' desc), '[]'::jsonb) into v_items
  from (
    select public.help_request_public_json(r, v_uid, true)
        || jsonb_build_object(
             'pending_offers', (select count(*) from public.help_offers o
              where o.request_id = r.id and o.status = 'pending')
           ) as item
      from public.help_requests r
     where r.user_id = v_uid
       and case p_scope
         when 'active' then r.status in ('open','in_progress','review')
         when 'done' then r.status in ('resolved','closed')
         when 'cancelled' then r.status in ('cancelled','expired','admin_closed')
         else true
       end
  ) q;

  return jsonb_build_object('items', v_items);
end;
$$;

revoke all on function public.help_my_requests(text) from public, anon;
grant execute on function public.help_my_requests(text) to authenticated;

create or replace function public.help_my_offers(p_scope text default 'all')
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_items jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(item order by item ->> 'created_at' desc), '[]'::jsonb) into v_items
  from (
    select jsonb_build_object(
        'id', o.id, 'request_id', o.request_id, 'kind', o.kind, 'message', o.message,
        'eta_minutes', o.eta_minutes, 'status', o.status, 'created_at', o.created_at,
        'request', public.help_request_public_json(r, v_uid, false)
          || jsonb_build_object(
               'requester', jsonb_build_object(
                 'username', rp.username, 'first_name', rp.first_name,
                 'avatar_path', rp.avatar_path
               )
             )
      ) as item
      from public.help_offers o
      join public.help_requests r on r.id = o.request_id
      join public.profiles rp on rp.id = r.user_id
     where o.helper_id = v_uid
       and case p_scope
         when 'active' then o.status in ('pending','accepted')
           and r.status in ('open','in_progress','review')
         when 'done' then r.status in ('resolved','closed','cancelled','expired','admin_closed')
           or o.status in ('declined','withdrawn','completed')
         else true
       end
  ) q;

  return jsonb_build_object('items', v_items);
end;
$$;

revoke all on function public.help_my_offers(text) from public, anon;
grant execute on function public.help_my_offers(text) to authenticated;

-- ---------------------------------------------------------------------
-- 12. Yardım teklifi akışı
-- ---------------------------------------------------------------------
create or replace function public.help_offer_create(p_request_id uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_r public.help_requests%rowtype;
  v_id uuid;
  v_kind text;
  v_message text;
  v_eta int;
  v_daily int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select * into v_r from public.help_requests where id = p_request_id for update;
  if not found or v_r.status in ('draft','admin_closed') then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;
  if v_r.user_id = v_uid then
    raise exception 'own_request' using errcode = '22023';
  end if;
  if v_r.status <> 'open' then
    raise exception 'request_not_open' using errcode = '22023';
  end if;
  if public.is_blocked(v_uid, v_r.user_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.profiles where id = v_uid and account_status in ('suspended','deleted')
  ) then
    raise exception 'account_not_allowed' using errcode = '42501';
  end if;

  select count(*) into v_daily from public.help_offers
   where helper_id = v_uid and created_at > now() - interval '24 hours';
  if v_daily >= 20 then
    raise exception 'rate_limited' using errcode = '22023';
  end if;

  v_kind := left(coalesce(nullif(trim(p_payload ->> 'kind'), ''), 'general'), 60);
  v_message := left(nullif(trim(coalesce(p_payload ->> 'message', '')), ''), 400);
  v_eta := nullif(p_payload ->> 'eta_minutes', '')::int;
  if v_eta is not null and (v_eta < 0 or v_eta > 2880) then
    raise exception 'invalid_eta' using errcode = '22023';
  end if;

  insert into public.help_offers (request_id, helper_id, kind, message, eta_minutes, contact_pref)
  values (p_request_id, v_uid, v_kind, v_message, v_eta,
          left(coalesce(nullif(trim(p_payload ->> 'contact_pref'), ''), 'chat'), 10))
  returning id into v_id;

  update public.help_requests
     set offer_count = (select count(*) from public.help_offers o where o.request_id = p_request_id)
   where id = p_request_id;

  perform public.help_log_event(p_request_id, v_uid, 'offer_received', jsonb_build_object('offer_id', v_id));

  perform public.tz_notify(v_r.user_id, v_uid, 'help',
    'Yardım teklifi geldi',
    left(v_r.title, 60) || ' çağrına yeni bir destek teklifi var.',
    'help_request', v_r.id::text, '/help/request/' || v_r.id::text);

  return jsonb_build_object('id', v_id, 'status', 'pending');
exception
  when unique_violation then
    raise exception 'duplicate_offer' using errcode = '22023';
end;
$$;

revoke all on function public.help_offer_create(uuid, jsonb) from public, anon;
grant execute on function public.help_offer_create(uuid, jsonb) to authenticated;

-- Teklif kabul / red (yalnızca çağrı sahibi). Kabul satır kilidiyle
-- yapılır: iki kabul yarışırsa unique index ikincisini durdurur.
create or replace function public.help_offer_respond(p_offer_id uuid, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_o public.help_offers%rowtype;
  v_r public.help_requests%rowtype;
  v_closed int := 0;
  v_rec record;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_action not in ('accept','decline') then
    raise exception 'invalid_action' using errcode = '22023';
  end if;

  select * into v_o from public.help_offers where id = p_offer_id for update;
  if not found then
    raise exception 'offer_not_found' using errcode = 'P0002';
  end if;

  select * into v_r from public.help_requests where id = v_o.request_id for update;
  if v_r.user_id <> v_uid then
    raise exception 'not_owner' using errcode = '42501';
  end if;

  if p_action = 'decline' then
    if v_o.status <> 'pending' then
      return jsonb_build_object('ok', true, 'idempotent', true, 'status', v_o.status);
    end if;
    update public.help_offers set status = 'declined' where id = v_o.id;
    perform public.help_log_event(v_r.id, v_uid, 'offer_declined', jsonb_build_object('offer_id', v_o.id));
    perform public.tz_notify(v_o.helper_id, v_uid, 'help',
      'Yardım teklifin bu çağrı için uygun görülmedi',
      left(v_r.title, 60) || ' çağrısı için teklifin değerlendirildi.',
      'help_request', v_r.id::text, '/help/request/' || v_r.id::text);
    return jsonb_build_object('ok', true, 'status', 'declined');
  end if;

  -- accept
  if v_r.status <> 'open' then
    raise exception 'request_not_open' using errcode = '22023';
  end if;
  if v_o.status = 'accepted' then
    return jsonb_build_object('ok', true, 'idempotent', true, 'status', 'accepted',
                            'helper_id', v_o.helper_id, 'request_id', v_r.id);
  end if;
  if v_o.status <> 'pending' then
    raise exception 'offer_not_pending' using errcode = '22023';
  end if;

  update public.help_offers set status = 'accepted' where id = v_o.id;

  update public.help_requests
     set status = 'in_progress', accepted_offer_id = v_o.id
   where id = v_r.id;

  -- Diğer bekleyen teklifler uygun şekilde kapatılır.
  for v_rec in
    select id, helper_id from public.help_offers
     where request_id = v_r.id and status = 'pending' and id <> v_o.id
  loop
    update public.help_offers set status = 'declined' where id = v_rec.id;
    perform public.tz_notify(v_rec.helper_id, v_uid, 'help',
      'Yardım çağrısı başka bir komşuyla eşleşti',
      left(v_r.title, 60) || ' çağrısı için başka bir teklif kabul edildi.',
      'help_request', v_r.id::text, '/help/request/' || v_r.id::text);
    v_closed := v_closed + 1;
  end loop;

  perform public.help_log_event(v_r.id, v_uid, 'offer_accepted',
    jsonb_build_object('offer_id', v_o.id, 'auto_declined', v_closed));
  perform public.help_log_event(v_r.id, v_uid, 'started');

  perform public.tz_notify(v_o.helper_id, v_uid, 'help',
    'Yardım teklifin kabul edildi',
    'Çağrı sahibiyle uygulama içinden güvenli iletişim kurabilirsin.',
    'help_request', v_r.id::text, '/help/request/' || v_r.id::text);

  return jsonb_build_object('ok', true, 'status', 'accepted',
                          'helper_id', v_o.helper_id, 'request_id', v_r.id,
                          'auto_declined', v_closed);
end;
$$;

revoke all on function public.help_offer_respond(uuid, text) from public, anon;
grant execute on function public.help_offer_respond(uuid, text) to authenticated;

create or replace function public.help_offer_withdraw(p_offer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_o public.help_offers%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  select * into v_o from public.help_offers where id = p_offer_id for update;
  if not found then
    raise exception 'offer_not_found' using errcode = 'P0002';
  end if;
  if v_o.helper_id <> v_uid then
    raise exception 'not_owner' using errcode = '42501';
  end if;
  if v_o.status <> 'pending' then
    return jsonb_build_object('ok', true, 'idempotent', true, 'status', v_o.status);
  end if;
  update public.help_offers set status = 'withdrawn' where id = v_o.id;
  update public.help_requests
     set offer_count = (select count(*) from public.help_offers o
         where o.request_id = v_o.request_id)
   where id = v_o.request_id;
  perform public.help_log_event(v_o.request_id, v_uid, 'offer_withdrawn',
    jsonb_build_object('offer_id', v_o.id));
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.help_offer_withdraw(uuid) from public, anon;
grant execute on function public.help_offer_withdraw(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 13. Çağrı yaşam döngüsü: iptal, yeniden yayınla, çözüm teyidi
-- ---------------------------------------------------------------------
create or replace function public.help_request_cancel(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_r public.help_requests%rowtype;
  v_helper uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  select * into v_r from public.help_requests where id = p_request_id for update;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;
  if v_r.user_id <> v_uid then
    raise exception 'not_owner' using errcode = '42501';
  end if;
  if v_r.status in ('cancelled','expired','resolved','closed','admin_closed') then
    return jsonb_build_object('ok', true, 'idempotent', true, 'status', v_r.status);
  end if;

  select helper_id into v_helper from public.help_offers
   where request_id = v_r.id and status = 'accepted' limit 1;

  update public.help_requests
     set status = 'cancelled', cancelled_at = now(), closed_at = now()
   where id = v_r.id;
  update public.help_offers set status = 'declined'
   where request_id = v_r.id and status = 'pending';

  perform public.help_log_event(v_r.id, v_uid, 'cancelled');

  if v_helper is not null then
    perform public.tz_notify(v_helper, v_uid, 'help',
      'Yardım çağrısı iptal edildi',
      left(v_r.title, 60) || ' çağrısı talep sahibi tarafından kapatıldı.',
      'help_request', v_r.id::text, '/help/request/' || v_r.id::text);
  end if;

  return jsonb_build_object('ok', true, 'status', 'cancelled');
end;
$$;

revoke all on function public.help_request_cancel(uuid) from public, anon;
grant execute on function public.help_request_cancel(uuid) to authenticated;

-- Süresi dolan çağrıyı yeniden yayına alır.
create or replace function public.help_request_reopen(p_request_id uuid, p_ttl_hours integer default 24)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_r public.help_requests%rowtype;
  v_hours int := least(greatest(coalesce(p_ttl_hours, 24), 1), 168);
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  select * into v_r from public.help_requests where id = p_request_id for update;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;
  if v_r.user_id <> v_uid then
    raise exception 'not_owner' using errcode = '42501';
  end if;
  if v_r.status <> 'expired' then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;

  update public.help_requests
     set status = 'open', closed_at = null, expires_at = now() + make_interval(hours => v_hours)
   where id = v_r.id;

  perform public.help_log_event(v_r.id, v_uid, 'reopened');
  return jsonb_build_object('ok', true, 'status', 'open');
end;
$$;

revoke all on function public.help_request_reopen(uuid, integer) from public, anon;
grant execute on function public.help_request_reopen(uuid, integer) to authenticated;

-- Çözüm teyidi. Çift taraflı onay kuralları:
--   * Talep sahibi onayı çözümü tek başına yeterli kılar.
--   * Yardımcı onayı tek başına çözüm oluşturmaz; sahibe onay bildirimi gider.
--   * Yardımcı "tamamlandı" dedikten sonra sahibin "çözülmedi" beyanı
--     çağrıyı moderasyon incelemesine ('review') taşır.
create or replace function public.help_confirm(
  p_request_id uuid,
  p_role text,
  p_outcome text default 'resolved'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_r public.help_requests%rowtype;
  v_is_helper boolean;
  v_notice uuid;
  v_recipients int := 0;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_role not in ('requester','helper') or p_outcome not in ('resolved','still_needed') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  select * into v_r from public.help_requests where id = p_request_id for update;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;

  v_is_helper := exists (
    select 1 from public.help_offers o
     where o.request_id = v_r.id and o.helper_id = v_uid and o.status = 'accepted'
  );

  if p_role = 'requester' then
    if v_r.user_id <> v_uid then
      raise exception 'not_owner' using errcode = '42501';
    end if;

    if p_outcome = 'still_needed' then
      if v_r.helper_confirmed_at is not null then
        -- Çelişkili teyit: moderasyon incelemesine düşer.
        update public.help_requests set status = 'review' where id = v_r.id;
        perform public.help_log_event(v_r.id, v_uid, 'confirm_conflict',
          jsonb_build_object('helper_confirmed_at', v_r.helper_confirmed_at));
        return jsonb_build_object('ok', true, 'status', 'review');
      end if;
      perform public.help_log_event(v_r.id, v_uid, 'still_needed');
      return jsonb_build_object('ok', true, 'status', v_r.status);
    end if;

    -- Talep sahibi onayı → çözüm teyit edildi.
    if v_r.status = 'resolved' then
      return jsonb_build_object('ok', true, 'idempotent', true, 'status', 'resolved');
    end if;
    if v_r.status in ('cancelled','expired','closed','admin_closed','draft') then
      raise exception 'invalid_transition' using errcode = '22023';
    end if;

    update public.help_requests
       set status = 'resolved', resolved_at = now(), closed_at = now(),
           requester_confirmed_at = coalesce(v_r.requester_confirmed_at, now())
     where id = v_r.id;

    perform public.help_log_event(v_r.id, v_uid, 'requester_confirmed');
    perform public.help_log_event(v_r.id, v_uid, 'resolved',
      jsonb_build_object('mutual', v_r.helper_confirmed_at is not null));

    -- Teşekkür duyurusu: UNIQUE(request_id) ikinci duyuruyu engeller.
    insert into public.help_notices (request_id, audience)
    values (v_r.id, v_r.audience)
    on conflict (request_id) do nothing
    returning id into v_notice;

    if v_notice is null then
      select id into v_notice from public.help_notices where request_id = v_r.id;
    end if;

    perform public.help_dispatch_notice(v_notice);

    return jsonb_build_object('ok', true, 'status', 'resolved', 'notice_id', v_notice);
  end if;

  -- helper
  if not v_is_helper then
    raise exception 'not_helper' using errcode = '42501';
  end if;
  if p_outcome <> 'resolved' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if v_r.status <> 'in_progress' then
    if v_r.status = 'resolved' then
      return jsonb_build_object('ok', true, 'idempotent', true, 'status', 'resolved');
    end if;
    raise exception 'invalid_transition' using errcode = '22023';
  end if;

  update public.help_requests
     set helper_confirmed_at = coalesce(v_r.helper_confirmed_at, now())
   where id = v_r.id;

  perform public.help_log_event(v_r.id, v_uid, 'helper_confirmed');
  perform public.help_log_event(v_r.id, v_uid, 'awaiting_confirm');

  perform public.tz_notify(v_r.user_id, v_uid, 'help',
    'Yardım tamamlandı olarak işaretlendi',
    'Yardım eden komşun sürecin tamamlandığını bildirdi. Sorunun çözüldüyse onayla.',
    'help_request', v_r.id::text, '/help/request/' || v_r.id::text);

  return jsonb_build_object('ok', true, 'status', 'awaiting_confirm');
end;
$$;

revoke all on function public.help_confirm(uuid, text, text) from public, anon;
grant execute on function public.help_confirm(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 14. Teşekkür duyurusu dağıtımı (tek sefer + güvenli yeniden deneme)
-- ---------------------------------------------------------------------
create or replace function public.help_dispatch_notice(p_notice_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n public.help_notices%rowtype;
  v_r public.help_requests%rowtype;
  v_recipients int := 0;
begin
  select * into v_n from public.help_notices where id = p_notice_id for update;
  if not found then
    raise exception 'notice_not_found' using errcode = 'P0002';
  end if;
  if v_n.status in ('sent','suppressed') then
    return jsonb_build_object('ok', true, 'idempotent', true, 'status', v_n.status);
  end if;

  select * into v_r from public.help_requests where id = v_n.request_id;
  if not found or v_r.status <> 'resolved' then
    update public.help_notices set status = 'failed', error = 'request_not_resolved'
     where id = v_n.id;
    return jsonb_build_object('ok', false, 'status', 'failed');
  end if;

  begin
    v_recipients := public.help_notify_audience(
      v_r.id, null,
      '💙 Dost Zorda – Güzel Bir Haber',
      'Bir dostumuzun yardım çağrısı topluluğumuzun desteğiyle çözüme ulaştı. '
        || 'Dayanışma gösteren Trabzon halkına teşekkür ederiz.',
      '/help/thanks',
      case when v_r.audience = 'community' then 300 else 150 end
    );
    update public.help_notices
       set status = 'sent', recipients = v_recipients, sent_at = now(), error = null
     where id = v_n.id;
    perform public.help_log_event(v_r.id, null, 'notice_sent',
      jsonb_build_object('recipients', v_recipients));
  exception
    when others then
      update public.help_notices
         set status = 'failed', error = left(sqlerrm, 300)
       where id = v_n.id;
      perform public.help_log_event(v_r.id, null, 'notice_failed',
        jsonb_build_object('error', left(sqlerrm, 200)));
      return jsonb_build_object('ok', false, 'status', 'failed');
  end;

  return jsonb_build_object('ok', true, 'status', 'sent', 'recipients', v_recipients);
end;
$$;

revoke all on function public.help_dispatch_notice(uuid) from public, anon, authenticated;

-- Bekleyen/başarısız duyuruları toplu işler (cron veya yönetici çağrısı).
create or replace function public.help_dispatch_pending_notices(p_limit integer default 20)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n record;
  v_sent int := 0;
  v_failed int := 0;
  v_res jsonb;
begin
  perform public.tz_admin_require('help.moderate', false);
  for v_n in
    select id from public.help_notices
     where status in ('pending','failed')
     order by created_at limit least(greatest(p_limit, 1), 100)
  loop
    v_res := public.help_dispatch_notice(v_n.id);
    if (v_res ->> 'status') = 'sent' then v_sent := v_sent + 1;
    else v_failed := v_failed + 1; end if;
  end loop;
  return jsonb_build_object('sent', v_sent, 'failed', v_failed);
end;
$$;

revoke all on function public.help_dispatch_pending_notices(integer) from public, anon;
grant execute on function public.help_dispatch_pending_notices(integer) to authenticated;

-- Topluluğa açık çözüm duyuruları (anonim: isim/konum yok).
create or replace function public.help_notices_public(p_limit integer default 30, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return jsonb_build_object('items', coalesce((
    select jsonb_agg(item order by item ->> 'resolved_at' desc) from (
      select jsonb_build_object(
          'id', n.id,
          'category', r.category,
          'district', r.district,
          'city', r.city,
          'resolved_at', r.resolved_at,
          'sent_at', n.sent_at
        ) as item
        from public.help_notices n
        join public.help_requests r on r.id = n.request_id
       where n.status = 'sent'
       order by n.sent_at desc
       limit least(greatest(coalesce(p_limit, 30), 1), 100)
       offset greatest(coalesce(p_offset, 0), 0)
    ) q), '[]'::jsonb));
end;
$$;

grant execute on function public.help_notices_public(integer, integer) to authenticated, anon;

-- ---------------------------------------------------------------------
-- 15. Zaman çizelgesi
-- ---------------------------------------------------------------------
create or replace function public.help_timeline(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_r public.help_requests%rowtype;
  v_allowed boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  select * into v_r from public.help_requests where id = p_request_id;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;

  v_allowed := v_r.user_id = v_uid
    or public.has_permission('help.view')
    or exists (select 1 from public.help_offers o
        where o.request_id = v_r.id and o.helper_id = v_uid);
  if not v_allowed then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  return jsonb_build_object('items', coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', e.id, 'event', e.event, 'meta', e.meta, 'at', e.created_at,
        'mine', e.actor_id = v_uid
      ) order by e.id) from public.help_events e
     where e.request_id = v_r.id
  ), '[]'::jsonb));
end;
$$;

revoke all on function public.help_timeline(uuid) from public, anon;
grant execute on function public.help_timeline(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 16. Değerlendirme
-- ---------------------------------------------------------------------
create or replace function public.help_review_submit(
  p_request_id uuid,
  p_helped boolean,
  p_rating smallint default null,
  p_comment text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_r public.help_requests%rowtype;
  v_reviewee uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  select * into v_r from public.help_requests where id = p_request_id;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;
  if v_r.status not in ('in_progress','resolved','closed','review') then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;

  -- Yalnızca talep sahibi veya kabul edilmiş yardımcı değerlendirebilir;
  -- sahte puan üretimi engellenir.
  if v_r.user_id = v_uid then
    select helper_id into v_reviewee from public.help_offers
     where request_id = v_r.id and status = 'accepted' limit 1;
  elsif exists (select 1 from public.help_offers o
     where o.request_id = v_r.id and o.helper_id = v_uid and o.status = 'accepted') then
    v_reviewee := v_r.user_id;
  else
    raise exception 'not_participant' using errcode = '42501';
  end if;

  if p_rating is not null and (p_rating < 1 or p_rating > 5) then
    raise exception 'invalid_rating' using errcode = '22023';
  end if;

  insert into public.help_reviews (request_id, reviewer_id, reviewee_id, helped, rating, comment)
  values (v_r.id, v_uid, v_reviewee, coalesce(p_helped, true), p_rating,
          left(nullif(trim(coalesce(p_comment, '')), ''), 300))
  on conflict (request_id, reviewer_id) do update
    set helped = excluded.helped, rating = excluded.rating, comment = excluded.comment;

  perform public.help_log_event(v_r.id, v_uid, 'review_submitted');
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.help_review_submit(uuid, boolean, smallint, text) from public, anon;
grant execute on function public.help_review_submit(uuid, boolean, smallint, text) to authenticated;

-- ---------------------------------------------------------------------
-- 17. Topluluk dayanışma istatistikleri (gerçek, doğrulanmış veriler)
-- ---------------------------------------------------------------------
create or replace function public.help_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.help_expire_stale();
  return jsonb_build_object(
    'total', (select count(*) from public.help_requests where status <> 'draft'),
    'active', (select count(*) from public.help_requests where status in ('open','in_progress')),
    'resolved', (select count(*) from public.help_requests where status = 'resolved'),
    'helpers', (select count(distinct helper_id) from public.help_offers),
    'completed_processes', (select count(*) from public.help_requests
       where status = 'resolved' and requester_confirmed_at is not null),
    'thanks_sent', (select count(*) from public.help_notices where status = 'sent'),
    'top_districts', coalesce((
      select jsonb_agg(jsonb_build_object('district', d, 'resolved', c))
        from (select r.district as d, count(*) as c
                from public.help_requests r
               where r.status = 'resolved' and r.district is not null
               group by r.district order by c desc limit 5) t
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.help_stats() to authenticated, anon;

-- ---------------------------------------------------------------------
-- 18. Şikâyet hedef türü: 'help_request'
-- ---------------------------------------------------------------------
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
                           'map_share', 'live', 'call', 'room', 'story', 'listing',
                           'caps', 'help_request', 'other') then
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

-- ---------------------------------------------------------------------
-- 19. Yönetim paneli RPC'leri
-- ---------------------------------------------------------------------
create or replace function public.help_admin_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('help.view', false);
  v_today timestamptz := date_trunc('day', now());
begin
  return jsonb_build_object(
    'requests', jsonb_build_object(
      'total', (select count(*) from public.help_requests where status <> 'draft'),
      'active', (select count(*) from public.help_requests where status in ('open','in_progress')),
      'open', (select count(*) from public.help_requests where status = 'open'),
      'in_progress', (select count(*) from public.help_requests where status = 'in_progress'),
      'resolved', (select count(*) from public.help_requests where status = 'resolved'),
      'review', (select count(*) from public.help_requests where status = 'review'),
      'today', (select count(*) from public.help_requests where created_at >= v_today),
      'expired', (select count(*) from public.help_requests where status = 'expired')
    ),
    'offers', jsonb_build_object(
      'total', (select count(*) from public.help_offers),
      'pending', (select count(*) from public.help_offers where status = 'pending'),
      'accepted', (select count(*) from public.help_offers where status = 'accepted')
    ),
    'resolution', jsonb_build_object(
      'rate', (select round(100.0 * count(*) filter (where status = 'resolved')
                 / nullif(count(*) filter (where status not in ('draft','open','in_progress')), 0), 1)
               from public.help_requests),
      'mutual_confirms', (select count(*) from public.help_requests
         where requester_confirmed_at is not null and helper_confirmed_at is not null),
      'conflicts', (select count(*) from public.help_events where event = 'confirm_conflict')
    ),
    'notices', jsonb_build_object(
      'sent', (select count(*) from public.help_notices where status = 'sent'),
      'pending', (select count(*) from public.help_notices where status = 'pending'),
      'failed', (select count(*) from public.help_notices where status = 'failed'),
      'suppressed', (select count(*) from public.help_notices where status = 'suppressed')
    ),
    'reports', jsonb_build_object(
      'help_requests', (select count(*) from public.user_reports where target_type = 'help_request')
    ),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object('category', c, 'count', n) order by n desc)
        from (select category as c, count(*) as n from public.help_requests
               where status <> 'draft' group by category) t
    ), '[]'::jsonb),
    'districts', coalesce((
      select jsonb_agg(jsonb_build_object('district', d, 'count', n) order by n desc)
        from (select district as d, count(*) as n from public.help_requests
               where status <> 'draft' and district is not null group by district) t
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.help_admin_overview() to authenticated;

create or replace function public.help_admin_requests(
  p_status text default null,
  p_category text default null,
  p_district text default null,
  p_query text default null,
  p_limit integer default 30,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('help.view', false);
  v_limit int := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_offset int := greatest(coalesce(p_offset, 0), 0);
  v_total int;
  v_items jsonb;
begin
  select count(*) into v_total
    from public.help_requests r
    join public.profiles p on p.id = r.user_id
   where (p_status is null or p_status = 'all' or r.status = p_status)
     and (p_category is null or p_category = '' or r.category = p_category)
     and (p_district is null or p_district = '' or r.district = p_district)
     and (p_query is null or p_query = ''
       or r.title ilike '%' || p_query || '%'
       or p.username::text ilike '%' || p_query || '%');

  select coalesce(jsonb_agg(item order by item ->> 'created_at' desc), '[]'::jsonb) into v_items
  from (
    select public.help_request_public_json(r, v_uid, true)
        || jsonb_build_object(
             'lat', r.lat, 'lng', r.lng,
             'close_reason', r.close_reason, 'admin_note', r.admin_note,
             'requester', jsonb_build_object(
               'id', p.id, 'username', p.username, 'first_name', p.first_name,
               'last_name', p.last_name, 'account_status', p.account_status
             ),
             'notice', (select jsonb_build_object('id', n.id, 'status', n.status,
                'recipients', n.recipients, 'sent_at', n.sent_at)
               from public.help_notices n where n.request_id = r.id),
             'report_count', (select count(*) from public.user_reports ur
               where ur.target_type = 'help_request' and ur.target_id = r.id::text)
           ) as item
      from public.help_requests r
      join public.profiles p on p.id = r.user_id
     where (p_status is null or p_status = 'all' or r.status = p_status)
       and (p_category is null or p_category = '' or r.category = p_category)
       and (p_district is null or p_district = '' or r.district = p_district)
       and (p_query is null or p_query = ''
         or r.title ilike '%' || p_query || '%'
         or p.username::text ilike '%' || p_query || '%')
     order by r.created_at desc
     limit v_limit offset v_offset
  ) q;

  return jsonb_build_object('items', v_items, 'total', v_total, 'limit', v_limit, 'offset', v_offset);
end;
$$;

grant execute on function public.help_admin_requests(text, text, text, text, integer, integer)
  to authenticated;

-- Yönetici çağrı işlemi: kapat / incelemeye al / yeniden aç /
-- teşekkür duyurusunu engelle ya da tetikle. Her işlem audit log'a düşer.
create or replace function public.help_admin_request_action(
  p_request_id uuid,
  p_action text,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin uuid := public.tz_admin_require('help.moderate', false);
  v_r public.help_requests%rowtype;
  v_notice uuid;
begin
  if p_action not in ('close','review','reopen','resolve','suppress_notice','send_notice') then
    raise exception 'invalid_admin_action' using errcode = '22023';
  end if;

  select * into v_r from public.help_requests where id = p_request_id for update;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;

  if p_action = 'close' then
    if v_r.status in ('resolved','closed','cancelled','admin_closed') then
      raise exception 'invalid_transition' using errcode = '22023';
    end if;
    update public.help_requests
       set status = 'admin_closed', closed_at = now(),
           close_reason = left(coalesce(p_reason, 'admin_closed'), 300)
     where id = v_r.id;
    update public.help_offers set status = 'declined'
     where request_id = v_r.id and status = 'pending';
    perform public.tz_notify(v_r.user_id, null, 'help',
      'Yardım çağrın incelendi',
      'Çağrın Trabzone moderasyonu tarafından yayından kaldırıldı.',
      'help_request', v_r.id::text, '/help/request/' || v_r.id::text);

  elsif p_action = 'review' then
    if v_r.status not in ('open','in_progress') then
      raise exception 'invalid_transition' using errcode = '22023';
    end if;
    update public.help_requests set status = 'review' where id = v_r.id;

  elsif p_action = 'reopen' then
    if v_r.status not in ('review','admin_closed','expired') then
      raise exception 'invalid_transition' using errcode = '22023';
    end if;
    update public.help_requests
       set status = 'open', closed_at = null,
           expires_at = now() + interval '24 hours'
     where id = v_r.id;

  elsif p_action = 'resolve' then
    -- İstisnai müdahale: çelişkili teyitleri yönetici kapatır; normal
    -- çözüm akışının yerine geçmez.
    update public.help_requests
       set status = 'resolved', resolved_at = coalesce(v_r.resolved_at, now()),
           closed_at = now()
     where id = v_r.id;
    insert into public.help_notices (request_id, audience)
    values (v_r.id, v_r.audience)
    on conflict (request_id) do nothing
    returning id into v_notice;
    if v_notice is null then
      select id into v_notice from public.help_notices where request_id = v_r.id;
    end if;
    perform public.help_dispatch_notice(v_notice);

  elsif p_action = 'suppress_notice' then
    update public.help_notices
       set status = 'suppressed', suppressed_by = v_admin,
           suppress_reason = left(coalesce(p_reason, ''), 300)
     where request_id = v_r.id and status in ('pending','failed');

  elsif p_action = 'send_notice' then
    select id into v_notice from public.help_notices where request_id = v_r.id;
    if v_notice is null then
      raise exception 'notice_not_found' using errcode = 'P0002';
    end if;
    perform public.help_dispatch_notice(v_notice);
  end if;

  perform public.help_log_event(v_r.id, v_admin, 'admin_action',
    jsonb_build_object('action', p_action, 'reason', p_reason));

  perform public.tz_admin_audit(
    'help.request.' || p_action, 'Dost Zorda çağrı yönetim işlemi',
    'help_request', p_request_id::text,
    jsonb_build_object('action', p_action, 'reason', p_reason, 'previous_status', v_r.status)
  );

  return jsonb_build_object('ok', true);
end;
$$;

grant execute on function public.help_admin_request_action(uuid, text, text) to authenticated;

create or replace function public.help_admin_notices(
  p_status text default null,
  p_limit integer default 30,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('help.view', false);
begin
  return jsonb_build_object('items', coalesce((
    select jsonb_agg(item order by item ->> 'created_at' desc) from (
      select jsonb_build_object(
          'id', n.id, 'request_id', n.request_id, 'status', n.status,
          'audience', n.audience, 'recipients', n.recipients, 'error', n.error,
          'sent_at', n.sent_at, 'created_at', n.created_at,
          'suppress_reason', n.suppress_reason,
          'title', r.title, 'category', r.category, 'district', r.district,
          'request_status', r.status
        ) as item
        from public.help_notices n
        join public.help_requests r on r.id = n.request_id
       where (p_status is null or p_status = 'all' or n.status = p_status)
       order by n.created_at desc
       limit least(greatest(coalesce(p_limit, 30), 1), 100)
       offset greatest(coalesce(p_offset, 0), 0)
    ) q), '[]'::jsonb));
end;
$$;

grant execute on function public.help_admin_notices(text, integer, integer) to authenticated;
