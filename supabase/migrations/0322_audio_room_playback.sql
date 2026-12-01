-- 0322: Ses odası "oda yansıt" — liderin seçtiği YouTube videosunun
-- tüm katılımcılara senkron oynatılması.
--
-- Tek satır/oda: audio_room_playback. Lider (owner/cohost/admin)
-- audio_room_set_playback ile yazar; üyeler yalnızca okur.
-- Durum değişimleri postgres_changes ile yayınlanır; dinleyiciler
-- video_id değişiminde yeni videoya sarar, is_playing/position_ms
-- güncellemelerinde senkron düzeltme yapar.

create table if not exists public.audio_room_playback (
  room_id        uuid primary key references public.audio_rooms (id) on delete cascade,
  video_id       text not null,
  title          text not null default '',
  channel_title  text,
  thumbnail_url  text,
  position_ms    integer not null default 0,
  is_playing     boolean not null default true,
  updated_by     uuid references public.profiles (id) on delete set null,
  updated_at     timestamptz not null default now(),
  constraint audio_room_playback_video_len check (char_length(video_id) between 1 and 32)
);

alter table public.audio_room_playback enable row level security;

-- Yalnızca odanın aktif üyeleri okuyabilir; yazma yalnızca RPC üzerinden.
create policy audio_room_playback_select on public.audio_room_playback
  for select to authenticated
  using ((public.audio_room_member_of(room_id, auth.uid())).user_id is not null);

revoke insert, update, delete on public.audio_room_playback from authenticated, anon;

-- Realtime: üyeler satır değişimini anında alır.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'audio_room_playback'
  ) then
    alter publication supabase_realtime add table public.audio_room_playback;
  end if;
end $$;

-- Lider oynatma durumunu yazar. video_id null → satır silinir (yansıtma kapanır).
create or replace function public.audio_room_set_playback(
  p_room_id uuid,
  p_video_id text,
  p_title text default '',
  p_channel_title text default null,
  p_thumbnail_url text default null,
  p_position_ms integer default 0,
  p_is_playing boolean default true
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
  if not public.audio_room_is_mod(p_room_id, v_uid) then
    raise exception 'Bu işlem için yetkin yok' using errcode = '42501';
  end if;
  if p_video_id is null then
    delete from public.audio_room_playback where room_id = p_room_id;
    return;
  end if;
  insert into public.audio_room_playback (
    room_id, video_id, title, channel_title, thumbnail_url,
    position_ms, is_playing, updated_by, updated_at
  ) values (
    p_room_id, p_video_id, coalesce(p_title, ''), p_channel_title,
    p_thumbnail_url, greatest(0, coalesce(p_position_ms, 0)),
    coalesce(p_is_playing, true), v_uid, now()
  )
  on conflict (room_id) do update set
    video_id       = excluded.video_id,
    title          = excluded.title,
    channel_title  = excluded.channel_title,
    thumbnail_url  = excluded.thumbnail_url,
    position_ms    = excluded.position_ms,
    is_playing     = excluded.is_playing,
    updated_by     = excluded.updated_by,
    updated_at     = excluded.updated_at;
end;
$$;

revoke all on function public.audio_room_set_playback(uuid, text, text, text, text, integer, boolean)
  from public, anon;
grant execute on function public.audio_room_set_playback(uuid, text, text, text, text, integer, boolean)
  to authenticated, service_role;
