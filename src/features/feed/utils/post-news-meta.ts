import type { FeedPost, PostNewsMeta } from '../services/feed-service';

/**
 * Haber gönderileri için birleşik meta. AI haberleri `news` alanında,
 * kaynak haberleri ise yeni `source` alanında aynı okuma alanlarını taşır.
 *
 * Kart ve detay iskeleti aynı çözümlemeyi kullanır; böylece detay açılırken
 * önbellekteki gönderiden başlık/görsel anında boyanabilir.
 */
export function resolveNewsMeta(post: FeedPost): PostNewsMeta | null {
  if (post.news?.title) return post.news;
  const source = post.source;
  if (!source?.title) return null;
  return {
    post_id: post.id,
    kind: 'source',
    slug: source.slug ?? null,
    title: source.title,
    subtitle: source.subtitle ?? null,
    spot: source.spot ?? null,
    lead: source.lead ?? null,
    preview: source.preview ?? null,
    body_format: source.body_format ?? 'short',
    word_count: source.word_count ?? null,
    preview_lines: source.preview_lines ?? null,
    category_slug: source.category_slug ?? null,
    category_name: source.category_name ?? null,
    district: source.district ?? post.city ?? null,
    published_at: source.published_at ?? post.created_at,
    updated_at: source.updated_at ?? post.updated_at,
    ai_generated: Boolean(source.ai_generated),
    source_count: source.source_count ?? 1,
  };
}

/** Akış kartı/detay önizlemesi: markdown başlıklarını ve fazla boşluğu temizler. */
export function previewText(meta: PostNewsMeta): string | null {
  const text = meta.preview ?? meta.lead ?? null;
  if (!text) return null;
  const clean = text
    .replace(/^#{1,3}\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > 0 ? clean : null;
}
