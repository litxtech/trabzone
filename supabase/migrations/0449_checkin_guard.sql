-- 0449: Check-in kötüye kullanım koruması + özellik bazlı ban sistemi
--
-- Kullanıcı aynı anda birden fazla mekânda check-in'li olabilir; ancak
-- "Ben Buradayım" (activity_create) 2 dakika içinde 5 kez denendiğinde
-- check-in özelliği kademeli olarak kısıtlanır:
--
--   1. ihlal → 1 saat
--   2. ihlal → 1 gün
--   3. ihlal → 30 gün
--   4.+ ihlal → kalıcı
--
-- Sayaç son 90 günde temiz kalırsa sıfırlanır (tekrar 1 saatle başlar).
-- Kısıtlama yalnızca check-in özelliğini etkiler; hesap askıya alınmaz.
--
-- admin_user_flags hesap geneli yaptırımları için kalır; özellik
-- kısıtlamaları user_feature_bans tablosunda izlenir — her kayıt
-- kaynağı (auto/admin), seviyeyi, gerekçeyi ve kaldırılma bilgisini taşır.
--
-- Süresi dolan kısıtlamalar feature_ban_expiry_sweep (pg_cron, 15 dk)
-- ile otomatik kaldırılır ve kullanıcıya bildirim gönderilir.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Özellik bazlı kısıtlama/ban kayıtları
-- ---------------------------------------------------------------------------

create table if not exists public.user_feature_bans (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  feature       text not null,
  level         integer not null default 0,
  banned_until  timestamptz,
  reason        text not null,
  source        text not null default 'auto' check (source in ('auto', 'admin')),
  evidence      jsonb not null default '{}'::jsonb,
  created_by    uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  lifted_at     timestamptz,
  lifted_by     uuid references auth.users(id) on delete set null,
  lift_note     text
);

comment on table public.user_feature_bans is
  'Ozellik bazli kullanici kisitlamalari (or. check-in spam korumasi). '
  'banned_until null + lifted_at null = kalici kisitlama.';

create index if not exists user_feature_bans_active_idx
  on public.user_feature_bans (user_id, feature)
  where lifted_at is null;
create index if not exists user_feature_bans_created_idx
  on public.user_feature_bans (created_at desc);

alter table public.user_feature_bans enable row level security;
revoke all on public.user_feature_bans from anon, authenticated;

-- Kullanıcının kendi geçmişine düşmesi için olay tipleri.
insert into public.activity_event_types
  (code, category, default_visibility, is_user_visible, description)
values
  ('checkin.banned',      'account_security', 'user', true, 'Check-in ozelligi gecici olarak kisitlandi'),
  ('checkin.ban_lifted',  'account_security', 'user', true, 'Check-in kisitlamasi kaldirildi')
on conflict do nothing;

insert into public.activity_event_templates (event_type, locale, title, body)
values
  ('checkin.banned',     'tr', 'Check-in kısıtlaması',
   'Check-in özelliğin topluluk kuralları nedeniyle kısıtlandı.'),
  ('checkin.ban_lifted', 'tr', 'Check-in kısıtlaması kaldırıldı',
   'Check-in kısıtlaman kaldırıldı. Lütfen topluluk kurallarına daha dikkatli ol.')
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 2. Check-in koruma kapısı (activity_create tarafından çağrılır)
-- ---------------------------------------------------------------------------

create or replace function public.tz_checkin_guard(p_uid uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ban    public.user_feature_bans%rowtype;
  v_recent integer;
  v_prior  integer;
  v_level  integer;
  v_until  timestamptz;
  v_span   text;
  v_body   text;
begin
  -- Aktif kısıtlama varken her deneme reddedilir; yeni ban üretmez.
  select * into v_ban
    from public.user_feature_bans b
   where b.user_id = p_uid
     and b.feature = 'checkin'
     and b.lifted_at is null
     and (b.banned_until is null or b.banned_until > now())
   order by b.created_at desc
   limit 1;

  if found then
    raise exception 'checkin_banned' using errcode = '42501';
  end if;

  -- Kayan pencere: son 2 dakikada oluşturulan aktivite sayısı.
  select count(*) into v_recent
    from public.activities a
   where a.user_id = p_uid
     and a.created_at > now() - interval '2 minutes';

  -- 5. check-in denemesi kısıtlamayı tetikler; önceki 4 tanesi geçer.
  if v_recent < 4 then
    return;
  end if;

  -- Kademelendirme: son 90 günde otomatik ceza sayısı.
  -- 0 → 1 saat, 1 → 1 gün, 2 → 30 gün, 3+ → kalıcı.
  select count(*) into v_prior
    from public.user_feature_bans b
   where b.user_id = p_uid
     and b.feature = 'checkin'
     and b.source = 'auto'
     and b.created_at > now() - interval '90 days';

  v_level := least(v_prior + 1, 4);

  v_until := case v_level
    when 1 then now() + interval '1 hour'
    when 2 then now() + interval '1 day'
    when 3 then now() + interval '30 days'
    else null
  end;

  v_span := case v_level
    when 1 then '1 saat'
    when 2 then '1 gün'
    when 3 then '30 gün'
    else 'kalıcı'
  end;

  insert into public.user_feature_bans
    (user_id, feature, level, banned_until, reason, source, evidence)
  values (
    p_uid, 'checkin', v_level, v_until,
    '2 dakika içinde 5 check-in denemesi',
    'auto',
    jsonb_build_object(
      'window_minutes', 2,
      'threshold', 5,
      'recent_count', v_recent,
      'prior_auto_bans_90d', v_prior
    )
  );

  v_body := '2 dakika içinde birden fazla mekânda check-in paylaşmaya çalıştığın '
    || 'için check-in özelliğin ' || v_span
    || case when v_level = 4 then ' olarak kısıtlandı.' else ' süreyle kısıtlandı.' end
    || ' Tekrarında ceza üst kademeye çıkar. Lütfen topluluk kurallarına uy.';

  perform public.tz_notify(
    p_uid, null, 'security',
    'Check-in kısıtlaması', left(v_body, 500),
    'activity', p_uid::text, '/checkin'
  );

  perform public.safety_log_activity(p_uid, 'checkin.banned',
    jsonb_build_object('level', v_level, 'span', v_span), 'system');

  raise exception 'checkin_banned' using errcode = '42501';
end;
$$;

revoke all on function public.tz_checkin_guard(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. activity_create: koruma kapısı + çoklu mekân check-in'i
--
--    Kaynak: 0416_kullanim_hakki_abonelik.sql + 0446 feed_create_post 7 arg.
--    Değişen iki nokta:
--      a) başta tz_checkin_guard (aktif kısıtlama + 5 check-in/2 dk).
--      b) "kullanıcı başına tek aktif aktivite" kuralı yerine aynı
--         mekândaki eski check-in yenilenir; farklı mekânlardaki
--         check-in'ler açık kalır (çoklu eşzamanlı check-in).
-- ---------------------------------------------------------------------------

create or replace function public.activity_create(
  p_items           jsonb,
  p_body            text default null,
  p_media           jsonb default '[]'::jsonb,
  p_visibility      text default 'public',
  p_place_label     text default null,
  p_place_lat       double precision default null,
  p_place_lng       double precision default null,
  p_share_location  boolean default false,
  p_duration_minutes integer default 180,
  p_place_id        uuid default null,
  p_hide_profile    boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := public.tz_require_uid();
  v_post_id  uuid;
  v_duration integer := p_duration_minutes;
  v_label    text := nullif(trim(coalesce(p_place_label, '')), '');
  v_body     text := nullif(trim(coalesce(p_body, '')), '');
  v_lat      double precision;
  v_lng      double precision;
  v_place    public.places%rowtype;
  v_expires  timestamptz;
begin
  -- Check-in kısıtlaması ve 2 dk/5 deneme koruması en başta çalışır.
  perform public.tz_checkin_guard(v_uid);

  perform public.tz_require_supporter(v_uid);
  perform public.activity_validate_items(p_items);

  -- null süre = süresiz aktivite; sayısal değerler izinli listeyle sınırlı.
  if v_duration is not null and v_duration not in (60, 180, 360, 720, 1440) then
    raise exception 'invalid_duration' using errcode = '22023';
  end if;

  if v_body is not null and char_length(v_body) > 2000 then
    raise exception 'body_too_long' using errcode = '22023';
  end if;

  perform public.safety_check_rate('activity_create', 8, interval '1 day');

  -- Mekân kaydı: yalnızca yayınlanmış işletmeler bağlanabilir; ad/koordinat
  -- işletmeden gelir (kullanıcı konumu değil).
  if p_place_id is not null then
    select * into v_place
      from public.places
     where id = p_place_id and status = 'published';
    if not found then
      raise exception 'place_not_found' using errcode = 'P0002';
    end if;
    v_label := coalesce(v_label, v_place.name);
    v_lat := v_place.lat;
    v_lng := v_place.lng;
  end if;

  -- Açıklama opsiyoneldir: boş bırakılırsa gönderi gövdesi aktivite
  -- öğelerinden üretilir; feed boş gövde kabul etmez.
  if v_body is null
     and coalesce(jsonb_array_length(coalesce(p_media, '[]'::jsonb)), 0) = 0 then
    select string_agg(
             trim(concat_ws(' ', it ->> 'emoji', it ->> 'label')),
             ' · '
           )
      into v_body
      from jsonb_array_elements(p_items) it;
  end if;

  -- Canlı konum yalnızca açık rıza ile ve mekân seçilmediyse; işletme
  -- koordinatı kamusal bilgi olduğundan rıza gerektirmez.
  if v_place.id is null
     and coalesce(p_share_location, false) and p_place_lat is not null and p_place_lng is not null
     and p_place_lat between -90 and 90 and p_place_lng between -180 and 180 then
    v_lat := round(p_place_lat::numeric, 3)::double precision;
    v_lng := round(p_place_lng::numeric, 3)::double precision;
  elsif v_place.id is null then
    v_lat := null;
    v_lng := null;
  end if;

  -- Aynı mekânda tek aktif check-in: yeni check-in aynı mekândaki
  -- eskisini yeniler; farklı mekânlardaki check-in'ler açık kalır.
  -- Mekânsız aktivitelerde aynı etiket (ya da etiketsizlik) tek kovadır.
  update public.activities a
     set ended_at = now()
   where a.user_id = v_uid
     and a.ended_at is null
     and (
       (v_place.id is not null and a.place_id = v_place.id)
       or (
         v_place.id is null
         and a.place_id is null
         and coalesce(a.place_label, '') = coalesce(v_label, '')
       )
     );

  v_post_id := (public.feed_create_post(v_body, coalesce(p_media, '[]'::jsonb),
                                        coalesce(p_visibility, 'public'), v_label, null::uuid[], null::jsonb, false) ->> 'id')::uuid;

  -- Süresiz aktivitede expires_at uzak geleceğe yazılır; mevcut tüm
  -- `expires_at > now()` filtreleri değişmeden çalışmaya devam eder.
  v_expires := case
    when v_duration is null then now() + interval '100 years'
    else now() + make_interval(mins => v_duration)
  end;

  insert into public.activities (
    post_id, user_id, items, place_label, place_id, place_lat, place_lng,
    share_location, duration_minutes, expires_at, hide_from_profile
  )
  values (
    v_post_id, v_uid, p_items, left(v_label, 120), v_place.id, v_lat, v_lng,
    coalesce(p_share_location, false), v_duration, v_expires,
    coalesce(p_hide_profile, false)
  );

  perform public.safety_log_activity(v_uid, 'activity.created',
    jsonb_build_object('post_id', v_post_id, 'duration', v_duration), 'app');

  return jsonb_build_object(
    'id', v_post_id,
    'post_id', v_post_id,
    'expires_at', v_expires,
    'duration_minutes', v_duration
  );
end;
$$;

revoke all on function public.activity_create(jsonb, text, jsonb, text, text, double precision, double precision, boolean, integer, uuid, boolean) from public, anon;
grant execute on function public.activity_create(jsonb, text, jsonb, text, text, double precision, double precision, boolean, integer, uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Yönetim: kısıtlama listesi / kaldırma / manuel uygulama
-- ---------------------------------------------------------------------------

create or replace function public.admin_feature_bans_list(
  p_user_id uuid default null,
  p_status  text default 'all',
  p_limit   integer default 50,
  p_offset  integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limit  integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_status text := lower(coalesce(nullif(trim(p_status), ''), 'all'));
  v_total  bigint;
  v_items  jsonb;
begin
  perform public.tz_admin_require('user.view');

  if v_status not in ('all', 'active', 'expired', 'lifted') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;

  with base as (
    select
      b.id, b.user_id, b.feature, b.level, b.banned_until, b.reason,
      b.source, b.evidence, b.created_at, b.lifted_at, b.lift_note,
      b.created_by, b.lifted_by,
      case
        when b.lifted_at is not null then 'lifted'
        when b.banned_until is not null and b.banned_until <= now() then 'expired'
        else 'active'
      end as status,
      p.username::text as username,
      p.display_name,
      p.avatar_path,
      cu.username::text as created_by_username,
      lu.username::text as lifted_by_username
    from public.user_feature_bans b
    join public.profiles p on p.id = b.user_id
    left join public.profiles cu on cu.id = b.created_by
    left join public.profiles lu on lu.id = b.lifted_by
    where (p_user_id is null or b.user_id = p_user_id)
      and (v_status = 'all'
           or (v_status = 'active'  and b.lifted_at is null and (b.banned_until is null or b.banned_until > now()))
           or (v_status = 'expired' and b.lifted_at is null and b.banned_until is not null and b.banned_until <= now())
           or (v_status = 'lifted'  and b.lifted_at is not null))
  )
  select count(*) into v_total from base;

  with base as (
    select
      b.id, b.user_id, b.feature, b.level, b.banned_until, b.reason,
      b.source, b.evidence, b.created_at, b.lifted_at, b.lift_note,
      case
        when b.lifted_at is not null then 'lifted'
        when b.banned_until is not null and b.banned_until <= now() then 'expired'
        else 'active'
      end as status,
      p.username::text as username,
      p.display_name,
      p.avatar_path,
      cu.username::text as created_by_username,
      lu.username::text as lifted_by_username
    from public.user_feature_bans b
    join public.profiles p on p.id = b.user_id
    left join public.profiles cu on cu.id = b.created_by
    left join public.profiles lu on lu.id = b.lifted_by
    where (p_user_id is null or b.user_id = p_user_id)
      and (v_status = 'all'
           or (v_status = 'active'  and b.lifted_at is null and (b.banned_until is null or b.banned_until > now()))
           or (v_status = 'expired' and b.lifted_at is null and b.banned_until is not null and b.banned_until <= now())
           or (v_status = 'lifted'  and b.lifted_at is not null))
  )
  select coalesce(jsonb_agg(item order by created_at desc), '[]'::jsonb)
  into v_items
  from (
    select
      b.created_at,
      jsonb_build_object(
        'id', b.id,
        'user_id', b.user_id,
        'username', b.username,
        'display_name', b.display_name,
        'avatar_path', b.avatar_path,
        'feature', b.feature,
        'level', b.level,
        'source', b.source,
        'reason', b.reason,
        'evidence', b.evidence,
        'status', b.status,
        'banned_until', b.banned_until,
        'is_permanent', (b.banned_until is null),
        'created_at', b.created_at,
        'lifted_at', b.lifted_at,
        'lift_note', b.lift_note,
        'created_by_username', b.created_by_username,
        'lifted_by_username', b.lifted_by_username
      ) as item
    from base b
    order by b.created_at desc
    limit v_limit offset v_offset
  ) s;

  return jsonb_build_object('items', v_items, 'total', v_total, 'limit', v_limit, 'offset', v_offset);
end;
$$;

revoke all on function public.admin_feature_bans_list(uuid, text, integer, integer) from public, anon;
grant execute on function public.admin_feature_bans_list(uuid, text, integer, integer) to authenticated;

create or replace function public.admin_feature_ban_lift(
  p_ban_id uuid,
  p_note   text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('user.action', true);
  v_ban public.user_feature_bans%rowtype;
  v_feature_label text;
begin
  select * into v_ban from public.user_feature_bans where id = p_ban_id;
  if not found then
    raise exception 'ban_not_found' using errcode = 'P0002';
  end if;
  if v_ban.user_id = v_uid then
    raise exception 'cannot_action_self' using errcode = '42501';
  end if;
  if v_ban.lifted_at is not null then
    return jsonb_build_object('ban_id', p_ban_id, 'status', 'lifted', 'already', true);
  end if;

  update public.user_feature_bans
     set lifted_at = now(),
         lifted_by = v_uid,
         lift_note = nullif(trim(coalesce(p_note, '')), '')
   where id = p_ban_id;

  v_feature_label := case v_ban.feature
    when 'checkin' then 'Check-in'
    else initcap(v_ban.feature)
  end;

  perform public.tz_notify(
    v_ban.user_id, null, 'security',
    v_feature_label || ' kısıtlaması kaldırıldı',
    'Platform ' || v_feature_label || ' kısıtlamanı kaldırdı. '
      || 'Lütfen topluluk kurallarına daha dikkatli ol.',
    'activity', v_ban.id::text, '/notifications'
  );

  perform public.safety_log_activity(v_ban.user_id, 'checkin.ban_lifted',
    jsonb_build_object('ban_id', v_ban.id, 'feature', v_ban.feature, 'via', 'admin'), 'admin');

  perform public.tz_admin_audit(
    'feature_ban.lifted',
    'Özellik kısıtlaması kaldırıldı',
    'user_feature_ban', p_ban_id::text,
    jsonb_build_object(
      'user_id', v_ban.user_id,
      'feature', v_ban.feature,
      'note', left(coalesce(p_note, ''), 300)
    )
  );

  return jsonb_build_object('ban_id', p_ban_id, 'status', 'lifted');
end;
$$;

revoke all on function public.admin_feature_ban_lift(uuid, text) from public, anon;
grant execute on function public.admin_feature_ban_lift(uuid, text) to authenticated;

create or replace function public.admin_feature_ban_create(
  p_user_id   uuid,
  p_feature   text,
  p_hours     integer default null,
  p_days      integer default null,
  p_permanent boolean default false,
  p_reason    text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid       uuid := public.tz_admin_require('user.action', true);
  v_feature   text := lower(trim(coalesce(p_feature, '')));
  v_reason    text := nullif(trim(coalesce(p_reason, '')), '');
  v_until     timestamptz;
  v_level     integer := 0;
  v_span      text;
  v_ban_id    uuid;
  v_feature_label text;
begin
  if p_user_id = v_uid then
    raise exception 'cannot_action_self' using errcode = '42501';
  end if;

  -- Şu an yalnızca check-in koruması uygulanıyor; yeni özellikler
  -- kendi guard fonksiyonuyla birlikte eklenir.
  if v_feature <> 'checkin' then
    raise exception 'invalid_feature' using errcode = '22023';
  end if;

  if v_reason is null or char_length(v_reason) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'user_not_found' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.user_feature_bans b
     where b.user_id = p_user_id and b.feature = v_feature
       and b.lifted_at is null
       and (b.banned_until is null or b.banned_until > now())
  ) then
    raise exception 'ban_already_active' using errcode = '22023';
  end if;

  if coalesce(p_permanent, false) then
    v_until := null;
    v_span := 'kalıcı';
  elsif p_hours is not null then
    if p_hours < 1 or p_hours > 87600 then
      raise exception 'invalid_hours' using errcode = '22023';
    end if;
    v_until := now() + make_interval(hours => p_hours);
    v_span := p_hours || ' saat';
  elsif p_days is not null then
    if p_days < 1 or p_days > 3650 then
      raise exception 'invalid_days' using errcode = '22023';
    end if;
    v_until := now() + make_interval(days => p_days);
    v_span := p_days || ' gün';
  else
    raise exception 'invalid_duration' using errcode = '22023';
  end if;

  insert into public.user_feature_bans
    (user_id, feature, level, banned_until, reason, source, created_by)
  values (p_user_id, v_feature, v_level, v_until, left(v_reason, 500), 'admin', v_uid)
  returning id into v_ban_id;

  v_feature_label := 'Check-in';

  perform public.tz_notify(
    p_user_id, null, 'security',
    v_feature_label || ' kısıtlaması',
    'Hesabına ' || v_feature_label || ' kısıtlaması uygulandı (' || v_span || '). '
      || 'Gerekçe: ' || left(v_reason, 300),
    'activity', v_ban_id::text, '/notifications'
  );

  perform public.safety_log_activity(p_user_id, 'checkin.banned',
    jsonb_build_object('ban_id', v_ban_id, 'feature', v_feature, 'via', 'admin', 'span', v_span), 'admin');

  perform public.tz_admin_audit(
    'feature_ban.created',
    'Özellik kısıtlaması uygulandı',
    'user_feature_ban', v_ban_id::text,
    jsonb_build_object(
      'user_id', p_user_id,
      'feature', v_feature,
      'span', v_span,
      'reason', left(v_reason, 300)
    )
  );

  return jsonb_build_object(
    'ban_id', v_ban_id,
    'feature', v_feature,
    'banned_until', v_until,
    'is_permanent', (v_until is null)
  );
end;
$$;

revoke all on function public.admin_feature_ban_create(uuid, text, integer, integer, boolean, text) from public, anon;
grant execute on function public.admin_feature_ban_create(uuid, text, integer, integer, boolean, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Süresi dolan kısıtlamaları kaldır + kullanıcıyı bilgilendir (cron)
-- ---------------------------------------------------------------------------

create or replace function public.feature_ban_expiry_sweep()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row record;
  v_n   integer := 0;
  v_label text;
begin
  for v_row in
    update public.user_feature_bans b
       set lifted_at = now(),
           lift_note = 'Süre doldu (otomatik)'
     where b.lifted_at is null
       and b.banned_until is not null
       and b.banned_until <= now()
    returning b.id, b.user_id, b.feature
  loop
    v_n := v_n + 1;

    v_label := case v_row.feature
      when 'checkin' then 'Check-in'
      else initcap(v_row.feature)
    end;

    perform public.tz_notify(
      v_row.user_id, null, 'security',
      v_label || ' kısıtlaması sona erdi',
      'Platform ' || v_label || ' kısıtlamanı kaldırdı. '
        || 'Lütfen topluluk kurallarına daha dikkatli ol.',
      'activity', v_row.id::text, '/notifications'
    );

    perform public.safety_log_activity(v_row.user_id, 'checkin.ban_lifted',
      jsonb_build_object('ban_id', v_row.id, 'feature', v_row.feature, 'via', 'expiry'), 'system');
  end loop;

  return v_n;
end;
$$;

revoke all on function public.feature_ban_expiry_sweep() from public, anon, authenticated;
grant execute on function public.feature_ban_expiry_sweep() to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobname) from cron.job where jobname = 'feature-ban-expiry';
    perform cron.schedule(
      'feature-ban-expiry',
      '*/15 * * * *',
      'select public.feature_ban_expiry_sweep()'
    );
  end if;
exception
  when others then
    raise notice 'feature-ban-expiry cron atlandı: %', sqlerrm;
end $$;
