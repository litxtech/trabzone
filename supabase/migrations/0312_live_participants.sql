-- 0312: Çoklu konuk yayını — katılımcılar, davetler, katılım istekleri,
-- yönetim devri (Aşama 4)
--
-- `live_streams.host_id` her zaman mevcut yayıncıyı gösterir; konuklar
-- `live_stream_participants` tablosunda `status='joined'` ile durur.
-- En fazla 3 konuk + 1 yayıncı = 4 yayıncı (LiveKit publish hakkı).
--
-- Akış:
--   davet   → host RPC ile 'invited' satırı + bildirim
--   istek   → izleyici 'requested' satırı + yayıncıya bildirim
--   kabul   → 'joined' + katılımcıya bildirim → token fn publish verir
--   ayrılma → 'left'; kendi yayınına geçen kullanıcı otomatik 'left' olur
--   devir   → host_id güncellenir, eski host konuk olur

-- ---------------------------------------------------------------------------
-- Bildirim türleri: davet / istek / kabul.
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
  'live_invite', 'live_request', 'live_accept'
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
    'live_invite', 'live_request', 'live_accept'
  ]::text[]), false);
$$;

revoke all on function public.notification_kind_is_valid(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Katılımcı tablosu
-- ---------------------------------------------------------------------------
create table if not exists public.live_stream_participants (
  id          uuid primary key default gen_random_uuid(),
  stream_id   uuid not null references public.live_streams (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  status      text not null,
  invited_by  uuid references public.profiles (id) on delete set null,
  decided_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  joined_at   timestamptz,
  left_at     timestamptz,
  constraint live_stream_participants_status_check check (
    status in ('invited', 'requested', 'joined', 'left', 'declined')
  )
);

-- Aynı anda tek aktif (davetli/istekli/katılmış) satır kullanıcı başına.
create unique index if not exists live_stream_participants_active_key
  on public.live_stream_participants (stream_id, user_id)
  where status in ('invited', 'requested', 'joined');
create index if not exists live_stream_participants_stream_idx
  on public.live_stream_participants (stream_id, status);
create index if not exists live_stream_participants_user_idx
  on public.live_stream_participants (user_id, status);

alter table public.live_stream_participants enable row level security;

drop policy if exists live_stream_participants_select on public.live_stream_participants;
create policy live_stream_participants_select on public.live_stream_participants
  for select to authenticated
  using (
    user_id = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.live_streams s
      where s.id = stream_id and s.host_id = auth.uid()
    )
  );

revoke all on public.live_stream_participants from anon, authenticated;
grant select on public.live_stream_participants to authenticated;

-- ---------------------------------------------------------------------------
-- Yardımcı: kullanıcının yayında aktif stream banı var mı?
-- ---------------------------------------------------------------------------
create or replace function public.live_stream_is_banned(p_stream_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.live_stream_bans b
    where b.stream_id = p_stream_id
      and b.user_id = p_user_id
      and b.kind = 'stream'
      and (b.expires_at is null or b.expires_at > now())
  );
$$;

revoke all on function public.live_stream_is_banned(uuid, uuid) from public, anon;
grant execute on function public.live_stream_is_banned(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Konuk kapasitesi: yayıncı + en fazla 3 konuk.
-- ---------------------------------------------------------------------------
create or replace function public.live_stream_guest_seats(p_stream_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select 3 - count(*)::integer
  from public.live_stream_participants p
  where p.stream_id = p_stream_id and p.status = 'joined';
$$;

revoke all on function public.live_stream_guest_seats(uuid) from public, anon;
grant execute on function public.live_stream_guest_seats(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Yayın başlat: kendi konukluğunu bitir (başka yayında konukken kendi
-- yayınını açabilir — spec: ortak yayından ayrılıp bağımsız yayın).
-- ---------------------------------------------------------------------------
create or replace function public.live_stream_start(p_title text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_title text := btrim(coalesce(p_title, ''));
  v_row   public.live_streams;
begin
  if char_length(v_title) > 120 then
    raise exception 'invalid_title' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.profiles p
    where p.id = v_uid and p.account_status <> 'active'
  ) then
    raise exception 'account_restricted' using errcode = 'P0001';
  end if;

  -- Konuk koltuğundaki kullanıcı kendi yayınını açarsa koltuğu bırakır.
  update public.live_stream_participants
  set status = 'left', left_at = now(), updated_at = now()
  where user_id = v_uid and status = 'joined';

  insert into public.live_streams (host_id, title, room_name)
  values (v_uid, v_title, 'live-' || gen_random_uuid()::text)
  returning * into v_row;

  return to_jsonb(v_row);
exception
  when unique_violation then
    raise exception 'already_live' using errcode = 'P0001';
end;
$$;

revoke all on function public.live_stream_start(text) from public, anon;
grant execute on function public.live_stream_start(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Yayıncı konuk davet eder.
-- ---------------------------------------------------------------------------
create or replace function public.live_stream_invite(p_stream_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_stream public.live_streams;
  v_row    public.live_stream_participants;
  v_host   text;
begin
  select * into v_stream from public.live_streams where id = p_stream_id;
  if not found or v_stream.status <> 'live' then
    raise exception 'stream_not_found' using errcode = 'P0001';
  end if;
  if v_stream.host_id <> v_uid and not public.is_admin() then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;
  if p_user_id = v_stream.host_id then
    raise exception 'cannot_target_host' using errcode = 'P0001';
  end if;
  if public.live_stream_is_banned(p_stream_id, p_user_id) then
    raise exception 'user_banned' using errcode = 'P0001';
  end if;
  if public.live_stream_guest_seats(p_stream_id) <= 0 then
    raise exception 'stream_full' using errcode = 'P0001';
  end if;

  insert into public.live_stream_participants
    (stream_id, user_id, status, invited_by)
  values (p_stream_id, p_user_id, 'invited', v_uid)
  returning * into v_row;
exception
  when unique_violation then
    raise exception 'already_participant' using errcode = 'P0001';
end;
$$;

revoke all on function public.live_stream_invite(uuid, uuid) from public, anon;
grant execute on function public.live_stream_invite(uuid, uuid) to authenticated;

-- Davet sonrası bildirim (aynı transaction'da ayrı statement).
create or replace function public.live_stream_invite_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stream public.live_streams;
  v_host_name text;
begin
  if new.status <> 'invited' then
    return new;
  end if;
  select * into v_stream from public.live_streams where id = new.stream_id;
  select coalesce(nullif(trim(p.first_name || ' ' || p.last_name), ''), p.username)
    into v_host_name
  from public.profiles p where p.id = v_stream.host_id;
  insert into public.notifications
    (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
  values (
    new.user_id, new.invited_by, 'live_invite',
    'Seni canlı yayına davet etti',
    v_host_name,
    'live_stream', new.stream_id::text,
    '/live/' || new.stream_id::text || '?join=1'
  );
  return new;
end;
$$;

revoke all on function public.live_stream_invite_notify() from public, anon, authenticated;

drop trigger if exists live_stream_participants_invite_notify on public.live_stream_participants;
create trigger live_stream_participants_invite_notify
  after insert on public.live_stream_participants
  for each row execute function public.live_stream_invite_notify();

-- ---------------------------------------------------------------------------
-- İzleyici katılım isteği gönderir.
-- ---------------------------------------------------------------------------
create or replace function public.live_stream_join_request(p_stream_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_stream public.live_streams;
  v_row    public.live_stream_participants;
begin
  select * into v_stream from public.live_streams where id = p_stream_id;
  if not found or v_stream.status <> 'live' then
    raise exception 'stream_not_found' using errcode = 'P0001';
  end if;
  if v_stream.host_id = v_uid then
    raise exception 'already_host' using errcode = 'P0001';
  end if;
  if public.live_stream_is_banned(p_stream_id, v_uid) then
    raise exception 'user_banned' using errcode = 'P0001';
  end if;
  if public.live_stream_guest_seats(p_stream_id) <= 0 then
    raise exception 'stream_full' using errcode = 'P0001';
  end if;

  insert into public.live_stream_participants
    (stream_id, user_id, status)
  values (p_stream_id, v_uid, 'requested')
  returning * into v_row;

  -- Yayıncıya bildirim.
  insert into public.notifications
    (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
  select v_stream.host_id, v_uid, 'live_request',
    'Yayına katılmak istiyor', null,
    'live_stream', p_stream_id::text,
    '/live/broadcast/' || p_stream_id::text
  where not exists (
    select 1 from public.live_stream_participants p2
    where p2.stream_id = p_stream_id and p2.user_id = v_uid and p2.status = 'joined'
  );

  return to_jsonb(v_row);
exception
  when unique_violation then
    raise exception 'already_participant' using errcode = 'P0001';
end;
$$;

revoke all on function public.live_stream_join_request(uuid) from public, anon;
grant execute on function public.live_stream_join_request(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Katılım kararı: davetli kendisi, istek için yayıncı/yönetici.
-- p_accept=true → joined; false → declined.
-- ---------------------------------------------------------------------------
create or replace function public.live_stream_participant_respond(
  p_participant_id uuid,
  p_accept boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := public.tz_require_uid();
  v_row     public.live_stream_participants;
  v_stream  public.live_streams;
  v_is_host boolean;
begin
  select * into v_row from public.live_stream_participants where id = p_participant_id;
  if not found or v_row.status not in ('invited', 'requested') then
    raise exception 'participant_not_found' using errcode = 'P0001';
  end if;

  select * into v_stream from public.live_streams where id = v_row.stream_id;
  v_is_host := v_stream.host_id = v_uid or public.is_admin();

  -- Davetliyse yalnızca kendisi karar verebilir; istek varsa yayıncı.
  if v_row.status = 'invited' then
    if v_row.user_id <> v_uid and not v_is_host then
      raise exception 'not_allowed' using errcode = 'P0001';
    end if;
  elsif not v_is_host then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  if p_accept then
    if v_row.status = 'requested'
       and public.live_stream_guest_seats(v_row.stream_id) <= 0 then
      raise exception 'stream_full' using errcode = 'P0001';
    end if;
    if public.live_stream_is_banned(v_row.stream_id, v_row.user_id) then
      raise exception 'user_banned' using errcode = 'P0001';
    end if;
    update public.live_stream_participants
    set status = 'joined', joined_at = now(), decided_by = v_uid, updated_at = now()
    where id = p_participant_id
    returning * into v_row;

    insert into public.notifications
      (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
    values (
      v_row.user_id, v_uid, 'live_accept',
      'Yayına katılma isteğin kabul edildi', null,
      'live_stream', v_row.stream_id::text,
      '/live/broadcast/' || v_row.stream_id::text
    );
  else
    update public.live_stream_participants
    set status = 'declined', decided_by = v_uid, updated_at = now()
    where id = p_participant_id
    returning * into v_row;
  end if;

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.live_stream_participant_respond(uuid, boolean) from public, anon;
grant execute on function public.live_stream_participant_respond(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Konuk kendi isteğiyle ayrılır.
-- ---------------------------------------------------------------------------
create or replace function public.live_stream_leave(p_stream_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_row public.live_stream_participants;
begin
  update public.live_stream_participants
  set status = 'left', left_at = now(), updated_at = now()
  where stream_id = p_stream_id
    and user_id = v_uid
    and status = 'joined'
  returning * into v_row;

  if not found then
    raise exception 'not_a_guest' using errcode = 'P0001';
  end if;
  return to_jsonb(v_row);
end;
$$;

revoke all on function public.live_stream_leave(uuid) from public, anon;
grant execute on function public.live_stream_leave(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Yayın yönetimini başka bir katılımcıya devret.
-- ---------------------------------------------------------------------------
create or replace function public.live_stream_transfer_host(p_stream_id uuid, p_target_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_stream public.live_streams;
  v_target public.live_stream_participants;
begin
  select * into v_stream from public.live_streams where id = p_stream_id;
  if not found or v_stream.status <> 'live' then
    raise exception 'stream_not_found' using errcode = 'P0001';
  end if;
  if v_stream.host_id <> v_uid and not public.is_admin() then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  select * into v_target
  from public.live_stream_participants
  where stream_id = p_stream_id
    and user_id = p_target_user_id
    and status = 'joined';
  if not found then
    raise exception 'participant_not_found' using errcode = 'P0001';
  end if;

  -- Yeni yayıncı: host_id güncellenir, katılımcı satırı kapanır.
  update public.live_stream_participants
  set status = 'left', left_at = now(), updated_at = now()
  where id = v_target.id;

  -- Eski yayıncı konuk olur (yayın kapanmaz).
  insert into public.live_stream_participants
    (stream_id, user_id, status, joined_at)
  values (p_stream_id, v_uid, 'joined', now())
  on conflict do nothing;

  update public.live_streams
  set host_id = p_target_user_id, updated_at = now()
  where id = p_stream_id
  returning * into v_stream;

  return to_jsonb(v_stream);
end;
$$;

revoke all on function public.live_stream_transfer_host(uuid, uuid) from public, anon;
grant execute on function public.live_stream_transfer_host(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Katılımcı listesi: host + konuklar + bekleyen davet/istekler.
-- ---------------------------------------------------------------------------
create or replace function public.live_stream_participants(p_stream_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'host', (
      select jsonb_build_object(
        'id', p.id, 'username', p.username,
        'first_name', p.first_name, 'last_name', p.last_name,
        'avatar_path', p.avatar_path, 'is_verified', p.is_verified
      )
      from public.live_streams s
      join public.profiles p on p.id = s.host_id
      where s.id = p_stream_id
    ),
    'guests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pr.id, 'user_id', pr.user_id, 'status', pr.status,
        'joined_at', pr.joined_at,
        'username', p.username, 'first_name', p.first_name,
        'last_name', p.last_name, 'avatar_path', p.avatar_path,
        'is_verified', p.is_verified
      ) order by pr.joined_at)
      from public.live_stream_participants pr
      join public.profiles p on p.id = pr.user_id
      where pr.stream_id = p_stream_id and pr.status = 'joined'
    ), '[]'::jsonb),
    'invited', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pr.id, 'user_id', pr.user_id,
        'username', p.username, 'first_name', p.first_name,
        'last_name', p.last_name, 'avatar_path', p.avatar_path
      ))
      from public.live_stream_participants pr
      join public.profiles p on p.id = pr.user_id
      where pr.stream_id = p_stream_id and pr.status = 'invited'
    ), '[]'::jsonb),
    'requested', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pr.id, 'user_id', pr.user_id,
        'username', p.username, 'first_name', p.first_name,
        'last_name', p.last_name, 'avatar_path', p.avatar_path
      ))
      from public.live_stream_participants pr
      join public.profiles p on p.id = pr.user_id
      where pr.stream_id = p_stream_id and pr.status = 'requested'
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.live_stream_participants(uuid) from public, anon;
grant execute on function public.live_stream_participants(uuid) to authenticated;
