-- 0321: ses odası iyileştirmeleri
--  1) audio_room_seat_user: moderatör dinleyiyi doğrudan konuşmacı
--     koltuğuna oturtur (davet/onay akışı olmadan — "izinsiz oturtma").
--  2) audio_room_active: oda kartı için sahnedeki ilk 4 kişinin
--     avatar_path listesini (speaker_avatars) döndürür — feed/keşif
--     kartlarında küçük avatar önizlemesi.

-- ---------------------------------------------------------------------------
-- Doğrudan koltuk atama (owner/cohost/admin)
-- ---------------------------------------------------------------------------
create or replace function public.audio_room_seat_user(p_room_id uuid, p_user_id uuid)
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

  if public.audio_room_is_banned(p_room_id, p_user_id, 'room') then
    raise exception 'user_banned' using errcode = 'P0001';
  end if;

  if public.audio_room_speaker_seats(p_room_id) <= 0 then
    raise exception 'stage_full' using errcode = 'P0001';
  end if;

  -- Hedef zaten sahnedeyse (owner/cohost/speaker) işlem gereksiz.
  if exists (
    select 1 from public.audio_room_members m
    where m.room_id = p_room_id and m.user_id = p_user_id
      and m.status = 'active' and m.seat in ('owner', 'cohost', 'speaker')
  ) then
    raise exception 'already_on_stage' using errcode = 'P0001';
  end if;

  update public.audio_room_members
  set seat = 'speaker',
      invite_seat = null,
      hand_raised = false,
      -- Doğrudan oturtulan konuşmacı konuşabilsin diye mic açık başlar;
      -- güvenlik için token tarafı ayrıca bayrak tutmaz.
      mic_muted = false,
      updated_at = now()
  where room_id = p_room_id and user_id = p_user_id
    and status = 'active' and seat = 'listener';

  if not found then
    raise exception 'not_member' using errcode = 'P0001';
  end if;

  insert into public.audio_room_events (room_id, actor_id, action, target_id)
  values (p_room_id, v_uid, 'member_seated', p_user_id);

  insert into public.notifications
    (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
  values (
    p_user_id, v_uid, 'room_accept',
    'Sahneye alındın', 'Bir ses odasında konuşmacı oldun.',
    'audio_room', p_room_id::text,
    '/audio-room/' || p_room_id::text
  );

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_seat_user(uuid, uuid) from public, anon;
grant execute on function public.audio_room_seat_user(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Aktif oda kartlarına sahne avatar önizlemesi
-- ---------------------------------------------------------------------------
create or replace function public.audio_room_active()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(item order by (item ->> 'started_at') desc), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id',                 r.id,
      'owner_id',           r.owner_id,
      'title',              r.title,
      'description',        r.description,
      'room_type',          r.room_type,
      'status',             r.status,
      'started_at',         r.started_at,
      'ended_at',           r.ended_at,
      'listener_count',     r.listener_count,
      'peak_listener_count', r.peak_listener_count,
      'speaker_count',      (
        select count(*) from public.audio_room_members m
        where m.room_id = r.id and m.status = 'active'
          and m.seat in ('owner', 'cohost', 'speaker')
      ),
      'owner_username',     p.username,
      'owner_first_name',   p.first_name,
      'owner_last_name',    p.last_name,
      'owner_avatar_path',  p.avatar_path,
      'owner_is_verified',  p.is_verified,
      -- Sahnedeki ilk 4 kişinin avatarları (owner + cohost'lar + konuşmacılar).
      'speaker_avatars',    (
        select coalesce(jsonb_agg(sp.avatar_path order by sp.seat_order), '[]'::jsonb)
        from (
          select pp.avatar_path,
                 case mm.seat
                   when 'owner' then 0
                   when 'cohost' then 1
                   else 2
                 end as seat_order,
                 mm.joined_at
          from public.audio_room_members mm
          join public.profiles pp on pp.id = mm.user_id
          where mm.room_id = r.id and mm.status = 'active'
            and mm.seat in ('owner', 'cohost', 'speaker')
          order by seat_order, mm.joined_at
          limit 4
        ) sp
      )
    ) as item
    from public.audio_rooms r
    join public.profiles p on p.id = r.owner_id
    where r.status = 'live'
      and p.account_status = 'active'
      and (
        r.room_type = 'public'
        or (r.room_type = 'followers' and public.is_following(r.owner_id))
      )
    order by r.started_at desc
    limit 100
  ) t;
$$;

revoke all on function public.audio_room_active() from public, anon;
grant execute on function public.audio_room_active() to authenticated;
