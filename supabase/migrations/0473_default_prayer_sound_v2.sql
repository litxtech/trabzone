-- This bundled WAV corresponds to the platform-owned Ezan V2 library entry.
-- Installations without that entry keep their own library and default.
do $$
declare
  v_id uuid;
begin
  select id into v_id from public.prayer_audio
   where storage_path = 'lib/e579a6ae-315c-4f99-b562-e12e8067ae4e.wav'
     and is_active and rights_status in ('platform', 'licensed');
  if v_id is not null then
    update public.prayer_audio set is_default = false, updated_at = now()
     where is_default and id <> v_id;
    update public.prayer_audio
       set is_default = true, bundled_file = 'ezan_v2.wav', updated_at = now()
     where id = v_id;
    update public.prayer_settings set default_sound_id = v_id, updated_at = now()
     where id = 1;
  end if;
end;
$$;
