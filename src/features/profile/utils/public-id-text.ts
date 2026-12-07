/**
 * Metin içindeki TRB-… herkese açık kimliklerini ayrıştırır.
 * Yalnızca kimlik bağlantısı üretir; hashtag/mention gibi başka
 * token'lar burada bilinçli olarak yok (mesaj balonları sade metin kalır).
 */

export type PublicIdSegment =
  | { kind: 'text'; text: string }
  | { kind: 'public_id'; text: string; publicId: string };

// Kelime karakteri öncesi sınır: "xTRB-1" veya "9TRB-1" eşleşmez.
const PUBLIC_ID_RE = /(^|[^\w])([Tt][Rr][Bb]-[0-9]{4,})/g;

export function tokenizePublicIds(body: string): PublicIdSegment[] {
  const segments: PublicIdSegment[] = [];
  if (!body) {
    return segments;
  }

  let cursor = 0;
  let match: RegExpExecArray | null;
  PUBLIC_ID_RE.lastIndex = 0;
  while ((match = PUBLIC_ID_RE.exec(body)) !== null) {
    const boundary = match[1] ?? '';
    const tokenStart = match.index + boundary.length;
    const raw = match[2] ?? '';

    if (cursor < tokenStart) {
      segments.push({ kind: 'text', text: body.slice(cursor, tokenStart) });
    }
    segments.push({ kind: 'public_id', text: raw, publicId: raw.toUpperCase() });
    cursor = tokenStart + raw.length;
  }

  if (cursor < body.length) {
    segments.push({ kind: 'text', text: body.slice(cursor) });
  }
  return segments;
}
