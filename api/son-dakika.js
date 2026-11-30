/**
 * `/son-dakika` için arama motorlarına özel sunucu render'ı.
 *
 * Worker yalnızca bilinen bot kullanıcı aracılarına bu sayfayı sunar;
 * gerçek ziyaretçiler React sayfasını (canlı saat, video üretimi) görür.
 * Sayfa `ai_news_public_list` RPC'sinden son haberleri çekip başlık/özet/
 * kategori/görsel ile listeler; her haber `/haber/{slug}` adresine bağlanır.
 */

const {
  SITE,
  DEFAULT_IMAGE,
  applyBody,
  applyHead,
  escapeHtml,
  getTemplate,
  mediaUrl,
  NEWS_MEDIA_ORGANIZATION,
  NEWS_PUBLICATION,
  rpc,
  truncate,
} = require('../server/seo');

const CANONICAL = `${SITE}/son-dakika`;
const TITLE = 'Trabzon Son Dakika — Güncel Trabzon Haberleri | Trabzone';
const DESCRIPTION =
  'Trabzon son dakika gelişmeleri: güncel Trabzon haberleri, son dakika açıklamaları, ' +
  'ilçe gündemi ve doğrulanmış yerel haberler Trabzone’da anlık olarak yayınlanır.';

function formatStamp(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('tr-TR', {
    day: '2-digit',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function itemCard(item) {
  const href = `${SITE}/haber/${encodeURIComponent(item.slug)}`;
  const image = mediaUrl('posts', item.media_path);
  const stamp = formatStamp(item.published_at);
  const meta = [item.category_name || 'Trabzon Gündem', stamp, item.district]
    .filter(Boolean)
    .join(' · ');
  return `<article class="tz-sd__card">
    <a class="tz-sd__media" href="${escapeHtml(href)}" tabindex="-1" aria-hidden="true">
      ${image
        ? `<img src="${escapeHtml(image)}" alt="" loading="lazy" />`
        : '<span class="tz-sd__ph">TRABZONE</span>'}
    </a>
    <div class="tz-sd__body">
      <p class="tz-sd__eyebrow">${escapeHtml(item.category_name || 'Trabzon Gündem')}</p>
      <h2 class="tz-sd__title"><a href="${escapeHtml(href)}">${escapeHtml(item.title)}</a></h2>
      ${item.spot ? `<p class="tz-sd__spot">${escapeHtml(truncate(item.spot, 180))}</p>` : ''}
      <p class="tz-sd__foot">${escapeHtml(meta)}${item.source_name ? ` · ${escapeHtml(item.source_name)}` : ''}</p>
    </div>
  </article>`;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, HEAD');
    res.end();
    return;
  }

  let page = null;
  try {
    page = await rpc('ai_news_public_list', {
      p_limit: 40,
      p_offset: 0,
      p_category: null,
    });
  } catch {
    page = null;
  }

  const items = Array.isArray(page?.items) ? page.items : [];
  const total = Number(page?.total) || items.length;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': `${CANONICAL}#collection`,
        url: CANONICAL,
        name: 'Trabzon Son Dakika',
        description: DESCRIPTION,
        inLanguage: 'tr-TR',
        isPartOf: { '@type': 'WebSite', '@id': `${SITE}#website`, name: 'Trabzone', url: SITE },
      },
      {
        '@type': 'ItemList',
        '@id': `${CANONICAL}#list`,
        name: 'Trabzon son dakika haberleri',
        numberOfItems: items.length,
        itemListElement: items.slice(0, 20).map((item, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          url: `${SITE}/haber/${encodeURIComponent(item.slug)}`,
          name: item.title,
        })),
      },
      NEWS_MEDIA_ORGANIZATION,
      NEWS_PUBLICATION,
    ],
  };

  const template = await getTemplate();
  let html = applyHead(template, {
    title: TITLE,
    description: DESCRIPTION,
    canonical: CANONICAL,
    image: DEFAULT_IMAGE,
    robots: 'index,follow,max-image-preview:large,max-snippet:-1',
    jsonLd,
  });

  const body = `
    <style>
      .tz-sd { max-width: 1080px; margin: 0 auto; padding: 28px 18px 72px;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        color: #0b1020; background: #f6f8fd; min-height: 100vh; }
      .tz-sd__band { display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
        background: linear-gradient(90deg, #0b1020, #1a2450); color: #fff;
        border-radius: 16px; padding: 16px 20px; margin-bottom: 22px; }
      .tz-sd__badge { background: #e11d48; color: #fff; font-weight: 800; font-size: 12px;
        letter-spacing: .12em; padding: 6px 12px; border-radius: 999px; }
      .tz-sd__band h1 { font-size: 24px; margin: 0; letter-spacing: -.01em; }
      .tz-sd__band p { margin: 0; font-size: 13px; color: #b9c6e8; flex: 1 1 220px; }
      .tz-sd__count { font-size: 12px; color: #9db6ff; font-weight: 700; white-space: nowrap; }
      .tz-sd__list { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 14px; }
      .tz-sd__card { background: #fff; border: 1px solid #e4e9f5; border-radius: 14px;
        overflow: hidden; display: flex; flex-direction: column; }
      .tz-sd__media { display: block; height: 170px; background: #eef2fa; }
      .tz-sd__media img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .tz-sd__ph { display: flex; align-items: center; justify-content: center; height: 100%;
        font-weight: 800; letter-spacing: .2em; font-size: 13px; color: #7c8db5;
        background: linear-gradient(135deg, #0b1020, #27407a); }
      .tz-sd__body { padding: 14px 16px 16px; display: flex; flex-direction: column; gap: 6px; flex: 1; }
      .tz-sd__eyebrow { margin: 0; font-size: 11px; font-weight: 800; letter-spacing: .08em;
        text-transform: uppercase; color: #2f55d4; }
      .tz-sd__title { margin: 0; font-size: 17px; line-height: 1.35; }
      .tz-sd__title a { color: inherit; }
      .tz-sd__spot { margin: 0; font-size: 14px; line-height: 1.55; color: #41506b; flex: 1; }
      .tz-sd__foot { margin: 0; font-size: 12px; color: #6b7a96; }
      .tz-sd__empty { background: #fff; border: 1px solid #e4e9f5; border-radius: 14px;
        padding: 28px; text-align: center; color: #41506b; }
      .tz-sd__more { margin-top: 22px; text-align: center; }
      .tz-sd__more a { display: inline-block; padding: 12px 22px; border-radius: 12px;
        background: #0b1020; color: #fff; font-weight: 700; font-size: 14px; }
    </style>
    <main class="tz-sd">
      <div class="tz-sd__band">
        <span class="tz-sd__badge">SON DAKİKA</span>
        <h1>Trabzon Son Dakika Haberleri</h1>
        <p>Trabzon ve ilçelerinden anlık gelişmeler — Trabzone haber merkezince derlenen, kaynakları belirtilen güncel haberler.</p>
        <span class="tz-sd__count">${total ? `${numberFormat.format(total)} haber` : 'Canlı akış'}</span>
      </div>
      ${
        items.length
          ? `<div class="tz-sd__list">${items.map(itemCard).join('')}</div>`
          : `<div class="tz-sd__empty"><p>Şu anda listelenecek haber yok. Yeni gelişmeler yakalandıkça burada yayınlanır.</p></div>`
      }
      <p class="tz-sd__more"><a href="${SITE}/haber">Tüm Trabzon haberleri →</a></p>
    </main>`;

  const noscript = `<div style="max-width:760px;margin:0 auto;padding:24px 20px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">
    <h2>Trabzon Son Dakika</h2>
    <p>${escapeHtml(DESCRIPTION)}</p>
    <p><a href="${SITE}/haber">Trabzone haber merkezi</a></p>
  </div>`;

  html = applyBody(html, body, noscript);

  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader(
    'Cache-Control',
    'public, max-age=0, s-maxage=60, stale-while-revalidate=300',
  );
  res.end(req.method === 'HEAD' ? undefined : html);
};

const numberFormat = new Intl.NumberFormat('tr-TR');
