-- Profil cinsiyeti: doğum tarihi gibi `profile_private` içinde tutulan,
-- yalnızca hesap sahibinin görebildiği isteğe bağlı kişisel bilgi.
-- Değer kümesi uygulamadaki GENDER_OPTIONS ile birebir aynıdır.

alter table public.profile_private
  add column if not exists gender text;

alter table public.profile_private
  drop constraint if exists profile_private_gender_check;

alter table public.profile_private
  add constraint profile_private_gender_check
  check (gender is null or gender in ('female', 'male', 'other', 'undisclosed'));

grant update (gender) on public.profile_private to authenticated;
