-- 0453: Check-in katılım bildirimleri ana bildirim merkezine taşınır
--
-- activity_join / activity_join_respond eskiden safety_notify ile
-- safety_notifications tablosuna yazıyordu; bu kayıtlar Destek/Başvurular
-- ekranında kalıyor, zil bildirimine ve push'a hiç yansımıyordu. Kullanıcı
-- "katılmak istiyorum" dediğinde sahibi, sahip "kabul et" dediğinde ise
-- isteyen taraf hiçbir şey görmüyordu.
--
-- Artık üç akış da tz_notify → notifications tablosuna yazıyor:
--   activity_join          → sahibine 'activity_join_request'
--   activity_join_respond  → 'activity_join_accept' / 'activity_join_decline'
--   activity_join_cancel   → sahibine 'activity_join_cancel' (istek geri çekildi)
-- notifications_push_enqueue trigger'ı push'u kendisi kuyruğa alır.
--
-- Yeni kind'ler notifications_kind_check kısıtına eklenir.

begin;

alter table public.notifications drop constraint notifications_kind_check;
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
    'activity_join_cancel'
  ]));

-- 1) Katılım isteği → check-in sahibine bildirim -------------------------
create or replace function public.activity_join(p_post_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_a   public.activities%rowtype;
  v_vis text;
  v_status text;
begin
  perform public.tz_require_supporter(v_uid);
  select a.* into v_a
    from public.activities a
   where a.post_id = p_post_id;

  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  select p.visibility into v_vis
    from public.posts p
   where p.id = p_post_id;

  if v_a.user_id = v_uid then
    raise exception 'own_activity' using errcode = '22023';
  end if;

  if v_a.ended_at is not null or v_a.expires_at <= now() then
    raise exception 'activity_ended' using errcode = '22023';
  end if;

  if public.is_blocked(v_uid, v_a.user_id) or public.is_blocked(v_a.user_id, v_uid) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if v_vis = 'followers' and not public.is_following(v_a.user_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  perform public.safety_check_rate('activity_join', 20, interval '1 day');

  -- Bekleyen istek varsa dokunma; declined/cancelled istekler yeniden açılır.
  select status into v_status
    from public.activity_join_requests
   where activity_post_id = p_post_id and requester_id = v_uid;

  if v_status = 'pending' or v_status = 'accepted' then
    return jsonb_build_object('status', v_status, 'post_id', p_post_id);
  end if;

  insert into public.activity_join_requests (activity_post_id, requester_id, status)
  values (p_post_id, v_uid, 'pending')
  on conflict (activity_post_id, requester_id)
  do update set status = 'pending', created_at = now(), responded_at = null;

  perform public.tz_notify(
    v_a.user_id, v_uid, 'activity_join_request',
    'Check-in''ine katılmak istiyor',
    'İsteği check-in kartındaki "İstekler" bölümünden yanıtlayabilirsin.',
    'activity', p_post_id::text, '/post/' || p_post_id::text
  );

  return jsonb_build_object('status', 'pending', 'post_id', p_post_id);
end
$$;

revoke all on function public.activity_join(uuid) from public, anon;
grant execute on function public.activity_join(uuid) to authenticated;

-- 2) Kabul/red kararı → isteyen tarafa bildirim --------------------------
create or replace function public.activity_join_respond(
  p_request_id uuid,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_jr  public.activity_join_requests%rowtype;
  v_action text := lower(trim(coalesce(p_action, '')));
  v_owner uuid;
begin
  if v_action not in ('accept', 'decline') then
    raise exception 'invalid_action' using errcode = '22023';
  end if;

  select * into v_jr
    from public.activity_join_requests jr
   where jr.id = p_request_id and jr.status = 'pending'
   for update;

  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  select a.user_id into v_owner
    from public.activities a
   where a.post_id = v_jr.activity_post_id;

  if v_owner is distinct from v_uid then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.activity_join_requests
     set status = case v_action when 'accept' then 'accepted' else 'declined' end,
         responded_at = now()
   where id = p_request_id;

  if v_action = 'accept' then
    update public.activities
       set join_count = join_count + 1
     where post_id = v_jr.activity_post_id;

    perform public.tz_notify(
      v_jr.requester_id, v_owner, 'activity_join_accept',
      'Katılım isteğin kabul edildi',
      'Check-in sahibi seni kabul etti. Onunla mesajlaşabilirsin.',
      'activity', v_jr.activity_post_id::text,
      '/post/' || v_jr.activity_post_id::text
    );
  else
    perform public.tz_notify(
      v_jr.requester_id, v_owner, 'activity_join_decline',
      'Katılım isteğin reddedildi',
      'Check-in sahibi bu seferlik katılımı onaylamadı.',
      'activity', v_jr.activity_post_id::text,
      '/post/' || v_jr.activity_post_id::text
    );
  end if;

  return jsonb_build_object(
    'id', p_request_id,
    'status', case v_action when 'accept' then 'accepted' else 'declined' end,
    'requester_id', v_jr.requester_id,
    'activity_post_id', v_jr.activity_post_id
  );
end
$$;

revoke all on function public.activity_join_respond(uuid, text) from public, anon;
grant execute on function public.activity_join_respond(uuid, text) to authenticated;

-- 3) İstek geri çekme → sahibine bildirim --------------------------------
create or replace function public.activity_join_cancel(p_post_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_req public.activity_join_requests%rowtype;
  v_owner uuid;
begin
  select * into v_req
    from public.activity_join_requests jr
   where jr.activity_post_id = p_post_id
     and jr.requester_id = v_uid
     and jr.status = 'pending';

  if not found then
    return jsonb_build_object('status', 'cancelled', 'post_id', p_post_id);
  end if;

  update public.activity_join_requests
     set status = 'cancelled', responded_at = now()
   where id = v_req.id;

  select a.user_id into v_owner
    from public.activities a
   where a.post_id = p_post_id;

  if v_owner is not null and v_owner <> v_uid then
    perform public.tz_notify(
      v_owner, v_uid, 'activity_join_cancel',
      'Katılımdan vazgeçti',
      'Bir kullanıcı check-in katılım isteğini geri çekti.',
      'activity', p_post_id::text, '/post/' || p_post_id::text
    );
  end if;

  return jsonb_build_object('status', 'cancelled', 'post_id', p_post_id);
end
$$;

revoke all on function public.activity_join_cancel(uuid) from public, anon;
grant execute on function public.activity_join_cancel(uuid) to authenticated;

commit;
