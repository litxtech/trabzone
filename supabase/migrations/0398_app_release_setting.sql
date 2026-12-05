-- app.release: en güncel yayınlanan sürüm ve yenilik notları.
-- Hamburger menüdeki sürüm kartı bu ayarı `app_public_settings` üzerinden
-- okur: installed < version ise "Yeni sürüm var — Güncelle" butonu çıkar,
-- karta dokununca notlar liste halinde gösterilir. Yeni sürüm yayınlanınca
-- bu satır güncellenir (yapı derlemesi gerekmez).
--
-- Ayrıca drawer.menu vitrin öğelerinin (store-apple / store-google /
-- invite) hamburger menüde hidden işaretlenmesi kalıcı kayıt olarak
-- burada tutulur — öğeler artık yalnızca Ayarlar sayfasında görünür.

insert into public.app_settings (key, value, description_tr, is_public) values (
  'app.release',
  $$
  {
    "version": "1.1.2",
    "notes": [
      "Konsey sesli sohbetleri yenilendi: üyelik bildirimleri artık tüm üyelere ulaşıyor.",
      "Gönderi yazarken basılı tutma ile kopyala / yapıştır menüsü eklendi.",
      "Video paylaşımı hızlandı: videolar yüklemeden önce otomatik sıkıştırılıyor.",
      "Hamburger menü sadeleştirildi; mağaza ve davet bağlantıları Ayarlar'a taşındı.",
      "Performans iyileştirmeleri ve hata düzeltmeleri."
    ]
  }
  $$::jsonb,
  'En güncel uygulama sürümü ve yenilik notları (hamburger menüdeki sürüm kartı okur). Yeni sürüm yayınlanınca version + notes güncellenir.',
  true
)
on conflict (key) do nothing;

-- Vitrin öğeleri hamburger menüde gizli: remote yapılandırma default
-- öğelerin üstüne merge edildiği için hidden:true tüm derlemelerde
-- anında geçerli olur.
update public.app_settings
set value = jsonb_set(
  value, '{items}',
  (select jsonb_agg(
     case when item->>'id' in ('store-apple','store-google','invite')
          then item || '{"hidden":true}'::jsonb
          else item end)
   from jsonb_array_elements(value->'items') item)
)
where key = 'drawer.menu';
