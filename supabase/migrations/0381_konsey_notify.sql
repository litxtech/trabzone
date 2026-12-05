-- 0381: Konsey katılım + "hararetli" bildirimleri
--
-- 1. notifications.kind: 'konsey_join' (odaya yeni katılım — odadaki aktif
--    üyelere) ve 'konsey_hot' (5 konuşan eşiği — odada OLMAYAN üyelere
--    geri-çağırma bildirimi) eklendi.
-- 2. konsey_members AFTER INSERT: katılan dışındaki aktif üyelere
--    tz_notify ile bildirim (push + liste; muted_kinds/engel geçerli).
-- 3. konsey_floor AFTER INSERT: aktif konuşan 5'e ulaşınca odada olmayan
--    üyelere set-bazlı bildirim; 45 dakikada bir (throttle).
-- 4. Söz tavanı 4→5: "5 kişi konuşuyor" durumu ancak böyle oluşur.
--    Başlıklar `app_settings['konsey.name']` değerini okur; ayar değişince
--    bildirim metni de güncel ada döner.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Tür beyaz listeleri: 'konsey_join', 'konsey_hot'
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
  'community', 'community_post',
  'room_invite', 'room_request', 'room_accept', 'room_cohost',
  'room_started', 'room_speaker', 'room_join',
  'konsey_join', 'konsey_hot'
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
    'konsey_join', 'konsey_hot'
  ]::text[]), false);
$$;

revoke all on function public.notification_kind_is_valid(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Görünen ad yardımcısı: app_settings['konsey.name'] → 'Konsey'
-- ---------------------------------------------------------------------------
create or replace function public.konsey_display_name()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select nullif(btrim(s.value #>> '{}'), '')
       from public.app_settings s
      where s.key = 'konsey.name'),
    'Konsey'
  );
$$;

revoke all on function public.konsey_display_name() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Katılım bildirimi: odadaki diğer aktif üyelere "X aramıza katıldı"
--    90 sn nabız penceresi = odada sayılır (konsey_members RPC'siyle aynı).
--    tz_notify engellenen aktörü ve muted_kinds'ı kendisi eler.
-- ---------------------------------------------------------------------------
create or replace function public.konsey_member_join_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name  text := public.konsey_display_name();
  v_actor text;
  v_member record;
begin
  select coalesce(
           nullif(btrim(concat(p.first_name, ' ', p.last_name)), ''),
           '@' || p.username,
           'Bir üye')
    into v_actor
    from public.profiles p
   where p.id = new.user_id;

  for v_member in
    select m.user_id
      from public.konsey_members m
     where m.user_id <> new.user_id
       and m.last_seen > now() - interval '90 seconds'
  loop
    perform public.tz_notify(
      v_member.user_id,
      new.user_id,
      'konsey_join',
      v_name,
      v_actor || ' aramıza katıldı',
      'konsey',
      'main',
      '/konsey'
    );
  end loop;

  return new;
end;
$$;

drop trigger if exists konsey_member_join_notify_trg on public.konsey_members;
create trigger konsey_member_join_notify_trg
  after insert on public.konsey_members
  for each row execute function public.konsey_member_join_notify();

revoke all on function public.konsey_member_join_notify() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. "Hararetli" bildirimi: 5. konuşan söz alınca odada olmayan üyelere
--    geri-çağırma. Set-bazlı insert; muted_kinds burada elenir, push_enabled
--    push_enqueue tetikleyicisinde. 45 dk'da bir.
-- ---------------------------------------------------------------------------
create or replace function public.konsey_floor_hot_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
  v_name  text;
begin
  select count(*) into v_count
    from public.konsey_floor
   where expires_at > now();

  if v_count < 5 then
    return new;
  end if;

  if exists (
    select 1 from public.notifications
     where kind = 'konsey_hot'
       and created_at > now() - interval '45 minutes'
  ) then
    return new;
  end if;

  v_name := public.konsey_display_name();

  insert into public.notifications
    (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
  select m.user_id,
         null,
         'konsey_hot',
         v_name || ' hararetli!',
         'Şu an ' || v_count || ' kişi konuşuyor — hemen katıl.',
         'konsey',
         'main',
         '/konsey'
    from public.konsey_members m
    join public.profiles p on p.id = m.user_id
   where m.last_seen <= now() - interval '90 seconds'
     and m.user_id <> new.user_id
     and p.account_status in ('active', 'restricted')
     and not exists (
       select 1 from public.notification_preferences np
        where np.user_id = m.user_id
          and 'konsey_hot' = any (coalesce(np.muted_kinds, '{}'::text[]))
     );

  return new;
end;
$$;

drop trigger if exists konsey_floor_hot_notify_trg on public.konsey_floor;
create trigger konsey_floor_hot_notify_trg
  after insert on public.konsey_floor
  for each row execute function public.konsey_floor_hot_notify();

revoke all on function public.konsey_floor_hot_notify() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. konsey_floor_acquire: söz tavanı 4 → 5 (0343 gövdesi, tek satır fark).
-- ---------------------------------------------------------------------------
create or replace function public.konsey_floor_acquire()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_count int;
begin
  if not exists (select 1 from public.konsey_members m where m.user_id = v_uid) then
    raise exception 'not_a_member' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.konsey_bans b
    where b.user_id = v_uid
      and b.kind = 'speak'
      and (b.expires_at is null or b.expires_at > now())
  ) then
    raise exception 'speak_banned' using errcode = 'P0001';
  end if;

  -- Süresi geçen söz haklarını süpür (istemci bırakmadan kopmuş olabilir).
  delete from public.konsey_floor where expires_at <= now();

  -- Zaten sözdeyse yenile ve devam et.
  update public.konsey_floor
    set expires_at = now() + interval '45 seconds'
    where user_id = v_uid;
  if found then
    return jsonb_build_object('status', 'granted');
  end if;

  select count(*) into v_count from public.konsey_floor;
  if v_count >= 5 then
    -- Kuyruğa gir: ilk basışın konumu korunur, tetikleyici sırayı ilerletir.
    insert into public.konsey_floor_queue (user_id)
    values (v_uid)
    on conflict (user_id) do nothing;
    return jsonb_build_object('status', 'queued');
  end if;

  insert into public.konsey_floor (user_id, granted_at, expires_at)
  values (v_uid, now(), now() + interval '45 seconds')
  on conflict (user_id) do nothing;

  return jsonb_build_object('status', 'granted');
end;
$$;

revoke all on function public.konsey_floor_acquire() from public, anon;
grant execute on function public.konsey_floor_acquire() to authenticated;
