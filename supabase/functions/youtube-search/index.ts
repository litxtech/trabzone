// youtube-search: Ses odası "oda yansıt" paneli için YouTube video
// arama/trend/müzik akışı. İki katmanlı kota koruması:
//
//   1) Platform bazlı çift API anahtarı (YOUTUBE_API_KEY_IOS /
//      YOUTUBE_API_KEY_ANDROID secret'ları; biri kota dolarsa diğeri
//      denenir, sonra eski YOUTUBE_API_KEY).
//   2) Kota tamamen biterse YouTube web sayfası scrape fallback
//      (Data API kotası harcamaz). Tüm sonuçlar youtube_api_cache
//      tablosunda TTL ile saklanır — aynı sorgu tekrarında kota yok.
//
// Çağrı: POST { "q"?: string, "mode"?: "search"|"trending"|"music",
//              "platform"?: "ios"|"android" }
// Yanıt: { ok: true, items: [{ videoId, title, channelTitle, thumbnailUrl }] }
//        veya { error: 'bad_request' | 'unauthorized' | 'not_configured'
//               | 'unavailable' }

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

// Önbellek TTL'leri (ms)
const TTL_SEARCH_MS = 6 * 60 * 60 * 1000;   // arama: 6 saat
const TTL_FEED_MS = 30 * 60 * 1000;         // trend/müzik: 30 dk
const TTL_SCRAPE_MS = 60 * 60 * 1000;       // scrape sonucu: 1 saat

const TRENDING_QUERIES = [
  'türkiye gündem',
  'viral video',
  'en çok izlenenler',
  'popular right now',
  'trending today',
];

const MUSIC_QUERIES = [
  'türkçe müzik',
  'pop music hits',
  'official music video',
  'new songs',
  'arabic music',
  'latin music',
];

// Feed modları için fallback: gün rotasyonuyla 2 geniş sorgu scrape
// edilip birleştirilir (tek sorgudan daha çeşitli sonuç).
async function scrapeFeed(queries: string[]): Promise<YoutubeSearchItem[]> {
  const day = Math.floor(Date.now() / 86400000);
  const picks = [queries[day % queries.length], queries[(day + 2) % queries.length]];
  const merged = new Map<string, YoutubeSearchItem>();
  for (const q of picks) {
    try {
      for (const item of await scrapeSearch(q)) {
        if (!merged.has(item.videoId)) {
          merged.set(item.videoId, item);
        }
      }
    } catch {
      // Tek sorgu patlarsa diğeriyle devam.
    }
    if (merged.size >= 14) {
      break;
    }
  }
  return [...merged.values()].slice(0, 14);
}

function scrapeTrending(): Promise<YoutubeSearchItem[]> {
  return scrapeFeed(TRENDING_QUERIES);
}

function scrapeMusic(): Promise<YoutubeSearchItem[]> {
  return scrapeFeed(MUSIC_QUERIES);
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

type YoutubeSearchItem = {
  videoId: string;
  title: string;
  channelTitle: string;
  thumbnailUrl: string | null;
};

type Mode = 'search' | 'trending' | 'music' | 'suggest';

type CachedPayload = { items: YoutubeSearchItem[]; nextPageToken: string | null };

/* ---------------- Önbellek (service_role PostgREST) ---------------- */

async function cacheGet(key: string): Promise<CachedPayload | null> {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    return null;
  }
  try {
    const url = `${SUPABASE_URL}/rest/v1/youtube_api_cache?cache_key=eq.${encodeURIComponent(key)}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&select=payload&limit=1`;
    const res = await fetch(url, {
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      return null;
    }
    const rows = (await res.json()) as {
      payload?: YoutubeSearchItem[] | CachedPayload;
    }[];
    const payload = rows[0]?.payload;
    // Eski kayıtlar düz items dizisiydi; yeni kayıtlar {items,nextPageToken}.
    if (Array.isArray(payload)) {
      return payload.length > 0 ? { items: payload, nextPageToken: null } : null;
    }
    if (payload && Array.isArray(payload.items) && payload.items.length > 0) {
      return {
        items: payload.items,
        nextPageToken: typeof payload.nextPageToken === 'string' ? payload.nextPageToken : null,
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function cacheSet(
  key: string,
  items: YoutubeSearchItem[],
  nextPageToken: string | null,
  ttlMs: number,
): Promise<void> {
  if (!SUPABASE_URL || !SERVICE_KEY || items.length === 0) {
    return;
  }
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/youtube_api_cache`, {
      method: 'POST',
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify({
        cache_key: key,
        payload: { items, nextPageToken },
        expires_at: new Date(Date.now() + ttlMs).toISOString(),
      }),
      signal: AbortSignal.timeout(4000),
    });
  } catch {
    // Önbellek hatası kritik değil.
  }
}

/* ---------------- YouTube Data API v3 ---------------- */

function apiKeys(platform: string): string[] {
  const keys = [
    platform === 'ios'
      ? Deno.env.get('YOUTUBE_API_KEY_IOS')
      : Deno.env.get('YOUTUBE_API_KEY_ANDROID'),
    platform === 'ios'
      ? Deno.env.get('YOUTUBE_API_KEY_ANDROID')
      : Deno.env.get('YOUTUBE_API_KEY_IOS'),
    Deno.env.get('YOUTUBE_API_KEY'),
  ];
  return [...new Set(keys.filter((k): k is string => Boolean(k)))];
}

function isQuotaError(status: number, body: unknown): boolean {
  if (status === 403 || status === 429) {
    return true;
  }
  const reasons = JSON.stringify(body ?? '');
  return reasons.includes('quotaExceeded') || reasons.includes('dailyLimitExceeded');
}

// apiSearchRequest için platform istek kapsamında set edilir.
let platformGlobal = 'android';

function parseApiResponse(body: unknown): {
  items: YoutubeSearchItem[];
  nextPageToken: string | null;
} {
  const data = body as {
    items?: {
      // search: id.videoId; videos (chart): id düz string
      id?: string | { videoId?: string };
      snippet?: {
        title?: string;
        channelTitle?: string;
        thumbnails?: { medium?: { url?: string }; default?: { url?: string } };
      };
    }[];
    nextPageToken?: string;
  };
  return {
    items: (data.items ?? [])
      .map((item) => {
        const videoId =
          typeof item.id === 'string' ? item.id : item.id?.videoId;
        if (!videoId) {
          return null;
        }
        return {
          videoId,
          title: item.snippet?.title ?? '',
          channelTitle: item.snippet?.channelTitle ?? '',
          thumbnailUrl:
            item.snippet?.thumbnails?.medium?.url ??
            item.snippet?.thumbnails?.default?.url ??
            null,
        };
      })
      .filter((item): item is YoutubeSearchItem => item !== null),
    nextPageToken: typeof data.nextPageToken === 'string' ? data.nextPageToken : null,
  };
}

function apiSearchRequest(
  endpoint: 'search' | 'videos',
  extra: Record<string, string>,
): Promise<{ items: YoutubeSearchItem[]; nextPageToken: string | null } | 'quota' | null> {
  const keys = apiKeys(platformGlobal);
  if (keys.length === 0) {
    return Promise.resolve(null);
  }
  const run = async (): Promise<
    { items: YoutubeSearchItem[]; nextPageToken: string | null } | 'quota' | null
  > => {
    for (const key of keys) {
      const params = new URLSearchParams({ ...extra, key });
      try {
        const res = await fetch(`https://www.googleapis.com/youtube/v3/${endpoint}?${params}`, {
          signal: AbortSignal.timeout(8000),
        });
        const body = await res.json().catch(() => null);
        if (res.ok) {
          return parseApiResponse(body);
        }
        if (isQuotaError(res.status, body)) {
          continue;
        }
        return null;
      } catch {
        return null;
      }
    }
    return 'quota';
  };
  return run();
}

/* ---------------- Arama önerileri (kotasız suggest ucu) ---------------- */

// YouTube'un kendi öneri servisi; Data API kotası harcamaz.
async function fetchSuggestions(query: string): Promise<string[]> {
  try {
    const url = `https://suggestqueries.google.com/complete/search?client=youtube&ds=yt&hl=tr&gl=TR&q=${encodeURIComponent(query)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'tr-TR,tr;q=0.9' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      return [];
    }
    const data = (await res.json()) as unknown[];
    const list = Array.isArray(data?.[1]) ? (data[1] as unknown[]) : [];
    return list
      .filter((s): s is string => typeof s === 'string')
      .slice(0, 8);
  } catch {
    return [];
  }
}

/* ---------------- Scrape fallback (kota harcamaz) ---------------- */

type Json = Record<string, unknown>;

function* walkVideoRenderers(node: unknown): Generator<Json> {
  if (!node || typeof node !== 'object') {
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      yield* walkVideoRenderers(item);
    }
    return;
  }
  const obj = node as Json;
  const renderer = obj.videoRenderer as Json | undefined;
  if (renderer && typeof renderer.videoId === 'string') {
    yield renderer;
  }
  for (const value of Object.values(obj)) {
    if (value && typeof value === 'object') {
      yield* walkVideoRenderers(value);
    }
  }
}

function textOf(node: unknown): string {
  if (!node || typeof node !== 'object') {
    return '';
  }
  const runs = (node as Json).runs;
  if (Array.isArray(runs)) {
    return runs
      .map((r) => (typeof (r as Json).text === 'string' ? (r as Json).text : ''))
      .join('')
      .trim();
  }
  const simple = (node as Json).simpleText;
  return typeof simple === 'string' ? simple.trim() : '';
}

function thumbOf(node: unknown): string | null {
  const thumbs = (node as Json)?.thumbnails;
  if (!Array.isArray(thumbs)) {
    return null;
  }
  // En büyük değil, orta boyut tercih: listedeki 320px yeterli.
  const pick =
    thumbs.find((t) => (t as Json).width === 320) ??
    thumbs[thumbs.length - 2] ??
    thumbs[thumbs.length - 1];
  const url = (pick as Json | undefined)?.url;
  return typeof url === 'string' ? url : null;
}

async function scrapeYoutube(url: string): Promise<YoutubeSearchItem[]> {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'tr-TR,tr;q=0.9' },
    signal: AbortSignal.timeout(9000),
    redirect: 'follow',
  });
  if (!res.ok) {
    return [];
  }
  const html = await res.text();
  const marker = 'var ytInitialData = ';
  const start = html.indexOf(marker);
  if (start < 0) {
    return [];
  }
  const jsonStart = start + marker.length;
  // JSON nesnesinin kapanışını dengeleyerek bul (string kaçışlarına dikkat).
  let depth = 0;
  let inString = false;
  let escape = false;
  let end = -1;
  for (let i = jsonStart; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escape) {
        escape = false;
      } else if (ch === '\\') {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{' || ch === '[') {
      depth++;
    } else if (ch === '}' || ch === ']') {
      depth--;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  if (end < 0) {
    return [];
  }
  let data: unknown;
  try {
    data = JSON.parse(html.slice(jsonStart, end));
  } catch {
    return [];
  }

  const seen = new Set<string>();
  const items: YoutubeSearchItem[] = [];
  for (const renderer of walkVideoRenderers(data)) {
    const videoId = renderer.videoId as string;
    if (seen.has(videoId) || items.length >= 14) {
      continue;
    }
    seen.add(videoId);
    const title = textOf(renderer.title);
    if (!title) {
      continue;
    }
    items.push({
      videoId,
      title,
      channelTitle: textOf(renderer.ownerText) || textOf(renderer.longBylineText),
      thumbnailUrl: thumbOf(renderer.thumbnail),
    });
  }
  return items;
}

function scrapeSearch(query: string): Promise<YoutubeSearchItem[]> {
  return scrapeYoutube(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=tr&gl=TR`);
}


/* ---------------- Handler ---------------- */

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return json({ error: 'bad_request' }, 405);
  }

  const auth = req.headers.get('authorization') ?? '';
  if (!auth.toLowerCase().startsWith('bearer ')) {
    return json({ error: 'unauthorized' }, 401);
  }

  let mode: Mode = 'search';
  let query = '';
  let pageToken = '';
  platformGlobal = 'android';
  try {
    const body = (await req.json()) as {
      q?: unknown;
      mode?: unknown;
      platform?: unknown;
      pageToken?: unknown;
    };
    if (
      body.mode === 'trending' ||
      body.mode === 'music' ||
      body.mode === 'suggest'
    ) {
      mode = body.mode;
    }
    query = typeof body.q === 'string' ? body.q.trim().slice(0, 100) : '';
    pageToken =
      typeof body.pageToken === 'string' ? body.pageToken.slice(0, 400) : '';
    platformGlobal = body.platform === 'ios' ? 'ios' : 'android';
  } catch {
    return json({ error: 'bad_request' }, 400);
  }
  if (mode === 'search' && query.length < 2) {
    return json({ ok: true, items: [] as YoutubeSearchItem[], nextPageToken: null });
  }
  if (mode === 'suggest' && query.length < 2) {
    return json({ ok: true, items: [] as YoutubeSearchItem[], suggestions: [] as string[] });
  }

  // Öneri ucu Data API anahtarı gerektirmez; kota hiç harcanmaz.
  if (mode !== 'suggest') {
    const hasAnyKey =
      Boolean(Deno.env.get('YOUTUBE_API_KEY_IOS')) ||
      Boolean(Deno.env.get('YOUTUBE_API_KEY_ANDROID')) ||
      Boolean(Deno.env.get('YOUTUBE_API_KEY'));
    if (!hasAnyKey) {
      return json({ error: 'not_configured' }, 503);
    }
  }

  if (mode === 'suggest') {
    const cacheKey = `suggest:${query.toLowerCase().replace(/\s+/g, ' ')}`;
    const cached = await cacheGet(cacheKey);
    if (cached) {
      return json({
        ok: true,
        items: [] as YoutubeSearchItem[],
        suggestions: cached.items.map((item) => item.title),
        cached: true,
      });
    }
    const suggestions = await fetchSuggestions(query);
    // Suggest sonuçlarını items şeklinde sakla; title alanı öneri metni.
    await cacheSet(
      cacheKey,
      suggestions.map((text) => ({
        videoId: `sg-${text}`,
        title: text,
        channelTitle: '',
        thumbnailUrl: null,
      })),
      null,
      10 * 60 * 1000,
    );
    return json({ ok: true, items: [] as YoutubeSearchItem[], suggestions });
  }

  const cacheKey =
    mode === 'search'
      ? `s:${query.toLowerCase().replace(/\s+/g, ' ')}${pageToken ? `:p${pageToken}` : ''}`
      : mode === 'trending'
        ? 'feed:trending:TR'
        : 'feed:music:TR';

  // 1) Önbellek (sayfa 1 her zaman; sonraki sayfalar token'a göre)
  const cached = await cacheGet(cacheKey);
  if (cached) {
    return json({
      ok: true,
      items: cached.items,
      nextPageToken: cached.nextPageToken,
      cached: true,
    });
  }

  // 2) Data API (platform anahtarı → diğer anahtar → kota?)
  let result: { items: YoutubeSearchItem[]; nextPageToken: string | null } | null = null;
  let usedApi = false;
  try {
    if (mode === 'search') {
      const res = await apiSearchRequest('search', {
        part: 'snippet',
        type: 'video',
        videoEmbeddable: 'true',
        videoSyndicated: 'true',
        safeSearch: 'strict',
        maxResults: '25',
        q: query,
        ...(pageToken ? { pageToken } : {}),
      });
      if (res === 'quota') {
        result = { items: await scrapeSearch(query), nextPageToken: null };
      } else {
        result = res;
        usedApi = res !== null;
      }
    } else if (mode === 'trending') {
      const res = await apiSearchRequest('videos', {
        part: 'snippet',
        chart: 'mostPopular',
        regionCode: 'TR',
        maxResults: '20',
      });
      if (res === 'quota') {
        result = { items: await scrapeTrending(), nextPageToken: null };
      } else {
        result = res;
        usedApi = res !== null;
      }
    } else {
      // music: trend grafiğinin müzik kategorisi
      const res = await apiSearchRequest('videos', {
        part: 'snippet',
        chart: 'mostPopular',
        videoCategoryId: '10',
        regionCode: 'TR',
        maxResults: '20',
      });
      if (res === 'quota') {
        result = { items: await scrapeMusic(), nextPageToken: null };
      } else {
        result = res;
        usedApi = res !== null;
      }
    }
  } catch {
    result = null;
  }

  // 3) API tamamen başarısızsa (ağ hatası dahil) scrape dene — arama
  //    dışındaki modlarda da aynı fallback geçerli.
  if ((!result || result.items.length === 0) && !usedApi) {
    try {
      result = {
        items:
          mode === 'search'
            ? await scrapeSearch(query)
            : mode === 'trending'
              ? await scrapeTrending()
              : await scrapeMusic(),
        nextPageToken: null,
      };
    } catch {
      result = result ?? { items: [], nextPageToken: null };
    }
  }

  const finalItems = result?.items ?? [];
  const nextPageToken = result?.nextPageToken ?? null;
  const ttl = usedApi
    ? mode === 'search'
      ? TTL_SEARCH_MS
      : TTL_FEED_MS
    : TTL_SCRAPE_MS;
  await cacheSet(cacheKey, finalItems.slice(0, 30), nextPageToken, ttl);

  if (finalItems.length === 0) {
    return json({ error: 'unavailable' }, 502);
  }
  return json({ ok: true, items: finalItems.slice(0, 30), nextPageToken });
});
