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
  { key: 'web', label: 'Web', icon: 'globe-outline', color: '#5B7CFA' },
];

const DOMAIN_MATCHERS: Array<[RegExp, ProfileLinkPlatform]> = [
  [/instagram\.com/i, 'instagram'],
  [/(^|\.)x\.com$|twitter\.com/i, 'x'],
  [/youtube\.com|youtu\.be/i, 'youtube'],
  [/tiktok\.com/i, 'tiktok'],
  [/linkedin\.com/i, 'linkedin'],
  [/github\.com/i, 'github'],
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
