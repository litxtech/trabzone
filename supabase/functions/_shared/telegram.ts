// Telegram Bot API yardımcıları — telegram-dispatch ve telegram-webhook
// tarafından paylaşılır. Token yalnızca edge function env'inden okunur.
const TELEGRAM_API = 'https://api.telegram.org';

export const telegramEnv = {
  token: () => (Deno.env.get('TELEGRAM_BOT_TOKEN') ?? '').trim(),
  chatId: () => (Deno.env.get('TELEGRAM_CHAT_ID') ?? '').trim(),
  enabled: () => (Deno.env.get('TELEGRAM_ENABLED') ?? 'true').trim() !== 'false',
  webhookSecret: () => (Deno.env.get('TELEGRAM_WEBHOOK_SECRET') ?? '').trim(),
};

export function telegramConfigured(): { ok: boolean; reason?: string } {
  if (!telegramEnv.enabled()) return { ok: false, reason: 'disabled' };
  if (!telegramEnv.token()) return { ok: false, reason: 'missing_token' };
  if (!telegramEnv.chatId()) return { ok: false, reason: 'missing_chat_id' };
  return { ok: true };
}

export type TelegramResult =
  | { ok: true; message_id?: number }
  | { ok: false; status: number; error: string };

export async function telegramSend(
  chatId: string | number,
  text: string,
): Promise<TelegramResult> {
  const token = telegramEnv.token();
  if (!token) return { ok: false, status: 0, error: 'missing_token' };

  try {
    const response = await fetch(`${TELEGRAM_API}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: text.slice(0, 4000),
        disable_web_page_preview: true,
      }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload?.ok === false) {
      return {
        ok: false,
        status: response.status,
        error: String(payload?.description ?? `http_${response.status}`).slice(0, 300),
      };
    }
    return { ok: true, message_id: payload?.result?.message_id };
  } catch (error) {
    return { ok: false, status: 0, error: String(error).slice(0, 300) };
  }
}

export async function telegramCall<T = unknown>(
  method: string,
  body: Record<string, unknown> = {},
): Promise<{ ok: boolean; result?: T; error?: string }> {
  const token = telegramEnv.token();
  if (!token) return { ok: false, error: 'missing_token' };
  try {
    const response = await fetch(`${TELEGRAM_API}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload?.ok === false) {
      return { ok: false, error: String(payload?.description ?? `http_${response.status}`).slice(0, 300) };
    }
    return { ok: true, result: payload?.result as T };
  } catch (error) {
    return { ok: false, error: String(error).slice(0, 300) };
  }
}
