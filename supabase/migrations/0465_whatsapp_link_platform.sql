-- ---------------------------------------------------------------------------
-- 0465 — profiles.links platform listesine 'whatsapp' ekle
--
-- Profil bağlantılarına WhatsApp (wa.me/<numara>) desteği geldi;
-- sunucu tarafı platform beyaz listesi de güncellenmeli, yoksa
-- whatsapp platformlu bağlantı 'links_invalid' ile reddedilir.
-- ---------------------------------------------------------------------------
create or replace function public.tz_profiles_links_validate()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_link  jsonb;
  v_count integer := 0;
begin
  if new.links is null then
    new.links := '[]'::jsonb;
  end if;

  if jsonb_typeof(new.links) <> 'array' then
    raise exception 'links_invalid' using errcode = '22023';
  end if;

  for v_link in select value from jsonb_array_elements(new.links) loop
    v_count := v_count + 1;
    if v_count > 10 or jsonb_typeof(v_link) <> 'object' then
      raise exception 'links_invalid' using errcode = '22023';
    end if;
    if char_length(coalesce(v_link ->> 'title', '')) not between 1 and 60
       or char_length(coalesce(v_link ->> 'url', '')) not between 1 and 300
       or coalesce(v_link ->> 'url', '') !~ '^https?://[^[:space:]]+$'
       or (v_link ->> 'platform' is not null
           and v_link ->> 'platform' not in
             ('instagram','x','youtube','tiktok','linkedin','github','whatsapp','web')) then
      raise exception 'links_invalid' using errcode = '22023';
    end if;
  end loop;

  return new;
end;
$$;
