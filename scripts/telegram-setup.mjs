// Telegram bot kurulumu:
//   TELEGRAM_BOT_TOKEN=... node scripts/telegram-setup.mjs
//
// Adımlar:
//   1. getMe — token geçerliliği
//   2. setWebhook — telegram-webhook edge function'ına yönlendirme
//   3. Yönetici sohbetine test mesajı
//
// Token komut satırı geçmişinde görünmesin diye env'den okunur; hiçbir
// dosyaya yazılmaz.

import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const envFile = Object.fromEntries(
  readFileSync(join(root, '.env'), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.includes('=') && !line.trim().startsWith('#'))
    .map((line) => {
      const i = line.indexOf('=');
      return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
    }),
);

const env = (k) => (process.env[k] ?? envFile[k] ?? '').trim();

const token = env('TELEGRAM_BOT_TOKEN');
const chatId = env('TELEGRAM_CHAT_ID') || '8835197416';
const webhookSecret = env('TELEGRAM_WEBHOOK_SECRET') || randomBytes(24).toString('hex');
const functionsBase = `https://${env('SUPABASE_PROJECT_REF')}.supabase.co/functions/v1`;

if (!token) {
  console.error('TELEGRAM_BOT_TOKEN gerekli. Örnek:');
  console.error('  $env:TELEGRAM_BOT_TOKEN="..." ; node scripts/telegram-setup.mjs');
  process.exit(1);
}

const api = async (method, body = {}) => {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
};

const me = await api('getMe');
if (!me.ok) {
  console.error('❌ Token geçersiz:', me.description);
  process.exit(1);
}
console.log(`✅ Bot doğrulandı: @${me.result.username} (${me.result.first_name})`);

const webhookUrl = `${functionsBase}/telegram-webhook`;
const hook = await api('setWebhook', {
  url: webhookUrl,
  secret_token: webhookSecret,
  allowed_updates: ['message'],
  drop_pending_updates: true,
});
console.log(hook.ok ? `✅ Webhook kuruldu: ${webhookUrl}` : `⚠️ Webhook: ${hook.description}`);

if (!env('TELEGRAM_WEBHOOK_SECRET')) {
  console.log(`ℹ️  Webhook sırrı üretildi — Supabase secrets'a ekle:`);
  console.log(`   TELEGRAM_WEBHOOK_SECRET=${webhookSecret}`);
}

const test = await api('sendMessage', {
  chat_id: chatId,
  text: [
    '🟢 TRABZONE BİLDİRİM SİSTEMİ',
    '',
    'Telegram bağlantısı başarıyla kuruldu.',
    '',
    `Bot: @${me.result.username}`,
    'Yönetici: @toprak9717',
    'Durum: AKTİF',
    '',
    'Trabzone canlı izleme sistemi devreye alınmaya hazır.',
  ].join('\n'),
});
console.log(test.ok ? `✅ Test mesajı gönderildi (chat ${chatId})` : `❌ Mesaj hatası: ${test.description}`);

console.log('\nEdge function env (Supabase Dashboard → Edge Functions → Secrets):');
console.log('  TELEGRAM_BOT_TOKEN=<token>');
console.log(`  TELEGRAM_CHAT_ID=${chatId}`);
console.log('  TELEGRAM_ENABLED=true');
console.log(`  TELEGRAM_WEBHOOK_SECRET=${webhookSecret}`);
console.log('\nWorker env (wrangler secret / secrets.json):');
console.log('  TELEGRAM_BOT_TOKEN=<token>');
console.log(`  TELEGRAM_CHAT_ID=${chatId}`);
