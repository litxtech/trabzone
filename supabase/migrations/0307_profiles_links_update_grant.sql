-- `profiles.links` kolonu 0305'te eklendi ancak authenticated rolüne
-- UPDATE yetkisi verilmemişti; profil düzenleme kaydı 42501 ile düşüyordu.
-- Biçim zaten `tz_profiles_links_validate` trigger'ı ile sunucuda zorlanıyor.

grant update (links) on public.profiles to authenticated;
