-- 0449 — Mekân katkısı: öneri takibi, puan, rozet, katkı geçmişi, görevler
--
-- * place_suggestions durumlarına 'reviewing' ve 'needs_information' eklenir;
--   öneri sahibi kendi önerilerini place_my_suggestions ile izler, bilgi
--   istenince place_suggestion_respond ile güncelleyebilir.
-- * place_contributions: onaylanmış mekâna yapılan her katkının kaydı
--   (yer ekleme, fotoğraf, bilgi, ilk check-in, keşif).
-- * user_points_ledger: tek yönlü puan hareket defteri; aynı (kullanıcı,
--   sebep, kaynak) bir kez yazılır — tekrar puan verilemez.
-- * contrib_badges kataloğu + user_contrib_badges: kurallar backend'de
--   tz_contrib_eval_badges ile hesaplanır.
-- * contrib.points / contrib.quests ayarları app_settings'te tutulur; puan
--   değerleri ve görev tanımları panelden değiştirilebilir.
-- * activities trigger'ı: yerli mekânda ilk check-in'de keşif puanı verir.
-- * admin_place_suggestion_review: fotoğrafları place_media'ya aktarır,
--   katkı + puan + rozet işler, 'needs_information' kararı ekler.

begin;

-- ---------------------------------------------------------------------
-- 1. place_suggestions — yeni durumlar
-- ---------------------------------------------------------------------

alter table public.place_suggestions
  drop constraint if exists place_suggestions_status_check;
alter table public.place_suggestions
  add constraint place_suggestions_status_check
  check (status in (
    'pending', 'reviewing', 'approved', 'rejected', 'duplicate',
    'needs_information'
  ));

-- ---------------------------------------------------------------------
-- 2. place_contributions — mekâna yapılan katkılar
-- ---------------------------------------------------------------------

create table if not exists public.place_contributions (
  id          uuid primary key default gen_random_uuid(),
  place_id    uuid not null references public.places (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  kind        text not null,
  source_id   uuid,
  status      text not null default 'approved',
  created_at  timestamptz not null default now(),
  constraint place_contributions_kind_check check (kind in (
    'place_added', 'photo', 'info', 'fix', 'first_checkin', 'discovery'
  )),
  constraint place_contributions_status_check
    check (status in ('approved', 'revoked'))
);

create unique index if not exists place_contributions_dedup_idx
  on public.place_contributions (place_id, user_id, kind, coalesce(source_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists place_contributions_place_idx
  on public.place_contributions (place_id, created_at);
create index if not exists place_contributions_user_idx
  on public.place_contributions (user_id, created_at desc);

alter table public.place_contributions enable row level security;
revoke all on public.place_contributions from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. user_points_ledger — puan hareket defteri
-- ---------------------------------------------------------------------

create table if not exists public.user_points_ledger (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  points      integer not null,
  reason      text not null,
  source_type text,
  source_id   uuid,
  status      text not null default 'granted',
  note        text,
  created_at  timestamptz not null default now(),
  constraint user_points_ledger_reason_check check (reason in (
    'suggestion_approved', 'photo_approved', 'info_completed',
    'fix_approved', 'first_place_checkin', 'discovery_bonus',
    'quest_completed', 'badge_bonus', 'manual'
  )),
  constraint user_points_ledger_status_check
    check (status in ('granted', 'void')),
  constraint user_points_ledger_note_check
    check (note is null or char_length(note) <= 400)
);

-- Aynı sebep + kaynak için ikinci puan yazılamaz (mükerrer kazanç engeli).
create unique index if not exists user_points_ledger_dedup_idx
  on public.user_points_ledger (
    user_id, reason, coalesce(source_type, ''), coalesce(source_id::text, '')
  ) where status = 'granted';
-- Tek seferlik sebepler (örn. 'manual') kaynak alanını doldurarak
-- ayrıştırılır; (user, reason, source) dedup'ı yeterli — ayrıca bir
-- kısmi indeks ilk 'quest_completed' kaydından sonra tüm diğer
-- görev puanlarını da engellerdi.
create index if not exists user_points_ledger_user_idx
  on public.user_points_ledger (user_id, created_at desc);

alter table public.user_points_ledger enable row level security;
revoke all on public.user_points_ledger from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Rozet kataloğu + kazanılan rozetler
-- ---------------------------------------------------------------------

create table if not exists public.contrib_badges (
  code          text primary key,
  title_tr      text not null,
  description_tr text,
  icon          text,
  rule          jsonb not null,
  sort          smallint not null default 0,
  constraint contrib_badges_rule_check check (jsonb_typeof(rule) = 'object')
);

create table if not exists public.user_contrib_badges (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  badge_code text not null references public.contrib_badges (code) on delete cascade,
  earned_at  timestamptz not null default now(),
  primary key (user_id, badge_code)
);

create index if not exists user_contrib_badges_user_idx
  on public.user_contrib_badges (user_id, earned_at desc);

alter table public.contrib_badges enable row level security;
alter table public.user_contrib_badges enable row level security;
revoke all on public.contrib_badges from public, anon;
revoke all on public.user_contrib_badges from public, anon;
-- Katalog herkesçe okunabilir; kazanımlar yalnızca RPC üzerinden.
grant select on public.contrib_badges to authenticated;
grant select on public.user_contrib_badges to authenticated;

insert into public.contrib_badges (code, title_tr, description_tr, icon, rule, sort) values
  ('first_place', 'İlk Mekân Katkısı', 'İlk mekân önerisi onaylandı', 'sparkles-outline', '{"metric":"approved_suggestions","min":1}', 10),
  ('place_hunter', 'Mekân Avcısı', '10 mekân Trabzone''a kazandırıldı', 'locate-outline', '{"metric":"approved_suggestions","min":10}', 20),
  ('place_explorer', 'Mekân Kaşifi', '5 mekân Trabzone''a kazandırıldı', 'compass-outline', '{"metric":"approved_suggestions","min":5}', 15),
  ('trabzon_guide', 'Trabzon Rehberi', '25 mekân Trabzone''a kazandırıldı', 'map-outline', '{"metric":"approved_suggestions","min":25}', 25),
  ('karadeniz_explorer', 'Karadeniz Kaşifi', '25 farklı mekânda check-in', 'navigate-outline', '{"metric":"distinct_checkin_places","min":25}', 30),
  ('local_expert', 'Yerel Keşif Uzmanı', '30 mekân katkısı', 'medal-outline', '{"metric":"contributions","min":30}', 40),
  ('first_photo', 'İlk Fotoğraf Katkısı', 'İlk mekân fotoğrafı onaylandı', 'camera-outline', '{"metric":"approved_media","min":1}', 50),
  ('district_explorer', 'İlçe Kaşifi', '5 farklı ilçede check-in', 'flag-outline', '{"metric":"distinct_checkin_districts","min":5}', 60),
  ('nature_explorer', 'Doğa Kaşifi', '10 farklı doğal alanda check-in', 'leaf-outline', '{"metric":"nature_checkin_places","min":10}', 70),
  ('city_walker', 'Şehir Gezgini', '15 farklı mekânda check-in', 'walk-outline', '{"metric":"distinct_checkin_places","min":15}', 80)
on conflict (code) do nothing;

-- ---------------------------------------------------------------------
-- 5. Ayarlar — puan değerleri + görev tanımları
-- ---------------------------------------------------------------------

insert into public.app_settings (key, value, description_tr, is_public) values (
  'contrib.points',
  $$
  {
    "suggestion_approved": 40,
    "photo_approved": 10,
    "info_completed": 10,
    "fix_approved": 10,
    "first_place_checkin": 20,
    "discovery_bonus": 15
  }
  $$::jsonb,
  'Mekân katkı puan değerleri: sebep → puan. Yalnızca backend okur.',
  false
) on conflict (key) do nothing;

insert into public.app_settings (key, value, description_tr, is_public) values (
  'contrib.quests',
  $$
  [
    {"id":"q_cafe_week","title":"Haftalık kafe turu","description":"Bu hafta 3 farklı kafede check-in yap","icon":"cafe-outline","points":30,"rule":{"type":"category_checkins","category_slug":"kafe","count":3,"window_days":7}},
    {"id":"q_ortahisar5","title":"Ortahisar turu","description":"Ortahisar''da 5 farklı mekânda check-in yap","icon":"business-outline","points":40,"rule":{"type":"district_checkins","district_slug":"ortahisar","count":5}},
    {"id":"q_first_yayla","title":"Yayla keşfi","description":"İlk kez bir yaylada check-in yap","icon":"cloudy-outline","points":25,"rule":{"type":"category_checkins","category_slug":"yayla","count":1}},
    {"id":"q_ten_places","title":"10 mekân keşfi","description":"Trabzon''da 10 farklı mekânda check-in yap","icon":"navigate-circle-outline","points":50,"rule":{"type":"distinct_places","count":10}},
    {"id":"q_add_place","title":"Haritayı büyüt","description":"Trabzone''a yeni bir mekân kazandır","icon":"map-outline","points":60,"rule":{"type":"approved_suggestions","count":1}},
    {"id":"q_photo","title":"Kareleri paylaş","description":"Bir mekâna fotoğraf katkısında bulun","icon":"images-outline","points":20,"rule":{"type":"approved_media","count":1}}
  ]
  $$::jsonb,
  'Mekân keşif görevleri: id, başlık, açıklama, ikon, ödül puanı, ilerleme kuralı.',
  true
) on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- 6. Yardımcılar
-- ---------------------------------------------------------------------

-- Ayardan puan değeri okur (yoksa 0).
create or replace function public.tz_contrib_point(p_reason text)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select nullif(value ->> p_reason, '')::integer
    from public.app_settings where key = 'contrib.points'
  ), 0);
$$;

revoke all on function public.tz_contrib_point(text) from public, anon;
grant execute on function public.tz_contrib_point(text) to service_role;

-- Puan yazar; aynı (kullanıcı, sebep, kaynak) tekrarı sessizce atlanır.
create or replace function public.tz_points_award(
  p_user_id uuid,
  p_reason text,
  p_points integer default null,
  p_source_type text default null,
  p_source_id uuid default null,
  p_note text default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_points integer := coalesce(p_points, public.tz_contrib_point(p_reason), 0);
begin
  if v_points = 0 then
    return false;
  end if;
  insert into public.user_points_ledger
    (user_id, points, reason, source_type, source_id, note)
  values (p_user_id, v_points, p_reason, p_source_type, p_source_id, p_note)
  on conflict do nothing;
  return found;
end;
$$;

revoke all on function public.tz_points_award(uuid, text, integer, text, uuid, text) from public, anon, authenticated;
grant execute on function public.tz_points_award(uuid, text, integer, text, uuid, text) to service_role;

-- Katkı kaydı yazar; aynı (yer, kullanıcı, tür, kaynak) tekrarı atlanır.
create or replace function public.tz_contribution_add(
  p_place_id uuid,
  p_user_id uuid,
  p_kind text,
  p_source_id uuid default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.place_contributions (place_id, user_id, kind, source_id)
  values (p_place_id, p_user_id, p_kind, p_source_id)
  on conflict do nothing;
  return found;
end;
$$;

revoke all on function public.tz_contribution_add(uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.tz_contribution_add(uuid, uuid, text, uuid) to service_role;

-- Kullanıcının katkı istatistikleri (rozet + görev kuralları bunu okur).
create or replace function public.tz_contrib_stats(p_user_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'approved_suggestions', (
      select count(*) from public.place_suggestions s
      where s.submitter_id = p_user_id and s.status = 'approved'),
    'approved_media', (
      select count(*) from public.place_media m
      where m.uploader_id = p_user_id and m.status = 'approved'),
    'contributions', (
      select count(*) from public.place_contributions c
      where c.user_id = p_user_id and c.status = 'approved'),
    'distinct_checkin_places', (
      select count(distinct a.place_id) from public.activities a
      where a.user_id = p_user_id and a.place_id is not null),
    'distinct_checkin_districts', (
      select count(distinct p.district_id) from public.activities a
      join public.places p on p.id = a.place_id
      where a.user_id = p_user_id and a.place_id is not null),
    'nature_checkin_places', (
      select count(distinct a.place_id) from public.activities a
      join public.places p on p.id = a.place_id
      join public.place_category_relations r on r.place_id = p.id
      join public.place_categories pc on pc.id = r.category_id
      where a.user_id = p_user_id
        and pc.slug in (
          'yayla','sahil','plaj','park','mesire-alani','selale','gol',
          'dag','seyir-noktasi','kamp-alani'
        ))
  );
$$;

revoke all on function public.tz_contrib_stats(uuid) from public, anon;
grant execute on function public.tz_contrib_stats(uuid) to authenticated, service_role;

-- Rozetleri değerlendirir; yeni kazanılanları işler (idempotent).
create or replace function public.tz_contrib_eval_badges(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stats jsonb := public.tz_contrib_stats(p_user_id);
  v_badge record;
  v_new integer := 0;
begin
  for v_badge in
    select code, title_tr, rule from public.contrib_badges
    where not exists (
      select 1 from public.user_contrib_badges b
      where b.user_id = p_user_id and b.badge_code = contrib_badges.code)
  loop
    if coalesce((v_stats ->> (v_badge.rule ->> 'metric'))::integer, 0)
       >= coalesce((v_badge.rule ->> 'min')::integer, 0)
    then
      insert into public.user_contrib_badges (user_id, badge_code)
      values (p_user_id, v_badge.code) on conflict do nothing;
      if found then
        v_new := v_new + 1;
        perform public.tz_notify(
          p_user_id, null, 'system', 'Yeni rozet kazandın',
          left(v_badge.title_tr || ' rozetini kazandın.', 400),
          'badge', v_badge.code, '/checkin-world'
        );
      end if;
    end if;
  end loop;
  return v_new;
end;
$$;

revoke all on function public.tz_contrib_eval_badges(uuid) from public, anon, authenticated;
grant execute on function public.tz_contrib_eval_badges(uuid) to service_role;

-- ---------------------------------------------------------------------
-- 7. Kullanıcı RPC'leri
-- ---------------------------------------------------------------------

-- Önerilerim: kullanıcı kendi önerilerini durumlarıyla izler.
create or replace function public.place_my_suggestions(
  p_limit integer default 40,
  p_offset integer default 0
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'status', s.status, 'payload', s.payload,
        'review_note', s.review_note, 'created_place_id', s.created_place_id,
        'place_name', (select p.name from public.places p where p.id = s.created_place_id),
        'created_at', s.created_at, 'reviewed_at', s.reviewed_at
      ) order by s.created_at desc)
      from (
        select * from public.place_suggestions
        where submitter_id = public.tz_require_uid()
        order by created_at desc
        limit least(greatest(coalesce(p_limit, 40), 1), 100)
        offset greatest(coalesce(p_offset, 0), 0)
      ) s
    ), '[]'::jsonb),
    'total', (
      select count(*) from public.place_suggestions
      where submitter_id = public.tz_require_uid()
    )
  );
$$;

revoke all on function public.place_my_suggestions(integer, integer) from public, anon;
grant execute on function public.place_my_suggestions(integer, integer) to authenticated;

-- Bilgi istenen öneriyi kullanıcı günceller; durum yeniden 'pending' olur.
create or replace function public.place_suggestion_respond(
  p_id uuid,
  p_updates jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_s public.place_suggestions%rowtype;
  v_payload jsonb;
begin
  select * into v_s from public.place_suggestions where id = p_id;
  if not found or v_s.submitter_id <> v_uid then
    raise exception 'suggestion_not_found' using errcode = 'P0002';
  end if;
  if v_s.status <> 'needs_information' then
    raise exception 'invalid_status' using errcode = '22023';
  end if;

  v_payload := v_s.payload;
  -- Yalnızca güvenli alanlar güncellenebilir.
  if p_updates ? 'description' then
    v_payload := jsonb_set(v_payload, '{description}',
      to_jsonb(nullif(btrim(coalesce(p_updates ->> 'description', '')), '')));
  end if;
  if p_updates ? 'phone' then
    v_payload := jsonb_set(v_payload, '{phone}',
      to_jsonb(nullif(btrim(coalesce(p_updates ->> 'phone', '')), '')));
  end if;
  if p_updates ? 'website' then
    v_payload := jsonb_set(v_payload, '{website}',
      to_jsonb(nullif(btrim(coalesce(p_updates ->> 'website', '')), '')));
  end if;
  if p_updates ? 'address' then
    v_payload := jsonb_set(v_payload, '{address}',
      to_jsonb(nullif(btrim(coalesce(p_updates ->> 'address', '')), '')));
  end if;
  if p_updates ? 'response_note' then
    v_payload := jsonb_set(v_payload, '{response_note}',
      to_jsonb(left(coalesce(p_updates ->> 'response_note', ''), 600)));
  end if;

  update public.place_suggestions
     set payload = v_payload, status = 'pending', updated_at = now()
   where id = p_id;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.place_suggestion_respond(uuid, jsonb) from public, anon;
grant execute on function public.place_suggestion_respond(uuid, jsonb) to authenticated;

-- Mekân katkıcıları: "Bu mekânı Trabzone'a kazandıran" + katkı sayıları.
create or replace function public.place_contributors(p_place_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'added_by', (
      select jsonb_build_object(
        'username', pr.username,
        'display_name', nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''),
        'avatar_path', pr.avatar_path
      )
      from public.places p
      join public.profiles pr on pr.id = p.created_by
      where p.id = p_place_id and p.data_source = 'trabzone_user'
    ),
    'contributors', coalesce((
      select jsonb_agg(jsonb_build_object(
        'username', pr.username,
        'display_name', nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''),
        'avatar_path', pr.avatar_path,
        'kind', c.kind, 'created_at', c.created_at
      ) order by c.created_at)
      from (
        select * from public.place_contributions c
        where c.place_id = p_place_id and c.status = 'approved'
          and c.kind <> 'first_checkin'
        order by c.created_at limit 20
      ) c join public.profiles pr on pr.id = c.user_id
    ), '[]'::jsonb)
  )
  where exists (select 1 from public.places p where p.id = p_place_id and p.status = 'published');
$$;

revoke all on function public.place_contributors(uuid) from public, anon;
grant execute on function public.place_contributors(uuid) to authenticated;

-- Check-in geçmişi + keşif istatistikleri (Check-in Dünyam ekranı).
create or replace function public.my_checkin_history(
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'post_id', h.post_id, 'created_at', h.created_at,
        'ended_at', h.ended_at, 'expires_at', h.expires_at,
        'is_active', (h.ended_at is null and h.expires_at > now()),
        'place_id', h.place_id, 'place_label', h.place_label,
        'place_name', h.place_name, 'district', h.district,
        'category_slug', h.category_slug, 'category_name', h.category_name,
        'items', h.items,
        'first_at_place', h.first_at_place
      ) order by h.created_at desc)
      from (
        select
          a.post_id, a.created_at, a.ended_at, a.expires_at,
          a.place_id, a.place_label, a.items,
          p.name as place_name,
          d.name as district,
          pc.slug as category_slug, pc.name as category_name,
          (a.created_at = min(a.created_at) over (
            partition by a.user_id, a.place_id)) as first_at_place
        from public.activities a
        left join public.places p on p.id = a.place_id
        left join public.districts d on d.id = p.district_id
        left join public.place_categories pc on pc.id = p.category_id
        where a.user_id = public.tz_require_uid()
        order by a.created_at desc
        limit least(greatest(coalesce(p_limit, 50), 1), 100)
        offset greatest(coalesce(p_offset, 0), 0)
      ) h
    ), '[]'::jsonb),
    'stats', public.tz_contrib_stats(public.tz_require_uid()),
    'total', (
      select count(*) from public.activities a
      where a.user_id = public.tz_require_uid()
    )
  );
$$;

revoke all on function public.my_checkin_history(integer, integer) from public, anon;
grant execute on function public.my_checkin_history(integer, integer) to authenticated;

-- Katkı özeti: puan, rozetler, görev ilerlemesi (Check-in Dünyam).
create or replace function public.contrib_overview()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_stats jsonb := public.tz_contrib_stats(v_uid);
  v_quests jsonb := '[]'::jsonb;
  v_quest jsonb;
  v_rule jsonb;
  v_progress integer;
  v_done boolean;
begin
  -- Görev ilerlemesi; hedefi aşanlar için puan bir kez yazılır (dedup).
  for v_quest in
    select value from jsonb_array_elements(
      coalesce((
        select value from public.app_settings where key = 'contrib.quests'
      ), '[]'::jsonb))
  loop
    v_rule := v_quest -> 'rule';
    v_progress := case v_rule ->> 'type'
      when 'distinct_places' then coalesce((v_stats ->> 'distinct_checkin_places')::integer, 0)
      when 'approved_suggestions' then coalesce((v_stats ->> 'approved_suggestions')::integer, 0)
      when 'approved_media' then coalesce((v_stats ->> 'approved_media')::integer, 0)
      when 'district_checkins' then coalesce((
        select count(distinct a.place_id) from public.activities a
        join public.places p on p.id = a.place_id
        join public.districts d on d.id = p.district_id
        where a.user_id = v_uid and a.place_id is not null
          and d.slug = v_rule ->> 'district_slug'), 0)
      when 'category_checkins' then coalesce((
        select count(distinct a.place_id) from public.activities a
        join public.places p on p.id = a.place_id
        join public.place_category_relations r on r.place_id = p.id
        join public.place_categories pc on pc.id = r.category_id
        where a.user_id = v_uid
          and pc.slug = v_rule ->> 'category_slug'
          and (v_rule ->> 'window_days' is null
               or a.created_at > now() - (v_rule ->> 'window_days')::integer * interval '1 day')), 0)
      else 0
    end;
    v_done := v_progress >= coalesce((v_rule ->> 'count')::integer, 1);
    if v_done then
      -- Görev kimliği source_type'a gömülür: her görev yalnızca bir kez
      -- puanlandırılır, farklı görevler dedup anahtarını çakıştırmaz.
      perform public.tz_points_award(
        v_uid, 'quest_completed', coalesce((v_quest ->> 'points')::integer, 0),
        'quest:' || left(coalesce(v_quest ->> 'id', ''), 60), null,
        left(coalesce(v_quest ->> 'title', ''), 120));
    end if;
    v_quests := v_quests || jsonb_build_object(
      'id', v_quest ->> 'id',
      'title', v_quest ->> 'title',
      'description', v_quest ->> 'description',
      'icon', v_quest ->> 'icon',
      'points', coalesce((v_quest ->> 'points')::integer, 0),
      'target', coalesce((v_rule ->> 'count')::integer, 1),
      'progress', v_progress,
      'done', v_done
    );
  end loop;

  perform public.tz_contrib_eval_badges(v_uid);

  return jsonb_build_object(
    'points', coalesce((
      select sum(points) from public.user_points_ledger
      where user_id = v_uid and status = 'granted'), 0),
    'stats', v_stats,
    'badges', coalesce((
      select jsonb_agg(jsonb_build_object(
        'code', b.badge_code, 'title', cb.title_tr, 'description', cb.description_tr,
        'icon', cb.icon, 'earned_at', b.earned_at
      ) order by b.earned_at desc)
      from public.user_contrib_badges b
      join public.contrib_badges cb on cb.code = b.badge_code
      where b.user_id = v_uid
    ), '[]'::jsonb),
    'quests', v_quests,
    'recent_points', coalesce((
      select jsonb_agg(jsonb_build_object(
        'points', l.points, 'reason', l.reason, 'note', l.note,
        'created_at', l.created_at
      ) order by l.created_at desc)
      from (
        select * from public.user_points_ledger
        where user_id = v_uid order by created_at desc limit 15
      ) l
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.contrib_overview() from public, anon;
grant execute on function public.contrib_overview() to authenticated;

-- ---------------------------------------------------------------------
-- 8. Check-in tetikleyicisi: ilk mekân keşfi + keşif bonusu
-- ---------------------------------------------------------------------

create or replace function public.tz_contrib_on_checkin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_place public.places%rowtype;
  v_first boolean;
begin
  if new.place_id is null then
    return new;
  end if;

  select * into v_place from public.places where id = new.place_id;
  if not found then
    return new;
  end if;

  -- Kullanıcının bu mekândaki ilk check-in'i mi?
  v_first := not exists (
    select 1 from public.activities a
    where a.user_id = new.user_id and a.place_id = new.place_id
      and a.post_id <> new.post_id
  );

  if v_first then
    perform public.tz_contribution_add(new.place_id, new.user_id, 'first_checkin', new.post_id);
    perform public.tz_points_award(
      new.user_id, 'first_place_checkin', null, 'activity', new.post_id);
    -- Topluluk katkısıyla eklenen taze mekâna keşif bonusu.
    if v_place.data_source = 'trabzone_user'
       and v_place.created_at > now() - interval '60 days'
       and v_place.created_by is distinct from new.user_id
    then
      perform public.tz_contribution_add(new.place_id, new.user_id, 'discovery', new.post_id);
      perform public.tz_points_award(
        new.user_id, 'discovery_bonus', null, 'activity', new.post_id);
    end if;
    perform public.tz_contrib_eval_badges(new.user_id);
  end if;

  return new;
end;
$$;

drop trigger if exists contrib_on_checkin on public.activities;
create trigger contrib_on_checkin
  after insert on public.activities
  for each row execute function public.tz_contrib_on_checkin();

-- ---------------------------------------------------------------------
-- 9. Admin: öneri inceleme — foto aktarımı, katkı + puan, yeni kararlar
-- ---------------------------------------------------------------------

create or replace function public.admin_place_suggestion_review(
  p_id uuid,
  p_decision text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := public.tz_admin_require('map.moderate');
  v_suggestion public.place_suggestions%rowtype;
  v_district public.districts%rowtype;
  v_city public.cities%rowtype;
  v_category public.place_categories%rowtype;
  v_name text;
  v_lat double precision;
  v_lng double precision;
  v_place public.places%rowtype;
  v_photo jsonb;
  v_photo_count integer := 0;
begin
  if p_decision not in ('approve', 'reject', 'duplicate', 'needs_information', 'reviewing') then
    raise exception 'invalid_decision' using errcode = '22023';
  end if;

  select * into v_suggestion from public.place_suggestions where id = p_id;
  if not found then
    raise exception 'suggestion_not_found' using errcode = 'P0002';
  end if;
  if v_suggestion.status not in ('pending', 'reviewing', 'needs_information') then
    raise exception 'already_reviewed' using errcode = '22023';
  end if;

  -- Ara durumlar: incelemede / ek bilgi istendi.
  if p_decision in ('reviewing', 'needs_information') then
    update public.place_suggestions
       set status = p_decision,
           review_note = nullif(btrim(coalesce(p_note, '')), ''),
           reviewed_by = v_uid, reviewed_at = now()
     where id = p_id;

    perform public.tz_notify(
      v_suggestion.submitter_id, null, 'system',
      case when p_decision = 'needs_information'
           then 'Mekân önerin için ek bilgi gerekli'
           else 'Mekân önerin inceleniyor' end,
      left(case when p_decision = 'needs_information'
                then coalesce(nullif(btrim(p_note), ''), 'Önerini tamamlamak için güncelle.')
                else 'Önerin yönetim ekibi tarafından değerlendiriliyor.' end, 400),
      'place_suggestion', p_id::text, '/places/my-suggestions'
    );

    perform public.tz_admin_audit(
      'map.suggestion_' || p_decision, 'İşletme önerisi durumu güncellendi',
      'place_suggestion', p_id::text,
      jsonb_build_object('decision', p_decision, 'note', left(coalesce(p_note, ''), 400))
    );

    return jsonb_build_object('ok', true, 'status', p_decision);
  end if;

  if p_decision = 'approve' then
    v_name := nullif(btrim(coalesce(v_suggestion.payload ->> 'name', '')), '');
    v_lat := nullif(v_suggestion.payload ->> 'lat', '')::double precision;
    v_lng := nullif(v_suggestion.payload ->> 'lng', '')::double precision;

    if v_name is null or char_length(v_name) < 2 or char_length(v_name) > 140 then
      raise exception 'invalid_name' using errcode = '22023';
    end if;
    if not public.tz_in_trabzon_bbox(v_lat, v_lng) then
      raise exception 'outside_service_area' using errcode = '22023';
    end if;

    select * into v_district from public.districts
    where id = nullif(v_suggestion.payload ->> 'district_id', '')::bigint;
    if not found then
      raise exception 'invalid_district' using errcode = '22023';
    end if;
    select * into v_city from public.cities where id = v_district.city_id;

    select * into v_category from public.place_categories
    where slug = nullif(btrim(coalesce(v_suggestion.payload ->> 'category_slug', '')), '');

    insert into public.places (
      created_by, owner_id, name, description, category_id,
      city_id, district_id, neighborhood_id, address, lat, lng,
      phone, website, status, verification_status, data_source
    ) values (
      v_suggestion.submitter_id, null, v_name,
      nullif(btrim(coalesce(v_suggestion.payload ->> 'description', '')), ''),
      v_category.id, v_city.id, v_district.id,
      nullif(v_suggestion.payload ->> 'neighborhood_id', '')::bigint,
      nullif(btrim(coalesce(v_suggestion.payload ->> 'address', '')), ''),
      v_lat, v_lng,
      nullif(btrim(coalesce(v_suggestion.payload ->> 'phone', '')), ''),
      nullif(btrim(coalesce(v_suggestion.payload ->> 'website', '')), ''),
      'published', 'unverified', 'trabzone_user'
    ) returning * into v_place;

    if v_category.id is not null then
      insert into public.place_category_relations (place_id, category_id)
      values (v_place.id, v_category.id)
      on conflict do nothing;
    end if;

    -- Öneri fotoğrafları place_media'ya taşınır; medya kuyruğunda onaylanır.
    for v_photo in
      select value from jsonb_array_elements(
        coalesce(v_suggestion.payload -> 'photos', '[]'::jsonb))
    loop
      if v_photo ->> 'storage_path' is not null then
        insert into public.place_media (
          place_id, uploader_id, kind, storage_path, status
        ) values (
          v_place.id, v_suggestion.submitter_id, 'image',
          v_photo ->> 'storage_path', 'approved'
        ) on conflict do nothing;
        v_photo_count := v_photo_count + 1;
      end if;
    end loop;
    update public.places set photo_count = v_photo_count where id = v_place.id;

    update public.place_suggestions
       set status = 'approved', review_note = nullif(btrim(coalesce(p_note, '')), ''),
           reviewed_by = v_uid, reviewed_at = now(), created_place_id = v_place.id
     where id = p_id;

    -- Katkı + puanlar + rozet değerlendirmesi.
    perform public.tz_contribution_add(v_place.id, v_suggestion.submitter_id, 'place_added', p_id);
    perform public.tz_points_award(
      v_suggestion.submitter_id, 'suggestion_approved', null, 'suggestion', p_id,
      left(v_name, 120));
    if v_photo_count > 0 then
      perform public.tz_contribution_add(v_place.id, v_suggestion.submitter_id, 'photo', p_id);
      perform public.tz_points_award(
        v_suggestion.submitter_id, 'photo_approved', null, 'suggestion', p_id,
        left(v_name, 120));
    end if;
    perform public.tz_contrib_eval_badges(v_suggestion.submitter_id);

    perform public.tz_notify(
      v_suggestion.submitter_id, null, 'system', 'İşletme önerin yayınlandı',
      left(v_name || ' haritada yayınlandı. Katkı puanın hesabına işlendi.', 400),
      'place', v_place.id::text, '/places/' || v_place.id::text
    );

    perform public.tz_admin_audit(
      'map.suggestion_approved', 'İşletme önerisi onaylandı', 'place_suggestion', p_id::text,
      jsonb_build_object('place_id', v_place.id, 'name', v_name)
    );

    return jsonb_build_object('ok', true, 'place_id', v_place.id);
  end if;

  update public.place_suggestions
     set status = case when p_decision = 'duplicate' then 'duplicate' else 'rejected' end,
         review_note = nullif(btrim(coalesce(p_note, '')), ''),
         reviewed_by = v_uid, reviewed_at = now()
   where id = p_id;

  perform public.tz_notify(
    v_suggestion.submitter_id, null, 'system', 'İşletme önerisi incelendi',
    left(case when p_decision = 'duplicate' then 'Benzer bir kayıt bulundu.' else 'Öneri reddedildi.' end, 400),
    'place_suggestion', p_id::text, '/places/my-suggestions'
  );

  perform public.tz_admin_audit(
    'map.suggestion_rejected', 'İşletme önerisi reddedildi', 'place_suggestion', p_id::text,
    jsonb_build_object('decision', p_decision, 'note', left(coalesce(p_note, ''), 400))
  );

  return jsonb_build_object('ok', true, 'status', p_decision);
end;
$$;

revoke all on function public.admin_place_suggestion_review(uuid, text, text) from public, anon;
grant execute on function public.admin_place_suggestion_review(uuid, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 10. Admin: katkı merkezi sorguları
-- ---------------------------------------------------------------------

create or replace function public.admin_contrib_overview()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'points_granted', coalesce((
      select sum(points) from public.user_points_ledger where status = 'granted'), 0),
    'contributors', (
      select count(distinct user_id) from public.user_points_ledger
      where status = 'granted'),
    'contributions', (
      select count(*) from public.place_contributions where status = 'approved'),
    'badges_earned', (select count(*) from public.user_contrib_badges),
    'suggestions', (
      select jsonb_build_object(
        'pending', count(*) filter (where status = 'pending'),
        'reviewing', count(*) filter (where status = 'reviewing'),
        'needs_information', count(*) filter (where status = 'needs_information'),
        'approved', count(*) filter (where status = 'approved'),
        'rejected', count(*) filter (where status = 'rejected'),
        'duplicate', count(*) filter (where status = 'duplicate'))
      from public.place_suggestions)
  )
  where public.tz_admin_require('map.view') is not null;
$$;

revoke all on function public.admin_contrib_overview() from public, anon;
grant execute on function public.admin_contrib_overview() to authenticated, service_role;

create or replace function public.admin_contrib_ledger(
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', l.id, 'user_id', l.user_id,
        'username', (select p.username from public.profiles p where p.id = l.user_id),
        'points', l.points, 'reason', l.reason, 'source_type', l.source_type,
        'status', l.status, 'note', l.note, 'created_at', l.created_at
      ) order by l.created_at desc)
      from (
        select * from public.user_points_ledger
        order by created_at desc
        limit least(greatest(coalesce(p_limit, 50), 1), 200)
        offset greatest(coalesce(p_offset, 0), 0)
      ) l
    ), '[]'::jsonb),
    'total', (select count(*) from public.user_points_ledger)
  )
  where public.tz_admin_require('map.view') is not null;
$$;

revoke all on function public.admin_contrib_ledger(integer, integer) from public, anon;
grant execute on function public.admin_contrib_ledger(integer, integer) to authenticated, service_role;

create or replace function public.admin_contrib_contributions(
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'place_id', c.place_id,
        'place_name', (select p.name from public.places p where p.id = c.place_id),
        'user_id', c.user_id,
        'username', (select p.username from public.profiles p where p.id = c.user_id),
        'kind', c.kind, 'status', c.status, 'created_at', c.created_at
      ) order by c.created_at desc)
      from (
        select * from public.place_contributions
        order by created_at desc
        limit least(greatest(coalesce(p_limit, 50), 1), 200)
        offset greatest(coalesce(p_offset, 0), 0)
      ) c
    ), '[]'::jsonb),
    'total', (select count(*) from public.place_contributions)
  )
  where public.tz_admin_require('map.view') is not null;
$$;

revoke all on function public.admin_contrib_contributions(integer, integer) from public, anon;
grant execute on function public.admin_contrib_contributions(integer, integer) to authenticated, service_role;

commit;
