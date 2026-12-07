-- ---------------------------------------------------------------------------
-- 0464 — profiles.bio uzunluk sınırı 300 → 200
--
-- Canlı veride 200 karakteri aşan bio yok (max 117), kısıtlama güvenli.
-- İstemci tarafı BIO_LIMIT de 200'e çekildi.
-- ---------------------------------------------------------------------------
alter table public.profiles drop constraint profiles_bio_length;
alter table public.profiles
  add constraint profiles_bio_length check (bio is null or char_length(bio) <= 200);
