-- 0280: Profil düzenlemede soyad isteğe bağlı
-- Kayıt akışı (complete_registration) soyadı zorunlu tutmaya devam eder;
-- yalnızca sonradan profil düzenlemede boş bırakılabilir.
-- Boş değer NULL yerine '' olarak saklanır: profiles.last_name NOT NULL
-- kalır ve ad soyadı birleştiren istemci kodları '' değerini sorunsuz eler.

alter table public.profiles
  drop constraint profiles_last_name_length,
  add constraint profiles_last_name_length check (char_length(last_name) <= 60);
