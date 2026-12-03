-- 0332: Ses odasına katılım bildirimi
--
-- `audio_room_join` başarılı katılımlarda (davetli aktivasyonu + yeni üyelik)
-- oda sahibi hâlâ boş/az kişiyken `tz_notify` ile 'room_join' bildirimi alır.
-- Aktör alanı katılan kullanıcı olduğundan bildirim listesinde ve push
-- gövdesinde adı görünür; route `/audio-room/<id>` push dokunmasını odaya
-- taşır (PushBridge data.route'u olduğu gibi router.push eder).
--
-- Tür `muted_kinds` altyapısına dahil olduğundan bildirim ayarlarındaki
-- "SES ODALARI" grubuna yeni satır eklenerek kapatılabilir.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Tür beyaz listeleri: 'room_join'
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
  'new_member', 'new_member_digest',
  'live_invite', 'live_request', 'live_accept',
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
    'market_message', 'support', 'security', 'system', 'mention',
    'ride', 'news', 'live_news', 'live_news_verified', 'live_news_moderation',
    'pharmacy', 'earthquake', 'sports',
    'accommodation_reservation', 'accommodation_message', 'accommodation_review',
    'accommodation_property', 'accommodation_staff', 'accommodation_complaint',
    'admin_new_user', 'admin_daily_signups',
    'new_member', 'new_member_digest',
    'live_invite', 'live_request', 'live_accept',
    'room_invite', 'room_request', 'room_accept', 'room_cohost',
    'room_started', 'room_speaker', 'room_join'
  ]::text[]), false);
$$;

revoke all on function public.notification_kind_is_valid(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Katılım bildirimi yardımcısı
--    Oda sahibi zaten `tz_notify` içinde actor == user kontrolüyle elenir;
--    burada yalnızca "oda dolunca sus" eşiği uygulanır: katılım sonrası aktif
--    üye sayısı 3'ü aşarsa (sahip dahil) bildirim yazılmaz.
-- ---------------------------------------------------------------------------
create or replace function public.audio_room_notify_join(p_room_id uuid, p_uid uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_room   public.audio_rooms;
  v_active integer;
  v_name   text;
begin
  if p_uid is null then
    return;
  end if;

  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found or v_room.owner_id is null or v_room.owner_id = p_uid then
    return;
  end if;

  select count(*) into v_active
    from public.audio_room_members m
   where m.room_id = p_room_id and m.status = 'active';
  if v_active > 3 then
    return;
  end if;

  select coalesce(
           nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''),
           p.username,
           'Biri'
         )
    into v_name
    from public.profiles p
   where p.id = p_uid;

  perform public.tz_notify(
    v_room.owner_id,
    p_uid,
    'room_join',
    coalesce(nullif(v_room.title, ''), 'Ses odası'),
    coalesce(v_name, 'Biri') || ' odana katıldı',
    'audio_room',
    p_room_id::text,
    '/audio-room/' || p_room_id::text
  );
end;
$$;

revoke all on function public.audio_room_notify_join(uuid, uuid) from public, anon, authenticated;
grant execute on function public.audio_room_notify_join(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 3. audio_room_join: 0319 sürümü + iki katılım yolunda bildirim
-- ---------------------------------------------------------------------------
create or replace function public.audio_room_join(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_room   public.audio_rooms;
  v_mem    public.audio_room_members;
begin
  select * into v_room from public.audio_rooms where id = p_room_id for update;
  if not found or v_room.status <> 'live' then
    raise exception 'room_not_found' using errcode = 'P0001';
  end if;
  if public.audio_room_is_banned(p_room_id, v_uid, 'room') then
    raise exception 'room_banned' using errcode = 'P0001';
  end if;

  select * into v_mem from public.audio_room_members
  where room_id = p_room_id and user_id = v_uid
    and status in ('active', 'invited')
  order by created_at desc limit 1;

  if v_mem.id is not null and v_mem.status = 'active' then
    -- Zaten odada: sadece görünürlüğü tazele.
    update public.audio_room_members
    set last_seen_at = now(), updated_at = now()
    where id = v_mem.id;
    return jsonb_build_object('member', to_jsonb(v_mem), 'rejoined', false);
  end if;

  if v_mem.id is not null and v_mem.status = 'invited' then
    -- Davetli katılım: public/followers odada mod daveti, private odada
    -- oda daveti — ikisi de 'invited' satırıyla temsil edilir. Katılım
    -- anında yeni bir joined_at baseline'ı oluşur (oturum sohbeti).
    update public.audio_room_members
    set status = 'active', seat = 'listener', invite_seat = null,
        joined_at = now(), last_seen_at = now(), updated_at = now()
    where id = v_mem.id
    returning * into v_mem;

    perform public.audio_room_leave_others(p_room_id, v_uid);
    perform public.audio_room_refresh_counts(p_room_id);
    perform public.audio_room_failover(p_room_id);
    perform public.audio_room_notify_join(p_room_id, v_uid);
    return jsonb_build_object('member', to_jsonb(v_mem), 'rejoined', true);
  end if;

  if v_room.room_type = 'private' then
    raise exception 'invite_required' using errcode = 'P0001';
  end if;

  if v_room.room_type = 'followers'
     and v_uid <> v_room.owner_id
     and not public.is_following(v_room.owner_id) then
    raise exception 'not_follower' using errcode = 'P0001';
  end if;

  -- Tek oda kuralı: başka odadaki aktif üyelik kapatılır.
  perform public.audio_room_leave_others(p_room_id, v_uid);

  insert into public.audio_room_members
    (room_id, user_id, seat, status, joined_at, last_seen_at)
  values (p_room_id, v_uid, 'listener', 'active', now(), now())
  returning * into v_mem;

  perform public.audio_room_refresh_counts(p_room_id);
  perform public.audio_room_failover(p_room_id);
  perform public.audio_room_notify_join(p_room_id, v_uid);

  return jsonb_build_object('member', to_jsonb(v_mem), 'rejoined', true);
end;
$$;

revoke all on function public.audio_room_join(uuid) from public, anon;
grant execute on function public.audio_room_join(uuid) to authenticated;
