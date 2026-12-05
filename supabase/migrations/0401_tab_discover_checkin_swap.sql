-- Alt çubuk değişimi: "Buradayım" sekmesi hamburger menüye ("Ben Buradayım"
-- girişi, drawer.menu) taşındı; yerine Keşfet sekmesi geldi. tab.checkin
-- bayrağı artık bir yüzeyi denetlemiyor, kaldırılır; yerine tab.discover eklenir.

insert into public.feature_flags (key, label_tr, description_tr, category, enabled, is_public, critical) values
  ('tab.discover', 'Keşfet sekmesi', 'Alt çubuktaki Keşfet sekmesini gösterir/gizler.', 'navigation', true, true, false)
on conflict (key) do update
  set label_tr = excluded.label_tr,
      description_tr = excluded.description_tr,
      category = excluded.category,
      is_public = excluded.is_public,
      critical = excluded.critical;

delete from public.feature_flags where key = 'tab.checkin';
