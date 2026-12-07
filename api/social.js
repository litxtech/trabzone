/**
 * Herkese açık gönderi ve Reels sayfalarını arama motorları için sunucu
 * tarafında işler.
 *
 * `vercel.json` şu adresleri buraya yönlendirir:
 *   /post/<uuid>  → kind=post
 *   /reel/<uuid>  → kind=reel
 *
 * Yanıt, Expo web kabuğunun gönderi/reel verisiyle doldurulmuş hâlidir:
 * gerçek kullanıcı aynı SPA'yı görür, bot ise başlık/açıklama/görsel/video
 * ve JSON-LD'yi JavaScript çalıştırmadan okur. Yalnızca herkese açık içerik
 * döner; `seo_social_*` RPC'leri özel/kaldırılmış içeriğe null verir.
 */

const { getTemplate, rpc } = require('../server/seo');
const { renderSocialPost, renderSocialReel } = require('../server/social');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readParam(req, name) {
  const value = req.query ? req.query[name] : undefined;
  if (Array.isArray(value)) {
    return value[0];
  }
  if (typeof value === 'string') {
    return value;
  }
  // Rewrite parametreleri query'ye düşmezse isteğin kendi URL'inden oku.
  try {
    const url = new URL(req.url || '/', 'https://www.trabzoneapp.com');
    return url.searchParams.get(name) || undefined;
  } catch {
    return undefined;
  }
}

async function sendShell(res, status) {
  const template = await getTemplate();
  // Bulunamayan içerik 404 döner; kabuk yine yüklenir ki uygulama kendi
  // "bulunamadı" ekranını gösterebilsin.
  const html = template
    .replace(
      /<meta name="robots"[^>]*>/i,
      '<meta name="robots" content="noindex, follow" />',
    )
    .replace(/\s*<link rel="canonical"[^>]*>/i, '');
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Robots-Tag', 'noindex, follow');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=300');
  res.end(html);
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, HEAD');
    res.end('Method Not Allowed');
    return;
  }

  const id = String(readParam(req, 'id') || '').trim();
  const kindParam = String(readParam(req, 'kind') || '').trim().toLowerCase();

  if (!UUID_RE.test(id) || (kindParam !== 'post' && kindParam !== 'reel')) {
    await sendShell(res, 404);
    return;
  }

  try {
    const item = await rpc(
      kindParam === 'post' ? 'seo_social_post' : 'seo_social_reel',
      kindParam === 'post' ? { p_post_id: id } : { p_reel_id: id },
    );

    if (!item || !item.id) {
      await sendShell(res, 404);
      return;
    }

    const html =
      kindParam === 'post' ? await renderSocialPost(item) : await renderSocialReel(item);

    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    // İçerik düzenlenince en geç 10 dakikada tazelenir; CDN bot trafiğini yer.
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=600, stale-while-revalidate=86400');
    res.end(req.method === 'HEAD' ? undefined : html);
  } catch (error) {
    // Geçici hata: Google'a "sonra tekrar gel" demek, sayfayı dizinden
    // düşürmekten daha güvenli.
    console.error('[seo/social]', error && error.message ? error.message : error);
    res.statusCode = 503;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Retry-After', '600');
    res.setHeader('Cache-Control', 'no-store');
    res.end('Sayfa geçici olarak kullanılamıyor.');
  }
};
