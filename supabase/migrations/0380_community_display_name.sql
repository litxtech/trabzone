-- 0380: Topluluk Masası görünen adı ayarı.
--
-- is_public=true olduğu için app_public_settings() RPC'si üzerinden
-- istemciye açılır; yönetici paneli → Uygulama Ayarları → community.name
-- ile istenen anda değiştirilebilir (audit + gerekçe zorunlu).
-- İstemci boş/uzun/geçersiz değerde "Topluluk Masası" varsayılanına düşer.

begin;

insert into public.app_settings (key, value, description_tr, is_public)
values (
  'community.name',
  '"Topluluk Masası"'::jsonb,
  'Topluluk Masası ortak akışının görünen adı (menü, ekran başlığı, karşılama kartı, bildirim ayarları). En fazla 40 karakter.',
  true
)
on conflict (key) do nothing;

commit;
