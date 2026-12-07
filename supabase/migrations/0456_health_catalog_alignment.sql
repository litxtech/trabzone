-- ---------------------------------------------------------------------------
-- 0456 — Health modül kataloğu düzeltmesi
--
-- 0455 uygulanırken iki fark ortaya çıktı:
--   1) 'sports' modülü seed'lendi ama özellik 0379_drop_sports.sql ile
--      tamamen kaldırılmıştı — katalogdan çıkarılıyor.
--   2) ADMIN_NAV'da yer alan gerçek modüller katalogda eksikti:
--      caps, realestate, ads, moderation, content ekleniyor.
-- ---------------------------------------------------------------------------

-- Kaldırılmış özellik
delete from public.health_modules where key = 'sports';

-- Eksik gerçek modüller
insert into public.health_modules (key, label_tr, description_tr, icon, criticality, sort_order) values
  ('caps',          'Caps Merkezi',          'Şablon kütüphanesi, caps moderasyonu ve istatistikler',     'happy-outline',        'medium',   135),
  ('realestate',    'Emlak',                 'Emlak ilanları ve EİDS doğrulama kuyruğu',                   'home-outline',          'medium',   137),
  ('ads',           'Reklam',                'Reklam kampanyaları, onay akışı ve analitik',               'megaphone-outline',    'medium',   139),
  ('moderation',    'Şikâyet ve Moderasyon', 'Birleşik şikâyet kuyruğu ve moderasyon',                     'flag-outline',          'high',     145),
  ('content',       'İçerik Yönetimi',       'CMS sayfaları, blog, site içeriği ve politikalar',           'document-text-outline', 'low',      155)
on conflict (key) do nothing;

-- Rozet modülü açıklaması güncellendi (0455 ile aynı metin)
update public.health_modules
   set description_tr = 'Destekçi aboneliği, rozetler, puanlar ve kurucular'
 where key = 'badges';
