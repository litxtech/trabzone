-- 0325: Ses odası "canlı müzik" — ortak çalma listesi + senkronize dinleme.
--
-- Üç ana yapı:
--   room_music_state      → odada o an çalan parça (tek satır/oda). position_sec
--                           + started_at ile herkes aynı noktadan senkronlanır.
--   room_music_queue      → ortak kuyruk; üyeler ekler, DJ/moderatör yönetir.
--   room_music_permissions→ DJ ataması + dinleyicilerin ekleme izni.
--
-- Reaksiyonlar kalıcı tutulmaz: broadcast 'room-music:<id>' kanalı üzerinden
-- akar (RoomCast'teki 'room-cast' deseninin aynısı). state satırı kalıcı
-- anlık görüntüdür; geç katılanlar ve sayfa yenileme buradan toparlanır.
--
-- Yetki modeli:
--   - Müzik kontrolü (çal/duraklat/atla/yeni parça): mod (owner/cohost/admin)
--     veya atanmış DJ (room_music_permissions.dj_uid).
--   - Kuyruğa ekleme: mod/DJ her zaman; dinleyici yalnızca
--     allow_listener_add = true iken.
--   - Kendi eklediği parçayı silme: ekleyen veya mod/DJ.
--   - DJ atama + ayarlar: yalnızca oda sahibi.

create table if not exists public.room_music_state (
  room_id        uuid primary key references public.audio_rooms (id) on delete cascade,
  provider       text not null,
  provider_id    text not null,
  title          text not null default '',
  artist         text not null default '',
  album          text,
  artwork_url    text,
  duration_sec   integer not null default 0,
  stream_url     text not null default '',
  position_sec   integer not null default 0,
  is_playing     boolean not null default true,
  started_at     timestamptz,
  updated_by     uuid references public.profiles (id) on delete set null,
  updated_at     timestamptz not null default now(),
  constraint room_music_state_provider_len check (char_length(provider) between 1 and 32),
  constraint room_music_state_provider_id_len check (char_length(provider_id) between 1 and 128)
);

create table if not exists public.room_music_queue (
  id             uuid primary key default gen_random_uuid(),
  room_id        uuid not null references public.audio_rooms (id) on delete cascade,
  provider       text not null,
  provider_id    text not null,
  title          text not null default '',
  artist         text not null default '',
  album          text,
  artwork_url    text,
  duration_sec   integer not null default 0,
  stream_url     text not null default '',
  position       integer not null,
  added_by       uuid references public.profiles (id) on delete set null,
  added_by_name  text,
  created_at     timestamptz not null default now(),
  unique (room_id, provider, provider_id),
  constraint room_music_queue_provider_len check (char_length(provider) between 1 and 32)
);
create index if not exists room_music_queue_room_pos_idx
  on public.room_music_queue (room_id, position);

create table if not exists public.room_music_permissions (
  room_id              uuid primary key references public.audio_rooms (id) on delete cascade,
  dj_uid               uuid references public.profiles (id) on delete set null,
  allow_listener_add   boolean not null default true,
  updated_at           timestamptz not null default now()
);

alter table public.room_music_state enable row level security;
alter table public.room_music_queue enable row level security;
alter table public.room_music_permissions enable row level security;

-- Üyeler okur; yazma yalnızca RPC üzerinden.
create policy room_music_state_select on public.room_music_state
  for select to authenticated
  using ((public.audio_room_member_of(room_id, auth.uid())).user_id is not null);

create policy room_music_queue_select on public.room_music_queue
  for select to authenticated
  using ((public.audio_room_member_of(room_id, auth.uid())).user_id is not null);

create policy room_music_permissions_select on public.room_music_permissions
  for select to authenticated
  using ((public.audio_room_member_of(room_id, auth.uid())).user_id is not null);

revoke insert, update, delete on public.room_music_state from authenticated, anon;
revoke insert, update, delete on public.room_music_queue from authenticated, anon;
revoke insert, update, delete on public.room_music_permissions from authenticated, anon;

-- Realtime: üyeler satır değişimlerini anında alır.
do $$
declare
  t text;
begin
  foreach t in array array['room_music_state', 'room_music_queue', 'room_music_permissions'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Müzik kontrol yetkisi: mod VEYA atanmış DJ.
create or replace function public.room_music_can_control(p_room_id uuid, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.audio_room_is_mod(p_room_id, p_uid)
      or exists (
        select 1 from public.room_music_permissions p
        where p.room_id = p_room_id and p.dj_uid = p_uid
      );
$$;
revoke all on function public.room_music_can_control(uuid, uuid) from public, anon;
grant execute on function public.room_music_can_control(uuid, uuid) to authenticated, service_role;

-- Şu an çalan parçayı yazar. provider_id null → çalma durur (satır silinir).
-- position_sec + started_at: dinleyen taraf elapsed = now - started_at
-- hesaplayıp aynı noktadan devam eder.
create or replace function public.room_music_set_state(
  p_room_id uuid,
  p_provider text,
  p_provider_id text,
  p_title text default '',
  p_artist text default '',
  p_album text default null,
  p_artwork_url text default null,
  p_duration_sec integer default 0,
  p_stream_url text default '',
  p_position_sec integer default 0,
  p_is_playing boolean default true,
  p_started_at timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Oturum gerekli' using errcode = '28000';
  end if;
  if not public.room_music_can_control(p_room_id, v_uid) then
    raise exception 'Müzik kontrolü için yetkin yok' using errcode = '42501';
  end if;
  if p_provider_id is null then
    delete from public.room_music_state where room_id = p_room_id;
    return;
  end if;
  insert into public.room_music_state (
    room_id, provider, provider_id, title, artist, album, artwork_url,
    duration_sec, stream_url, position_sec, is_playing, started_at,
    updated_by, updated_at
  ) values (
    p_room_id, p_provider, p_provider_id, coalesce(p_title, ''),
    coalesce(p_artist, ''), p_album, p_artwork_url,
    greatest(0, coalesce(p_duration_sec, 0)), coalesce(p_stream_url, ''),
    greatest(0, coalesce(p_position_sec, 0)),
    coalesce(p_is_playing, true),
    coalesce(p_started_at, case when coalesce(p_is_playing, true) then now() else null end),
    v_uid, now()
  )
  on conflict (room_id) do update set
    provider       = excluded.provider,
    provider_id    = excluded.provider_id,
    title          = excluded.title,
    artist         = excluded.artist,
    album          = excluded.album,
    artwork_url    = excluded.artwork_url,
    duration_sec   = excluded.duration_sec,
    stream_url     = excluded.stream_url,
    position_sec   = excluded.position_sec,
    is_playing     = excluded.is_playing,
    started_at     = excluded.started_at,
    updated_by     = excluded.updated_by,
    updated_at     = excluded.updated_at;
end;
$$;
revoke all on function public.room_music_set_state(uuid, text, text, text, text, text, text, integer, text, integer, boolean, timestamptz)
  from public, anon;
grant execute on function public.room_music_set_state(uuid, text, text, text, text, text, text, integer, text, integer, boolean, timestamptz)
  to authenticated, service_role;

-- Kuyruğa parça ekler. Mod/DJ her zaman; dinleyici yalnızca
-- allow_listener_add açıkken ve aktif üyeyse.
create or replace function public.room_music_enqueue(
  p_room_id uuid,
  p_provider text,
  p_provider_id text,
  p_title text default '',
  p_artist text default '',
  p_album text default null,
  p_artwork_url text default null,
  p_duration_sec integer default 0,
  p_stream_url text default ''
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_can_add boolean;
  v_next integer;
begin
  if v_uid is null then
    raise exception 'Oturum gerekli' using errcode = '28000';
  end if;
  if public.room_music_can_control(p_room_id, v_uid) then
    v_can_add := true;
  else
    select coalesce(p.allow_listener_add, true) into v_can_add
      from public.room_music_permissions p where p.room_id = p_room_id;
    v_can_add := coalesce(v_can_add, true)
      and (public.audio_room_member_of(p_room_id, v_uid)).user_id is not null;
  end if;
  if not v_can_add then
    raise exception 'Bu odada dinleyiciler müzik ekleyemez' using errcode = '42501';
  end if;

  select coalesce(max(position), 0) + 10 into v_next
    from public.room_music_queue where room_id = p_room_id;

  select coalesce(
           nullif(trim(coalesce(pr.first_name, '') || ' ' || coalesce(pr.last_name, '')), ''),
           pr.username::text,
           ''
         )
    into v_name
    from public.profiles pr where pr.id = v_uid;

  insert into public.room_music_queue (
    room_id, provider, provider_id, title, artist, album, artwork_url,
    duration_sec, stream_url, position, added_by, added_by_name
  ) values (
    p_room_id, p_provider, p_provider_id, coalesce(p_title, ''),
    coalesce(p_artist, ''), p_album, p_artwork_url,
    greatest(0, coalesce(p_duration_sec, 0)), coalesce(p_stream_url, ''),
    coalesce(v_next, 10), v_uid, nullif(v_name, '')
  )
  on conflict (room_id, provider, provider_id) do nothing;
end;
$$;
revoke all on function public.room_music_enqueue(uuid, text, text, text, text, text, text, integer, text)
  from public, anon;
grant execute on function public.room_music_enqueue(uuid, text, text, text, text, text, text, integer, text)
  to authenticated, service_role;

-- Kuyruktan parça siler. Ekleyen veya mod/DJ silebilir.
create or replace function public.room_music_dequeue(p_room_id uuid, p_queue_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_added_by uuid;
begin
  if v_uid is null then
    raise exception 'Oturum gerekli' using errcode = '28000';
  end if;
  select added_by into v_added_by
    from public.room_music_queue
    where id = p_queue_id and room_id = p_room_id;
  if v_added_by is null then
    return; -- zaten yok
  end if;
  if v_added_by <> v_uid
     and not public.room_music_can_control(p_room_id, v_uid) then
    raise exception 'Bu parçayı yalnızca ekleyen veya yönetici kaldırabilir'
      using errcode = '42501';
  end if;
  delete from public.room_music_queue where id = p_queue_id;
end;
$$;
revoke all on function public.room_music_dequeue(uuid, uuid) from public, anon;
grant execute on function public.room_music_dequeue(uuid, uuid) to authenticated, service_role;

-- Kuyruğu tamamen temizler (mod/DJ).
create or replace function public.room_music_clear_queue(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Oturum gerekli' using errcode = '28000';
  end if;
  if not public.room_music_can_control(p_room_id, v_uid) then
    raise exception 'Kuyruk yönetimi için yetkin yok' using errcode = '42501';
  end if;
  delete from public.room_music_queue where room_id = p_room_id;
end;
$$;
revoke all on function public.room_music_clear_queue(uuid) from public, anon;
grant execute on function public.room_music_clear_queue(uuid) to authenticated, service_role;

-- Kuyruk sırasını değiştirir: p_ids istenen sırayla uuid listesi.
create or replace function public.room_music_reorder(p_room_id uuid, p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_pos integer := 10;
begin
  if v_uid is null then
    raise exception 'Oturum gerekli' using errcode = '28000';
  end if;
  if not public.room_music_can_control(p_room_id, v_uid) then
    raise exception 'Kuyruk yönetimi için yetkin yok' using errcode = '42501';
  end if;
  foreach v_id in array coalesce(p_ids, '{}'::uuid[]) loop
    update public.room_music_queue
      set position = v_pos
      where id = v_id and room_id = p_room_id;
    v_pos := v_pos + 10;
  end loop;
end;
$$;
revoke all on function public.room_music_reorder(uuid, uuid[]) from public, anon;
grant execute on function public.room_music_reorder(uuid, uuid[]) to authenticated, service_role;

-- DJ atar veya dinleyici ekleme iznini değiştirir — yalnızca oda sahibi.
create or replace function public.room_music_set_permissions(
  p_room_id uuid,
  p_dj_uid uuid default null,
  p_allow_listener_add boolean default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
begin
  if v_uid is null then
    raise exception 'Oturum gerekli' using errcode = '28000';
  end if;
  select owner_id into v_owner from public.audio_rooms where id = p_room_id;
  if v_owner is distinct from v_uid and not public.is_admin() then
    raise exception 'Bu ayarı yalnızca oda sahibi değiştirebilir' using errcode = '42501';
  end if;
  insert into public.room_music_permissions (room_id, dj_uid, allow_listener_add, updated_at)
  values (p_room_id, p_dj_uid, coalesce(p_allow_listener_add, true), now())
  on conflict (room_id) do update set
    dj_uid             = coalesce(excluded.dj_uid, public.room_music_permissions.dj_uid),
    allow_listener_add = coalesce(p_allow_listener_add, public.room_music_permissions.allow_listener_add),
    updated_at         = now();
end;
$$;
revoke all on function public.room_music_set_permissions(uuid, uuid, boolean) from public, anon;
grant execute on function public.room_music_set_permissions(uuid, uuid, boolean)
  to authenticated, service_role;
