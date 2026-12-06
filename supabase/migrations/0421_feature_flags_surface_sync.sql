-- 0421: Özellik bayrağı yüzey eşitlemesi.
--
-- Amaç: yönetici panelindeki her anahtar gerçek bir yüzeyi kapatsın;
-- uygulamadaki her kapatılabilir yüzeyin bir anahtarı olsun.
--
-- 1) Ölü anahtarlar silinir (kodda karşılığı kalmadı):
--    tab.checkin        → "Buradayım" sekmesi 0401'de menüye taşındı
--    share.longvideo    → paylaş menüsünde uzun video karosu artık yok
--    feed.featured_video→ öne çıkan video kartı akıştan kaldırıldı
--    feed.match_center  → Maç Merkezi kartı akıştan kaldırıldı
--    module.explore     → menüde bu modülü kullanan öğe kalmadı
--
-- 2) Kod tarafında okunan ama tabloda olmayan anahtarlar eklenir:
--    tab.discover, share.poll, feed.suggestions
--
-- 3) Kapatılamayan yüzeyler için yeni anahtarlar:
--    module.checkin / messages / calls / notifications / polls /
--    videos / tanis / live_news / places
--
-- is_public = true → app_feature_flags() + postgres_changes ile istemciye
-- anında yansır (feature_flags supabase_realtime yayınında).

delete from public.feature_flags
where key in (
  'tab.checkin',
  'share.longvideo',
  'feed.featured_video',
  'feed.match_center',
  'module.explore'
);

insert into public.feature_flags (key, label_tr, description_tr, category, enabled, is_public, critical) values
  -- Alt sekme çubuğu
  ('tab.discover',       'Keşfet sekmesi',        'Alt çubuktaki Keşfet sekmesini gösterir/gizler.', 'navigation', true, true, false),
  -- Paylaş menüsü
  ('share.poll',         'Anket paylaşımı',       'Paylaş menüsündeki anket oluşturma aksiyonunu gösterir/gizler.', 'compose', true, true, false),
  -- Akış içi bölümler
  ('feed.suggestions',   'Tanış kartı',           'Akış içinde gönderilerin arasına yerleşen Tanış (kişi önerisi) kartını gösterir/gizler.', 'feed', true, true, false),
  -- Menü / modül yüzeyleri
  ('module.checkin',     'Ben Buradayım',         'Ben Buradayım (konum paylaşımı) menü girişini ve check-in ekranlarını açar/kapatır.', 'modules', true, true, false),
  ('module.messages',    'Mesajlar',              'Başlıktaki mesaj simgesini, mesaj listesi ve sohbet ekranlarını açar/kapatır.', 'modules', true, true, false),
  ('module.calls',       'Sesli / görüntülü arama','Arama geçmişi ve arama ekranlarını açar/kapatır.', 'modules', true, true, false),
  ('module.notifications','Bildirimler ekranı',   'Başlıktaki bildirim zilini ve bildirim ekranını açar/kapatır.', 'modules', true, true, false),
  ('module.polls',       'Anketler',              'Anket ekranlarını ve profil menüsündeki Anketlerim girişini açar/kapatır.', 'modules', true, true, false),
  ('module.videos',      'Uzun videolar',         'Uzun video sayfalarını (liste, izleme, yönetim) açar/kapatır.', 'modules', true, true, false),
  ('module.tanis',       'Tanış',                 'Tanış ekranını ve kişi önerisi girişlerini açar/kapatır.', 'modules', true, true, false),
  ('module.live_news',   'Son Dakika / Anlık Haber','Son Dakika ve anlık haber sayfalarını açar/kapatır (akış rayı feed.live_news ile ayrıca yönetilir).', 'modules', true, true, false),
  ('module.places',      'Mekân sayfaları',       'Mekân ve işletme detay sayfalarını açar/kapatır.', 'modules', true, true, false)
on conflict (key) do update
  set label_tr = excluded.label_tr,
      description_tr = excluded.description_tr,
      category = excluded.category,
      is_public = excluded.is_public,
      critical = excluded.critical;

-- ---------------------------------------------------------------------------
-- Sunucu tarafı uygulama: notifications.campaigns
-- Kampanya gönderimi bayrak kapalıyken RPC düzeyinde de reddedilir —
-- yalnızca arayüzü gizlemek yetmez, kuyruğa düşen gönderim de durur.
-- (fonksiyon 0029'dan beri değişmedi; gövde birebir korunup kontrol eklendi)
-- ---------------------------------------------------------------------------
create or replace function public.tz_send_campaign(p_campaign_id uuid)
returns table (sent_count integer, target_count integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_campaign public.notification_campaigns%rowtype;
  v_sent integer := 0;
  v_target integer := 0;
begin
  if not coalesce((select enabled from public.feature_flags where key = 'notifications.campaigns'), true) then
    raise exception 'feature_disabled' using errcode = '22023';
  end if;

  select * into v_campaign
  from public.notification_campaigns
  where id = p_campaign_id
  for update;

  if not found then raise exception 'campaign_not_found' using errcode = 'P0002'; end if;
  if v_campaign.status = 'sent' then
    raise exception 'campaign_already_sent' using errcode = '22023';
  end if;

  select count(*) into v_target from public.tz_campaign_audience(v_campaign.audience);

  if v_target = 0 then
    raise exception 'campaign_has_no_recipients' using errcode = '22023';
  end if;

  insert into public.notifications (user_id, actor_id, kind, title, body, entity_type, entity_id, route, campaign_id)
  select a, null, 'system', v_campaign.title, v_campaign.body, 'campaign', v_campaign.id::text, v_campaign.route, v_campaign.id
  from public.tz_campaign_audience(v_campaign.audience) a;

  get diagnostics v_sent = row_count;

  update public.notification_campaigns
  set status = 'sent',
      sent_at = now(),
      target_count = v_target,
      sent_count = v_sent,
      failed_count = greatest(v_target - v_sent, 0),
      updated_at = now()
  where id = p_campaign_id;

  return query select v_sent, v_target;
end;
$$;

revoke all on function public.tz_send_campaign(uuid) from public, anon, authenticated;
