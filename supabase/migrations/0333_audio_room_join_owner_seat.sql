-- audio_room_join: sahip kendi odasına yeniden girerken 'listener'
-- satırı alıyordu (leave sonrası rejoin'de active/invited satırı bulunamaz
-- → taze 'listener' insert'i). Sonuç: sahibin me.seat'i 'listener' kalır,
-- sahne davranışı (mic→claimSeat, koltuk göstergesi) bozulur.
-- İki katılım yolunda da (taze insert + davetli aktivasyonu) oda sahibine
-- 'owner' koltuğu geri verilir. Failover senaryosunda r.owner_id zaten
-- yeni sahibi gösterir → eski sahip normal 'listener' olarak döner.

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
  v_seat   text;
begin
  select * into v_room from public.audio_rooms where id = p_room_id for update;
  if not found or v_room.status <> 'live' then
    raise exception 'room_not_found' using errcode = 'P0001';
  end if;
  if public.audio_room_is_banned(p_room_id, v_uid, 'room') then
    raise exception 'room_banned' using errcode = 'P0001';
  end if;

  -- Oda sahibine koltuğu her katılım yolunda geri verilir; failover
  -- devralmışsa r.owner_id başkasıdır → 'listener'.
  v_seat := case when v_uid = v_room.owner_id then 'owner' else 'listener' end;

  select * into v_mem from public.audio_room_members
  where room_id = p_room_id and user_id = v_uid
    and status in ('active', 'invited')
  order by created_at desc limit 1;

  if v_mem.id is not null and v_mem.status = 'active' then
    -- Zaten odada: yalnızca sahip koltuğu onarılır (geçmişte listener'a
    -- düşmüş olabilir); moderatör ataması speaker/cohost korunur.
    update public.audio_room_members
    set seat = case when v_uid = v_room.owner_id then 'owner' else seat end,
        last_seen_at = now(), updated_at = now()
    where id = v_mem.id;
    return jsonb_build_object('member', to_jsonb(v_mem), 'rejoined', false);
  end if;

  if v_mem.id is not null and v_mem.status = 'invited' then
    -- Davetli katılım: public/followers odada mod daveti, private odada
    -- oda daveti — ikisi de 'invited' satırıyla temsil edilir. Katılım
    -- anında yeni bir joined_at baseline'ı oluşur (oturum sohbeti).
    update public.audio_room_members
    set status = 'active', seat = v_seat, invite_seat = null,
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
  values (p_room_id, v_uid, v_seat, 'active', now(), now())
  returning * into v_mem;

  perform public.audio_room_refresh_counts(p_room_id);
  perform public.audio_room_failover(p_room_id);
  perform public.audio_room_notify_join(p_room_id, v_uid);

  return jsonb_build_object('member', to_jsonb(v_mem), 'rejoined', true);
end;
$$;

revoke all on function public.audio_room_join(uuid) from public, anon;
grant execute on function public.audio_room_join(uuid) to authenticated;
