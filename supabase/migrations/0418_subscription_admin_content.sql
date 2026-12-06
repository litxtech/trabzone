-- ---------------------------------------------------------------------------
-- 0418 — Abonelik kartı içerikleri admin panelinden yönetilir
--
--   subscription.* app_settings anahtarları is_public=true olduğundan
--   istemci app_public_settings() ile okur; admin_settings_set ile
--   panelden güncellenir. Değerler JSON: metinler string, haklar dizi.
-- ---------------------------------------------------------------------------

begin;

set search_path = public, extensions;

insert into public.app_settings (key, value, description_tr, is_public) values
  ('subscription.price_label',
   '"109,99 TL"',
   'Abonelik ekranlarında gösterilen aylık fiyat etiketi (gerçek tahsilat mağaza fiyatıdır).',
   true),
  ('subscription.hero_title',
   '"Şehrimizin platformu, birlikte büyüyelim!"',
   'Abonelik kartı ana başlığı (pitch varyantı).',
   true),
  ('subscription.hero_text',
   '"Sınırsız mesaj, sesli ve görüntülü arama, Ben Buradayım, Tanışma ve sesli odalar için Destekçi aboneliği — şehrin dijital geleceğine katkı."',
   'Abonelik kartı ana alt metni (pitch varyantı).',
   true),
  ('subscription.hero_expired_title',
   '"Aboneliğiniz sona erdi."',
   'Abonelik kartı başlığı (hak süresi dolmuş varyant).',
   true),
  ('subscription.hero_expired_text',
   '"Mesajlaşma günde 100 mesajla sınırlı; arama, Ben Buradayım, Tanışma ve sesli odalar kapalı. Sınırsız erişim için Destekçi aboneliğinizi başlatabilirsiniz."',
   'Abonelik kartı alt metni (hak süresi dolmuş varyant).',
   true),
  ('subscription.usage_note',
   '"31 günlük platform kullanım hakkınız başladı. {date} tarihine kadar Destekçi aboneliğinizi almayı unutmayın."',
   'Kullanım hakkı aktifken gösterilen not; {date} yerine bitiş tarihi yazılır.',
   true),
  ('subscription.benefits',
   '[
     {"icon":"chatbubbles","title":"Sınırsız mesajlaşma","text":"Ücretsizde günde 100 mesaj; Destekçi sınırsız yazar","tint":"#0EA5E9"},
     {"icon":"call","title":"Sesli ve görüntülü arama","text":"İnternet üzerinden ücretsiz ara","tint":"#16A34A"},
     {"icon":"location","title":"Ben Buradayım","text":"Aktiviteni duyur, yakındakilere katıl","tint":"#F59E0B"},
     {"icon":"people","title":"Tanışma","text":"Şehirden yeni insanlarla tanış","tint":"#E5484D"},
     {"icon":"mic","title":"Sesli odalar","text":"Konsey canlı sohbetlerine katıl","tint":"#8057F4"},
     {"icon":"heart","title":"Destekçi rozeti","text":"Profilinde özel destekçi işareti","tint":"#4169F5"}
   ]'::jsonb,
   'Abonelik kartı "Neler dahil" hak listesi: icon (Ionicons adı), title, text, tint (hex renk).',
   true)
on conflict (key) do nothing;

commit;
