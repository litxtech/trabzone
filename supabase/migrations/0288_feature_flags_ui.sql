-- Feature flags for UI surfaces: tabs, feed sections, compose actions, map layers.
-- Existing flags from 0025 stay untouched; new rows are added/updated here.
-- is_public = true so the app can read them via public.app_feature_flags().

insert into public.feature_flags (key, label_tr, description_tr, category, enabled, is_public, critical) values
  -- Alt sekme çubuğu
  ('tab.feed',     'Akış sekmesi',        'Alt çubuktaki Akış (ana sayfa) sekmesini gösterir/gizler.', 'navigation', true, true, false),
  ('tab.checkin',  'Buradayım sekmesi',    'Alt çubuktaki Buradayım (konum/harita) sekmesini gösterir/gizler.', 'navigation', true, true, false),
  ('tab.reels',    'Reels sekmesi',       'Alt çubuktaki Reels sekmesini gösterir/gizler.', 'navigation', true, true, false),
  ('tab.profile',  'Profil sekmesi',       'Alt çubuktaki Profil sekmesini gösterir/gizler.', 'navigation', true, true, false),
  -- Akış üst bölümleri
  ('feed.stories',        'Hikâye rayı',          'Akışın üstündeki hikâye şeridini gösterir/gizler.', 'feed', true, true, false),
  ('feed.live_news',      'Canlı haber rayı',     'Akışın üstündeki Anlık Gelişmeler şeridini gösterir/gizler.', 'feed', true, true, false),
  ('feed.featured_video', 'Öne çıkan uzun video','Akışın üstündeki öne çıkan uzun video kartını gösterir/gizler.', 'feed', true, true, false),
  ('feed.match_center',   'Maç Merkezi kartı',    'Akışın üstündeki Maç Merkezi kartını gösterir/gizler.', 'feed', true, true, false),
  -- Harita
  ('map.history_atlas',   'Türk Tarih Atlası',    'Haritadaki tarihî başkent katmanını ve Atlas keşif girişini açar/kapatır.', 'map', true, true, false),
  -- Paylaşım menüsü aksiyonları
  ('share.post',      'Gönderi paylaşımı',   'Paylaş menüsündeki gönderi oluşturma aksiyonunu gösterir/gizler.', 'compose', true, true, false),
  ('share.activity',  'Aktivite paylaşımı',  'Paylaş menüsündeki aktivite oluşturma aksiyonunu gösterir/gizler.', 'compose', true, true, false),
  ('share.photo',     'Fotoğraf paylaşımı',  'Paylaş menüsündeki fotoğraf gönderme aksiyonunu gösterir/gizler.', 'compose', true, true, false),
  ('share.video',     'Video paylaşımı',     'Paylaş menüsündeki video gönderme aksiyonunu gösterir/gizler.', 'compose', true, true, false),
  ('share.reel',      'Reels paylaşımı',     'Paylaş menüsündeki Reels aksiyonunu gösterir/gizler.', 'compose', true, true, false),
  ('share.longvideo', 'Uzun video paylaşımı','Paylaş menüsündeki uzun video aksiyonunu gösterir/gizler.', 'compose', true, true, false),
  ('share.story',     'Hikâye paylaşımı',    'Paylaş menüsündeki hikâye aksiyonunu gösterir/gizler.', 'compose', true, true, false),
  ('share.live',      'Anlık haber paylaşımı','Paylaş menüsündeki Anlık Haber aksiyonunu gösterir/gizler.', 'compose', true, true, false),
  ('share.listing',   'İlan paylaşımı',      'Paylaş menüsündeki marketplace ilanı aksiyonunu gösterir/gizler.', 'compose', true, true, false),
  -- Menü modülleri (hamburger çekmecesi)
  ('module.explore',       'Trabzon Keşfet',   'Menüdeki Trabzon Keşfet girişini gösterir/gizler.', 'modules', true, true, false),
  ('module.map',           'Etkileşim Haritası','Menüdeki Etkileşim Haritası girişini gösterir/gizler.', 'modules', true, true, false),
  ('module.real_estate',   'Trabzone Emlak',   'Menüdeki emlak girişini gösterir/gizler.', 'modules', true, true, false),
  ('module.marketplace',   'Marketplace',      'Menüdeki marketplace girişini gösterir/gizler.', 'modules', true, true, false),
  ('module.blog',          'Trabzon Blog',     'Menüdeki blog girişini gösterir/gizler.', 'modules', true, true, false),
  ('module.ride',          'Yolculuk Paylaşımı','Menüdeki yolculuk paylaşımı girişini gösterir/gizler.', 'modules', true, true, false),
  ('module.pharmacy',      'Eczaneler',        'Menüdeki eczane girişini gösterir/gizler.', 'modules', true, true, false),
  ('module.earthquake',    'Deprem Merkezi',   'Menüdeki deprem merkezi girişini gösterir/gizler.', 'modules', true, true, false)
on conflict (key) do update
  set label_tr = excluded.label_tr,
      description_tr = excluded.description_tr,
      category = excluded.category,
      is_public = excluded.is_public,
      critical = excluded.critical;

-- Canlı güncelleme için gerekli erişim: `feature_flags` tablosu 0025'te
-- anon/authenticated'dan tamamen revoke edilmişti. `is_public` satırların
-- okunabilmesi hem `app_feature_flags()` RPC'sinin realtime karşılığını
-- (postgres_changes RLS'e tabidir) hem de doğrudan seçimleri mümkün kılar.
grant select on public.feature_flags to anon, authenticated;

drop policy if exists feature_flags_public_read on public.feature_flags;
create policy feature_flags_public_read
  on public.feature_flags
  for select
  to anon, authenticated
  using (is_public);

-- Canlı güncelleme: admin bir flag'i değiştirdiğinde istemciler postgres_changes
-- ile anında haberdar olur (useFeatureFlags hook'u bu tabloyu dinler).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'feature_flags'
    ) then
      alter publication supabase_realtime add table public.feature_flags;
    end if;
  end if;
end $$;
