-- Ses odası özelliği istemciden tamamen kaldırıldı; veritabanı tarafı da
-- temizlenir. 0319–0333 arası migration'ların oluşturduğu oda tabloları,
-- RPC fonksiyonları ve oda müziği (YouTube) kalıntıları silinir.

-- 1. Realtime yayınından düşür (tablo drop'tan önce).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime drop table public.audio_rooms;
    exception when others then null;
    end;
    begin
      alter publication supabase_realtime drop table public.audio_room_members;
    exception when others then null;
    end;
    begin
      alter publication supabase_realtime drop table public.audio_room_chat_messages;
    exception when others then null;
    end;
    begin
      alter publication supabase_realtime drop table public.audio_room_polls;
    exception when others then null;
    end;
    begin
      alter publication supabase_realtime drop table public.audio_room_playback;
    exception when others then null;
    end;
  end if;
end $$;

-- 2. Oda RPC'leri + müzik/YouTube yardımcıları: imza sayısı çok olduğu için
--    pg_proc üzerinden toplu düşürülür (overload fark etmez).
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure::text as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and (
        p.proname like 'audio\_room\_%' escape '\'
        or p.proname like 'room\_music\_%' escape '\'
        or p.proname like 'youtube\_api\_%' escape '\'
      )
  loop
    execute format('drop function %s cascade', r.sig);
  end loop;
end $$;

-- 3. Tablolar.
drop table if exists public.audio_room_poll_votes cascade;
drop table if exists public.audio_room_poll_options cascade;
drop table if exists public.audio_room_polls cascade;
drop table if exists public.audio_room_chat_messages cascade;
drop table if exists public.audio_room_bans cascade;
drop table if exists public.audio_room_reports cascade;
drop table if exists public.audio_room_events cascade;
drop table if exists public.audio_room_cast_log cascade;
drop table if exists public.audio_room_playback cascade;
drop table if exists public.audio_room_members cascade;
drop table if exists public.room_music_queue cascade;
drop table if exists public.room_music_permissions cascade;
drop table if exists public.room_music_state cascade;
drop table if exists public.audio_rooms cascade;
drop table if exists public.youtube_api_cache cascade;
drop table if exists public.youtube_api_quota cascade;

-- 4. Bildirim türü beyaz listesi oda türlerinden arındırılır.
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
