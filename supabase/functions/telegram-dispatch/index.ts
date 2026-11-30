// telegram-dispatch: telegram_outbox kuyruğunu Telegram'a gönderen worker.
//
// Akış: pg_cron (telegram_dispatch_tick, dakikada bir) → bu fonksiyon →
// bekleyen outbox satırları → Telegram Bot API sendMessage → satır durumu
// (sent / failed / dead) güncellenir.
//
// Yetki: yalnızca vault'taki telegram_worker_secret (x-tg-token başlığı,
// telegram_worker_token_ok RPC ile doğrulanır).
//
// Telegram devre dışı / token eksikse kuyruk birikmeye devam eder; ana site
// etkilenmez. Token sonradan eklenince bekleyenler gönderilir.

const env = (key: string) => Deno.env.get(key) ?? '';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-tg-token',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const BATCH_SIZE = 30;
const MAX_ATTEMPTS = 5;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });

function serviceHeaders(): Record<string, string> {
  const key = env('SUPABASE_SERVICE_ROLE_KEY') || env('SUPABASE_SECRET_KEY');
  return { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
}

const baseUrl = () => (env('SUPABASE_URL') || '').replace(/\/$/, '');

async function rpc<T>(name: string, params: Record<string, unknown> = {}): Promise<T> {
  const response = await fetch(`${baseUrl()}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: serviceHeaders(),
    body: JSON.stringify(params),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`rpc_${name}_${response.status}:${text.slice(0, 300)}`);
  }
  return (text ? JSON.parse(text) : null) as T;
}

type OutboxRow = {
  id: number;
  kind: string;
  text: string;
  attempts: number;
};

async function fetchPending(): Promise<OutboxRow[]> {
  const response = await fetch(
    `${baseUrl()}/rest/v1/telegram_outbox?status=eq.pending&order=id.asc&limit=${BATCH_SIZE}`,
    { headers: serviceHeaders() },
  );
  if (!response.ok) {
    throw new Error(`outbox_fetch_${response.status}`);
  }
  return (await response.json()) as OutboxRow[];
}

async function markRow(
  id: number,
  patch: { status: string; attempts?: number; last_error?: string | null; sent_at?: string },
): Promise<void> {
  await fetch(`${baseUrl()}/rest/v1/telegram_outbox?id=eq.${id}`, {
    method: 'PATCH',
    headers: { ...serviceHeaders(), Prefer: 'return=minimal' },
    body: JSON.stringify(patch),
  });
}

const tgSend = async (chatId: string, text: string) => {
  const token = env('TELEGRAM_BOT_TOKEN').trim();
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4000), disable_web_page_preview: true }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.ok === false) {
    return { ok: false as const, error: String(payload?.description ?? `http_${response.status}`).slice(0, 300) };
  }
  return { ok: true as const };
};

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response(null, { headers: CORS_HEADERS });
  }
  if (request.method !== 'POST') {
    return json(405, { ok: false, reason: 'method_not_allowed' });
  }

  try {
    const tokenOk = await rpc<boolean>('telegram_worker_token_ok', {
      p_token: request.headers.get('x-tg-token') ?? '',
    });
    if (!tokenOk) {
      return json(401, { ok: false, reason: 'unauthorized' });
    }
  } catch (error) {
    return json(500, { ok: false, reason: 'auth_check_failed', error: String(error).slice(0, 200) });
  }

  if (env('TELEGRAM_ENABLED') === 'false') {
    return json(200, { ok: true, skipped: 'disabled' });
  }
  const botToken = env('TELEGRAM_BOT_TOKEN').trim();
  const chatId = env('TELEGRAM_CHAT_ID').trim();
  if (!botToken || !chatId) {
    // Token henüz eklenmediyse kuyruğu tüketme; kayıtlar bekler.
    return json(200, { ok: true, skipped: 'missing_config' });
  }

  try {
    const rows = await fetchPending();
    let sent = 0;
    let failed = 0;

    for (const row of rows) {
      // Telegram aynı sohbete ~1 msg/sn önerir; kısa bekleme eklenir.
      await new Promise((resolve) => setTimeout(resolve, 80));
      const result = await tgSend(chatId, row.text);
      const attempts = row.attempts + 1;
      if (result.ok) {
        await markRow(row.id, { status: 'sent', attempts, sent_at: new Date().toISOString() });
        sent += 1;
      } else {
        await markRow(row.id, {
          status: attempts >= MAX_ATTEMPTS ? 'dead' : 'pending',
          attempts,
          last_error: result.error,
        });
        failed += 1;
      }
    }

    return json(200, { ok: true, processed: rows.length, sent, failed });
  } catch (error) {
    return json(500, { ok: false, reason: 'dispatch_failed', error: String(error).slice(0, 300) });
  }
});
