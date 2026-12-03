-- 0328: Oda müziği oynatma tercihleri + net DJ atama.
--
-- room_music_permissions'a iki sütun eklenir:
--   repeat_mode  → 'off' | 'all' | 'one'  (controller'ın bitiş davranışı)
--   shuffle      → kuyruktan rastgele seçim
--
-- İki yeni RPC:
--   room_music_set_dj            → sahibi DJ'yi birebir atar/kaldırır
--                                  (mevcut room_music_set_permissions
--                                  coalesce yüzünden dj_uid=null ile
--                                  temizleyemiyordu).
--   room_music_set_playback_prefs→ mod/DJ tekrar+karışık ayarını yazar.

alter table public.room_music_permissions
  add column if not exists repeat_mode text not null default 'off',
  add column if not exists shuffle boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'room_music_permissions_repeat_mode_check'
      and conrelid = 'public.room_music_permissions'::regclass
  ) then
    alter table public.room_music_permissions
      add constraint room_music_permissions_repeat_mode_check
      check (repeat_mode in ('off', 'all', 'one'));
  end if;
end $$;

-- DJ atama/kaldırma: yalnızca oda sahibi (veya admin). p_dj_uid null →
-- DJ yok; controller fallback'i ilk moderatöre döner.
create or replace function public.room_music_set_dj(p_room_id uuid, p_dj_uid uuid)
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
    raise exception 'DJ atamasını yalnızca oda sahibi değiştirebilir' using errcode = '42501';
  end if;
  insert into public.room_music_permissions (room_id, dj_uid, updated_at)
  values (p_room_id, p_dj_uid, now())
  on conflict (room_id) do update set
    dj_uid     = excluded.dj_uid,
    updated_at = now();
end;
$$;
revoke all on function public.room_music_set_dj(uuid, uuid) from public, anon;
grant execute on function public.room_music_set_dj(uuid, uuid) to authenticated, service_role;

-- Tekrar/karışık modu: müzik kontrolü olanlar (mod veya DJ) yazar.
create or replace function public.room_music_set_playback_prefs(
  p_room_id uuid,
  p_repeat_mode text,
  p_shuffle boolean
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
    raise exception 'Müzik ayarı için yetkin yok' using errcode = '42501';
  end if;
  if p_repeat_mode is null or p_repeat_mode not in ('off', 'all', 'one') then
    raise exception 'Geçersiz tekrar modu' using errcode = '22023';
  end if;
  insert into public.room_music_permissions (room_id, repeat_mode, shuffle, updated_at)
  values (p_room_id, p_repeat_mode, coalesce(p_shuffle, false), now())
  on conflict (room_id) do update set
    repeat_mode = excluded.repeat_mode,
    shuffle     = excluded.shuffle,
    updated_at  = now();
end;
$$;
revoke all on function public.room_music_set_playback_prefs(uuid, text, boolean) from public, anon;
grant execute on function public.room_music_set_playback_prefs(uuid, text, boolean)
  to authenticated, service_role;
