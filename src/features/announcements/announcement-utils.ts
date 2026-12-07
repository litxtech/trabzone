import { r2PublicUrl } from '@/features/media/r2-service';

import type { AnnouncementBlock } from './announcement-types';

/**
 * Sunucudaki `tz_announcement_link_ok` ile birebir aynı kural seti.
 * `javascript:`, `data:` gibi şemalara ve protokol-göreli `//` adreslerine
 * izin verilmez.
 */
export function isSafeAnnouncementUrl(url: string | null | undefined): boolean {
  if (!url || url.length > 1000) return false;
  if (/^https?:\/\/\S+$/.test(url)) return true;
  if (/^mailto:\S+$/.test(url)) return true;
  if (url.startsWith('//')) return false;
  return /^\/[A-Za-z0-9][A-Za-z0-9/_.~?=&%#:+-]*$/.test(url);
}

/** R2 depo yolu (`<sahip>/r2/<dosya>`) — resim bloklarında kabul edilir. */
export function isAnnouncementMediaPath(path: string | null | undefined): boolean {
  return Boolean(
    path &&
      path.length <= 1200 &&
      /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\/r2\/[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/.test(path),
  );
}

export function isSafeAnnouncementMediaUrl(url: string | null | undefined): boolean {
  if (!url || url.length > 1200) return false;
  return /^https?:\/\/\S+$/.test(url) || isAnnouncementMediaPath(url);
}

/**
 * Bloğun `src`/`cover_image` alanını görüntülenebilir adrese çevirir.
 * `<uid>/r2/<dosya>` depo yolları duyuru medya kovasının public adresine,
 * `https?://` adresleri olduğu gibi döner.
 */
export function announcementMediaUrl(src: string | null | undefined): string | null {
  if (!src) return null;
  if (isAnnouncementMediaPath(src)) {
    return r2PublicUrl('announcement-media', src);
  }
  return src;
}

/** `[etiket](url)` kalıbını metinden ayıklar; eşleşmeyen metin olduğu gibi kalır. */
const INLINE_LINK = /\[([^\]]{1,120})\]\(([^)\s]{1,1000})\)/g;
const BOLD = /\*\*([^*]+)\*\*/g;
const ITALIC = /\*([^*\n]+)\*/g;

export type InlineSegment = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  href?: string;
};

function pushStyled(
  out: InlineSegment[],
  text: string,
  bold: boolean,
  italic: boolean,
): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && !last.href && last.bold === bold && last.italic === italic) {
    last.text += text;
    return;
  }
  out.push({ text, bold, italic });
}

function parseStyled(text: string, out: InlineSegment[]): void {
  // Kalın → italik sırasıyla böl; iç içe stiller desteklenmez.
  let pos = 0;
  for (const match of text.matchAll(BOLD)) {
    const idx = match.index ?? 0;
    if (idx > pos) {
      parseItalic(text.slice(pos, idx), out, true);
    }
    pushStyled(out, match[1] ?? '', true, false);
    pos = idx + match[0].length;
  }
  if (pos < text.length) {
    parseItalic(text.slice(pos), out, false);
  }
}

function parseItalic(text: string, out: InlineSegment[], bold: boolean): void {
  let pos = 0;
  for (const match of text.matchAll(ITALIC)) {
    const idx = match.index ?? 0;
    if (idx > pos) {
      pushStyled(out, text.slice(pos, idx), bold, false);
    }
    pushStyled(out, match[1] ?? '', bold, true);
    pos = idx + match[0].length;
  }
  if (pos < text.length) {
    pushStyled(out, text.slice(pos), bold, false);
  }
}

/**
 * Paragraf/liste metnini segmentlere böler. `[ad](url)` bağlantıları güvenli
 * şemada değilse düz metin olarak gösterilir (sunucu zaten reddeder ama eski
 * taslaklarda kalabilir).
 */
export function parseInlineText(text: string): InlineSegment[] {
  const out: InlineSegment[] = [];
  let pos = 0;
  for (const match of text.matchAll(INLINE_LINK)) {
    const idx = match.index ?? 0;
    if (idx > pos) {
      parseStyled(text.slice(pos, idx), out);
    }
    const url = match[2] ?? '';
    if (isSafeAnnouncementUrl(url)) {
      out.push({ text: match[1] ?? '', href: url });
    } else {
      pushStyled(out, `[${match[1]}](${match[2]})`, false, false);
    }
    pos = idx + match[0].length;
  }
  if (pos < text.length) {
    parseStyled(text.slice(pos), out);
  }
  return out;
}

/** İçerikteki tüm bağlantı hedefleri (buton + satır içi + resim caption). */
export function announcementLinks(blocks: AnnouncementBlock[]): string[] {
  const urls = new Set<string>();
  for (const block of blocks) {
    if (block.type === 'button') urls.add(block.url);
    if (block.type === 'paragraph' || block.type === 'heading' || block.type === 'quote') {
      for (const match of block.text.matchAll(INLINE_LINK)) {
        if (isSafeAnnouncementUrl(match[2])) urls.add(match[2] ?? '');
      }
    }
    if (block.type === 'list') {
      for (const item of block.items) {
        for (const match of item.text.matchAll(INLINE_LINK)) {
          if (isSafeAnnouncementUrl(match[2])) urls.add(match[2] ?? '');
        }
      }
    }
  }
  return [...urls].filter(Boolean);
}
