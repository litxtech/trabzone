-- 0342: KONSEY özellik bayrakları.
-- feed.konsey  → akıştaki (hikâyelerin altındaki) KONSEY alanını açar/kapatır.
-- module.konsey → hamburger menüdeki Konsey girişini gösterir/gizler.
-- Varsayılan açık; yönetici panelinden canlı kapatılabilir.

insert into public.feature_flags (key, label_tr, description_tr, category, enabled, is_public, critical) values
  ('feed.konsey',   'Konsey rayı', 'Akışın üstündeki canlı topluluk (KONSEY) alanını gösterir/gizler.', 'feed', true, true, false),
  ('module.konsey', 'Konsey',      'Menüdeki Konsey girişini gösterir/gizler.', 'modules', true, true, false)
on conflict (key) do update
  set label_tr = excluded.label_tr,
      description_tr = excluded.description_tr,
      category = excluded.category,
      is_public = excluded.is_public,
      critical = excluded.critical;
