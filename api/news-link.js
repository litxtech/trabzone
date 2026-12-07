/**
 * Kaynak yönlendirme + tıklama sayacı.
 *
 * `/haber/{slug}` sayfalarındaki kaynak bağlantıları bu uca gelir:
 *   /api/news-link?p={post_id}&u={hedef_url}
 *
 * Tıklama `news_source_click_track` RPC'siyle kaydedilir, ardından kullanıcı
 * hedef adrese 302 ile yönlendirilir. Kayıt başarısız olsa bile yönlendirme
 * kesilmez; izleme hiçbir zaman kullanıcı deneyimini engellemez.
 */

const { rpc } = require('../server/seo');

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_URL = 2000;

function readParam(req, name) {
  const value = req.query ? req.query[name] : undefined;
  if (Array.isArray(value)) return value[0];
  if (typeof value === 'string') return value;
  return undefined;
}

function fallbackRedirect(res) {
  res.statusCode = 302;
  res.setHeader('Location', '/haber');
  res.setHeader('Cache-Control', 'no-store');
  res.end();
}

/** Postgres jsonb metin kaçışlarını (\uXXXX, \\) geri çözer. */
function decodeJsonEscapes(value) {
  if (typeof value !== 'string' || value.indexOf('\\') === -1) {
    return value;
  }
  try {
    return JSON.parse(`"${value.replace(/"/g, '\\"')}"`);
  } catch {
    return value;
  }
}

function sameLinkTarget(candidate, dest) {
  if (
    candidate.protocol !== 'https:' &&
    candidate.protocol !== 'http:'
  ) {
    return false;
  }
  return (
    candidate.origin === dest.origin && candidate.pathname === dest.pathname
  );
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, HEAD');
    res.end();
    return;
  }

  const postId = String(readParam(req, 'p') || '').trim();
  const target = String(readParam(req, 'u') || '').trim();

  if (!UUID_RE.test(postId) || !target || target.length > MAX_URL) {
    fallbackRedirect(res);
    return;
  }

  // Yalnızca http/https hedeflerine izin ver (açık yönlendirme koruması).
  let dest;
  try {
    dest = new URL(target);
  } catch {
    fallbackRedirect(res);
    return;
  }
  if (dest.protocol !== 'https:' && dest.protocol !== 'http:') {
    fallbackRedirect(res);
    return;
  }

  // Açık yönlendirme koruması: `u` yalnızca bu posta kayıtlı kaynak
  // adreslerinden biriyle eşleşiyorsa kabul edilir.
  let allowed = false;
  try {
    const sources = await rpc('news_link_sources', { p_post_id: postId });
    const list = Array.isArray(sources) ? sources : [];
    allowed = list.some((raw) => {
      const text = decodeJsonEscapes(String(raw)).replace(/[)\].,;:!?'"]+$/, '');
      try {
        const candidate = new URL(text);
        return sameLinkTarget(candidate, dest);
      } catch {
        return false;
      }
    });
  } catch {
    allowed = false;
  }
  if (!allowed) {
    fallbackRedirect(res);
    return;
  }

  try {
    await rpc('news_source_click_track', {
      p_post_id: postId,
      p_url: dest.toString(),
      p_surface: 'web',
    });
  } catch {
    /* izleme hatası yönlendirmeyi engellemez */
  }

  res.statusCode = 302;
  res.setHeader('Location', dest.toString());
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.end();
};
