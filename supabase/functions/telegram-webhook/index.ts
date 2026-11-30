// telegram-webhook: Telegram bot komutlarını işler.
//
// Kayıt: scripts/telegram-setup.mjs setWebhook ile bu uca
// secret_token parametresini kaydeder; Telegram her güncellemede
// X-Telegram-Bot-Api-Secret-Token başlığında gönderir.
//
// Güvenlik:
//   • TELEGRAM_WEBHOOK_SECRET tanımlıysa başlık doğrulanır.
//   • Komutlar yalnızca TELEGRAM_CHAT_ID (yönetici) sohbetinden işlenir.

import { telegramCall, telegramEnv, telegramSend } from '../_shared/telegram.ts';

const env = (key: string) => Deno.env.get(key) ?? '';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function serviceHeaders(): Record<string, string> {
  const key = env('SUPABASE_SERVICE_ROLE_KEY') || env('SUPABASE_SECRET_KEY');
  return { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
}

const baseUrl = () => (env('SUPABASE_URL') || '').replace(/\/$/, '');

async function rpc<T>(name: string, params: Record<string, unknown> = {}): Promise<T | null> {
  const response = await fetch(`${baseUrl()}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: serviceHeaders(),
    body: JSON.stringify(params),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`rpc_${name}_${response.status}:${text.slice(0, 300)}`);
  }
  return (text ? JSON.parse(text) : null) as T | null;
}

const HELP_TEXT = [
  '🤖 TRABZONE İZLEME BOTU',
  '',
  '/status – Sistem bağlantı durumu',
  '/stats – Anlık istatistikler',
  '/today – Günlük ziyaretçi raporu',
  '/support – Destek talepleri özeti',
  '/complaints – Şikayet özeti',
  '/errors – Son sistem hataları',
  '/notifications – Bildirim ayarları',
  '/notifications <tür> on|off – Tür aç/kapa',
  '/help – Komut listesi',
  '',
  'Türler: visitor, page_visit, signup, support, complaint,',
  'contact, security, error, payment, daily_report',
].join('\n');

function statusText(outbox: Record<string, unknown> | null): string {
  const cfg = [];
  if (telegramEnv.token()) cfg.push('bot: tanımlı');
  else cfg.push('bot: TOKEN EKSİK');
  cfg.push(`chat: ${telegramEnv.chatId() || 'tanımsız'}`);
  const pending = outbox?.pending ?? '-';
  const sent = outbox?.sent_24h ?? '-';
  const failed = outbox?.failed ?? '-';
  return [
    '🟢 TRABZONE BİLDİRİM SİSTEMİ',
    '',
    `Bot: @TrabzoneMonitorBot (${cfg.join(', ')})`,
    `Kuyruk: ${pending} bekleyen · son 24s ${sent} gönderildi · ${failed} başarısız`,
    'Durum: AKTİF',
  ].join('\n');
}

function todayText(s: Record<string, unknown> | null): string {
  if (!s) return 'İstatistik alınamadı.';
  return [
    `📊 GÜNLÜK ÖZET — ${s.date ?? ''}`,
    '',
    `Toplam ziyaret: ${s.page_views ?? 0} görüntüleme`,
    `Tekil ziyaretçi: ${s.visits ?? 0} oturum`,
    `Yeni üye: ${s.signups ?? 0}`,
    `Destek talebi: ${s.support ?? 0}`,
    `Şikayet: ${s.complaints ?? 0}`,
    `İletişim: ${s.contacts ?? 0}`,
    `Hata: ${s.errors ?? 0}`,
    `Bekleyen bildirim: ${s.pending_outbox ?? 0}`,
  ].join('\n');
}

function supportText(s: Record<string, unknown> | null): string {
  if (!s) return 'Destek özeti alınamadı.';
  const recent = (s.recent as Array<Record<string, unknown>>) ?? [];
  const lines = recent.map(
    (r) => `• #${r.ticket_no ?? '-'} [${r.status_code}] ${r.subject ?? '-'} (${r.at})`,
  );
  return [
    `🎧 DESTEK TALEPLERİ`,
    '',
    `Açık: ${s.open ?? 0} · Bugün: ${s.today ?? 0}`,
    ...(lines.length ? ['', ...lines] : []),
  ].join('\n');
}

function complaintsText(s: Record<string, unknown> | null): string {
  if (!s) return 'Şikayet özeti alınamadı.';
  const recent = (s.recent as Array<Record<string, unknown>>) ?? [];
  const lines = recent.map(
    (r) => `• #${r.report_no ?? '-'} [${r.st}] ${r.reason_category ?? '-'} (${r.at})`,
  );
  return [
    `⚠️ ŞİKAYETLER`,
    '',
    `Açık: ${s.open ?? 0} · Bugün: ${s.today ?? 0}`,
    ...(lines.length ? ['', ...lines] : []),
  ].join('\n');
}

function errorsText(rows: Array<Record<string, unknown>> | null): string {
  if (!rows || rows.length === 0) return 'Kayıtlı sistem hatası yok. ✅';
  const lines = rows.map(
    (r) => `• [${r.service ?? 'genel'}${r.http_code ? ` ${r.http_code}` : ''}] x${r.count} ${String(r.summary ?? '').slice(0, 80)} (${r.at})`,
  );
  return ['🚨 SON SİSTEM HATALARI', '', ...lines].join('\n');
}

function settingsText(settings: Record<string, boolean> | undefined): string {
  const entries = Object.entries(settings ?? {});
  if (!entries.length) return 'Ayar okunamadı.';
  const lines = entries.map(([k, v]) => `${v ? '✅' : '⛔'} ${k}`);
  return ['🔔 BİLDİRİM AYARLARI', '', ...lines, '', 'Kapatmak: /notifications <tür> off'].join('\n');
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') {
    return json(405, { ok: false });
  }

  const expectedSecret = telegramEnv.webhookSecret();
  if (expectedSecret) {
    const got = request.headers.get('x-telegram-bot-api-secret-token') ?? '';
    if (got !== expectedSecret) {
      return json(401, { ok: false });
    }
  }

  let update: { message?: { chat?: { id?: number }; text?: string } };
  try {
    update = await request.json();
  } catch {
    return json(400, { ok: false });
  }

  const chatId = update.message?.chat?.id;
  const text = (update.message?.text ?? '').trim();
  if (!chatId || !text.startsWith('/')) {
    return json(200, { ok: true });
  }

  // Yalnızca yönetici sohbeti.
  if (String(chatId) !== telegramEnv.chatId()) {
    await telegramSend(chatId, '⛔ Bu bot yalnızca Trabzone yöneticisi içindir.');
    return json(200, { ok: true });
  }

  const [command, ...args] = text.split(/\s+/);
  const cmd = (command ?? '').replace(/@\w+$/, '').toLowerCase();

  try {
    let reply: string;
    switch (cmd) {
      case '/start':
        reply = [
          '🟢 TRABZONE BİLDİRİM SİSTEMİ',
          '',
          'Telegram bağlantısı başarıyla kuruldu.',
          'Bot: @TrabzoneMonitorBot',
          'Durum: AKTİF',
          '',
          'Komutlar için /help',
        ].join('\n');
        break;
      case '/status': {
        const outbox = await rpc<Record<string, unknown>>('telegram_outbox_stats');
        reply = statusText(outbox);
        break;
      }
      case '/stats':
      case '/today': {
        const s = await rpc<Record<string, unknown>>('telegram_stats_today');
        reply = todayText(s);
        break;
      }
      case '/support': {
        const s = await rpc<Record<string, unknown>>('telegram_support_summary');
        reply = supportText(s);
        break;
      }
      case '/complaints': {
        const s = await rpc<Record<string, unknown>>('telegram_complaints_summary');
        reply = complaintsText(s);
        break;
      }
      case '/errors': {
        const rows = await rpc<Array<Record<string, unknown>>>('telegram_errors_recent');
        reply = errorsText(rows);
        break;
      }
      case '/notifications': {
        if (args.length === 2) {
          const [kind, flag] = args;
          const r = await rpc<Record<string, unknown>>('telegram_set_notify', {
            p_kind: kind,
            p_enabled: flag === 'on',
          });
          reply = r?.ok
            ? `${flag === 'on' ? '✅' : '⛔'} ${kind} bildirimleri ${flag === 'on' ? 'açıldı' : 'kapatıldı'}.`
            : `Bilinmeyen tür: ${kind}`;
        } else {
          const outbox = await rpc<Record<string, unknown>>('telegram_outbox_stats');
          reply = settingsText(outbox?.settings as Record<string, boolean> | undefined);
        }
        break;
      }
      case '/help':
      default:
        reply = HELP_TEXT;
        break;
    }
    await telegramSend(chatId, reply);
  } catch (error) {
    await telegramSend(chatId, `⚠️ Komut işlenemedi: ${String(error).slice(0, 120)}`);
  }

  return json(200, { ok: true });
});
