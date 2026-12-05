-- 0360_drawer_menu.sql — Hamburger menü yapılandırması
--
-- `drawer.menu` genel uygulama ayarı: hamburger menüdeki butonların
-- etiketi, ipucu, simgesi, hedefi, görünürlüğü ve sırası yönetici
-- panelinden (Uygulama Menüsü) düzenlenir. `is_public = true` olduğu
-- için istemciler `app_public_settings` RPC'siyle okur; anahtar yoksa
-- ya da değer bozuksa uygulama içindeki varsayılan liste kullanılır
-- (src/features/navigation/drawer-menu.ts ile birebir aynıdır).
--
-- Bölümler (sıra sabittir): kesfet, canli, topluluk, yolculuk, saglik,
-- destek, vitrin. Öğe tipleri: link (iç rota), store (dış bağlantı
-- kartı), share (davet kartı). `module` doluysa ilgili `module.*`
-- özellik bayrağı kapalıyken öğe gizlenir.

insert into public.app_settings (key, value, description_tr, is_public) values (
  'drawer.menu',
  $$
  {
    "version": 1,
    "items": [
      {"id":"map","section":"kesfet","type":"link","label":"Etkileşim Haritası","hint":"Bağlantılar · Yolculuk · Mekân","icon":"map","href":"/map","module":"map","order":10},
      {"id":"real-estate","section":"kesfet","type":"link","label":"Trabzone Emlak","icon":"home-outline","href":"/marketplace/real-estate","module":"real_estate","order":20},
      {"id":"marketplace","section":"kesfet","type":"link","label":"Marketplace","icon":"storefront-outline","href":"/marketplace","module":"marketplace","order":30},
      {"id":"blog","section":"kesfet","type":"link","label":"Trabzon Blog","hint":"Gezi · Yaşam · Yerel rehberler","icon":"newspaper-outline","href":"/blog","module":"blog","order":40},
      {"id":"live","section":"canli","type":"link","label":"Canlı yayınlar","hint":"Şu an yayında olanlar","icon":"radio-outline","href":"/live","module":"live","tone":"primary","order":50},
      {"id":"konsey","section":"topluluk","type":"link","label":null,"hint":"Canlı sesli topluluk · basılı tut & konuş","icon":"people-outline","href":"/konsey","module":"konsey","tone":"primary","order":60},
      {"id":"ride","section":"yolculuk","type":"link","label":"Yolculuk Paylaşımı","hint":"Ara · Paylaş · Rezervasyon","icon":"car-sport","href":"/ride","module":"ride","tone":"primary","order":70},
      {"id":"ride-recurring","section":"yolculuk","type":"link","label":"Düzenli yolculuklar","icon":"repeat-outline","href":"/ride/recurring","module":"ride","order":80},
      {"id":"pharmacy","section":"saglik","type":"link","label":"Eczaneler","hint":"Nöbetçi eczane · Adres · Yol tarifi","icon":"medkit","href":"/eczaneler","module":"pharmacy","tone":"primary","order":90},
      {"id":"earthquake","section":"saglik","type":"link","label":"Deprem Merkezi","hint":"Trabzon ve çevresindeki son depremler","icon":"pulse-outline","href":"/deprem","module":"earthquake","order":100},
      {"id":"support","section":"destek","type":"link","label":"Yardım ve Destek","icon":"headset-outline","href":"/support","tone":"primary","order":110},
      {"id":"my-requests","section":"destek","type":"link","label":"Başvurularım","icon":"clipboard-outline","href":"/support/my-requests","badge":"safety","order":120},
      {"id":"privacy","section":"destek","type":"link","label":"Güvenlik ve gizlilik","icon":"shield-checkmark-outline","href":"/settings/privacy","order":130},
      {"id":"child-safety","section":"destek","type":"link","label":"Çocuk güvenliği ayarları","icon":"lock-closed-outline","href":"/settings/child-safety","order":140},
      {"id":"child-safety-policy","section":"destek","type":"link","label":"Çocuk güvenliği politikası","icon":"document-text-outline","href":"/policy/child-safety","order":150},
      {"id":"ride-safety","section":"destek","type":"link","label":"Güvenlik merkezi","icon":"shield-half-outline","href":"/ride/safety","order":160},
      {"id":"store-apple","section":"vitrin","type":"store","label":"App Store","hint":"iPhone için indir","url":"https://apps.apple.com/tr/app/trabzone/id6825082780?l=tr","order":200},
      {"id":"store-google","section":"vitrin","type":"store","label":"Google Play","hint":"Android için indir","url":"https://play.google.com/store/apps/details?id=com.litxtech.trabzone&pcampaignid=web_share","order":210},
      {"id":"invite","section":"vitrin","type":"share","label":"Trabzone’u Arkadaşlarınla Paylaş","hint":"Daha fazla kişiyi Trabzone’a davet et.","url":null,"order":220}
    ]
  }
  $$::jsonb,
  'Hamburger menü öğeleri: etiket, ipucu, simge, hedef, görünürlük ve bölüm içi sıra. Yönetici paneli > Uygulama Menüsü sayfasından düzenlenir.',
  true
)
on conflict (key) do nothing;
