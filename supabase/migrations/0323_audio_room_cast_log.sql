-- 0323: Ses odası "oda yansıt" — lider/moderatör seçim geçmişi.
--
-- audio_room_set_playback her yeni video yazımında buraya satır ekler;
-- odadaki üyeler "Son açılanlar" sekmesinde lider/moderator'un son
-- film/müzik seçimlerini görür. updated_by profilden adı anlık kopyalanır
-- (profil adı sonradan değişse bile geçmişte doğru görünür).

create table if not exists public.audio_room_cast_log (
  id           bigint generated always as identity primary key,
  room_id      uuid not null references public.audio_rooms (id) on delete cascade,
  video_id     text not null,
  title        text not null default '',
  channel_title text,
  thumbnail_url text,
  cast_by      uuid references public.profiles (id) on delete set null,
  cast_by_name text,
  created_at   timestamptz not null default now(),
  constraint audio_room_cast_log_video_len check (char_length(video_id) between 1 and 32)
);

create index if not exists audio_room_cast_log_room_idx
  on public.audio_room_cast_log (room_id, created_at desc);

alter table public.audio_room_cast_log enable row level security;

-- Odanın aktif üyeleri okuyabilir; yazma yalnızca RPC üzerinden.
create policy audio_room_cast_log_select on public.audio_room_cast_log
  for select to authenticated
  using ((public.audio_room_member_of(room_id, auth.uid())).user_id is not null);

revoke insert, update, delete on public.audio_room_cast_log from authenticated, anon;

-- Aynı RPC: video_id null → satır silinir; yeni video → playback satırı +
-- geçmiş satırı birlikte yazılır.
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
  v_name text;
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

  select coalesce(p.display_name, p.username, '') into v_name
  from public.profiles p where p.id = v_uid;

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

  -- Aynı video tekrar seçildiyse (duraklat/devam) geçmişi şişirme:
  -- son 10 dk içinde aynı video_id varsa log ekleme.
  if not exists (
    select 1 from public.audio_room_cast_log l
    where l.room_id = p_room_id
      and l.video_id = p_video_id
      and l.created_at > now() - interval '10 minutes'
  ) then
    insert into public.audio_room_cast_log (
      room_id, video_id, title, channel_title, thumbnail_url, cast_by, cast_by_name
    ) values (
      p_room_id, p_video_id, coalesce(p_title, ''), p_channel_title,
      p_thumbnail_url, v_uid, nullif(v_name, '')
    );
  end if;
end;
$$;

revoke all on function public.audio_room_set_playback(uuid, text, text, text, text, integer, boolean)
  from public, anon;
grant execute on function public.audio_room_set_playback(uuid, text, text, text, text, integer, boolean)
  to authenticated, service_role;
