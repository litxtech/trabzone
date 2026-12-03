-- 0326: YouTube "oda yansıt" sisteminin kaldırılması.
-- Yerine 0325'teki canlı müzik sistemi (room_music_*) geldi.
--
-- Tablolar ve RPC'ler düşürülür; youtube_api_cache MÜZİK araması
-- tarafından da kullanıldığı için korunur.

drop function if exists public.audio_room_set_playback(uuid, text, text, text, text, integer, boolean);
drop table if exists public.audio_room_playback;
drop table if exists public.audio_room_cast_log;
