'use strict';

/**
 * Çevredeki işletme keşfi uç noktası.
 *
 *   GET /api/place-nearby?lat=41.0&lng=39.72&radius=1000&cats=kafe,restoran&limit=25
 *
 * "Ben Buradayım" check-in ekranı bu uç noktayla metin sorgusu olmadan
 * yakındaki işletmeleri listeler. OSM/Overpass anahtarsız çalışır;
 * GOOGLE_MAPS_API_KEY tanımlanırsa Google Nearby sonuçları da eklenir.
 *
 * Yanıt (200):
 *   { ok: true, providers: ['osm'], items: ExternalPlace[] }
 */

const { nearbyPlaces } = require('../../place-nearby');

const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_REQUESTS = 30;
const buckets = new Map();

function clientIp(req) {
  const trusted = req.headers['x-tz-client-ip'];
  if (typeof trusted === 'string' && trusted.trim()) {
    return trusted.trim();
  }
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.trim()) {
    return cf.trim();
  }
  const forwarded = req.headers['x-forwarded-for'];
  const raw = Array.isArray(forwarded) ? forwarded[forwarded.length - 1] : forwarded;
  if (typeof raw === 'string' && raw.trim()) {
    const parts = raw.split(',');
    return parts[parts.length - 1].trim();
  }
  return req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : 'unknown';
}

function isRateLimited(ip) {
  const now = Date.now();
  const bucket = buckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    buckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    if (buckets.size > 5000) {
      for (const [key, value] of buckets) {
        if (now > value.resetAt) {
          buckets.delete(key);
        }
      }
    }
    return false;
  }
  bucket.count += 1;
  return bucket.count > RATE_MAX_REQUESTS;
}

function readParam(req, name) {
  const value = req.query ? req.query[name] : undefined;
  if (Array.isArray(value)) {
    return value[0];
  }
  if (typeof value === 'string') {
    return value;
  }
  try {
    const url = new URL(req.url || '/', 'https://www.trabzoneapp.com');
    return url.searchParams.get(name) || undefined;
  } catch {
    return undefined;
  }
}

function sendJson(res, status, payload, maxAgeSeconds = 60) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', `public, max-age=${maxAgeSeconds}`);
  res.end(body);
}

module.exports = async function nearby(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { ok: false, reason: 'method_not_allowed' });
    return;
  }

  const lat = Number(readParam(req, 'lat'));
  const lng = Number(readParam(req, 'lng'));
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    sendJson(res, 400, { ok: false, reason: 'missing_location' });
    return;
  }

  if (isRateLimited(clientIp(req))) {
    sendJson(res, 429, { ok: false, reason: 'rate_limited' });
    return;
  }

  const cats = String(readParam(req, 'cats') || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .slice(0, 8);

  // Worker Cache API: yaklaşık aynı bölgedeki aramalar (110m ızgarası)
  // tüm isolate'lerde tek sefer hesaplanır; sonraki istekler anında döner.
  const edgeKey =
    `https://cache.trabzoneapp.com/place-nearby/` +
    `${lat.toFixed(3)},${lng.toFixed(3)}/${readParam(req, 'radius') || 'auto'}` +
    `/${cats.slice().sort().join('-') || 'all'}`;
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  if (cache) {
    try {
      const hit = await cache.match(edgeKey);
      if (hit) {
        const body = await hit.text();
        res.statusCode = 200;
        res.setHeader('content-type', 'application/json; charset=utf-8');
        res.setHeader('cache-control', 'public, max-age=120');
        res.setHeader('x-edge-cache', 'hit');
        res.end(body);
        return;
      }
    } catch {
      // Cache okuması başarısızsa normal yoldan devam.
    }
  }

  try {
    const result = await nearbyPlaces({
      lat,
      lng,
      radiusM: readParam(req, 'radius'),
      categories: cats,
      limit: readParam(req, 'limit'),
    });

    const payload = { ok: true, providers: result.providers, items: result.items, errors: result.errors };

    if (cache && result.items.length > 0) {
      try {
        await cache.put(
          edgeKey,
          new Response(JSON.stringify(payload), {
            headers: { 'content-type': 'application/json; charset=utf-8' },
          }),
        );
      } catch {
        // Cache yazılamazsa yanıt yine de gönderilir.
      }
    }

    if (req.method === 'HEAD') {
      res.statusCode = 200;
      res.end();
      return;
    }

    sendJson(res, 200, payload, 120);
  } catch (error) {
    console.error('[place-nearby]', error && error.message ? error.message : error);
    sendJson(res, 500, { ok: false, reason: 'failed' });
  }
};
