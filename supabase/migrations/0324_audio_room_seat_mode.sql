-- 0324: Koltuk modu (açık/izinli) + dinleyicinin kendi kendine koltuk istemesi.
--
--  audio_rooms.seat_mode:
--    'open'     → dinleyici boş koltuğa dokununca hemen konuşmacı olur
--                 (varsayılan; izinsiz oturma).
--    'approval' → dokunma modlara istek gönderir; onaylanınca oturur
--                 (hand_raised akışıyla aynı).
--
--  Lider/moderatör modu audio_room_set_seat_mode ile değiştirir.
--  audio_room_state çıktısına room.seat_mode eklendi.

alter table public.audio_rooms
  add column if not exists seat_mode text not null default 'open';

alter table public.audio_rooms
  drop constraint if exists audio_rooms_seat_mode_check;
alter table public.audio_rooms
  add constraint audio_rooms_seat_mode_check
  check (seat_mode in ('open', 'approval'));

-- ---------------------------------------------------------------------------
-- state: room objesine seat_mode eklendi (0319'daki tanımın güncel kopyası).
-- ---------------------------------------------------------------------------
create or replace function public.audio_room_state(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := public.tz_require_uid();
  v_room public.audio_rooms;
  v_mem  public.audio_room_members;
  v_item jsonb;
begin
  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found or v_room.status <> 'live' then
    raise exception 'room_not_found' using errcode = 'P0001';
  end if;

  select * into v_mem from public.audio_room_members
  where room_id = p_room_id and user_id = v_uid
    and status in ('active', 'invited')
  order by created_at desc limit 1;
  if not found then
    raise exception 'not_in_room' using errcode = 'P0001';
  end if;

  -- Failover kontrolü okumadan önce (lazy sweep).
  perform public.audio_room_failover(p_room_id);
  select * into v_room from public.audio_rooms where id = p_room_id;

  select jsonb_build_object(
    'room', jsonb_build_object(
      'id', r.id, 'owner_id', r.owner_id, 'prior_owner_id', r.prior_owner_id,
      'title', r.title, 'description', r.description, 'room_type', r.room_type,
      'seat_mode', r.seat_mode,
      'status', r.status, 'started_at', r.started_at,
      'listener_count', r.listener_count
    ),
    'owner', (
      select jsonb_build_object(
        'id', p.id, 'user_id', p.id, 'username', p.username,
        'first_name', p.first_name, 'last_name', p.last_name,
        'avatar_path', p.avatar_path, 'is_verified', p.is_verified
      )
      from public.profiles p where p.id = r.owner_id
    ),
    'cohosts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'user_id', m.user_id,
        'username', p.username, 'first_name', p.first_name,
        'last_name', p.last_name, 'avatar_path', p.avatar_path,
        'is_verified', p.is_verified, 'mic_muted', m.mic_muted
      ) order by m.created_at)
      from public.audio_room_members m
      join public.profiles p on p.id = m.user_id
      where m.room_id = p_room_id and m.status = 'active' and m.seat = 'cohost'
    ), '[]'::jsonb),
    'speakers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'user_id', m.user_id,
        'username', p.username, 'first_name', p.first_name,
        'last_name', p.last_name, 'avatar_path', p.avatar_path,
        'is_verified', p.is_verified, 'mic_muted', m.mic_muted
      ) order by m.joined_at)
      from public.audio_room_members m
      join public.profiles p on p.id = m.user_id
      where m.room_id = p_room_id and m.status = 'active' and m.seat = 'speaker'
    ), '[]'::jsonb),
    'pending_requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'user_id', m.user_id,
        'username', p.username, 'first_name', p.first_name,
        'last_name', p.last_name, 'avatar_path', p.avatar_path,
        'is_verified', p.is_verified
      ) order by m.updated_at desc)
      from public.audio_room_members m
      join public.profiles p on p.id = m.user_id
      where m.room_id = p_room_id and m.status = 'active'
        and m.seat = 'listener' and m.hand_raised = true
    ), '[]'::jsonb),
    'pending_invites', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'user_id', m.user_id,
        'username', p.username, 'first_name', p.first_name,
        'last_name', p.last_name, 'avatar_path', p.avatar_path,
        'is_verified', p.is_verified
      ))
      from public.audio_room_members m
      join public.profiles p on p.id = m.user_id
      where m.room_id = p_room_id and m.status = 'active'
        and m.invite_seat = 'speaker'
    ), '[]'::jsonb),
    'speaker_seats_left', public.audio_room_speaker_seats(p_room_id),
    'listener_total', public.audio_room_listener_count(p_room_id),
    'active_poll', public.audio_room_poll_state(p_room_id),
    'me', jsonb_build_object(
      'member_id', v_mem.id, 'seat', v_mem.seat, 'status', v_mem.status,
      'hand_raised', v_mem.hand_raised, 'mic_muted', v_mem.mic_muted,
      'invite_seat', v_mem.invite_seat, 'joined_at', v_mem.joined_at,
      'can_moderate', public.audio_room_is_mod(p_room_id, v_uid),
      'is_owner', v_room.owner_id = v_uid,
      'is_prior_owner', v_room.prior_owner_id = v_uid
    ),
    'chat_muted_until', (
      select b.expires_at from public.audio_room_bans b
      where b.room_id = p_room_id and b.user_id = v_uid and b.kind = 'chat'
        and (b.expires_at is null or b.expires_at > now())
      order by b.created_at desc limit 1
    ),
    -- Sahip için: son 10dk içinde yanıtlanmamış liderlik geri talebi var mı?
    'pending_leadership_claim', exists (
      select 1 from public.audio_room_events e
      where e.room_id = p_room_id
        and e.action = 'leadership_claim'
        and e.created_at > now() - interval '10 minutes'
        and not exists (
          select 1 from public.audio_room_events e2
          where e2.room_id = p_room_id
            and e2.action in ('leadership_claim_accepted', 'leadership_claim_rejected')
            and e2.target_id = e.actor_id
            and e2.created_at > e.created_at
        )
    )
  ) into v_item
  from public.audio_rooms r where r.id = p_room_id;

  return v_item;
end;
$$;

revoke all on function public.audio_room_state(uuid) from public, anon;
grant execute on function public.audio_room_state(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Koltuk modu: yalnızca moderatör (sahip/yardımcı lider) değiştirebilir.
-- ---------------------------------------------------------------------------
create or replace function public.audio_room_set_seat_mode(p_room_id uuid, p_mode text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if not public.audio_room_is_mod(p_room_id, v_uid) then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;
  if p_mode not in ('open', 'approval') then
    raise exception 'invalid_mode' using errcode = 'P0001';
  end if;

  update public.audio_rooms
  set seat_mode = p_mode, updated_at = now()
  where id = p_room_id and status = 'live';
  if not found then
    raise exception 'room_not_found' using errcode = 'P0001';
  end if;

  insert into public.audio_room_events (room_id, actor_id, action)
  values (p_room_id, v_uid, 'seat_mode_' || p_mode);

  return jsonb_build_object('ok', true, 'seat_mode', p_mode);
end;
$$;

revoke all on function public.audio_room_set_seat_mode(uuid, text) from public, anon;
grant execute on function public.audio_room_set_seat_mode(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Dinleyicinin boş koltuğa dokunması: 'open' modda anında konuşmacı olur,
-- 'approval' modda modlara istek gider (hand_raised akışı).
-- ---------------------------------------------------------------------------
create or replace function public.audio_room_claim_seat(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := public.tz_require_uid();
  v_room public.audio_rooms;
  v_mem  public.audio_room_members;
begin
  select * into v_room from public.audio_rooms
  where id = p_room_id and status = 'live' for update;
  if not found then
    raise exception 'room_not_found' using errcode = 'P0001';
  end if;
  if public.audio_room_is_banned(p_room_id, v_uid, 'room') then
    raise exception 'room_banned' using errcode = 'P0001';
  end if;

  select * into v_mem from public.audio_room_members
  where room_id = p_room_id and user_id = v_uid
    and status = 'active'
  order by created_at desc limit 1
  for update;
  if not found then
    raise exception 'not_in_room' using errcode = 'P0001';
  end if;

  -- Zaten sahnedeyse durumunu döndür.
  if v_mem.seat <> 'listener' then
    return jsonb_build_object('ok', true, 'seat', v_mem.seat, 'requested', false);
  end if;

  if public.audio_room_speaker_seats(p_room_id) <= 0 then
    raise exception 'speakers_full' using errcode = 'P0001';
  end if;

  if v_room.seat_mode = 'open' then
    -- İzinsiz mod: doğrudan konuşmacı koltuğuna otur (mikrofon kapalı başlar,
    -- diğer konuşmacılarla aynı güvenlik varsayılanı).
    update public.audio_room_members
    set seat = 'speaker', hand_raised = false, invite_seat = null,
        mic_muted = true, updated_at = now()
    where id = v_mem.id;

    insert into public.audio_room_events (room_id, actor_id, action, target_id)
    values (p_room_id, v_uid, 'speaker_joined', v_uid);

    return jsonb_build_object('ok', true, 'seat', 'speaker', 'requested', false);
  end if;

  -- İzinli mod: modlara söz isteği (hand_raise ile aynı bildirim akışı).
  if not v_mem.hand_raised then
    update public.audio_room_members
    set hand_raised = true, updated_at = now()
    where id = v_mem.id;

    insert into public.notifications
      (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
    select distinct m.user_id, v_uid, 'room_request',
           'Söz istiyor', null,
           'audio_room', p_room_id::text,
           '/audio-room/' || p_room_id::text
    from public.audio_room_members m
    join public.audio_rooms r on r.id = m.room_id
    where m.room_id = p_room_id and m.status = 'active'
      and (m.user_id = r.owner_id or m.seat = 'cohost')
      and m.user_id <> v_uid;
  end if;

  return jsonb_build_object('ok', true, 'seat', 'listener', 'requested', true);
end;
$$;

revoke all on function public.audio_room_claim_seat(uuid) from public, anon;
grant execute on function public.audio_room_claim_seat(uuid) to authenticated;
