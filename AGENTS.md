# Trabzone — Agent Notları

## Deploy (web + worker)

Üretim `trabzoneapp.com`, **trabzone** Cloudflare hesabındaki (`21ce48eb6defc0ca66e9a80aec0588e1`)
`trabzone-web` Worker'ından servis edilir. `tamuso` hesabındaki (`4c606092...`) aynı adlı worker
eski bir kopyadır — oraya deploy etmek canlıyı GÜNCELLEMEZ.

```bash
npm run build:web
node scripts/gen-worker-template.mjs   # dist/index.html → worker/template.js
node scripts/gen-worker-routes.mjs     # vercel.json → worker/routes.json
CLOUDFLARE_ACCOUNT_ID=21ce48eb6defc0ca66e9a80aec0588e1 npx wrangler deploy
```

Worker secret'ları `worker/secrets.json`'da tutulur; değişince:
`... npx wrangler secret bulk < worker/secrets.json`

## DB

- Migration'lar `supabase/migrations/` altında numaralı; canlıya
  `node scripts/db-run-sql.mjs <dosya>` (Management API, .env'deki
  SUPABASE_ACCESS_TOKEN + SUPABASE_PROJECT_REF) ile uygulanır.
- Edge function'lar: `npx supabase functions deploy <ad> --no-verify-jwt`
  (config.toml'da `verify_jwt = false` şart — cron/pg_net çağırır).

## Sürüm kartı / yenilik notları (0459)

- Hamburger menüdeki kart `app_settings['app.release']` = `{version, notes[]}`
  okur; `commit_sha`/`generated_at`/`generator` ek alanları üretim izi taşır.
- AI taslağı: `release-notes` edge fn (GitHub commit'leri veya istemci listesi
  → DeepSeek). Admin paneli `/admin/updates` → "AI ile Taslak Oluştur".
  Script: `npm run release:notes [-- --dry-run]` — yerel git'ten üretip yazar.
- DeepSeek bakiyesi bitince (`deepseek_402`) hem blog AI hem bu özellik durur.

## Telegram izleme (0263)

- Olay → `telegram_notify(kind, metin, idem_key)` → `telegram_outbox` →
  dakikalık cron → `telegram-dispatch` fn → Telegram.
- Komutlar `telegram-webhook` fn üzerinden; kurulum: `scripts/telegram-setup.mjs`.
- Ziyaretçi ping: `POST /api/visit` (worker → cf geo → `visit_track` RPC).
- `TELEGRAM_BOT_TOKEN` yalnızca edge function env'de; repoya yazılmaz.

## DeepSeek anahtarı (0458)

- `app_settings['ai.deepseek_api_key']` = `{"key": "sk-…"}` (is_public=false).
  Admin paneli `/admin/settings` → "Yapay Zekâ" kartı; yazma yalnızca
  `admin_ai_key_set` RPC'si (settings.manage + gerekçe; audit maskeli).
- Edge function'lar `_shared/deepseek-key.ts` ile okur: önce DB, yoksa
  `DEEPSEEK_API_KEY` env fallback; 60 sn isolate cache.
- `admin_settings_get` bu anahtarı maskeler, `admin_settings_set` reddeder
  (`use_admin_ai_key_set`) — secret'ı generic ayar yolundan değiştirme.

## Trabzone Health (0455/0456)

- `/admin/system` = sağlık merkezi. Veri: `health_modules` + `health_checks`
  (her check tek satır `(ok, detail)` döndüren SQL) + `health_check_runs` +
  `health_alerts`.
- pg_cron `health-checks-tick` (15 dk) → `health_run_due_checks()` →
  `health_run_one()`; fail → `health_alerts` upsert + `telegram_notify('monitor')`
  (yalnızca yeni açılışta, count=1 iken bildirim gider).
- Admin RPC'leri `system.view` ister: `admin_health_overview`,
  `admin_health_module`, `admin_health_run_check/module/all`,
  `admin_health_alert_action`.
- HTTP canary: worker `scheduled()` + `triggers.crons` (15 dk) → 3 hedefe
  istek; fail → `track_error` → `client_errors` + Telegram (saat bucket'ı).
- İstemci hataları: `src/features/monitor/error-reporter.ts` (web error/
  rejection + native ErrorUtils + ErrorBoundary) → `POST /api/error`
  (`api/error.js`) → `client_error_report` RPC (saatlik 30 imza Telegram sınırı).
- Yeni modül/check eklerken `health_modules`/`health_checks`'e insert;
  check_sql tek satır `select <ifade> as ok, '<metin>' as detail` olmalı.
  Modül kataloğu ADMIN_NAV ile hizalı tutulmalı (sports 0379'da kaldırıldı).

## Ezan Vakitleri (0467/0469)

- `prayer-times` edge fn AlAdhan `calendar/{YYYY}/{MM}` çağırır —
  `{MM}-{YYYY}` biçimi 400 döner (canlıda yaşandı). Önbellek
  `prayer_time_cache` (cache_key `geo:lat2:lng2:method:yyyy-mm`).
- `PrayerBridge` (_layout) yalnızca native'de çalışır; web'de yerel
  bildirim planlanamaz, köprü web'de no-op.
- Karşılaştırma: `node scripts/prayer-times-check.mjs --city "Trabzon"`
  (Diyanet aynası namazvakti.mtopal.dev, method=13 ±1-2 dk).
- Admin sayfası `/admin/ezan-sesleri` (web-only), izin `prayer.view/manage`.
- Bildirim sesi (0471): özel sesler uygulama kapalıyken yalnızca **paket
  içi** dosyalardan çalınabilir (Android `res/raw`, iOS bundle). Bir
  `prayer_audio` kaydı `bundled_file` doluysa bildirim sesi olabilir;
  kullanıcı `notify_sound` ('ezan'|'system') ile seçer, `sound_enabled=false`
  sessize alır. Android'de her paket sesi `prayer-snd-*` kanalına bağlanır
  (kanal sesi değiştirilemez); sistem sesi `prayer` kanalında kalır.
- Bildirim "Durdur" eylemi: `prayer` kategorisi + `prayer_stop` action
  (push-registration); PushBridge gösterilen ezan bildirimlerini kapatır —
  Android'de ses kesilir. STORAGE_KEY `scheduledV2` (kategori eklenince
  planlar bir kez yeniden yazılır).
- Ses pakete alma: `node scripts/bundle-prayer-sound.mjs <audio_id|default>
  [dosya.wav]` — depodan indirir, `assets/sounds/`'a yazar, `app.config.ts`
  `sounds` dizisine ekler, `bundled_file`'ı DB'de işaretler. iOS bildirim
  sesi yalnızca .wav/.caf/.aif kabul eder; yeni native build gerekir.

## Sosyal içerik SEO'su (0470)

- `/post/:id` ve `/reel/:id` `api/social.js`'e rewrite edilir; `server/social.js`
  SPA kabuğunu doldurur (OG + JSON-LD `SocialMediaPosting`/`VideoObject`).
- Veri yalnızca `seo_social_post`/`seo_social_reel`/`seo_social_urls` RPC'lerinden
  (anon grant'li): `visibility='public'` + moderasyon görünür + arşivsiz +
  child-protected değil + profil public. Repost, AI/kaynak haber ve canlı
  gelişme içerikleri hariç (kendi `/haber`, `/anlik-haber` sayfaları var).
- `sitemap-social.xml` → `api/sitemap?type=social`; `generate-seo.mjs`
  sitemapIndex'e ekler. Özel/içerik bulunamazsa 404 + noindex SPA kabuğu döner.

## Custom domain'ler

`admin.trabzoneapp.com` eskiden Vercel'e CNAME'liydi (vercel-dns-017.com) — kayıt
silindi ve worker custom domain olarak bağlandı; artık `/admin`'e 307 ile yönleniyor.
Benzer bir 'site açılmıyor' şikâyetinde önce DNS'i kontrol et:
`nslookup <host>` — Cloudflare IP'leri (104.21.x/172.67.x) dönmeli.

## Web açılış kontrolü (zorunlu)

- `src/app` altında her `X.web.tsx` için platformsuz `X.tsx` kardeşi ŞART
  (admin sayfalarında `export { default } from '@/features/admin/web-only-fallback';`).
  Eksikse expo-router açılışta hata fırlatır, React hiç mount olmaz ve TÜM site
  "Yükleniyor…" kabuğunda kalır; HTTP 200 döndüğü için curl bunu göstermez.
- Deploy sonrası gerçek tarayıcıyla doğrula (HTTP kodu yetmez):
  `chrome --headless=new --virtual-time-budget=25000 --enable-logging=stderr --dump-dom <url>`
  → `<div id="root">` dolu olmalı, `id="tz-shell"` kalkmış olmalı, stderr'de `Uncaught` olmamalı.

## Sohbet teması cihaz önbelleği + composer dokunuşları

- `chat-theme-cache.ts`: tema tercihleri kullanıcı bazında AsyncStorage'a yazılır,
  AppProviders açılış kapısında belleğe alınır ve `useChatThemePrefs`'e
  `initialData`+`initialDataUpdatedAt` olarak verilir. Olmazsa sohbete girişte
  ağ yanıtı beklenirken ekran varsayılan arka planla çizilir, veri gelince renk
  sıçrar (flicker). Query key kullanıcı bazlıdır: `['chat-theme','prefs',userId]`.
- Web'de composer butonlarına dokununca input blur olur → klavye kapanır →
  composer kayar → ilk tıklama yutulur. İki katmanlı çözüm: composer satırında
  input dışı mousedown/touchstart `preventDefault` (odak korunur) + gönder
  butonu web'de `onPressIn`'e bağlı, `fireSend` 600 ms damga penceresiyle
  `onPress` tekrarını eler.
