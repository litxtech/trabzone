-- 0355: Konsey görünen adı ayarı.
--
-- is_public=true olduğu için app_public_settings() RPC'si üzerinden
-- istemciye açılır; yönetici paneli → Uygulama Ayarları → konsey.name
-- ile istenen anda değiştirilebilir (audit + gerekçe zorunlu).
-- İstemci boş/uzun/geçersiz değerde "Konsey" varsayılanına düşer.

begin;

insert into public.app_settings (key, value, description_tr, is_public)
values (
  'konsey.name',
  '"Konsey"'::jsonb,
  'Konsey sesli topluluk alanının görünen adı (akış rayı, menü, ekran başlığı). En fazla 40 karakter.',
  true
)
on conflict (key) do nothing;

commit;
