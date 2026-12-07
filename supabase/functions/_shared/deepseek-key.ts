// DeepSeek API anahtarı çözümleyici.
//
// Öncelik: admin panelinden yönetilen `app_settings['ai.deepseek_api_key']`
// kaydı (service_role ile okunur). Kayıt boşsa ya da DB'ye ulaşılamazsa
// `DEEPSEEK_API_KEY` ortam değişkenine düşer — geriye dönük uyumluluk.
//
// Sonuç 60 sn isolate-içi önbelleğe alınır: admin panelden yapılan değişiklik
// yeni isolate'larda anında, warm isolate'larda en geç 60 sn içinde geçerli olur.
// DB okuması başarısız olursa env anahtarına sessizce dönülür.

const TTL_MS = 60_000;
let cache: { key: string; at: number } | null = null;

async function readDbKey(): Promise<string> {
  const base = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/+$/, '');
  const service = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
  if (!base || !service) return '';

  const response = await fetch(
    `${base}/rest/v1/app_settings?select=value&key=eq.ai.deepseek_api_key`,
    {
      headers: {
        apikey: service,
        Authorization: `Bearer ${service}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(5_000),
    },
  );
  if (!response.ok) return '';

  const rows = (await response.json()) as { value?: unknown }[];
  const value = rows?.[0]?.value;
  const raw = typeof value === 'string' ? value : (value as { key?: unknown })?.key;
  return typeof raw === 'string' ? raw.trim() : '';
}

/** Geçerli DeepSeek anahtarı: DB kaydı → env fallback. */
export async function deepseekApiKey(): Promise<string> {
  const envKey = (Deno.env.get('DEEPSEEK_API_KEY') ?? '').trim();
  if (cache && Date.now() - cache.at < TTL_MS) {
    return cache.key || envKey;
  }
  let dbKey = '';
  try {
    dbKey = await readDbKey();
  } catch {
    dbKey = '';
  }
  const key = dbKey || envKey;
  cache = { key, at: Date.now() };
  return key;
}

/** Durum uçları için: etkin anahtar tanımlı mı? */
export async function deepseekKeyConfigured(): Promise<boolean> {
  return (await deepseekApiKey()).length > 0;
}
