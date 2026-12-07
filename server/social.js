/**
 * Herkese açık gönderi (`/post/:id`) ve Reels (`/reel/:id`) sayfalarının
 * arama motorları için sunucu tarafında işlenmesi.
 *
 * `api/social.js` tarafından kullanılır. Veri `seo_social_post` /
 * `seo_social_reel` RPC'lerinden gelir; bu fonksiyonlar yalnızca
 * `visibility='public'` ve moderasyondan geçmiş içerik döndürür.
 *
 * Akış `server/seo.js` ile aynıdır: Expo web kabuğunun `<head>` etiketleri
 * ve `#root` gövdesi gönderi/reel verisiyle doldurulur. Gerçek kullanıcı aynı
 * SPA'yı görür, bot ise başlık/açıklama/görsel/video ve JSON-LD'yi
 * JavaScript çalıştırmadan okur.
 */

const {
  SITE,
  BRAND,
  DEFAULT_IMAGE,
  escapeHtml,
  getTemplate,
  applyHead,
  applyBody,
  mediaUrl,
  truncate,
} = require('./seo');

const ROBOTS = 'index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1';

// ---------------------------------------------------------------------------
// Ortak yardımcılar
// ---------------------------------------------------------------------------

function formatDateTr(value) {
  if (!value) {
    return '';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  try {
    return new Intl.DateTimeFormat('tr-TR', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'Europe/Istanbul',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function authorLabel(item) {
  return (
    item.author_name ||
    (item.author_username ? `@${item.author_username}` : 'Trabzone kullanıcısı')
  );
}

function authorUrl(item) {
  return item.author_username ? `${SITE}/profile/${item.author_username}` : null;
}

function firstLine(value) {
  return String(value ?? '')
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean) || '';
}

function formatCount(value) {
  const count = Number(value ?? 0);
  if (!Number.isFinite(count) || count <= 0) {
    return '';
  }
  try {
    return new Intl.NumberFormat('tr-TR', { notation: 'compact' }).format(count);
  } catch {
    return String(count);
  }
}

function bodyParagraphs(text) {
  return String(text ?? '')
    .split(/\n{1,}/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join('');
}

function personJsonLd(item) {
  const url = authorUrl(item);
  return {
    '@type': 'Person',
    name: authorLabel(item),
    ...(url ? { url } : {}),
  };
}

function breadcrumbJsonLd(canonical, name) {
  return {
    '@type': 'BreadcrumbList',
    '@id': `${canonical}#breadcrumb`,
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Ana Sayfa', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name, item: canonical },
    ],
  };
}

function interactionStats(item, extra = []) {
  const stats = [
    {
      count: item.like_count,
      type: 'https://schema.org/LikeAction',
    },
    {
      count: item.comment_count,
      type: 'https://schema.org/CommentAction',
    },
    ...extra,
  ];
  return stats
    .filter((stat) => Number(stat.count ?? 0) > 0)
    .map((stat) => ({
      '@type': 'InteractionCounter',
      interactionType: stat.type,
      userInteractionCount: Number(stat.count),
    }));
}

// ---------------------------------------------------------------------------
// Gönderi (`/post/:id`)
// ---------------------------------------------------------------------------

function postCover(post) {
  const media = Array.isArray(post.media) ? post.media : [];
  const pick = media.find((item) => item.media_type === 'image') || media[0];
  if (!pick) {
    return null;
  }
  return mediaUrl('posts', pick.thumbnail_path || pick.storage_path);
}

function buildPostModel(post) {
  const canonical = `${SITE}/post/${post.id}`;
  const author = authorLabel(post);
  const snippet = truncate(firstLine(post.body), 58);
  const place = post.place_label || (post.city ? String(post.city) : '');

  const title = snippet
    ? truncate(`${snippet} | ${BRAND}`, 68)
    : `${author} gönderisi | ${BRAND}`;
  const description = truncate(
    post.body
      ? `${[author, place].filter(Boolean).join(' · ')} — ${post.body}`
      : `${[author, place].filter(Boolean).join(' · ')} — Trabzone'da paylaşılan bir gönderi.`,
    155,
  );
  const image = postCover(post) || DEFAULT_IMAGE;
  const headline = snippet || `${author} gönderisi`;

  return { canonical, title, description, image, author, place, snippet, headline };
}

function postMediaHtml(post) {
  const media = Array.isArray(post.media) ? post.media : [];
  if (media.length === 0) {
    return '';
  }
  const items = media
    .map((item) => {
      const dims =
        item.width && item.height ? ` width="${item.width}" height="${item.height}"` : '';
      if (item.media_type === 'video') {
        const src = mediaUrl('posts', item.storage_path);
        const poster = mediaUrl('posts', item.thumbnail_path);
        if (!src) {
          return '';
        }
        return `<video class="tz-post__video" controls playsinline preload="none"${poster ? ` poster="${escapeHtml(poster)}"` : ''}${dims} src="${escapeHtml(src)}"></video>`;
      }
      const src = mediaUrl('posts', item.thumbnail_path || item.storage_path);
      if (!src) {
        return '';
      }
      return `<img class="tz-post__img" src="${escapeHtml(src)}" alt="${escapeHtml(item.storage_path || 'Gönderi görseli')}" loading="lazy" decoding="async"${dims} />`;
    })
    .filter(Boolean)
    .join('');
  return items ? `<div class="tz-post__media">${items}</div>` : '';
}

function postBodyHtml(post, model) {
  const avatar = mediaUrl('avatars', post.author_avatar_path);
  const authorHref = authorUrl(post);
  const date = formatDateTr(post.created_at);
  const facts = [
    post.author_username ? `@${post.author_username}` : '',
    date,
    model.place,
  ]
    .filter(Boolean)
    .join(' · ');
  const metrics = [
    formatCount(post.like_count) ? `${formatCount(post.like_count)} beğeni` : '',
    formatCount(post.comment_count) ? `${formatCount(post.comment_count)} yorum` : '',
    formatCount(post.share_count) ? `${formatCount(post.share_count)} paylaşım` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return `
    <style>
      .tz-post { max-width: 720px; margin: 0 auto; padding: 26px 18px 56px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0b1020; background: #fff; }
      .tz-post a { color: inherit; text-decoration: none; }
      .tz-post__crumbs { font-size: 13px; color: #41506b; margin-bottom: 18px; }
      .tz-post__crumbs a { color: #2f55d4; }
      .tz-post__card { border: 1px solid #e2e8f4; border-radius: 18px; padding: 20px; background: #fff; }
      .tz-post__head { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; }
      .tz-post__avatar { width: 46px; height: 46px; border-radius: 50%; object-fit: cover; background: #eef2fa; flex: none; }
      .tz-post__avatar--fallback { display: flex; align-items: center; justify-content: center; font-size: 18px; font-weight: 700; color: #2f55d4; background: linear-gradient(135deg, #eef2fa, #dfe7f7); }
      .tz-post__who { min-width: 0; }
      .tz-post__name { display: block; font-size: 15px; font-weight: 700; color: #10203f; }
      .tz-post__name a:hover { color: #2f55d4; }
      .tz-post__facts { display: block; font-size: 12.5px; color: #6b7a96; margin-top: 2px; }
      .tz-post__text { font-size: 16px; line-height: 1.65; color: #1d2a44; margin: 0 0 16px; }
      .tz-post__text p { margin: 0 0 10px; white-space: pre-wrap; overflow-wrap: anywhere; }
      .tz-post__text p:last-child { margin-bottom: 0; }
      .tz-post__media { display: grid; gap: 10px; }
      .tz-post__img { display: block; width: 100%; height: auto; border-radius: 14px; background: #eef2fa; }
      .tz-post__video { display: block; width: 100%; border-radius: 14px; background: #000; }
      .tz-post__metrics { margin-top: 16px; padding-top: 14px; border-top: 1px solid #eef2f8; font-size: 13px; color: #6b7a96; }
      .tz-post__cta { margin-top: 22px; font-size: 14px; color: #41506b; }
      .tz-post__cta a { color: #2f55d4; }
      .tz-post__footer { margin-top: 26px; padding-top: 16px; border-top: 1px solid #e6ebf5; font-size: 13px; color: #5b6b8c; }
      .tz-post__footer a { color: #2f55d4; }
      @media (max-width: 560px) { .tz-post { padding-top: 18px; } .tz-post__card { padding: 16px; } }
    </style>
    <main class="tz-post">
      <nav class="tz-post__crumbs" aria-label="breadcrumb"><a href="${SITE}/">Ana Sayfa</a> <span aria-hidden="true">›</span> <span>Gönderi</span></nav>
      <article class="tz-post__card">
        <header class="tz-post__head">
          ${
            avatar
              ? `<img class="tz-post__avatar" src="${escapeHtml(avatar)}" alt="${escapeHtml(model.author)}" width="46" height="46" loading="lazy" />`
              : `<span class="tz-post__avatar tz-post__avatar--fallback" aria-hidden="true">${escapeHtml(model.author.slice(0, 1).toUpperCase())}</span>`
          }
          <div class="tz-post__who">
            <span class="tz-post__name">${authorHref ? `<a href="${escapeHtml(authorHref)}">${escapeHtml(model.author)}</a>` : escapeHtml(model.author)}</span>
            <span class="tz-post__facts">${escapeHtml(facts)}</span>
          </div>
        </header>
        ${post.body ? `<div class="tz-post__text">${bodyParagraphs(post.body)}</div>` : ''}
        ${postMediaHtml(post)}
        ${metrics ? `<p class="tz-post__metrics">${escapeHtml(metrics)}</p>` : ''}
      </article>
      <p class="tz-post__cta">
        <a href="${escapeHtml(model.canonical)}">Bu gönderiyi Trabzone'da aç</a> — beğen, yorum yap ve paylaş.
      </p>
      <p class="tz-post__footer">
        <a href="${SITE}/">Trabzone ana sayfa</a> ·
        <a href="${SITE}/marketplace">Marketplace</a> ·
        <a href="${SITE}/blog">Blog</a> ·
        <a href="${SITE}/support">Destek</a>
      </p>
    </main>
  `;
}

function postNoscriptHtml(post, model) {
  return `<div style="max-width:720px;margin:0 auto;padding:24px 20px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#10203f;background:#fff">
    <h2>${escapeHtml(model.headline)}</h2>
    <p style="font-size:15px;line-height:1.6;color:#41506b">${escapeHtml(model.author)}${model.place ? ` · ${escapeHtml(model.place)}` : ''} — ${escapeHtml(formatDateTr(post.created_at))}</p>
    <p style="font-size:15px;line-height:1.6">${escapeHtml(truncate(post.body || 'Trabzone gönderisi', 400))}</p>
    <p><a href="${escapeHtml(model.canonical)}" style="color:#2f55d4">Gönderiyi Trabzone'da aç</a></p>
  </div>`;
}

function postJsonLd(post, model) {
  const stats = interactionStats(post);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      breadcrumbJsonLd(model.canonical, 'Gönderi'),
      {
        '@type': 'SocialMediaPosting',
        '@id': `${model.canonical}#post`,
        url: model.canonical,
        headline: model.headline,
        ...(post.body ? { articleBody: truncate(post.body, 1200) } : {}),
        datePublished: post.created_at,
        ...(post.updated_at && post.updated_at !== post.created_at
          ? { dateModified: post.updated_at }
          : {}),
        author: personJsonLd(post),
        ...(model.image !== DEFAULT_IMAGE ? { image: [model.image] } : {}),
        ...(stats.length ? { interactionStatistic: stats } : {}),
        isPartOf: {
          '@type': 'WebSite',
          '@id': `${SITE}#website`,
          name: BRAND,
          url: SITE,
        },
      },
    ],
  };
}

/** Gönderiyi arama motorları için tam HTML olarak işler. */
async function renderSocialPost(post) {
  const template = await getTemplate();
  const model = buildPostModel(post);

  let html = applyHead(template, {
    title: model.title,
    description: model.description,
    canonical: model.canonical,
    image: model.image,
    ogType: 'article',
    robots: ROBOTS,
    jsonLd: postJsonLd(post, model),
    extraHead:
      `<meta property="article:published_time" content="${escapeHtml(post.created_at || '')}" />` +
      (post.updated_at && post.updated_at !== post.created_at
        ? `\n    <meta property="article:modified_time" content="${escapeHtml(post.updated_at)}" />`
        : ''),
  });
  html = applyBody(html, postBodyHtml(post, model), postNoscriptHtml(post, model));
  return html;
}

// ---------------------------------------------------------------------------
// Reel (`/reel/:id`)
// ---------------------------------------------------------------------------

function reelUrls(reel) {
  const bucket = reel.storage_bucket === 'posts' ? 'posts' : 'reels';
  return {
    video: mediaUrl(bucket, reel.video_path),
    cover: mediaUrl(bucket, reel.cover_path),
    avatar: mediaUrl('avatars', reel.author_avatar_path),
  };
}

function isoDuration(durationMs) {
  const total = Math.max(0, Math.round(Number(durationMs ?? 0) / 1000));
  if (!total) {
    return null;
  }
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  let out = 'PT';
  if (hours) out += `${hours}H`;
  if (minutes) out += `${minutes}M`;
  out += `${seconds}S`;
  return out;
}

function buildReelModel(reel) {
  const canonical = `${SITE}/reel/${reel.id}`;
  const author = authorLabel(reel);
  const snippet = truncate(firstLine(reel.caption), 58);
  const urls = reelUrls(reel);

  const title = snippet
    ? truncate(`${snippet} | ${BRAND} Reels`, 68)
    : `${author} videosu | ${BRAND}`;
  const description = truncate(
    reel.caption
      ? `${author} — ${reel.caption}`
      : `${author} — Trabzone Reels'te paylaşılan bir video.`,
    155,
  );
  const image = urls.cover || DEFAULT_IMAGE;
  const headline = snippet || `${author} videosu`;

  return { canonical, title, description, image, author, snippet, headline, urls };
}

function reelVideoHead(model) {
  const video = model.urls.video;
  if (!video) {
    return '';
  }
  const tags = [
    `<meta property="og:video" content="${escapeHtml(video)}" />`,
    `<meta property="og:video:secure_url" content="${escapeHtml(video)}" />`,
    '<meta property="og:video:type" content="video/mp4" />',
  ];
  return tags.join('\n    ');
}

function reelBodyHtml(reel, model) {
  const date = formatDateTr(reel.created_at);
  const facts = [reel.author_username ? `@${reel.author_username}` : '', date]
    .filter(Boolean)
    .join(' · ');
  const metrics = [
    formatCount(reel.view_count) ? `${formatCount(reel.view_count)} görüntülenme` : '',
    formatCount(reel.like_count) ? `${formatCount(reel.like_count)} beğeni` : '',
    formatCount(reel.comment_count) ? `${formatCount(reel.comment_count)} yorum` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const video = model.urls.video
    ? `<video class="tz-reel__video" controls playsinline preload="none" poster="${escapeHtml(model.urls.cover || '')}"${reel.width && reel.height ? ` width="${reel.width}" height="${reel.height}"` : ''} src="${escapeHtml(model.urls.video)}"></video>`
    : '';

  return `
    <style>
      .tz-reel { max-width: 640px; margin: 0 auto; padding: 26px 18px 56px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #f2f5fb; background: #0b1020; min-height: 100vh; }
      .tz-reel a { color: inherit; text-decoration: none; }
      .tz-reel__crumbs { font-size: 13px; color: #8ea3c6; margin-bottom: 18px; }
      .tz-reel__crumbs a { color: #7fb2ff; }
      .tz-reel__card { border: 1px solid rgba(255,255,255,0.08); border-radius: 18px; overflow: hidden; background: #101a2f; }
      .tz-reel__head { display: flex; align-items: center; gap: 12px; padding: 16px 18px; }
      .tz-reel__avatar { width: 44px; height: 44px; border-radius: 50%; object-fit: cover; background: #1c2b4d; flex: none; }
      .tz-reel__avatar--fallback { display: flex; align-items: center; justify-content: center; font-size: 18px; font-weight: 700; color: #7fb2ff; }
      .tz-reel__who { min-width: 0; }
      .tz-reel__name { display: block; font-size: 15px; font-weight: 700; color: #fff; }
      .tz-reel__facts { display: block; font-size: 12.5px; color: #8ea3c6; margin-top: 2px; }
      .tz-reel__video { display: block; width: 100%; max-height: 78vh; background: #000; }
      .tz-reel__caption { padding: 16px 18px 4px; font-size: 15px; line-height: 1.6; color: #d7e2f5; margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
      .tz-reel__audio { padding: 0 18px 14px; font-size: 12.5px; color: #8ea3c6; margin: 0; }
      .tz-reel__metrics { padding: 0 18px 16px; font-size: 13px; color: #8ea3c6; }
      .tz-reel__cta { margin: 20px 0 0; font-size: 14px; color: #a9bade; }
      .tz-reel__cta a { color: #7fb2ff; }
      .tz-reel__footer { margin-top: 24px; padding-top: 16px; border-top: 1px solid rgba(255,255,255,0.07); font-size: 13px; color: #6f83a6; }
      .tz-reel__footer a { color: #8ea3c6; }
    </style>
    <main class="tz-reel">
      <nav class="tz-reel__crumbs" aria-label="breadcrumb"><a href="${SITE}/">Ana Sayfa</a> <span aria-hidden="true">›</span> <span>Reels</span></nav>
      <article class="tz-reel__card">
        <header class="tz-reel__head">
          ${
            model.urls.avatar
              ? `<img class="tz-reel__avatar" src="${escapeHtml(model.urls.avatar)}" alt="${escapeHtml(model.author)}" width="44" height="44" loading="lazy" />`
              : `<span class="tz-reel__avatar tz-reel__avatar--fallback" aria-hidden="true">${escapeHtml(model.author.slice(0, 1).toUpperCase())}</span>`
          }
          <div class="tz-reel__who">
            <span class="tz-reel__name">${authorUrl(reel) ? `<a href="${escapeHtml(authorUrl(reel))}">${escapeHtml(model.author)}</a>` : escapeHtml(model.author)}</span>
            <span class="tz-reel__facts">${escapeHtml(facts)}</span>
          </div>
        </header>
        ${video}
        ${reel.caption ? `<p class="tz-reel__caption">${escapeHtml(reel.caption)}</p>` : ''}
        ${reel.audio_title ? `<p class="tz-reel__audio">♪ ${escapeHtml(reel.audio_title)}</p>` : ''}
        ${metrics ? `<p class="tz-reel__metrics">${escapeHtml(metrics)}</p>` : ''}
      </article>
      <p class="tz-reel__cta">
        <a href="${escapeHtml(model.canonical)}">Bu videoyu Trabzone'da aç</a> — beğen, yorum yap ve paylaş.
      </p>
      <p class="tz-reel__footer">
        <a href="${SITE}/">Trabzone ana sayfa</a> ·
        <a href="${SITE}/marketplace">Marketplace</a> ·
        <a href="${SITE}/blog">Blog</a> ·
        <a href="${SITE}/support">Destek</a>
      </p>
    </main>
  `;
}

function reelNoscriptHtml(reel, model) {
  return `<div style="max-width:640px;margin:0 auto;padding:24px 20px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#f2f5fb;background:#0b1020">
    <h2>${escapeHtml(model.headline)}</h2>
    <p style="font-size:15px;line-height:1.6;color:#a9bade">${escapeHtml(model.author)}${model.urls.video ? ` · <a style="color:#7fb2ff" href="${escapeHtml(model.urls.video)}">Videoyu oynat</a>` : ''}</p>
    <p style="font-size:15px;line-height:1.6">${escapeHtml(truncate(reel.caption || 'Trabzone Reels videosu', 400))}</p>
    <p><a href="${escapeHtml(model.canonical)}" style="color:#7fb2ff">Videoyu Trabzone'da aç</a></p>
  </div>`;
}

function reelJsonLd(reel, model) {
  const duration = isoDuration(reel.duration_ms);
  const stats = interactionStats(reel, [
    {
      count: reel.view_count,
      type: 'https://schema.org/WatchAction',
    },
  ]);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      breadcrumbJsonLd(model.canonical, 'Reels'),
      {
        '@type': 'VideoObject',
        '@id': `${model.canonical}#video`,
        name: model.headline,
        description: model.description,
        thumbnailUrl: [model.image],
        uploadDate: reel.created_at,
        ...(duration ? { duration } : {}),
        ...(model.urls.video ? { contentUrl: model.urls.video } : {}),
        embedUrl: model.canonical,
        author: personJsonLd(reel),
        ...(stats.length ? { interactionStatistic: stats } : {}),
      },
    ],
  };
}

/** Reeli arama motorları için tam HTML olarak işler. */
async function renderSocialReel(reel) {
  const template = await getTemplate();
  const model = buildReelModel(reel);

  let html = applyHead(template, {
    title: model.title,
    description: model.description,
    canonical: model.canonical,
    image: model.image,
    ogType: 'video.other',
    robots: ROBOTS,
    jsonLd: reelJsonLd(reel, model),
    extraHead:
      reelVideoHead(model) +
      `\n    <meta property="video:duration" content="${escapeHtml(String(Math.round(Number(reel.duration_ms ?? 0) / 1000)))}" />`,
  });
  html = applyBody(html, reelBodyHtml(reel, model), reelNoscriptHtml(reel, model));
  return html;
}

module.exports = {
  renderSocialPost,
  renderSocialReel,
};
