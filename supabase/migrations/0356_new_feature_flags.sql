-- 0356: Son eklenen özellikler için bayraklar.
-- Kod tarafında halihazırda okunan ama tabloda olmayan anahtarlar
-- (feed.composer, feed.live, feed.polls, module.live) burada eklenir;
-- ayrıca etiket sistemi ve @bahsetme özelliği için yeni anahtarlar var.
-- is_public = true → app_feature_flags() üzerinden istemciye canlı yansır.

insert into public.feature_flags (key, label_tr, description_tr, category, enabled, is_public, critical) values
  -- Akış üst bölümleri
  ('feed.composer', 'Akıllı paylaşım alanı', 'Akışın üstündeki hızlı paylaşım (composer) kartını gösterir/gizler.', 'feed', true, true, false),
  ('feed.live',     'Canlı yayın rayı',      'Akışın üstündeki canlı yayınlar şeridini gösterir/gizler.', 'feed', true, true, false),
  ('feed.polls',    'Anketler bölümü',       'Akışın üstündeki anketler bölümünü gösterir/gizler.', 'feed', true, true, false),
  -- Menü modülleri
  ('module.live',   'Canlı Yayın',           'Menüdeki Canlı Yayın girişini ve canlı yayın ekranlarını açar/kapatır.', 'modules', true, true, false),
  ('module.tags',   'Etiketler',             'Etiket keşfi, etiket/konu/konum sayfaları ve gönderilerdeki etiket çiplerini açar/kapatır.', 'modules', true, true, false),
  -- Sosyal
  ('social.mentions', '@bahsetme ve kişi etiketi', 'Yazarken @ ile kişi önerisi, görsellere kişi etiketi ve etiket yönetimi ekranını açar/kapatır.', 'social', true, true, false)
on conflict (key) do update
  set label_tr = excluded.label_tr,
      description_tr = excluded.description_tr,
      category = excluded.category,
      is_public = excluded.is_public,
      critical = excluded.critical;
