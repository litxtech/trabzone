// prayer-times: AlAdhan namaz vakitleri — sunucu taraflı önbellekli proxy.
//
// Neden edge function: AlAdhan API anahtarsızdır ama her istemcinin ayrı
// istek atması kota ve tutarlılık riski doğurur. Bu fonksiyon:
//   1. İstemci JWT'sini doğrular (yalnızca oturumlu kullanıcılar).
//   2. `prayer_time_cache` tablosunda (koordinat+method+ay) arar; aylık
//      takvim tek istekle çekilip ay boyunca yeniden kullanılır.
//   3. Miss'te AlAdhan `calendar` ucunu çağırır (method=13, Diyanet),
//      sonucu normalize edip UTC karşılıklarıyla önbelleğe yazar.
//   4. API hatasında 502 döner; mevcut 'hit' kayıtları zaten erken
//      döndüğü için ek bayat-veri yolu gerekmez (ay takvimleri önceden
//      yayınlanır ve değişmez).
//
// İstek:  POST {"action":"month","lat":41.0,"lng":39.7,"year":2026,"month":12}
// Yanıt:  {ok:true, cache:'hit'|'miss'|'stale', data:{year,month,days[],meta}}
//         Her gün: {date:'YYYY-MM-DD', readable, hijri:{...},
//                   timings:{imsak:{time:'HH:MM',utc:'ISO'}, ...}}
//
// `action:'day'` da desteklenir (tek gün; aynı önbellekten dilim döner).

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const ALADHAN_BASE = 'https://api.aladhan.com/v1';
const FETCH_TIMEOUT_MS = 15_000;
const METHOD_CACHE_MS = 60_000;

const env = (key: string) => (Deno.env.get(key) ?? '').trim();
const baseUrl = () => (env('SUPABASE_URL') || '').replace(/\/$/, '');

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function serviceHeaders(): Record<string, string> {
  const key = env('SUPABASE_SERVICE_ROLE_KEY') || env('SUPABASE_SECRET_KEY');
  return { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
}

// ---------------------------------------------------------------------------
// Basit bellek-içi hız sınırı (isolate başına): kullanıcı başına 60 istek/saat.
// Önbellek sayesinde gerçek AlAdhan çağrısı seyrektir; bu sınır kötüye
// kullanımı ve hata döngülerini keser.
// ---------------------------------------------------------------------------
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function rateLimited(uid: string): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(uid);
  if (!bucket || bucket.resetAt < now) {
    rateBuckets.set(uid, { count: 1, resetAt: now + 60 * 60 * 1000 });
    return false;
  }
  bucket.count += 1;
  return bucket.count > 60;
}

// ---------------------------------------------------------------------------
// REST yardımcıları (diğer fonksiyonlarla aynı desen: supabase-js yok)
// ---------------------------------------------------------------------------
async function rest<T>(
  path: string,
  init: { method?: string; body?: unknown; prefer?: string } = {},
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const response = await fetch(`${baseUrl()}/rest/v1/${path}`, {
    method: init.method ?? 'GET',
    headers: { ...serviceHeaders(), ...(init.prefer ? { Prefer: init.prefer } : {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const text = await response.text();
  let data: T | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as T;
    } catch {
      data = null;
    }
  }
  return { ok: response.ok, status: response.status, data };
}

async function verifyUser(jwt: string): Promise<{ id: string } | null> {
  try {
    const response = await fetch(`${baseUrl()}/auth/v1/user`, {
      headers: { apikey: env('SUPABASE_ANON_KEY'), Authorization: `Bearer ${jwt}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    const user = (await response.json()) as { id?: string };
    return user.id ? { id: user.id } : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// AlAdhan ay takvimi
// ---------------------------------------------------------------------------
type AlAdhanTimings = Record<string, string>;
type AlAdhanDay = {
  timings?: AlAdhanTimings;
  date?: {
    readable?: string;
    gregorian?: { date?: string; weekday?: { en?: string } };
    hijri?: {
      day?: string;
      month?: { en?: string; number?: number };
      year?: string;
      weekday?: { en?: string };
    };
  };
  meta?: { timezone?: string; method?: { id?: number; name?: string; params?: Record<string, unknown> } };
};

// Namaz anahtarı → AlAdhan timings alanı. 'imsak' Diyanet'in imsak vakti;
// AlAdhan'da Fajr ile Imsak ayrı döner, biz İmsak'ı kullanırız (yoksa Fajr).
const PRAYER_FIELDS: Record<string, { primary: string; fallback?: string }> = {
  imsak: { primary: 'Imsak', fallback: 'Fajr' },
  sunrise: { primary: 'Sunrise' },
  dhuhr: { primary: 'Dhuhr' },
  asr: { primary: 'Asr' },
  maghrib: { primary: 'Maghrib' },
  isha: { primary: 'Isha' },
};

const PRAYER_ORDER = ['imsak', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'];

// ---------------------------------------------------------------------------
// Saat dilimi yardımcıları: "HH:MM" (konumun yerel saati) → UTC ISO.
// AlAdhan meta.timezone IANA adıdır (örn. Europe/Istanbul); Intl ile
// offset hesaplanır, DST geçişlerinde iki aşamalı düzeltme yapılır.
// ---------------------------------------------------------------------------
function tzOffsetMs(timeZone: string, date: Date): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(date);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const asUtc = Date.UTC(
      get('year'),
      get('month') - 1,
      get('day'),
      get('hour'),
      get('minute'),
      get('second'),
    );
    return asUtc - Math.floor(date.getTime() / 1000) * 1000;
  } catch {
    return 0;
  }
}

function zonedToUtcIso(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): string | null {
  if (!timeZone) return null;
  try {
    const guess = Date.UTC(year, month - 1, day, hour, minute, 0);
    const off1 = tzOffsetMs(timeZone, new Date(guess));
    let utc = guess - off1;
    const off2 = tzOffsetMs(timeZone, new Date(utc));
    if (off2 !== off1) utc = guess - off2;
    return new Date(utc).toISOString();
  } catch {
    return null;
  }
}

function parseHHMM(value: unknown): { hour: number; minute: number } | null {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

function gregorianToIso(raw: unknown): string | null {
  // AlAdhan gregorian.date: "DD-MM-YYYY"
  if (typeof raw !== 'string') return null;
  const match = raw.trim().match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!match) return null;
  const [, dd, mm, yyyy] = match;
  return `${yyyy}-${mm}-${dd}`;
}

type NormalizedPrayer = { time: string; utc: string | null };
type NormalizedDay = {
  date: string;
  readable: string | null;
  hijri: {
    day: string | null;
    month: string | null;
    year: string | null;
    weekday: string | null;
  } | null;
  timings: Record<string, NormalizedPrayer>;
};

function normalizeDay(raw: AlAdhanDay): NormalizedDay | null {
  const dateIso = gregorianToIso(raw.date?.gregorian?.date);
  const timingsRaw = raw.timings ?? {};
  const timeZone = raw.meta?.timezone ?? '';

  let year = 0;
  let month = 0;
  let day = 0;
  if (dateIso) {
    [year, month, day] = dateIso.split('-').map(Number);
  }

  const timings: Record<string, NormalizedPrayer> = {};
  for (const key of PRAYER_ORDER) {
    const field = PRAYER_FIELDS[key];
    const value = timingsRaw[field.primary] ?? (field.fallback ? timingsRaw[field.fallback] : undefined);
    const parsed = parseHHMM(value);
    if (!parsed || !dateIso) {
      timings[key] = { time: typeof value === 'string' ? value : '', utc: null };
      continue;
    }
    timings[key] = {
      time: `${String(parsed.hour).padStart(2, '0')}:${String(parsed.minute).padStart(2, '0')}`,
      utc: zonedToUtcIso(year, month, day, parsed.hour, parsed.minute, timeZone),
    };
  }

  const hijri = raw.date?.hijri;
  return {
    date: dateIso ?? '',
    readable: raw.date?.readable ?? null,
    hijri: hijri
      ? {
          day: hijri.day ?? null,
          month: hijri.month?.en ?? null,
          year: hijri.year ?? null,
          weekday: hijri.weekday?.en ?? null,
        }
      : null,
    timings,
  };
}

async function fetchAladhanMonth(
  lat: number,
  lng: number,
  year: number,
  month: number,
  method: number,
): Promise<{ days: NormalizedDay[]; timezone: string | null; methodName: string | null }> {
  const mm = String(month).padStart(2, '0');
  // AlAdhan takvim uç noktası /calendar/{YYYY}/{MM} biçimini bekler;
  // eski "{MM}-{YYYY}" biçimi 400 döner.
  const url =
    `${ALADHAN_BASE}/calendar/${year}/${mm}` +
    `?latitude=${encodeURIComponent(String(lat))}` +
    `&longitude=${encodeURIComponent(String(lng))}` +
    `&method=${method}`;

  const response = await fetch(url, {
    headers: { 'User-Agent': 'TrabzonePrayerTimes/1.0' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`aladhan_http_${response.status}`);
  }
  const body = (await response.json()) as { code?: number; data?: AlAdhanDay[] };
  if (body.code !== 200 || !Array.isArray(body.data)) {
    throw new Error('aladhan_bad_payload');
  }

  const days = body.data.map(normalizeDay).filter((d): d is NormalizedDay => d !== null && d.date !== '');
  const first = body.data.find((d) => d?.meta?.timezone);
  return {
    days,
    timezone: first?.meta?.timezone ?? null,
    methodName: first?.meta?.method?.name ?? null,
  };
}

// ---------------------------------------------------------------------------
// Ayar: api_method ( prayer_settings ) — kısa süreli modül önbelleği
// ---------------------------------------------------------------------------
let methodCache: { value: number; at: number } | null = null;

async function apiMethod(): Promise<number> {
  const now = Date.now();
  if (methodCache && now - methodCache.at < METHOD_CACHE_MS) return methodCache.value;
  try {
    const res = await rest<{ api_method?: number }[]>(
      `prayer_settings?id=eq.1&select=api_method`,
    );
    const value = res.data?.[0]?.api_method;
    methodCache = { value: typeof value === 'number' ? value : 13, at: now };
    return methodCache.value;
  } catch {
    return methodCache?.value ?? 13;
  }
}

async function logApi(fn: string, ok: boolean, latencyMs: number, detail: string | null) {
  // Günlük en fazla ~birkaç yüz satır; log yazımı ana akışı bloklamaz.
  void rest('prayer_api_log', {
    method: 'POST',
    body: { fn, ok, latency_ms: Math.round(latencyMs), detail: detail?.slice(0, 300) ?? null },
  }).catch(() => undefined);
}

type CacheRow = {
  id: string;
  payload: unknown;
  fetched_at: string;
  hit_count: number;
};

function cachePayload(row: CacheRow) {
  return row.payload;
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------
Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== 'POST') {
    return json(405, { ok: false, error: 'method_not_allowed' });
  }

  const auth = request.headers.get('Authorization') ?? '';
  const jwt = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!jwt) return json(401, { ok: false, error: 'not_authenticated' });
  const user = await verifyUser(jwt);
  if (!user) return json(401, { ok: false, error: 'not_authenticated' });
  if (rateLimited(user.id)) {
    return json(429, { ok: false, error: 'rate_limited' });
  }

  let body: { action?: string; lat?: number; lng?: number; year?: number; month?: number; date?: string };
  try {
    body = await request.json();
  } catch {
    return json(400, { ok: false, error: 'invalid_json' });
  }

  const action = body.action ?? 'month';
  if (action !== 'month' && action !== 'day') {
    return json(400, { ok: false, error: 'invalid_action' });
  }

  const lat = Number(body.lat);
  const lng = Number(body.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return json(400, { ok: false, error: 'invalid_coords' });
  }

  let year = Number(body.year);
  let month = Number(body.month);
  if (action === 'day' && typeof body.date === 'string') {
    const m = body.date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) {
      year = Number(m[1]);
      month = Number(m[2]);
    }
  }
  if (!Number.isInteger(year) || year < 2020 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
    return json(400, { ok: false, error: 'invalid_date' });
  }

  const method = await apiMethod();
  const latKey = lat.toFixed(2);
  const lngKey = lng.toFixed(2);
  const mm = String(month).padStart(2, '0');
  const cacheKey = `geo:${latKey}:${lngKey}:${method}:${year}-${mm}`;

  // --- Önbellek okuma -----------------------------------------------------
  const cacheRes = await rest<CacheRow[]>(
    `prayer_time_cache?cache_key=eq.${encodeURIComponent(cacheKey)}&select=id,payload,fetched_at,hit_count&limit=1`,
  );
  const cached = cacheRes.data?.[0];

  if (cached) {
    // Hit sayacını işaretle (kritik değil).
    void rest(`prayer_time_cache?id=eq.${cached.id}`, {
      method: 'PATCH',
      body: { hit_count: (cached.hit_count ?? 0) + 1, updated_at: new Date().toISOString() },
      prefer: 'return=minimal',
    }).catch(() => undefined);

    const payload = cachePayload(cached) as {
      days?: NormalizedDay[];
      meta?: { timezone?: string | null; methodName?: string | null; source?: string; fetched_at?: string };
    };

    if (action === 'day' && body.date) {
      const day = (payload.days ?? []).find((d) => d.date === body.date);
      return json(200, {
        ok: true,
        cache: 'hit',
        data: {
          year,
          month,
          days: day ? [day] : [],
          meta: { ...(payload.meta ?? {}), cache: 'hit', fetched_at: cached.fetched_at },
        },
      });
    }

    return json(200, {
      ok: true,
      cache: 'hit',
      data: {
        year,
        month,
        days: payload.days ?? [],
        meta: { ...(payload.meta ?? {}), cache: 'hit', fetched_at: cached.fetched_at },
      },
    });
  }

  // --- AlAdhan çağrısı ------------------------------------------------------
  const started = Date.now();
  try {
    const fetched = await fetchAladhanMonth(lat, lng, year, month, method);
    const latency = Date.now() - started;

    const payload = {
      days: fetched.days,
      meta: {
        source: 'aladhan',
        method,
        methodName: fetched.methodName,
        timezone: fetched.timezone,
        fetched_at: new Date().toISOString(),
      },
    };

    const upsert = await rest('prayer_time_cache', {
      method: 'POST',
      body: {
        cache_key: cacheKey,
        method,
        year,
        month,
        lat,
        lng,
        payload,
        source: 'aladhan',
        fetched_at: new Date().toISOString(),
        last_error: null,
        error_count: 0,
      },
      prefer: 'resolution=merge-duplicates,return=minimal',
    });
    if (!upsert.ok) {
      // Önbellek yazılamasa bile bu istek başarılı dönsün.
      console.error('prayer_time_cache upsert failed', upsert.status);
    }
    await logApi('aladhan.calendar', true, latency, `${lat},${lng} ${year}-${mm}`);

    if (action === 'day' && body.date) {
      const day = fetched.days.find((d) => d.date === body.date);
      return json(200, {
        ok: true,
        cache: 'miss',
        data: {
          year,
          month,
          days: day ? [day] : [],
          meta: { ...(payload.meta as object), cache: 'miss' },
        },
      });
    }

    return json(200, {
      ok: true,
      cache: 'miss',
      data: { year, month, days: fetched.days, meta: { ...(payload.meta as object), cache: 'miss' } },
    });
  } catch (error) {
    const latency = Date.now() - started;
    const detail = error instanceof Error ? error.message : 'unknown';
    await logApi('aladhan.calendar', false, latency, detail);

    // Not: bayat-kayıt yolu burada gereksiz — cache satırı varsa yukarıda
    // 'hit' ile dönülmüş olurdu; aksi halde satır yoktur. Ay takvimleri
    // önceden yayınlandığı için mevcut 'hit' verisi her zaman geçerlidir.
    return json(502, { ok: false, error: 'aladhan_unavailable', detail });
  }
});
