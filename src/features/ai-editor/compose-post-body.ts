import type { AiEditorArticle } from './types';

export const POST_BODY_LIMIT = 4000;

export type ComposedNewsBody = {
  body: string;
  truncated: boolean;
};

export type NewsBodyOverrides = Partial<
  Pick<AiEditorArticle, 'title' | 'spot' | 'lead' | 'body' | 'subtitle'>
>;

/**
 * Editör makalesini mevcut gönderi formatına dönüştürür.
 *
 * Gönderi gövdesi düz metindir (markdown yok); başlık ilk satırda,
 * spot ardından, gövde paragrafları korunarak, sonda konum/kategori
 * ve kaynaklar listelenir. 4000 karakter sınırını aşmamak için gövde
 * sondan paragraflar düşülerek kısaltılır; kaynaklar her zaman kalır.
 */
export function composeNewsPostBody(
  article: AiEditorArticle,
  overrides?: NewsBodyOverrides,
): ComposedNewsBody {
  const title = (overrides?.title ?? article.title).trim();
  const spot = (overrides?.spot ?? article.spot ?? '').trim();
  const bodyText = (overrides?.body ?? article.body ?? '').trim();

  const locationLine = `Konum: ${article.district?.trim() || 'Trabzon'}, Trabzon`;
  const categoryLine = article.category_name?.trim()
    ? `Kategori: ${article.category_name.trim()}`
    : null;

  const sources = (article.sources ?? [])
    .filter((source) => /^https?:\/\//i.test(source.url))
    .slice(0, 6)
    .map((source) => {
      const label = source.title?.trim() || source.domain;
      return `- ${label} — ${source.url}`;
    });
  const sourcesBlock = sources.length > 0 ? `Kaynaklar:\n${sources.join('\n')}` : '';

  const tail = [locationLine, categoryLine, sourcesBlock].filter(Boolean).join('\n');

  const paragraphs = bodyText
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean);

  const assemble = (kept: string[]) =>
    [title, spot, ...kept, tail]
      .filter((part): part is string => Boolean(part && part.trim()))
      .join('\n\n');

  let body = assemble(paragraphs);
  let truncated = false;

  if (body.length > POST_BODY_LIMIT) {
    truncated = true;
    const kept = [...paragraphs];
    while (kept.length > 1) {
      kept.pop();
      body = assemble(kept);
      if (body.length <= POST_BODY_LIMIT) break;
    }
  }

  if (body.length > POST_BODY_LIMIT) {
    body = `${title}\n\n${tail}`.slice(0, POST_BODY_LIMIT);
    truncated = true;
  }

  return { body, truncated };
}
