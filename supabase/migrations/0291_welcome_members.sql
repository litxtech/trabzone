-- ---------------------------------------------------------------------------
-- 0291 — Yeni üye karşılama ve topluluk dayanışma sistemi
--
--   1. `new_member` / `new_member_digest` bildirim türleri eklenir.
--   2. `welcome.*` feature flag'leri: tek tuşla kapatma (welcome.enabled)
--      + alt anahtarlar (topluluk bildirimi, otomatik karşılama, haftanın
--      yeni üyeleri, günlük toplulaştırma). Hepsi admin_feature_flag_set
--      üzerinden yönetilir ve tz_admin_audit'e yazılır.
--   3. `welcome_member_events`: her profiles INSERT'i için bir olay satırı.
--      Idempotency burada tutulur (user_id PK).
--   4. `welcome_notification_log`: (alıcı, üye, tür) tekilliği — aynı üyelik
--      için mükerrer bildirim üretilemez.
--   5. `welcome_fanout`: olay işleyici. Aynı şehirdeki aktif kullanıcılara
--      tek tek bildirim gönderir; günlük alıcı başına sınır, muted_kinds,
--      engel ve gizlilik kontrolleri uygulanır.
--   6. `welcome_send_digest`: günlük (24s) ve haftalık (7g) toplulaştırılmış
--      "yeni üyeler" bildirimleri — cron ile çalışır.
--   7. `push_claim`: anahtar kapalıyken kuyruktaki new_member teslimatları
--      'suppressed' yapılır; açılınca normal akış sürer. Veri silinmez.
--   8. `welcome_my_status` / `welcome_weekly_members`: uygulama içi
--      karşılama kartı ve Keşfet "Haftanın yeni üyeleri" rayı için RPC'ler.
-- ---------------------------------------------------------------------------
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Bildirim türleri
-- ---------------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'follow', 'like', 'comment', 'message', 'group_invite', 'order',
  'market_message', 'support', 'security', 'system', 'mention',
  'ride', 'news', 'live_news', 'live_news_verified', 'live_news_moderation',
  'pharmacy', 'earthquake', 'sports',
  'accommodation_reservation', 'accommodation_message', 'accommodation_review',
  'accommodation_property', 'accommodation_staff', 'accommodation_complaint',
  'admin_new_user', 'admin_daily_signups',
  'new_member', 'new_member_digest'
));

create or replace function public.notification_kind_is_valid(p_kind text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(p_kind = any (array[
    'follow', 'like', 'comment', 'message', 'group_invite', 'order',
    'market_message', 'support', 'security', 'system', 'mention',
    'ride', 'news', 'live_news', 'live_news_verified', 'live_news_moderation',
    'pharmacy', 'earthquake', 'sports',
    'accommodation_reservation', 'accommodation_message', 'accommodation_review',
    'accommodation_property', 'accommodation_staff', 'accommodation_complaint',
    'admin_new_user', 'admin_daily_signups',
    'new_member', 'new_member_digest'
  ]::text[]), false);
$$;

revoke all on function public.notification_kind_is_valid(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Feature flag'leri (kill switch)
--
-- `welcome.enabled` kapatıldığında:
--   • welcome_fanout / digest / weekly hiçbir yeni bildirim üretmez,
--   • push_claim kuyruktaki new_member teslimatlarını 'suppressed' yapar,
--   • uygulama tarafı karşılama kartı ve haftalık ray gizlenir (is_public).
-- Kapatma hiçbir kullanıcı verisini veya geçmiş bildirimi silmez; açılınca
-- işlem görmemiş (3 günden yeni) olaylar kaldığı yerden devam eder.
-- ---------------------------------------------------------------------------
insert into public.feature_flags (key, label_tr, description_tr, category, enabled, is_public, critical) values
  ('welcome.enabled',          'Yeni Üye Karşılama Sistemi', 'Ana aç/kapa. Kapalıyken yeni üye tanıtım bildirimleri, karşılama kartı ve haftalık üye listesi durur; kuyruktaki new_member push teslimatları da bastırılır.', 'welcome', true, true, false),
  ('welcome.community_notify', 'Yeni üye topluluk bildirimleri', 'Aynı şehirdeki aktif kullanıcılara "X aramıza katıldı" bildirimi gönderir.', 'welcome', true, false, false),
  ('welcome.auto_welcome',     'Otomatik hoş geldin sistemi', 'Yeni kullanıcıya akışta profil tamamlama / ilk gönderi / keşif kartı gösterir.', 'welcome', true, true, false),
  ('welcome.weekly_members',   'Haftanın yeni üyeleri', 'Keşfet ekranında son 7 günün yeni üyelerini listeleyen rayı ve haftalık özet bildirimini açar/kapatır.', 'welcome', true, true, false),
  ('welcome.daily_digest',     'Günlük toplulaştırılmış karşılama', 'Açıkken tek tek new_member bildirimi yerine her kullanıcıya günde bir özet bildirim gider.', 'welcome', false, false, false)
on conflict (key) do update
  set label_tr = excluded.label_tr,
      description_tr = excluded.description_tr,
      category = excluded.category,
      is_public = excluded.is_public,
      critical = excluded.critical;

-- ---------------------------------------------------------------------------
-- 3. Yardımcı: flag okuma (sunucu tarafı tek karar noktası)
-- ---------------------------------------------------------------------------
create or replace function public.welcome_flag(p_key text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select enabled from public.feature_flags where key = p_key), false);
$$;

revoke all on function public.welcome_flag(text) from public, anon, authenticated;
grant execute on function public.welcome_flag(text) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Tablolar
-- ---------------------------------------------------------------------------
create table if not exists public.welcome_member_events (
  user_id         uuid primary key references public.profiles(id) on delete cascade,
  created_at      timestamptz not null default now(),
  announced_at    timestamptz,
  digest_sent_at  timestamptz,
  weekly_sent_at  timestamptz
);

alter table public.welcome_member_events enable row level security;
revoke all on public.welcome_member_events from anon, authenticated;

create table if not exists public.welcome_notification_log (
  recipient_id    uuid not null references public.profiles(id) on delete cascade,
  member_id       uuid not null references public.profiles(id) on delete cascade,
  kind            text not null check (kind in ('new_member', 'new_member_daily', 'new_member_weekly')),
  notification_id uuid references public.notifications(id) on delete set null,
  created_at      timestamptz not null default now(),
  primary key (recipient_id, member_id, kind)
);

alter table public.welcome_notification_log enable row level security;
revoke all on public.welcome_notification_log from anon, authenticated;

create index if not exists welcome_events_pending_idx
  on public.welcome_member_events (created_at)
  where announced_at is null;

-- ---------------------------------------------------------------------------
-- 5. Olay üretimi: her yeni profil kaydı bir karşılama olayı doğurur.
--    Bildirim burada gönderilmez; şehir/onboarding bilgisi sonra
--    tamamlanabildiği için işleme cron'a bırakılır (welcome_process_events).
-- ---------------------------------------------------------------------------
create or replace function public.welcome_on_profile_created()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.welcome_member_events (user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists welcome_member_event_trigger on public.profiles;
create trigger welcome_member_event_trigger
  after insert on public.profiles
  for each row execute function public.welcome_on_profile_created();

-- ---------------------------------------------------------------------------
-- 6. Hedef kitle çözümü
--
-- Aynı şehirdeki, hesabı aktif, demo olmayan ve son 30 günde aktif görünen
-- kullanıcılar. Alıcının kendi gizlilik ayarları bildirim içeriğini ifşa
-- etmez; tercih kontrolü `muted_kinds` üzerinden ayrı yapılır.
-- `p_member_id` tek üye (fanout) veya null (digest) olabilir.
-- ---------------------------------------------------------------------------
create or replace function public.welcome_recipients(
  p_city     text,
  p_member_id uuid default null,
  p_limit    integer default 500
)
returns table(user_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select p.id
    from public.profiles p
    left join public.profile_private pp on pp.user_id = p.id
   where p.id is distinct from p_member_id
     and p.account_status = 'active'
     and not p.is_demo
     and lower(btrim(coalesce(p.city, ''))) = lower(btrim(p_city))
     and (pp.last_seen_at is null or pp.last_seen_at > now() - interval '30 days')
   order by pp.last_seen_at desc nulls last
   limit least(greatest(coalesce(p_limit, 500), 1), 2000);
$$;

revoke all on function public.welcome_recipients(text, uuid, integer) from public, anon, authenticated;
grant execute on function public.welcome_recipients(text, uuid, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 7. Tek üye fanout'u
-- ---------------------------------------------------------------------------
create or replace function public.welcome_fanout(p_member_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member   public.profiles%rowtype;
  v_event    public.welcome_member_events%rowtype;
  v_visibility text;
  v_discoverable boolean;
  v_city     text;
  v_name     text;
  v_sent     integer := 0;
  v_blocked  integer := 0;
  v_capped   integer := 0;
  v_muted    integer := 0;
  v_rec      record;
  v_prefs    public.notification_preferences%rowtype;
  v_notification_id uuid;
  v_today    integer;
  v_display  text;
begin
  if not public.welcome_flag('welcome.enabled') then
    return jsonb_build_object('status', 'master_disabled');
  end if;

  select * into v_member from public.profiles where id = p_member_id;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  -- Olay satırını kilitle: aynı üye için fanout tek seferde çalışır.
  select * into v_event from public.welcome_member_events
   where user_id = p_member_id for update;
  if not found then
    return jsonb_build_object('status', 'no_event');
  end if;
  if v_event.announced_at is not null then
    return jsonb_build_object('status', 'already_announced');
  end if;

  -- Üye uygunluğu: demo/suspended/deleted asla tanıtılmaz.
  if v_member.is_demo or v_member.account_status <> 'active' then
    update public.welcome_member_events set announced_at = now() where user_id = p_member_id;
    return jsonb_build_object('status', 'member_ineligible');
  end if;

  -- Gizlilik: yalnızca herkese açık profiller tanıtılır. 'followers' ve
  -- 'private' hesapların adı/fotoğrafı topluluğa açılmaz; olay kapatılır.
  select s.profile_visibility, s.discoverable
    into v_visibility, v_discoverable
    from public.profile_settings s where s.user_id = p_member_id;
  if coalesce(v_discoverable, true) = false
     or coalesce(v_visibility, 'public') <> 'public' then
    update public.welcome_member_events set announced_at = now() where user_id = p_member_id;
    return jsonb_build_object('status', 'member_private');
  end if;

  v_city := nullif(btrim(coalesce(v_member.city, '')), '');
  if v_city is null then
    -- Şehir onboarding'de sonra gelebilir; 3 günden eski olaylar için vazgeç.
    if v_event.created_at < now() - interval '3 days' then
      update public.welcome_member_events set announced_at = now() where user_id = p_member_id;
      return jsonb_build_object('status', 'stale_no_city');
    end if;
    return jsonb_build_object('status', 'no_city');
  end if;

  -- Toplulaştırma modu: tek tek bildirim yerine günlük özete bırak.
  if public.welcome_flag('welcome.daily_digest') then
    update public.welcome_member_events set announced_at = now() where user_id = p_member_id;
    return jsonb_build_object('status', 'queued_for_digest');
  end if;

  if not public.welcome_flag('welcome.community_notify') then
    update public.welcome_member_events set announced_at = now() where user_id = p_member_id;
    return jsonb_build_object('status', 'community_notify_disabled');
  end if;

  v_name := nullif(btrim(concat_ws(' ', v_member.first_name, v_member.last_name)), '');
  if v_name is null then
    v_name := v_member.username::text;
  end if;
  v_display := left(v_name, 60);

  for v_rec in
    select r.user_id
      from public.welcome_recipients(v_city, p_member_id, 500) r
  loop
    -- Engel ilişkisi (iki yön de is_blocked içinde denetlenir).
    if public.is_blocked(v_rec.user_id, p_member_id) then
      v_blocked := v_blocked + 1;
      continue;
    end if;

    -- Mükerrer koruması.
    if exists (
      select 1 from public.welcome_notification_log l
       where l.recipient_id = v_rec.user_id
         and l.member_id = p_member_id
         and l.kind = 'new_member'
    ) then
      continue;
    end if;

    select * into v_prefs from public.notification_preferences
     where user_id = v_rec.user_id;
    if found and 'new_member' = any (coalesce(v_prefs.muted_kinds, '{}'::text[])) then
      v_muted := v_muted + 1;
      continue;
    end if;

    -- Kullanıcı başına günlük üst sınır (24 saatte en fazla 3 tanıtım).
    select count(*) into v_today
      from public.notifications n
     where n.user_id = v_rec.user_id
       and n.kind = 'new_member'
       and n.created_at > now() - interval '24 hours';
    if v_today >= 3 then
      v_capped := v_capped + 1;
      continue;
    end if;

    insert into public.notifications (
      user_id, actor_id, kind, title, body, entity_type, entity_id, route
    ) values (
      v_rec.user_id, p_member_id, 'new_member',
      left(v_display || ' aramıza katıldı!', 160),
      left('Trabzone ailesinin yeni üyesi ' || v_display
            || ' hoş geldin diyelim. İlk gününde ona destek olmayı unutma!', 400),
      'profile', p_member_id::text,
      '/profile/' || v_member.username::text
    )
    returning id into v_notification_id;

    insert into public.welcome_notification_log
      (recipient_id, member_id, kind, notification_id)
    values (v_rec.user_id, p_member_id, 'new_member', v_notification_id)
    on conflict (recipient_id, member_id, kind) do nothing;

    v_sent := v_sent + 1;
  end loop;

  update public.welcome_member_events set announced_at = now()
   where user_id = p_member_id;

  return jsonb_build_object(
    'status', 'announced',
    'sent', v_sent,
    'blocked', v_blocked,
    'muted', v_muted,
    'capped', v_capped
  );
end;
$$;

revoke all on function public.welcome_fanout(uuid) from public, anon, authenticated;
grant execute on function public.welcome_fanout(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 8. Olay işleyici (cron, 10 dk): bekleyen olayları fanout'a yollar.
--    Şehir onboarding'de sonra girilebildiği için "no_city" olaylar
--    3 güne kadar yeniden denenir; daha eskileri fanout içinde kapatılır.
-- ---------------------------------------------------------------------------
create or replace function public.welcome_process_events(p_batch integer default 25)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row   record;
  v_total integer := 0;
begin
  if not public.welcome_flag('welcome.enabled') then
    return jsonb_build_object('status', 'master_disabled');
  end if;

  for v_row in
    select e.user_id
      from public.welcome_member_events e
      join public.profiles p on p.id = e.user_id
     where e.announced_at is null
       and e.created_at > now() - interval '14 days'
       and p.account_status = 'active'
     order by e.created_at
     limit least(greatest(coalesce(p_batch, 25), 1), 200)
  loop
    perform public.welcome_fanout(v_row.user_id);
    v_total := v_total + 1;
  end loop;

  return jsonb_build_object('status', 'processed', 'count', v_total);
end;
$$;

revoke all on function public.welcome_process_events(integer) from public, anon, authenticated;
grant execute on function public.welcome_process_events(integer) to service_role;

-- ---------------------------------------------------------------------------
-- 9. Toplulaştırılmış özet (günlük / haftalık)
--
-- Son `p_window` içinde tanıtılmış (announced_at dolu) ve ilgili özet
-- damgası henüz basılmamış üyeleri şehir bazında gruplar; her şehir için
-- o şehrin uygun kullanıcılarına TEK özet bildirim gider. Engelli olanlar
-- ve `new_member_digest` türünü sessize alanlar atlanır.
-- ---------------------------------------------------------------------------
create or replace function public.welcome_send_digest(
  p_window   interval,
  p_log_kind text,
  p_title    text,
  p_stamp    text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_city_row  record;
  v_rec       record;
  v_member    record;
  v_prefs     public.notification_preferences%rowtype;
  v_blocked   integer;
  v_muted     integer;
  v_capped    integer;
  v_today     integer;
  v_names     text;
  v_n         integer;
  v_notif_id  uuid;
  v_sent      integer := 0;
  v_digest_flag text;
begin
  if not public.welcome_flag('welcome.enabled') then
    return jsonb_build_object('status', 'master_disabled');
  end if;

  v_digest_flag := case p_log_kind
    when 'new_member_daily'  then 'welcome.daily_digest'
    when 'new_member_weekly' then 'welcome.weekly_members'
    else null end;
  if v_digest_flag is null or not public.welcome_flag(v_digest_flag) then
    return jsonb_build_object('status', 'disabled');
  end if;

  -- Günlük özet, topluluk bildirimlerinin toplulaştırılmış biçimidir;
  -- community_notify kapalıyken özet de gitmez. Haftalık özet kendi
  -- anahtarıyla bağımsız çalışır.
  if p_log_kind = 'new_member_daily'
     and not public.welcome_flag('welcome.community_notify') then
    return jsonb_build_object('status', 'community_notify_disabled');
  end if;

  for v_city_row in
    select btrim(p.city) as city,
           array_agg(p.id order by e.created_at) as member_ids,
           count(*)::integer as member_count
      from public.welcome_member_events e
      join public.profiles p on p.id = e.user_id
      left join public.profile_settings s on s.user_id = p.id
     where e.announced_at is not null
       and e.created_at > now() - p_window
       and (p_stamp = 'digest_sent_at' and e.digest_sent_at is null
            or p_stamp = 'weekly_sent_at' and e.weekly_sent_at is null)
       and p.account_status = 'active'
       and not p.is_demo
       and coalesce(s.discoverable, true)
       and coalesce(s.profile_visibility, 'public') = 'public'
       and nullif(btrim(coalesce(p.city, '')), '') is not null
     group by btrim(p.city)
  loop
    -- Örnek isimler: en fazla 3 üye adı.
    select string_agg(m.name, ', ' order by m.created_at)
      into v_names
      from (
        select p2.first_name || ' ' || p2.last_name as name, e2.created_at
          from public.welcome_member_events e2
          join public.profiles p2 on p2.id = e2.user_id
         where e2.user_id = any (v_city_row.member_ids)
         order by e2.created_at
         limit 3
      ) m;
    v_n := v_city_row.member_count;

    v_blocked := 0; v_muted := 0; v_capped := 0;

    for v_rec in
      select r.user_id
        from public.welcome_recipients(v_city_row.city, null, 300) r
    loop
      -- Engel: özet kapsamındaki herhangi bir üyeyle engelli olan alıcıya gitmez.
      select count(*) into v_blocked
        from public.profiles mp
       where mp.id = any (v_city_row.member_ids)
         and public.is_blocked(v_rec.user_id, mp.id);
      if v_blocked > 0 then
        continue;
      end if;

      -- Mükerrer: bu pencerede bu alıcıya aynı log türünden özet gittiyse atla.
      if exists (
        select 1 from public.welcome_notification_log l
         where l.recipient_id = v_rec.user_id
           and l.kind = p_log_kind
           and l.created_at > now() - p_window
      ) then
        continue;
      end if;

      select * into v_prefs from public.notification_preferences
       where user_id = v_rec.user_id;
      if found and 'new_member_digest' = any (coalesce(v_prefs.muted_kinds, '{}'::text[])) then
        v_muted := v_muted + 1;
        continue;
      end if;

      -- Günlük özet için günde en fazla 1; haftalık için haftada en fazla 1.
      select count(*) into v_today
        from public.notifications n
       where n.user_id = v_rec.user_id
         and n.kind = 'new_member_digest'
         and n.created_at > now() - case when p_log_kind = 'new_member_daily'
                                          then interval '24 hours'
                                          else interval '7 days' end;
      if v_today >= 1 then
        v_capped := v_capped + 1;
        continue;
      end if;

      insert into public.notifications (
        user_id, actor_id, kind, title, body, entity_type, entity_id, route
      ) values (
        v_rec.user_id, null, 'new_member_digest',
        left(p_title || ' — ' || v_city_row.city || '!', 160),
        left(case when v_names is not null
                  then v_city_row.city || ' ailesine bu dönemde ' || v_n
                       || ' yeni üye katıldı: ' || v_names || '.'
                  else v_city_row.city || ' ailesine bu dönemde ' || v_n
                       || ' yeni üye katıldı.' end, 400),
        'city', v_city_row.city,
        '/discover'
      )
      returning id into v_notif_id;

      -- Log: özet kapsamındaki her üye için bir satır (PK tekilliği).
      for v_member in
        select e.user_id as member_id
          from public.welcome_member_events e
         where e.user_id = any (v_city_row.member_ids)
      loop
        insert into public.welcome_notification_log
          (recipient_id, member_id, kind, notification_id)
        values (v_rec.user_id, v_member.member_id, p_log_kind, v_notif_id)
        on conflict (recipient_id, member_id, kind) do nothing;
      end loop;

      v_sent := v_sent + 1;
    end loop;

    -- Özet gönderimi (veya kimseye gitmemesi) penceredeki olayları yalnızca
    -- İLGİLİ damgayla kapatır; diğer özet türü etkilenmez.
    if p_stamp = 'digest_sent_at' then
      update public.welcome_member_events e
         set digest_sent_at = now()
        from public.profiles p
       where p.id = e.user_id
         and e.user_id = any (v_city_row.member_ids)
         and e.digest_sent_at is null;
    else
      update public.welcome_member_events e
         set weekly_sent_at = now()
        from public.profiles p
       where p.id = e.user_id
         and e.user_id = any (v_city_row.member_ids)
         and e.weekly_sent_at is null;
    end if;
  end loop;

  return jsonb_build_object('status', 'done', 'sent', v_sent);
end;
$$;

revoke all on function public.welcome_send_digest(interval, text, text, text) from public, anon, authenticated;
grant execute on function public.welcome_send_digest(interval, text, text, text) to service_role;

create or replace function public.welcome_daily_digest()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.welcome_send_digest(
    interval '24 hours', 'new_member_daily', 'Yeni üyelerimiz var', 'digest_sent_at');
end;
$$;

create or replace function public.welcome_weekly_digest()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.welcome_send_digest(
    interval '7 days', 'new_member_weekly', 'Haftanın yeni üyeleri', 'weekly_sent_at');
end;
$$;

revoke all on function public.welcome_daily_digest() from public, anon, authenticated;
revoke all on function public.welcome_weekly_digest() from public, anon, authenticated;
grant execute on function public.welcome_daily_digest() to service_role;
grant execute on function public.welcome_weekly_digest() to service_role;

-- ---------------------------------------------------------------------------
-- 10. Cron'lar
--     • Olay işleme: her 10 dk.
--     • Günlük özet: 21:05 TSİ = 18:05 UTC.
--     • Haftalık özet: Pazartesi 20:05 TSİ = 17:05 UTC.
-- ---------------------------------------------------------------------------
select cron.unschedule('welcome-process-events')
where exists (select 1 from cron.job where jobname = 'welcome-process-events');
select cron.schedule('welcome-process-events', '*/10 * * * *',
  $$select public.welcome_process_events(25)$$);

select cron.unschedule('welcome-daily-digest')
where exists (select 1 from cron.job where jobname = 'welcome-daily-digest');
select cron.schedule('welcome-daily-digest', '5 18 * * *',
  $$select public.welcome_daily_digest()$$);

select cron.unschedule('welcome-weekly-digest')
where exists (select 1 from cron.job where jobname = 'welcome-weekly-digest');
select cron.schedule('welcome-weekly-digest', '5 17 * * 1',
  $$select public.welcome_weekly_digest()$$);

-- ---------------------------------------------------------------------------
-- 11. push_claim: kill switch kapalıyken kuyruktaki karşılama bildirimleri
--     gönderilmez ('suppressed'). 0290 sürümünün aynısı + baskılama bloğu.
--     Anahtar tekrar açıldığında yeni olaylar normal akışa girer; baskılanan
--     teslimatlar 'suppressed' kalır (veri silinmez, geçmiş korunur).
-- ---------------------------------------------------------------------------
create or replace function public.push_claim(p_limit integer default 300)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.push_settings;
  v_limit integer := least(greatest(coalesce(p_limit, 300), 1), 1000);
  v_expired integer;
  v_dead integer;
  v_suppressed integer := 0;
  v_items jsonb;
begin
  select * into s from public.push_settings where id = 1;

  update public.push_deliveries d
     set status = 'expired', provider_result = jsonb_build_object('reason', 'expired_before_send')
    from public.notifications n
   where n.id = d.notification_id
     and d.status = 'pending'
     and (d.created_at < now() - interval '24 hours'
          or n.deleted_at is not null
          or n.read_at is not null);
  get diagnostics v_expired = row_count;

  update public.push_deliveries d
     set status = 'expired',
         provider_result = jsonb_build_object('reason', 'device_no_longer_eligible')
    from public.user_devices ud
   where ud.id = d.device_id
     and d.status = 'pending'
     and (ud.push_token is null
          or ud.invalidated_at is not null
          or not ud.notifications_enabled);
  get diagnostics v_dead = row_count;
  v_expired := v_expired + v_dead;

  -- Yeni üye karşılama sistemi kapalıysa kuyruktaki tanıtım/özet
  -- bildirimleri sağlayıcıya gitmez. Uygulama içi kayıtlar silinmez.
  if not public.welcome_flag('welcome.enabled') then
    update public.push_deliveries d
       set status = 'suppressed',
           provider_result = jsonb_build_object('reason', 'welcome_system_disabled')
      from public.notifications n
     where n.id = d.notification_id
       and d.status = 'pending'
       and n.kind in ('new_member', 'new_member_digest');
    get diagnostics v_suppressed = row_count;
  else
    -- Sistem yeniden açıldıysa daha önce baskılanan ve hâlâ geçerli
    -- (okunmamış, 24 saat içinde) karşılama teslimatları kuyruğa döner.
    update public.push_deliveries d
       set status = 'pending',
           provider_result = null,
           next_attempt_at = now()
      from public.notifications n
     where n.id = d.notification_id
       and d.status = 'suppressed'
       and d.provider_result->>'reason' = 'welcome_system_disabled'
       and n.read_at is null
       and n.deleted_at is null
       and d.created_at > now() - interval '24 hours';
  end if;

  update public.push_deliveries
     set status = 'pending', claimed_at = null
   where status = 'sending' and claimed_at < now() - interval '5 minutes';

  if not s.enabled then
    return jsonb_build_object('paused', true, 'expired', v_expired,
                              'suppressed', v_suppressed, 'items', '[]'::jsonb);
  end if;

  with c as (
    select id
      from public.push_deliveries
     where status = 'pending' and next_attempt_at <= now()
     order by priority, created_at
     limit v_limit
     for update skip locked
  ), u as (
    update public.push_deliveries d
       set status = 'sending', claimed_at = now(), attempts = attempts + 1
      from c
     where d.id = c.id
    returning d.*
  ), badges as (
    select n.user_id, least(count(*), 999)::integer as unread
      from public.notifications n
     where n.read_at is null
       and n.deleted_at is null
       and n.kind not in ('message', 'market_message', 'accommodation_message')
       and n.user_id in (select user_id from u)
     group by n.user_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'delivery_id', u.id,
           'token', ud.push_token,
           'platform', ud.platform,
           'title', n.title,
           'body', n.body,
           'route', n.route,
           'kind', n.kind,
           'priority', u.priority,
           'sound', coalesce(p.sound_enabled, true),
           'badge', coalesce(b.unread, 0),
           'data', jsonb_build_object(
             'type', 'notification',
             'user_id', u.user_id,
             'target_user_id', u.user_id,
             'notification_id', n.id,
             'kind', n.kind,
             'notification_type', n.kind,
             'entity_type', n.entity_type,
             'entity_id', n.entity_id,
             'destination_type', n.entity_type,
             'destination_id', n.entity_id,
             'campaign_id', n.campaign_id,
             'route', n.route)
         )), '[]'::jsonb)
    into v_items
    from u
    join public.notifications n on n.id = u.notification_id
    join public.user_devices ud on ud.id = u.device_id
    left join public.notification_preferences p on p.user_id = u.user_id
    left join badges b on b.user_id = u.user_id;

  return jsonb_build_object('paused', false, 'expired', v_expired,
                            'suppressed', v_suppressed, 'items', v_items);
end;
$$;

revoke all on function public.push_claim(integer) from public, anon, authenticated;
grant execute on function public.push_claim(integer) to service_role;

-- ---------------------------------------------------------------------------
-- 12. Uygulama tarafı RPC'leri
-- ---------------------------------------------------------------------------

-- Hoş geldin kartı durumu: bayraklar + yeni üye adım listesi.
create or replace function public.welcome_my_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_p      public.profiles%rowtype;
  v_has_avatar boolean;
  v_has_bio    boolean;
  v_has_city   boolean;
  v_has_post   boolean;
  v_has_follow boolean;
begin
  if not public.welcome_flag('welcome.enabled')
     or not public.welcome_flag('welcome.auto_welcome') then
    return jsonb_build_object('visible', false);
  end if;

  select * into v_p from public.profiles where id = v_uid;
  if not found then
    return jsonb_build_object('visible', false);
  end if;

  v_has_avatar := v_p.avatar_path is not null;
  v_has_bio    := nullif(btrim(coalesce(v_p.bio, '')), '') is not null;
  v_has_city   := nullif(btrim(coalesce(v_p.city, '')), '') is not null;
  v_has_post   := coalesce(v_p.posts_count, 0) > 0;
  v_has_follow := coalesce(v_p.following_count, 0) > 0;

  return jsonb_build_object(
    'visible', true,
    'is_new', v_p.created_at > now() - interval '14 days',
    'steps', jsonb_build_object(
      'avatar',  v_has_avatar,
      'bio',     v_has_bio,
      'city',    v_has_city,
      'post',    v_has_post,
      'follow',  v_has_follow
    ),
    'completed', v_has_avatar and v_has_bio and v_has_city and v_has_post and v_has_follow
  );
end;
$$;

revoke all on function public.welcome_my_status() from public, anon;
grant execute on function public.welcome_my_status() to authenticated;

-- Keşfet "Haftanın yeni üyeleri" rayı.
create or replace function public.welcome_weekly_members()
returns table(
  id uuid, username text, first_name text, last_name text,
  avatar_path text, city text, created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.username::text, p.first_name, p.last_name,
         p.avatar_path, p.city, p.created_at
    from public.profiles p
    left join public.profile_settings s on s.user_id = p.id
   where public.welcome_flag('welcome.enabled')
     and public.welcome_flag('welcome.weekly_members')
     and p.created_at > now() - interval '7 days'
     and p.account_status = 'active'
     and not p.is_demo
     and coalesce(s.discoverable, true)
     and coalesce(s.profile_visibility, 'public') = 'public'
   order by p.created_at desc
   limit 12;
$$;

revoke all on function public.welcome_weekly_members() from public, anon;
grant execute on function public.welcome_weekly_members() to authenticated;
