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

## Telegram izleme (0263)

- Olay → `telegram_notify(kind, metin, idem_key)` → `telegram_outbox` →
  dakikalık cron → `telegram-dispatch` fn → Telegram.
- Komutlar `telegram-webhook` fn üzerinden; kurulum: `scripts/telegram-setup.mjs`.
- Ziyaretçi ping: `POST /api/visit` (worker → cf geo → `visit_track` RPC).
- `TELEGRAM_BOT_TOKEN` yalnızca edge function env'de; repoya yazılmaz.
