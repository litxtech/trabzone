-- Hamburger menüdeki WhatsApp destek butonunun gösterdiği numara.
-- is_public=true → uygulama `app_public_settings` üzerinden okur; yönetici
-- paneli → Uygulama Ayarları'ndan düzenlenince canlıya anında yansır.
insert into public.app_settings (key, value, description_tr, is_public) values (
  'support.whatsapp',
  '"+90 532 449 43 74"'::jsonb,
  'Hamburger menüdeki WhatsApp iletişim butonunun açtığı numara. wa.me bağlantısı rakam olmayan karakterler atılarak üretilir.',
  true
)
on conflict (key) do nothing;
