/**
 * Programatik SEO hub sayfalarını sunucu tarafında işler.
 *
 * `vercel.json` şu adresleri buraya yönlendirir:
 *   /{şehir}
 *   /{şehir}/{ilçe}
 *   /{şehir}/{bölüm}
 *   /{şehir}/{bölüm}/{kategori}
 *   /{şehir}/{ilçe}/{bölüm}
 *   /{şehir}/{ilçe}/{bölüm}/{kategori}
 *
 * Şehir slug'ı `city` query parametresiyle gelir (rewrite destination'ında
 * sabittir). Doğrudan fonksiyon çağrılarında yolun ilk parçası şehir slug'ı
 * olarak da okunabilir.
 *
 * Sayfa yalnızca gerçekten yayında ilan/işletme varsa 200 döner. Boş
 * kombinasyonlar ve `seo_enabled=false` şehirler 404 + `noindex` olur; böylece
 * Google'a ince sonuç sayfası sunulmaz ve sitemap'e de girmez.
 */

const { getTemplate, renderHub, rpc } = require('../server/seo');

const SITE = 'https://www.trabzoneapp.com';
const SEGMENT_RE = /^[a-z0-9-]{1,80}$/;

/**
 * Şehir hub'ı olan slug'lar. Rewrite kuralları `vercel.json` içinde şehir
 * başına tanımlıdır; buradaki küme yalnızca doğrudan `/api/hub` çağrılarında
 * yol ayrıştırması için kullanılır. RPC tarafı `cities` tablosundan doğrular.
 */
const CITY_SLUGS = new Set(['trabzon', 'rize', 'giresun', 'ordu', 'artvin', 'gumushane']);
const DEFAULT_CITY = 'trabzon';

function readParam(req, name) {
  const value = req.query ? req.query[name] : undefined;
  if (Array.isArray(value)) {
    return value[0];
  }
  if (typeof value === 'string') {
    return value;
  }
  return undefined;
}

/**
 * Rewrite parametreleri query'ye düşmezse isteğin yolundan okur. `/api/hub`
 * dışındaki bir yol gelirse (ör. doğrudan fonksiyon çağrısı) boş dizi döner.
 */
function readSegments(req) {
  const fromQuery = [readParam(req, 'p1'), readParam(req, 'p2'), readParam(req, 'p3')]
    .filter((value) => typeof value === 'string' && value.trim() !== '')
    .map((value) => value.trim().toLowerCase());
  if (fromQuery.length > 0) {
    return fromQuery;
  }
  try {
    const url = new URL(req.url || '/', SITE);
    const parts = url.pathname.split('/').filter(Boolean);
    const head = parts[0] ? parts[0].toLowerCase() : '';
    if (CITY_SLUGS.has(head)) {
      return parts.slice(1).map((part) => part.toLowerCase());
    }
  } catch {
    // yoksay
  }
  return [];
}

function readCity(req) {
  const fromQuery = readParam(req, 'city');
  if (typeof fromQuery === 'string' && CITY_SLUGS.has(fromQuery.trim().toLowerCase())) {
    return fromQuery.trim().toLowerCase();
  }
  try {
    const url = new URL(req.url || '/', SITE);
    const head = url.pathname.split('/').filter(Boolean)[0];
    if (head && CITY_SLUGS.has(head.toLowerCase())) {
      return head.toLowerCase();
    }
  } catch {
    // yoksay
  }
  return DEFAULT_CITY;
}

function requestedPath(city, segments) {
  return segments.length > 0 ? `/${city}/${segments.join('/')}` : `/${city}`;
}

async function sendNotFound(req, res) {
  const template = await getTemplate();
  const html = template
    .replace(/<meta name="robots"[^>]*>/i, '<meta name="robots" content="noindex, follow" />')
    .replace(/\s*<link rel="canonical"[^>]*>/i, '')
    .replace(/<title>[\s\S]*?<\/title>/i, '<title>Trabzone · Sayfa bulunamadı</title>');
  res.statusCode = 404;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Robots-Tag', 'noindex, follow');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=300');
  res.end(req.method === 'HEAD' ? undefined : html);
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, HEAD');
    res.end('Method Not Allowed');
    return;
  }

  const city = readCity(req);
  const segments = readSegments(req);

  if (segments.length > 3 || segments.some((segment) => !SEGMENT_RE.test(segment))) {
    await sendNotFound(req, res);
    return;
  }

  try {
    const page = await rpc('seo_hub_page', {
      p_path: segments,
      p_limit: 24,
      p_city_slug: city,
    });

    if (!page || page.ok !== true || Number(page.total || 0) <= 0) {
      await sendNotFound(req, res);
      return;
    }

    // Uzun/alternatif kategori adreslerini tek kanonik adrese taşı.
    const requested = requestedPath(city, segments);
    if (page.path && page.path !== requested) {
      res.statusCode = 301;
      res.setHeader('Location', `${SITE}${page.path}`);
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.end();
      return;
    }

    const html = await renderHub(page);

    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    // İlan sayısı/fiyatlar değişebilir; 10 dakikada bir tazelenir, CDN bot
    // trafiğini karşılar.
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=600, stale-while-revalidate=86400');
    res.end(req.method === 'HEAD' ? undefined : html);
  } catch (error) {
    console.error('[seo/hub]', error && error.message ? error.message : error);
    res.statusCode = 503;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Retry-After', '600');
    res.setHeader('Cache-Control', 'no-store');
    res.end('Sayfa geçici olarak kullanılamıyor.');
  }
};
