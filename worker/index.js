/**
 * Trabzone web — Cloudflare Worker.
 *
 * Vercel dağıtımının (statik `dist/` + `api/*.js` serverless fonksiyonları)
 * Workers karşılığı. `vercel.json` kuralları `worker/routes.json` içinde
 * taşınır; `scripts/gen-worker-routes.mjs` ile yeniden üretilebilir.
 *
 * İstek akışı Vercel ile aynı sırayı izler:
 *   1) host/yol redirect'leri
 *   2) dosya sistemi (dist/ içindeki gerçek dosyalar)
 *   3) rewrite kuralları (API fonksiyonları, /seo/*.html, SPA fallback)
 */

import { Buffer } from 'node:buffer';
import { Readable } from 'node:stream';

import apiBlog from '../api/blog.js';
import apiError from '../api/error.js';
import apiHub from '../api/hub.js';
import apiListing from '../api/listing.js';
import apiLiveNews from '../api/live-news.js';
import apiNews from '../api/news.js';
import apiNewsLink from '../api/news-link.js';
import apiPharmacy from '../api/pharmacy.js';
import apiPlace from '../api/place.js';
import apiShare from '../api/share.js';
import apiSitemap from '../api/sitemap.js';
import apiSocial from '../api/social.js';
import apiSonDakika from '../api/son-dakika.js';
import apiVisit from '../api/visit.js';

import routes from './routes.json';
import { TZ_TEMPLATE_HTML } from './template.js';
import supabaseServer from '../server/supabase.js';

const { serviceRpc, hasServiceConfig } = supabaseServer;

const API_HANDLERS = {
  blog: apiBlog,
  error: apiError,
  hub: apiHub,
  listing: apiListing,
  'live-news': apiLiveNews,
  news: apiNews,
  'news-link': apiNewsLink,
  pharmacy: apiPharmacy,
  place: apiPlace,
  share: apiShare,
  sitemap: apiSitemap,
  social: apiSocial,
  'son-dakika': apiSonDakika,
  visit: apiVisit,
};

// Workers'ta process.env bindings'ten otomatik dolmaz; secret/var'ları
// bir kez kopyalarız (server/* kodu process.env okur).
let envSynced = false;
function syncEnv(env) {
  if (envSynced) {
    return;
  }
  envSynced = true;
  // SEO şablonu bundle'dan enjekte edilir (server/seo.js okur).
  process.env.TZ_TEMPLATE_HTML = TZ_TEMPLATE_HTML;
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string' && value.length > 0 && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

// ---------------------------------------------------------------------------
// Vercel path-to-regexp benzeri küçük eşleştirici
//   '/haber/:slug'  -> { slug: 'x' }
//   '/(.*)'         -> { '*': 'kalan/yol' }
// ---------------------------------------------------------------------------

function compileSource(source) {
  const segments = source.split('/').filter(Boolean);
  const hasWildcard = segments.some((s) => s === '(.*)' || s === '*');
  const regex = new RegExp(
    '^' +
      (segments.length > 0 ? '/' : '') +
      segments
        .map((seg) => {
          if (seg === '(.*)' || seg === '*') {
            return '(.*)';
          }
          if (seg.startsWith(':')) {
            return '([^/]+)';
          }
          return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        })
        .join('/') +
      '/?$',
  );
  const paramNames = segments
    .map((seg, i) => (seg.startsWith(':') ? seg.slice(1) : seg === '(.*)' || seg === '*' ? '*' : null))
    .filter(Boolean);

  return (pathname) => {
    const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
    const match = clean.match(regex);
    if (!match) {
      return null;
    }
    const params = {};
    paramNames.forEach((name, i) => {
      const raw = match[i + 1];
      if (raw !== undefined) {
        params[name] = decodeURIComponent(raw);
      }
    });
    return params;
  };
}

const compiledRedirects = (routes.redirects ?? []).map((r) => ({
  ...r,
  match: compileSource(r.source),
}));
const compiledRewrites = (routes.rewrites ?? []).map((r) => ({
  ...r,
  match: compileSource(r.source),
}));
const compiledHeaders = (routes.headers ?? []).map((h) => ({
  ...h,
  match: compileSource(h.source),
}));

function substituteDestination(destination, params) {
  return destination.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (whole, name) => {
    const value = params[name];
    return value === undefined ? whole : encodeURIComponent(value);
  });
}

function mergeQuery(destSearch, requestUrl) {
  const merged = new URLSearchParams(destSearch);
  requestUrl.searchParams.forEach((value, key) => {
    if (!merged.has(key)) {
      merged.set(key, value);
    } else {
      // Vercel: istek parametreleri hedefinkini ezer.
      merged.set(key, value);
    }
  });
  const qs = merged.toString();
  return qs ? `?${qs}` : '';
}

// ---------------------------------------------------------------------------
// Node (req, res) adaptörü — api/*.js ve server/* Vercel fonksiyon stili
// ---------------------------------------------------------------------------

function toNodeReq(request, targetUrl, query) {
  const req = new Readable({
    read() {
      /* gövde aşağıda itilir */
    },
  });
  req.method = request.method;
  req.url = `${targetUrl.pathname}${targetUrl.search}`;
  req.headers = {};
  request.headers.forEach((value, key) => {
    req.headers[key] = value;
  });
  // İstemcinin gönderdiği değerin üzerine yazılır: rate-limit IP'si için
  // güvenilir kaynak Cloudflare'in doğruladığı cf-connecting-ip'dir.
  const edgeIp = request.headers.get('cf-connecting-ip');
  if (edgeIp) {
    req.headers['x-tz-client-ip'] = edgeIp;
  }
  req.query = query;
  req.socket = {
    remoteAddress: request.headers.get('cf-connecting-ip') || 'unknown',
  };
  // Cloudflare geo (yaklaşık konum) — ziyaretçi izleme endpoint'i kullanır.
  req.cf = request.cf || null;

  void (async () => {
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD' && request.body) {
        const buffer = Buffer.from(await request.arrayBuffer());
        if (buffer.length > 0) {
          req.push(buffer);
        }
      }
    } catch {
      /* gövde okunamadıysa boş kabul edilir */
    }
    req.push(null);
  })();

  return req;
}

function createNodeRes() {
  const headers = new Map();
  const res = {
    statusCode: 200,
    headers,
    body: null,
    ended: false,
    setHeader(name, value) {
      headers.set(String(name).toLowerCase(), String(value));
    },
    end(chunk) {
      this.body = chunk ?? null;
      this.ended = true;
    },
  };
  return res;
}

async function waitForEnd(res, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  while (!res.ended && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function callApiHandler(name, request, targetUrl, query) {
  const handler = API_HANDLERS[name];
  if (!handler) {
    return new Response(JSON.stringify({ ok: false, reason: 'not_found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  const req = toNodeReq(request, targetUrl, query);
  const res = createNodeRes();
  try {
    await handler(req, res);
  } catch (error) {
    console.error(`[worker/api/${name}]`, error);
    if (!res.ended) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: false, reason: 'internal_error' }));
    }
    // Kritik API hatasını izleme kuyruğuna bırak (en iyi çaba; site etkilenmez).
    if (hasServiceConfig()) {
      serviceRpc('track_error', {
        p_signature: `api:${name}:${String(error?.name || 'Error')}`,
        p_service: `api/${name}`,
        p_http_code: 500,
        p_summary: String(error?.message || error).slice(0, 300),
        p_path: targetUrl.pathname,
      }).catch(() => {});
    }
  }
  await waitForEnd(res);

  const headers = new Headers();
  res.headers.forEach((value, key) => headers.set(key, value));
  const body = request.method === 'HEAD' ? null : res.body;
  return new Response(body, { status: res.statusCode, headers });
}

// ---------------------------------------------------------------------------
// Statik varlık + yönlendirme
// ---------------------------------------------------------------------------

async function assetFetch(env, request, pathname) {
  const url = new URL(request.url);
  url.pathname = pathname;
  url.search = '';
  return env.ASSETS.fetch(new Request(url.toString(), request));
}

// Workers Assets `html_handling`(.html → temiz URL) ve `/index.html → /`
// yönlendirmeleri üretir; Vercel'deki gibi son içeriği istemciye vermek için
// en fazla 3 kez takip edilir.
async function assetFetchFollow(env, request, pathname, depth = 0) {
  const asset = await assetFetch(env, request, pathname);
  if (asset.status >= 300 && asset.status < 400 && depth < 3) {
    const location = asset.headers.get('location');
    if (location) {
      const next = new URL(location, request.url);
      return assetFetchFollow(env, request, next.pathname, depth + 1);
    }
  }
  return asset;
}

async function fetchAssetOrIndex(env, request, pathname) {
  if (request.method === 'GET' || request.method === 'HEAD') {
    const asset = await assetFetchFollow(env, request, pathname);
    if (asset.status !== 404) {
      return asset;
    }
    return assetFetchFollow(env, request, '/index.html');
  }
  return new Response('Method Not Allowed', { status: 405 });
}

function buildQueryObject(searchParams) {
  const query = {};
  for (const [key, value] of searchParams.entries()) {
    if (key in query) {
      const existing = query[key];
      query[key] = Array.isArray(existing) ? [...existing, value] : [existing, value];
    } else {
      query[key] = value;
    }
  }
  return query;
}

// /son-dakika için arama motoru botlarına sunulan SSR haber sayfası.
// Gerçek ziyaretçiler React sayfasını (canlı saat, video üretimi) görür.
const BOT_UA_RE =
  /bot|crawl|spider|slurp|facebookexternalhit|facebot|whatsapp|telegrambot|discordbot|linkedinbot|pinterest|google-inspectiontool|headless/i;

function applyHeaderRules(requestPath, response) {
  const out = new Response(response.body, response);
  for (const rule of compiledHeaders) {
    const params = rule.match(requestPath);
    if (!params) {
      continue;
    }
    for (const header of rule.headers ?? []) {
      const name = String(header.key ?? '');
      const value = String(header.value ?? '');
      if (name) {
        out.headers.set(name, value);
      }
    }
  }
  // SPA HTML'i asla önbelleğe alınmaz: parçalar içerik-hash'lidir ve 1 yıl
  // immutable tutulur; index.html bayatlarsa tarayıcı eski parçayı ister ve
  // deploy sonrası eski sürümde takılı kalır (donma şikayetlerinin kaynağı).
  const contentType = out.headers.get('content-type') || '';
  if (contentType.includes('text/html')) {
    out.headers.set('Cache-Control', 'no-store');
  }
  return out;
}

// ---------------------------------------------------------------------------
// HTTP canary — wrangler `triggers.crons` ile 15 dk'da bir çalışır.
// Dışarıdan istek atmaz; Worker içinden kendi domain'ine gider.
// Başarısızlıkta serviceRpc('track_error') → client_errors + Telegram.
// ---------------------------------------------------------------------------

const CANARY_TARGETS = [
  { path: '/', label: 'ana sayfa' },
  { path: '/son-dakika', label: 'son dakika sayfası' },
  { path: '/api/sitemap?type=news', label: 'news sitemap API' },
];

const CANARY_UA = 'TrabzoneHealthCanary/1.0';

async function reportCanary(target, httpCode, detail) {
  if (!hasServiceConfig()) {
    return;
  }
  try {
    // Saat dilimi bucket'ı: aynı uç saatte en fazla 1 Telegram bildirimi.
    const hourBucket = Math.floor(Date.now() / 3600000);
    await serviceRpc('track_error', {
      p_signature: `canary:${target.path}:${httpCode}:${hourBucket}`,
      p_service: 'worker/canary',
      p_http_code: httpCode || null,
      p_summary: `${target.label} · ${detail}`.slice(0, 300),
      p_path: target.path,
    });
  } catch {
    /* canary hatası siteyi asla etkilemez */
  }
}

async function runCanary(env) {
  const base = 'https://trabzoneapp.com';
  for (const target of CANARY_TARGETS) {
    const started = Date.now();
    try {
      const response = await fetch(`${base}${target.path}`, {
        headers: { 'user-agent': CANARY_UA },
        signal: AbortSignal.timeout(10000),
      });
      const elapsed = Date.now() - started;
      if (!response.ok) {
        await reportCanary(target, response.status, `HTTP ${response.status} · ${elapsed}ms`);
      } else if (elapsed > 8000) {
        await reportCanary(target, 200, `yavaş yanıt ${elapsed}ms`);
      }
    } catch (error) {
      await reportCanary(target, 0, String(error?.message || error).slice(0, 200));
    }
  }
}

export default {
  async scheduled(event, env, ctx) {
    syncEnv(env);
    ctx.waitUntil(runCanary(env));
  },

  async fetch(request, env) {
    syncEnv(env);

    const requestUrl = new URL(request.url);
    const pathname = requestUrl.pathname;

    // 1) Redirect'ler (host koşullu + yol bazlı)
    const host = (request.headers.get('host') || '').toLowerCase();
    for (const rule of compiledRedirects) {
      const hostOk =
        !rule.has ||
        rule.has.every((condition) => {
          if (condition.type !== 'host') {
            return true;
          }
          return host === String(condition.value).toLowerCase();
        });
      if (!hostOk) {
        continue;
      }
      const params = rule.match(pathname);
      if (!params) {
        continue;
      }
      const destination = substituteDestination(rule.destination, params);
      const target = destination.startsWith('http')
        ? destination
        : new URL(destination, request.url).toString();
      return new Response(null, {
        status: rule.permanent ? 308 : 307,
        headers: { Location: target },
      });
    }

    // 2) /api/* — önce doğrudan fonksiyon adı, sonra rewrite takma adları.
    //    Catch-all '/(.*)' gibi API dışı hedefli kurallar burada devreye
    //    girmemeli; yalnızca hedefi /api/ olan rewrite'lar uygulanır.
    if (pathname.startsWith('/api/')) {
      const directName = pathname.replace(/^\/api\//, '').replace(/\/+$/, '');
      if (API_HANDLERS[directName]) {
        const query = buildQueryObject(requestUrl.searchParams);
        const response = await callApiHandler(directName, request, requestUrl, query);
        return applyHeaderRules(pathname, response);
      }

      for (const rule of compiledRewrites) {
        const params = rule.match(pathname);
        if (!params) {
          continue;
        }
        const dest = substituteDestination(rule.destination, params);
        const destUrl = new URL(dest, request.url);
        if (!destUrl.pathname.startsWith('/api/')) {
          continue;
        }
        const name = destUrl.pathname.replace(/^\/api\//, '');
        const query = {
          ...buildQueryObject(destUrl.searchParams),
          ...buildQueryObject(requestUrl.searchParams),
        };
        return applyHeaderRules(pathname, await callApiHandler(name, request, destUrl, query));
      }

      const response = await callApiHandler(directName, request, requestUrl, {});
      return applyHeaderRules(pathname, response);
    }

    // 2b) /son-dakika — bilinen botlara SSR sayfası, diğerlerine React.
    if (
      pathname === '/son-dakika' &&
      (request.method === 'GET' || request.method === 'HEAD') &&
      BOT_UA_RE.test(request.headers.get('user-agent') || '')
    ) {
      const query = buildQueryObject(requestUrl.searchParams);
      const response = await callApiHandler('son-dakika', request, requestUrl, query);
      return applyHeaderRules(pathname, response);
    }

    // 3) Dosya sistemi — var olan dosyalar her zaman önce gelir.
    if (request.method === 'GET' || request.method === 'HEAD') {
      const asset = await assetFetchFollow(env, request, pathname);
      if (asset.status !== 404) {
        return applyHeaderRules(pathname, asset);
      }
    }

    // 4) Rewrite kuralları
    for (const rule of compiledRewrites) {
      const params = rule.match(pathname);
      if (!params) {
        continue;
      }
      const dest = substituteDestination(rule.destination, params);
      const destUrl = new URL(dest, request.url);
      destUrl.search = mergeQuery(destUrl.search, requestUrl);

      if (destUrl.pathname.startsWith('/api/')) {
        const name = destUrl.pathname.replace(/^\/api\//, '');
        const query = buildQueryObject(destUrl.searchParams);
        const response = await callApiHandler(name, request, destUrl, query);
        return applyHeaderRules(pathname, response);
      }

      const asset = await fetchAssetOrIndex(env, request, destUrl.pathname);
      return applyHeaderRules(pathname, asset);
    }

    // 5) SPA fallback
    const index = await assetFetchFollow(env, request, '/index.html');
    return applyHeaderRules(pathname, index);
  },
};
