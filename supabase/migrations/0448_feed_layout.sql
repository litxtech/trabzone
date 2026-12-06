-- 0448 — Akış düzeni: `feed.layout` genel ayarı
--
-- Rayların bölge (composer üstü / composer altı / gönderi arası), sıra ve
-- görünürlüğü `app_settings['feed.layout']` içinde tutulur; yönetici paneli
-- → "Akış Düzeni" sayfası düzenler. is_public=true olduğu için istemciler
-- `app_public_settings` RPC'siyle okur — ayar yoksa istemcideki varsayılan
-- düzen (src/features/feed/layout.ts → FEED_RAIL_CATALOG default'ları)
-- kullanılır; buradaki satır yalnızca yönetici düzenlemesinin başlangıç
-- değerini verir.

insert into public.app_settings (key, value, description_tr, is_public) values (
  'feed.layout',
  $$
  {
    "version": 1,
    "rails": [
      {"id":"konsey","zone":"above","order":10,"enabled":true},
      {"id":"checkins","zone":"below","order":10,"enabled":true},
      {"id":"live_news","zone":"below","order":20,"enabled":true},
      {"id":"live","zone":"below","order":30,"enabled":true},
      {"id":"polls","zone":"below","order":40,"enabled":true},
      {"id":"help","zone":"inline","order":10,"after":3,"enabled":true},
      {"id":"suggestions","zone":"inline","order":20,"after":4,"enabled":true},
      {"id":"pharmacy","zone":"inline","order":30,"after":6,"enabled":false}
    ]
  }
  $$::jsonb,
  'Akış düzeni: hangi rayın hangi bölgede (above/below/inline), hangi sırada ve kaçıncı gönderiden sonra görüneceği. Admin → Akış Düzeni ile canlı düzenlenir.',
  true
) on conflict (key) do nothing;

-- Yönetici değişikliğinin açık oturumlara anında yansıması için
-- app_settings postgres_changes yayınına eklenir (istemci
-- usePublicSettings üzerinden abone olur; aksi halde 30 sn taze süre).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'app_settings'
     ) then
    alter publication supabase_realtime add table public.app_settings;
  end if;
end $$;
