import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';

import type { ProfileLink } from '../services/profile-service';

export const PROFILE_LINK_LIMIT = 10;
export const PROFILE_LINK_TITLE_LIMIT = 60;
export const PROFILE_LINK_URL_LIMIT = 300;

export type ProfileLinkPlatform =
  | 'instagram'
  | 'x'
  | 'youtube'
  | 'tiktok'
  | 'linkedin'
  | 'github'
  | 'whatsapp'
  | 'web';

export type PlatformMeta = {
  key: ProfileLinkPlatform;
  label: string;
  icon: ComponentProps<typeof Ionicons>['name'];
  color: string;
};

export const PROFILE_PLATFORMS: PlatformMeta[] = [
  { key: 'instagram', label: 'Instagram', icon: 'logo-instagram', color: '#E1306C' },
  { key: 'x', label: 'X', icon: 'logo-x', color: '#0F1419' },
  { key: 'youtube', label: 'YouTube', icon: 'logo-youtube', color: '#FF0000' },
  { key: 'tiktok', label: 'TikTok', icon: 'musical-notes', color: '#010101' },
  { key: 'linkedin', label: 'LinkedIn', icon: 'logo-linkedin', color: '#0A66C2' },
  { key: 'github', label: 'GitHub', icon: 'logo-github', color: '#181717' },
  { key: 'whatsapp', label: 'WhatsApp', icon: 'logo-whatsapp', color: '#25D366' },
  { key: 'web', label: 'Web', icon: 'globe-outline', color: '#5B7CFA' },
];

const DOMAIN_MATCHERS: [RegExp, ProfileLinkPlatform][] = [
  [/instagram\.com/i, 'instagram'],
  [/(^|\.)x\.com$|twitter\.com/i, 'x'],
  [/youtube\.com|youtu\.be/i, 'youtube'],
  [/tiktok\.com/i, 'tiktok'],
  [/linkedin\.com/i, 'linkedin'],
  [/github\.com/i, 'github'],
  [/(^|\.)wa\.me$|(^|\.)whatsapp\.com$/i, 'whatsapp'],
];

/** Kullanıcının seçtiği platform; yoksa URL alan adından tahmin edilir. */
export function detectLinkPlatform(link: ProfileLink): PlatformMeta {
  const explicit = PROFILE_PLATFORMS.find((p) => p.key === link.platform);
  if (explicit) {
    return explicit;
  }
  let host = '';
  try {
    host = new URL(link.url).hostname;
  } catch {
    host = '';
  }
  const web = PROFILE_PLATFORMS.find((p) => p.key === 'web') ?? PROFILE_PLATFORMS[0]!;
  for (const [pattern, key] of DOMAIN_MATCHERS) {
    if (pattern.test(host)) {
      return PROFILE_PLATFORMS.find((p) => p.key === key) ?? web;
    }
  }
  return web;
}

export function linkDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function normalizeLinkUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

/**
 * WhatsApp numarasını wa.me biçimine normalize eder; geçerliyse yalnızca
 * rakamlardan oluşan uluslararası numarayı döndürür.
 *
 * Kabul edilen girişler:
 * - Uluslararası: +90…, 0090…, ya da ülke koduyla başlayan ham rakamlar
 * - Türkiye yerel: 05xx xxx xx xx (11 hane) veya 5xx xxx xx xx (10 hane)
 *   → otomatik olarak 90 ülke kodu eklenir
 * - Diğer ülkelerin yerel biçimleri ülke kodsuz çözülemediğinden
 *   kullanıcıdan ülke kodlu girmesi beklenir; rakam dizisi olduğu gibi
 *   uluslararası kabul edilir (E.164: 8-15 hane).
 */
export function normalizeWhatsAppNumber(raw: string): string | null {
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) {
    return null;
  }
  let normalized = digits.startsWith('00') ? digits.slice(2) : digits;
  if (normalized.startsWith('0') && normalized.length === 11) {
    normalized = `90${normalized.slice(1)}`;
  } else if (normalized.length === 10 && normalized.startsWith('5')) {
    normalized = `90${normalized}`;
  }
  if (normalized.length < 8 || normalized.length > 15) {
    return null;
  }
  return normalized;
}

/** wa.me bağlantısından numara rakamlarını geri çıkarır (düzenleme için). */
export function whatsAppDigitsFromUrl(url: string): string | null {
  const match = /^https?:\/\/(?:www\.)?wa\.me\/(\d{8,15})\/?(?:[?#].*)?$/i.exec(url.trim());
  return match ? (match[1] ?? null) : null;
}

/** Numara önizlemesi: "+90 555 123 45 67" gibi okunabilir gösterim. */
export function formatWhatsAppNumber(digits: string): string {
  return `+${digits}`;
}

export function sanitizeProfileLinks(input: unknown): ProfileLink[] {
  if (!Array.isArray(input)) {
    return [];
  }
  const out: ProfileLink[] = [];
  for (const item of input.slice(0, PROFILE_LINK_LIMIT)) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const record = item as Record<string, unknown>;
    const title = typeof record.title === 'string' ? record.title.trim() : '';
    const url = typeof record.url === 'string' ? record.url.trim() : '';
    const platform =
      typeof record.platform === 'string' &&
      PROFILE_PLATFORMS.some((p) => p.key === record.platform)
        ? (record.platform as ProfileLinkPlatform)
        : null;
    if (title.length >= 1 && title.length <= PROFILE_LINK_TITLE_LIMIT && /^https?:\/\//i.test(url)) {
      out.push({ title, url, platform });
    }
  }
  return out;
}
