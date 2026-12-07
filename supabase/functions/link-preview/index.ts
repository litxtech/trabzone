// link-preview: Yorumlardaki bağlantılar için Open Graph / Twitter Card
// özetini döndürür. İstemci kartı başlık, açıklama, görsel ve site adıyla
// doldurur; bağlantıların tamamı açılmadan önce kullanıcı neye gideceğini görür.
//
// Güvenlik:
// - Çağıranın JWT'si gateway'de doğrulanır (verify_jwt varsayılan: açık).
// - Yalnızca http(s) adresleri kabul edilir; localhost ve özel IP aralıkları
//   SSRF'e karşı engellenir.
// - Sayfa gövdesi ilk ~300 KB ile sınırlıdır; istek 6 saniyede iptal edilir.
//
// Yanıt: { ok: true, preview: { url, title, description, image, siteName, domain } }
//        veya { error: 'invalid_url' | 'blocked' | 'unavailable' }

const MAX_BODY_BYTES = 300_000;
const FETCH_TIMEOUT_MS = 6_000;
const CACHE_TTL_MS = 15 * 60 * 1000;
const CACHE_MAX = 400;

type LinkPreview = {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string | null;
  domain: string;
};

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

/** SSRF koruması: iç ağ ve yerel adresler önizleme için çekilmez. */
function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  // IPv6 literalleri köşeli parantezli gelir; tamamı engellemek en güvenlisi.
  if (host.includes(':')) {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) {
    return false;
  }
  const a = Number(ipv4[1]);
  const b = Number(ipv4[2]);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => {
      const point = Number(code);
      return point > 0 && point < 0x110000 ? String.fromCodePoint(point) : '';
    })
    .replace(/&nbsp;/g, ' ')
    .trim();
}

function parseAttrs(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const pattern = /([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)'|[^\s>]+)/g;
  for (const match of tag.matchAll(pattern)) {
    const value = match[3] ?? match[4] ?? match[5] ?? '';
    attrs[match[1].toLowerCase()] = decodeEntities(value);
  }
  return attrs;
}

/** `<meta property/name=... content=...>` etiketlerini tek haritada toplar. */
function collectMeta(html: string): Map<string, string> {
  const meta = new Map<string, string>();
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = parseAttrs(match[0]);
    const key = (attrs.property ?? attrs.name ?? '').toLowerCase();
    const content = attrs.content;
    if (key && content && !meta.has(key)) {
      meta.set(key, content);
    }
  }
  return meta;
}

function firstTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? decodeEntities(match[1].replace(/<[^>]+>/g, '')) || null : null;
}

function clip(value: string | null | undefined, max: number): string | null {
  if (!value) {
    return null;
  }
  const clean = decodeEntities(value).replace(/\s+/g, ' ').trim();
  if (!clean) {
    return null;
  }
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

async function readLimitedText(response: Response): Promise<string> {
  if (!response.body) {
    return '';
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      received += value.byteLength;
      text += decoder.decode(value, { stream: true });
      if (received >= MAX_BODY_BYTES) {
        break;
      }
    }
    text += decoder.decode();
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return text;
}

const cache = new Map<string, { expiresAt: number; preview: LinkPreview }>();

function cacheGet(url: string): LinkPreview | null {
  const hit = cache.get(url);
  if (!hit) {
    return null;
  }
  if (hit.expiresAt < Date.now()) {
    cache.delete(url);
    return null;
  }
  return hit.preview;
}

function cacheSet(url: string, preview: LinkPreview): void {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest) {
      cache.delete(oldest);
    }
  }
  cache.set(url, { expiresAt: Date.now() + CACHE_TTL_MS, preview });
}

async function buildPreview(
  rawUrl: string,
): Promise<LinkPreview | 'invalid' | 'blocked' | 'unavailable'> {
  let pageUrl: URL;
  try {
    pageUrl = new URL(rawUrl);
  } catch {
    return 'invalid';
  }
  if (pageUrl.protocol !== 'https:' && pageUrl.protocol !== 'http:') {
    return 'invalid';
  }
  if (pageUrl.username || pageUrl.password || isBlockedHost(pageUrl.hostname)) {
    return 'blocked';
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const headers = {
    'User-Agent':
      'Mozilla/5.0 (compatible; TrabzoneLinkPreview/1.0; +https://trabzoneapp.com)',
    Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
    'Accept-Language': 'tr-TR,tr;q=0.9,en;q=0.8',
  };
  let html = '';
  let finalUrl = pageUrl;
  let currentUrl = pageUrl;
  try {
    // Yönlendirmeler elle takip edilir: her hop'ta hedef host yeniden
    // doğrulanır, aksi halde iç ağa/metadata uçlarına SSRF açılabilir.
    const MAX_REDIRECTS = 3;
    let response: Response | null = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const res = await fetch(currentUrl.toString(), {
        signal: controller.signal,
        redirect: 'manual',
        headers,
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) {
          return 'unavailable';
        }
        let next: URL;
        try {
          next = new URL(location, currentUrl);
        } catch {
          return 'unavailable';
        }
        if (
          (next.protocol !== 'https:' && next.protocol !== 'http:') ||
          next.username ||
          next.password ||
          isBlockedHost(next.hostname)
        ) {
          return 'blocked';
        }
        currentUrl = next;
        continue;
      }
      response = res;
      break;
    }
    if (!response) {
      return 'unavailable';
    }
    if (!response.ok) {
      return 'unavailable';
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType && !/text\/html|application\/xhtml/i.test(contentType)) {
      return 'unavailable';
    }
    finalUrl = currentUrl;
    html = await readLimitedText(response);
  } catch {
    return 'unavailable';
  } finally {
    clearTimeout(timer);
  }

  const meta = collectMeta(html);
  const pick = (...keys: string[]) => {
    for (const key of keys) {
      const value = meta.get(key);
      if (value) {
        return value;
      }
    }
    return null;
  };

  let image = pick('og:image', 'og:image:url', 'twitter:image', 'twitter:image:src');
  if (image) {
    try {
      const resolved = new URL(image, finalUrl);
      image = resolved.protocol === 'https:' || resolved.protocol === 'http:' ? resolved.toString() : null;
    } catch {
      image = null;
    }
  }

  const domain = finalUrl.hostname.replace(/^www\./, '');
  return {
    url: finalUrl.toString(),
    title: clip(pick('og:title', 'twitter:title') ?? firstTitle(html), 300),
    description: clip(
      pick('og:description', 'twitter:description', 'description'),
      500,
    ),
    image,
    siteName: clip(pick('og:site_name', 'application-name'), 120),
    domain,
  };
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (request.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  let payload: { url?: unknown };
  try {
    payload = (await request.json()) as { url?: unknown };
  } catch {
    return json({ error: 'invalid_body' }, 400);
  }
  const target = typeof payload.url === 'string' ? payload.url.trim() : '';
  if (!target || target.length > 2048) {
    return json({ error: 'invalid_url' }, 400);
  }

  const cached = cacheGet(target);
  if (cached) {
    return json({ ok: true, preview: cached });
  }

  const result = await buildPreview(target);
  if (result === 'invalid') {
    return json({ error: 'invalid_url' }, 400);
  }
  if (result === 'blocked') {
    return json({ error: 'blocked' }, 400);
  }
  if (result === 'unavailable' || !result) {
    return json({ error: 'unavailable' }, 502);
  }

  cacheSet(target, result);
  return json({ ok: true, preview: result });
});
