-- 0238: Arama geçmişi, arama engelleri ve arama yaşam döngüsü.
--
-- * `call_sessions` iki taraflı canlılık damgası kazanır. Uygulaması kapanan
--   tarafın kalp atışı durur; karşı tarafın `call_get` çağrısı aramayı
--   sunucuda sonlandırır ve iki taraftaki kart da kapanır.
-- * Yanıtsız halkalar 60 saniye sonra "cevapsız" olur; sonsuza kadar asılı
--   kalmaz.
-- * `call_history_hides` geçmişi yalnızca silen kullanıcıdan gizler; karşı
--   tarafın geçmişi etkilenmez.
-- * `call_blocks` yalnızca aramayı engeller; mesajlaşma ve profil engeli
--   değildir (o davranış `user_blocks` üzerinde ayrıca durur).

set search_path = public;

alter table public.call_sessions
  add column if not exists caller_heartbeat_at timestamptz;
alter table public.call_sessions
  add column if not exists callee_heartbeat_at timestamptz;

create table if not exists public.call_history_hides (
  call_id    uuid not null references public.call_sessions (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  hidden_at  timestamptz not null default now(),
  primary key (call_id, user_id)
);

create index if not exists call_history_hides_user_idx
  on public.call_history_hides (user_id, hidden_at desc);

create table if not exists public.call_blocks (
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint call_blocks_no_self check (blocker_id <> blocked_id)
);

create index if not exists call_blocks_blocked_idx
  on public.call_blocks (blocked_id);

alter table public.call_history_hides enable row level security;
alter table public.call_blocks enable row level security;

-- Bu tablolara doğrudan erişim yoktur: tüm okuma/yazma güvenli RPC'lerden
-- geçer. RLS açık + politika yok = istemci için tamamen kapalı.
revoke all on public.call_history_hides from anon, authenticated;
revoke all on public.call_blocks from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Bayat aramaları kapat
-- ---------------------------------------------------------------------------
create or replace function public.tz_expire_stale_calls(p_call_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Yanıtlanmayan halka sonsuza kadar açık kalmaz.
  update public.call_sessions c
     set status = 'missed', ended_at = now()
   where c.id = p_call_id
     and c.status = 'ringing'
     and c.created_at < now() - interval '60 seconds';

  -- Kabul edilmiş aramada iki taraf da kalp atışı göndermek zorundadır.
  -- Uygulama kapatıldığında damgalardan biri bayatlar.
  update public.call_sessions c
     set status = 'ended', ended_at = coalesce(c.ended_at, now())
   where c.id = p_call_id
     and c.status = 'accepted'
     and (
       c.caller_heartbeat_at is null
       or c.caller_heartbeat_at < now() - interval '30 seconds'
       or c.callee_heartbeat_at is null
       or c.callee_heartbeat_at < now() - interval '30 seconds'
     );
end;
$$;

revoke all on function public.tz_expire_stale_calls(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Kalp atışı
-- ---------------------------------------------------------------------------
create or replace function public.call_heartbeat(p_call_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_status text;
begin
  update public.call_sessions c
     set caller_heartbeat_at = case when c.caller_id = v_uid then now() else c.caller_heartbeat_at end,
         callee_heartbeat_at = case when c.callee_id = v_uid then now() else c.callee_heartbeat_at end
   where c.id = p_call_id
     and (c.caller_id = v_uid or c.callee_id = v_uid)
     and c.status = 'accepted';

  if not found then
    select c.status into v_status
    from public.call_sessions c
    where c.id = p_call_id
      and (c.caller_id = v_uid or c.callee_id = v_uid);

    if v_status is null then
      raise exception 'call_not_found' using errcode = '22023';
    end if;
    return jsonb_build_object('status', v_status);
  end if;

  perform public.tz_expire_stale_calls(p_call_id);

  select c.status into v_status from public.call_sessions c where c.id = p_call_id;
  return jsonb_build_object('status', coalesce(v_status, 'ended'));
end;
$$;

revoke all on function public.call_heartbeat(uuid) from public, anon;
grant execute on function public.call_heartbeat(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Çağrı detayı (bayat arama kontrolü + eski engel koruması korunur)
-- ---------------------------------------------------------------------------
create or replace function public.call_get(p_call_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_row public.call_sessions%rowtype;
  v_peer public.profiles%rowtype;
begin
  perform public.tz_expire_stale_calls(p_call_id);

  select * into v_row from public.call_sessions where id = p_call_id;
  if not found or (v_row.caller_id <> v_uid and v_row.callee_id <> v_uid) then
    raise exception 'call_not_found' using errcode = '22023';
  end if;

  if public.is_blocked(
    v_uid,
    case when v_row.caller_id = v_uid then v_row.callee_id else v_row.caller_id end
  ) then
    raise exception 'call_not_found' using errcode = '22023';
  end if;

  select * into v_peer from public.profiles
  where id = case when v_row.caller_id = v_uid then v_row.callee_id else v_row.caller_id end;

  return jsonb_build_object(
    'id', v_row.id,
    'conversation_id', v_row.conversation_id,
    'caller_id', v_row.caller_id,
    'callee_id', v_row.callee_id,
    'kind', v_row.kind,
    'status', v_row.status,
    'room_name', v_row.room_name,
    'started_at', v_row.started_at,
    'ended_at', v_row.ended_at,
    'created_at', v_row.created_at,
    'is_caller', v_row.caller_id = v_uid,
    'peer_id', v_peer.id,
    'peer_username', v_peer.username,
    'peer_first_name', v_peer.first_name,
    'peer_last_name', v_peer.last_name,
    'peer_avatar_path', v_peer.avatar_path
  );
end;
$$;

revoke all on function public.call_get(uuid) from public, anon;
grant execute on function public.call_get(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Çağrı yanıtı: kabul edildiğinde iki tarafın kalp atışını başlat
-- ---------------------------------------------------------------------------
create or replace function public.call_respond(p_call_id uuid, p_accept boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_row public.call_sessions%rowtype;
  v_accept boolean := coalesce(p_accept, true);
begin
  select * into v_row from public.call_sessions where id = p_call_id;

  if not found or v_row.callee_id <> v_uid then
    raise exception 'call_not_found' using errcode = '22023';
  end if;

  if v_row.status <> 'ringing' then
    raise exception 'call_already_answered' using errcode = '22023';
  end if;

  update public.call_sessions
     set status = case when v_accept then 'accepted' else 'declined' end,
         started_at = case when v_accept then now() else null end,
         ended_at = case when v_accept then null else now() end,
         caller_heartbeat_at = case when v_accept then now() else caller_heartbeat_at end,
         callee_heartbeat_at = case when v_accept then now() else callee_heartbeat_at end
   where id = p_call_id
  returning * into v_row;

  return jsonb_build_object('id', v_row.id, 'status', v_row.status);
end;
$$;

revoke all on function public.call_respond(uuid, boolean) from public, anon;
grant execute on function public.call_respond(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Çağrı başlatma: arama engelini ve kalp atışını ekle
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- Arama geçmişi
-- ---------------------------------------------------------------------------
create or replace function public.call_history_list(
  p_limit integer default 50,
  p_before timestamptz default null
)
returns jsonb
language plpgsql
stable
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

create or replace function public.call_history_hide(p_call_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if not exists (
    select 1 from public.call_sessions c
    where c.id = p_call_id
      and (c.caller_id = v_uid or c.callee_id = v_uid)
  ) then
    raise exception 'call_not_found' using errcode = '22023';
  end if;

  insert into public.call_history_hides (call_id, user_id)
  values (p_call_id, v_uid)
  on conflict (call_id, user_id) do nothing;
end;
$$;

revoke all on function public.call_history_hide(uuid) from public, anon;
grant execute on function public.call_history_hide(uuid) to authenticated;

create or replace function public.call_history_clear()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_count integer := 0;
begin
  with inserted as (
    insert into public.call_history_hides (call_id, user_id)
    select c.id, v_uid
    from public.call_sessions c
    where (c.caller_id = v_uid or c.callee_id = v_uid)
      and c.status in ('ended', 'declined', 'missed', 'failed')
    on conflict (call_id, user_id) do nothing
    returning 1
  )
  select count(*) into v_count from inserted;

  return v_count;
end;
$$;

revoke all on function public.call_history_clear() from public, anon;
grant execute on function public.call_history_clear() to authenticated;

-- ---------------------------------------------------------------------------
-- Arama engelleri (yalnızca arama; mesaj engeli değildir)
-- ---------------------------------------------------------------------------
create or replace function public.call_block_add(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if p_user_id is null or p_user_id = v_uid then
    raise exception 'invalid_target' using errcode = '22023';
  end if;

  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'user_not_found' using errcode = '22023';
  end if;

  insert into public.call_blocks (blocker_id, blocked_id)
  values (v_uid, p_user_id)
  on conflict (blocker_id, blocked_id) do nothing;

  -- Engel anında açık halka kapanır.
  update public.call_sessions c
     set status = 'missed', ended_at = now()
   where c.status = 'ringing'
     and c.caller_id = p_user_id
     and c.callee_id = v_uid;
end;
$$;

revoke all on function public.call_block_add(uuid) from public, anon;
grant execute on function public.call_block_add(uuid) to authenticated;

create or replace function public.call_block_remove(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  delete from public.call_blocks b
   where b.blocker_id = v_uid and b.blocked_id = p_user_id;
end;
$$;

revoke all on function public.call_block_remove(uuid) from public, anon;
grant execute on function public.call_block_remove(uuid) to authenticated;

create or replace function public.call_block_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  return jsonb_build_object(
    'items',
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'user_id', p.id,
          'username', p.username,
          'first_name', p.first_name,
          'last_name', p.last_name,
          'avatar_path', p.avatar_path,
          'blocked_at', b.created_at
        )
        order by b.created_at desc
      )
      from public.call_blocks b
      join public.profiles p on p.id = b.blocked_id
      where b.blocker_id = v_uid
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.call_block_list() from public, anon;
grant execute on function public.call_block_list() to authenticated;
