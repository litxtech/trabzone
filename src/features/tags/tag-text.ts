/**
 * Metin içi etiket ayrıştırma — istemci tarafı.
 * Sunucuyla aynı kurallar: supabase/migrations/0345_tags_core.sql içindeki
 * tz_extract_hashtags / tz_extract_mentions ile birebir eşleşir.
 */

const HASHTAG_CHARS = 'A-Za-z0-9_À-ÖØ-öø-ÿĞğİıŞş';

/** Sunucudaki tz_tag_slug ile aynı normalize kuralı. */
const FOLD_MAP: Record<string, string> = {
  İ: 'i', I: 'i', ı: 'i',
  Ş: 's', ş: 's', Ğ: 'g', ğ: 'g',
  Ü: 'u', ü: 'u', Ö: 'o', ö: 'o', Ç: 'c', ç: 'c',
  Â: 'a', â: 'a', Î: 'i', î: 'i', Û: 'u', û: 'u', Ê: 'e', ê: 'e',
  À: 'a', à: 'a', Á: 'a', á: 'a', Ä: 'a', ä: 'a',
  È: 'e', è: 'e', É: 'e', é: 'e', Ë: 'e', ë: 'e',
  Ì: 'i', ì: 'i', Í: 'i', í: 'i', Ï: 'i', ï: 'i',
  Ò: 'o', ò: 'o', Ó: 'o', ó: 'o', Ô: 'o', ô: 'o', Õ: 'o', õ: 'o',
  Ù: 'u', ù: 'u', Ú: 'u', ú: 'u',
  Ñ: 'n', ñ: 'n',
};

export function tagSlug(raw: string): string | null {
  const folded = raw
    .trim()
    .split('')
    .map((ch) => FOLD_MAP[ch] ?? ch)
    .join('')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 60);
  return folded.length > 0 ? folded : null;
}

export type TextSegment =
  | { kind: 'text'; text: string }
  | { kind: 'hashtag'; text: string; slug: string }
  | { kind: 'mention'; text: string; username: string }
  | { kind: 'public_id'; text: string; publicId: string };

/**
 * Gövde metnini düz metin + hashtag + mention parçalarına böler.
 * Sunucu kurallarıyla uyumlu: kelime ortasındaki '#'/'@' sayılmaz.
 */
export function tokenizeTaggedText(body: string): TextSegment[] {
  const segments: TextSegment[] = [];
  if (!body) {
    return segments;
  }

  // Birleşik desen: hashtag, mention veya TRB-… herkese açık kimlik;
  // hangisi önce geldiyse onu al.
  const combined = new RegExp(
    `(^|[^${HASHTAG_CHARS}.])(#([${HASHTAG_CHARS}]{1,60})|@([A-Za-z0-9_.]{3,24})|([Tt][Rr][Bb]-[0-9]{4,}))`,
    'g',
  );

  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = combined.exec(body)) !== null) {
    const boundary = match[1] ?? '';
    const tokenStart = match.index + boundary.length;
    const raw = match[2] ?? '';

    if (cursor < tokenStart) {
      segments.push({ kind: 'text', text: body.slice(cursor, tokenStart) });
    }

    const trb = match[5] ?? '';
    if (trb) {
      segments.push({ kind: 'public_id', text: raw, publicId: trb.toUpperCase() });
    } else if (raw.startsWith('#')) {
      const display = match[3] ?? '';
      const slug = tagSlug(display);
      if (slug) {
        segments.push({ kind: 'hashtag', text: `#${display}`, slug });
      } else {
        segments.push({ kind: 'text', text: raw });
      }
    } else {
      const username = match[4] ?? '';
      segments.push({ kind: 'mention', text: `@${username}`, username });
    }

    cursor = tokenStart + raw.length;
  }

  if (cursor < body.length) {
    segments.push({ kind: 'text', text: body.slice(cursor) });
  }
  return segments;
}

export type ActiveToken = {
  kind: 'hashtag' | 'mention';
  /** Aktif token'ın başlangıç indexi ('#'/'@' karakteri dahil). */
  start: number;
  /** '#'/'@' sonrası yazılmış kısım (öneri sorgusu). */
  query: string;
};

/**
 * İmlecin hemen öncesindeki açık '#' veya '@' token'ını bulur.
 * Boşluk/satır sonu token'ı kapatır; öneri paneli ancak açık token varken gösterilir.
 */
export function findActiveToken(text: string, cursorPosition: number): ActiveToken | null {
  const upto = text.slice(0, Math.max(0, cursorPosition));
  // Sondaki açık token: '#'/'@' + kelime karakterleri, öncesinde sınır.
  const match = /(^|[\s([{])([#@])([A-Za-z0-9_À-ÖØ-öø-ÿĞğİıŞş.]*)$/.exec(upto);
  if (!match) {
    return null;
  }
  const sign = match[2] ?? '';
  const query = match[3] ?? '';
  const start = upto.length - sign.length - query.length;

  if (sign === '#') {
    return { kind: 'hashtag', start, query };
  }
  // Mention query'si nokta içerebilir ama boşluk içeremez (regex zaten garanti ediyor).
  return { kind: 'mention', start, query };
}
