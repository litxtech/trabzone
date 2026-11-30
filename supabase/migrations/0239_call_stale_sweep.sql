-- 0239: Bayat aramaları toplu kapat ve iptal edilen halkayı "cevapsız" say.
--
-- 0238'de bayat kontrolü yalnızca tek bir arama kimliği için çalışıyordu.
-- İki taraf da uygulamayı kapattığında kimse `call_get` çağırmadığı için
-- arama `accepted` olarak asılı kalabiliyordu. Geçmiş listesi ve yeni arama
-- başlatma artık tüm bayat aramaları süpürür; böylece kapanan uygulamanın
-- araması iki tarafta da sonlanır ve geçmişte eksiksiz görünür.

set search_path = public;

create or replace function public.tz_sweep_stale_calls()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Yanıtlanmayan halka sonsuza kadar açık kalmaz.
  update public.call_sessions c
     set status = 'missed', ended_at = coalesce(c.ended_at, now())
   where c.status = 'ringing'
     and c.created_at < now() - interval '60 seconds';

  -- Kabul edilmiş aramada iki taraf da kalp atışı göndermek zorundadır.
  update public.call_sessions c
     set status = 'ended', ended_at = coalesce(c.ended_at, now())
   where c.status = 'accepted'
     and (
       c.caller_heartbeat_at is null
       or c.caller_heartbeat_at < now() - interval '30 seconds'
       or c.callee_heartbeat_at is null
       or c.callee_heartbeat_at < now() - interval '30 seconds'
     );
end;
$$;

revoke all on function public.tz_sweep_stale_calls() from public, anon, authenticated;

-- Halka yanıtlanmadan kapatılırsa (arayan vazgeçti / uygulama kapandı) karşı
-- tarafın geçmişinde "cevapsız" olarak görünür.
create or replace function public.call_end(p_call_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  update public.call_sessions c
     set status = case when c.status = 'ringing' then 'missed' else 'ended' end,
         ended_at = now()
   where c.id = p_call_id
     and (c.caller_id = v_uid or c.callee_id = v_uid)
     and c.status in ('ringing', 'accepted');
end;
$$;

revoke all on function public.call_end(uuid) from public, anon;
grant execute on function public.call_end(uuid) to authenticated;

-- Geçmiş her açıldığında bayat aramalar kapatılır; böylece "her şey görünür".
create or replace function public.call_history_list(
  p_limit integer default 50,
  p_before timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_items jsonb := '[]'::jsonb;
  v_next timestamptz;
  v_seen integer := 0;
  v_row record;
begin
  perform public.tz_sweep_stale_calls();

  for v_row in
    select
      c.id,
      c.conversation_id,
      c.kind,
      c.status,
      c.caller_id,
      c.callee_id,
      c.started_at,
      c.ended_at,
      c.created_at,
      p.id as peer_id,
      p.username as peer_username,
      p.first_name as peer_first_name,
      p.last_name as peer_last_name,
      p.avatar_path as peer_avatar_path,
      exists (
        select 1 from public.call_blocks b
        where b.blocker_id = v_uid and b.blocked_id = p.id
      ) as peer_call_blocked
    from public.call_sessions c
    join public.profiles p
      on p.id = case when c.caller_id = v_uid then c.callee_id else c.caller_id end
    where (c.caller_id = v_uid or c.callee_id = v_uid)
      and c.status in ('ended', 'declined', 'missed', 'failed')
      and (p_before is null or c.created_at < p_before)
      and not exists (
        select 1 from public.call_history_hides h
        where h.call_id = c.id and h.user_id = v_uid
      )
    order by c.created_at desc
    limit v_limit + 1
  loop
    v_seen := v_seen + 1;
    if v_seen > v_limit then
      v_next := v_row.created_at;
      exit;
    end if;

    v_items := v_items || jsonb_build_array(
      jsonb_build_object(
        'id', v_row.id,
        'conversation_id', v_row.conversation_id,
        'kind', v_row.kind,
        'status', v_row.status,
        'direction', case when v_row.caller_id = v_uid then 'outgoing' else 'incoming' end,
        'is_caller', v_row.caller_id = v_uid,
        'peer_id', v_row.peer_id,
        'peer_username', v_row.peer_username,
        'peer_first_name', v_row.peer_first_name,
        'peer_last_name', v_row.peer_last_name,
        'peer_avatar_path', v_row.peer_avatar_path,
        'started_at', v_row.started_at,
        'ended_at', v_row.ended_at,
        'created_at', v_row.created_at,
        'duration_seconds', case
          when v_row.started_at is null then 0
          else greatest(
            0,
            floor(extract(epoch from (coalesce(v_row.ended_at, now()) - v_row.started_at)))::int
          )
        end,
        'peer_call_blocked', v_row.peer_call_blocked
      )
    );
  end loop;

  return jsonb_build_object('items', v_items, 'next_before', v_next);
end;
$$;

revoke all on function public.call_history_list(integer, timestamptz) from public, anon;
grant execute on function public.call_history_list(integer, timestamptz) to authenticated;

-- Yeni arama başlatmadan önce de bayat kayıtlar temizlenir.
create or replace function public.call_start(p_conversation_id uuid, p_kind text default 'audio')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_kind   text := coalesce(nullif(trim(p_kind), ''), 'audio');
  v_conv   public.conversations%rowtype;
  v_peer   uuid;
  v_room   text;
  v_id     uuid;
  v_name   text;
begin
  if v_kind not in ('audio', 'video') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;

  perform public.tz_conversation_guard(p_conversation_id, v_uid);

  select * into v_conv from public.conversations where id = p_conversation_id;
  if v_conv.kind <> 'direct' then
    raise exception 'group_calls_unsupported' using errcode = '22023';
  end if;

  v_peer := public.tz_direct_peer(p_conversation_id, v_uid);
  if v_peer is null then
    raise exception 'callee_missing' using errcode = '22023';
  end if;

  if public.is_blocked(v_uid, v_peer) or not public.safety_can_call(v_uid, v_peer) then
    raise exception 'calling_not_allowed' using errcode = '42501';
  end if;

  -- Yalnızca aramaları engelleme: karşı taraf beni arayamaz.
  if exists (
    select 1 from public.call_blocks b
    where b.blocker_id = v_peer and b.blocked_id = v_uid
  ) then
    raise exception 'calling_not_allowed' using errcode = '42501';
  end if;

  perform public.safety_check_rate('call_start', 20, interval '1 hour');
  perform public.tz_sweep_stale_calls();

  -- Ayni arama tekrar tetiklenirse eski halkayi kapat.
  update public.call_sessions c
     set status = 'missed', ended_at = now()
   where c.caller_id = v_uid and c.callee_id = v_peer and c.status = 'ringing';

  v_room := 'tz_' || replace(gen_random_uuid()::text, '-', '');

  insert into public.call_sessions (
    conversation_id, caller_id, callee_id, kind, room_name, caller_heartbeat_at
  )
  values (p_conversation_id, v_uid, v_peer, v_kind, v_room, now())
  returning id into v_id;

  select trim(concat_ws(' ', p.first_name, p.last_name)) into v_name
  from public.profiles p where p.id = v_uid;

  perform public.tz_notify(
    v_peer, v_uid, 'message',
    coalesce(v_name, 'Bir kullanıcı') || ' seni arıyor',
    case when v_kind = 'video' then 'Görüntülü arama' else 'Sesli arama' end,
    'call', v_id::text, '/call/' || v_id::text
  );

  return jsonb_build_object('id', v_id, 'room_name', v_room, 'status', 'ringing');
end;
$$;

revoke all on function public.call_start(uuid, text) from public, anon;
grant execute on function public.call_start(uuid, text) to authenticated;
