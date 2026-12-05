-- 0347: Konu kategorileri — başlangıç seed'i
-- Admin paneli sonradan düzenleyebilir/devre dışı bırakabilir; idempotent.

set search_path = public, extensions;

insert into public.tag_categories (slug, name, icon, tone, sort_order, is_active) values
  ('gundem',        'Gündem',        'newspaper-outline',       'primary',   10, true),
  ('son-dakika',    'Son Dakika',    'flash-outline',           'danger',    20, true),
  ('yerel-haber',   'Yerel Haber',   'business-outline',        'primary',   30, true),
  ('spor',          'Spor',          'football-outline',        'success',   40, true),
  ('trabzonspor',   'Trabzonspor',   'shield-outline',          'accent',    50, true),
  ('siyaset',       'Siyaset',       'megaphone-outline',       'warning',   60, true),
  ('ekonomi',       'Ekonomi',       'trending-up-outline',     'success',   70, true),
  ('trafik',        'Trafik',        'car-outline',             'warning',   80, true),
  ('hava-durumu',   'Hava Durumu',   'partly-sunny-outline',    'info',      90, true),
  ('etkinlik',      'Etkinlik',      'calendar-outline',        'accent',   100, true),
  ('konser',        'Konser',        'musical-notes-outline',   'accent',   110, true),
  ('kultur-sanat',  'Kültür Sanat',  'color-palette-outline',   'accent',   120, true),
  ('turizm',        'Turizm',        'airplane-outline',        'info',     130, true),
  ('gezi',          'Gezi',          'map-outline',             'info',     140, true),
  ('yemek',         'Yemek',         'restaurant-outline',      'warning',  150, true),
  ('esnaf',         'Esnaf',         'storefront-outline',      'primary',  160, true),
  ('alisveris',     'Alışveriş',     'bag-outline',             'accent',   170, true),
  ('is-ilanlari',   'İş İlanları',   'briefcase-outline',       'success',  180, true),
  ('egitim',        'Eğitim',        'school-outline',          'info',     190, true),
  ('saglik',        'Sağlık',        'medkit-outline',          'danger',   200, true),
  ('teknoloji',     'Teknoloji',     'hardware-chip-outline',   'info',     210, true),
  ('yardimlasma',   'Yardımlaşma',   'heart-outline',           'success',  220, true),
  ('kayip-ilani',   'Kayıp İlanı',   'search-outline',          'warning',  230, true),
  ('acil-durum',    'Acil Durum',    'alert-circle-outline',    'danger',   240, true),
  ('duyuru',        'Duyuru',        'notifications-outline',   'primary',  250, true)
on conflict (slug) do update
  set name       = excluded.name,
      icon       = excluded.icon,
      tone       = excluded.tone,
      sort_order = excluded.sort_order;
