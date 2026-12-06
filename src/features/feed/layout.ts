import { useMemo } from 'react';

import { useFeatureFlags, usePublicSettings } from '@/features/flags/hooks/use-feature-flags';

/**
 * Akış düzeni yapılandırması.
 *
 * Raylar `app_settings` tablosundaki `feed.layout` genel ayarında tutulur:
 * yönetici paneli → "Akış Düzeni" sayfası rayları açar/kapatır, bölge
 * (composer üstü / composer altı / gönderi arası) ve sıralarını düzenler.
 * Ayar `is_public` olduğu için istemci `app_public_settings` RPC'si
 * üzerinden okur; ayar yoksa ya da bozuksa buradaki varsayılan düzen
 * kullanılır (mevcut davranışın birebir kopyasıdır).
 *
 * Yeni bir ray eklemek için: FEED_RAIL_CATALOG'a kayıt + default'una
 * bölge/sıra ver + `FEED_RAIL_COMPONENTS`'e bileşen eşle. Ayar satırında
 * kimliği bulunmayan katalog rayları varsayılan yapılandırmayla çözümlenir
 * — böylece yeni ray "hazır" gelir, yönetici yalnızca açar.
 */

export type FeedZone = 'above' | 'below' | 'inline';

export type FeedLayoutRail = {
  /** Kararlı kimlik — FEED_RAIL_CATALOG ile eşleşir. */
  id: string;
  /** above: hikâye↔composer, below: composer altı, inline: gönderi arası. */
  zone: FeedZone;
  /** Bölge içi sıralama (10'ar artan). */
  order: number;
  /** inline bölgesi: kaç organik gönderiden sonra görüneceği (1-bazlı). */
  after?: number;
  enabled: boolean;
};

export type FeedLayoutConfig = {
  version: 1;
  rails: FeedLayoutRail[];
};

export const FEED_LAYOUT_SETTING_KEY = 'feed.layout';

export type FeedRailMeta = {
  id: string;
  /** Yönetici panelindeki görünen ad. */
  title: string;
  description: string;
  icon: string;
  /** Desteklediği bölgeler. */
  zones: FeedZone[];
  /** `feed.*` ve `module.*` bayrak anahtarları — kapalıysa ray gizlenir. */
  feedFlag?: string;
  moduleFlag?: string;
  /** Ayar satırında bulunmayan raylar için yedek yapılandırma. */
  default: Omit<FeedLayoutRail, 'id'>;
};

export const FEED_ZONE_LABELS: Record<FeedZone, string> = {
  above: 'Hikâyelerin altı',
  below: 'Paylaşım kartının altı',
  inline: 'Gönderilerin arası',
};

export const FEED_RAIL_CATALOG: FeedRailMeta[] = [
  {
    id: 'konsey',
    title: 'Konsey',
    description: 'Canlı sesli topluluk odası rayı.',
    icon: 'people-outline',
    zones: ['above', 'below'],
    feedFlag: 'konsey',
    moduleFlag: 'konsey',
    default: { zone: 'above', order: 10, enabled: true },
  },
  {
    id: 'checkins',
    title: "Check-in'ler",
    description: 'Aktif check-in pencereleri (yakındaki + takip edilenler).',
    icon: 'location-outline',
    zones: ['above', 'below', 'inline'],
    feedFlag: 'checkins',
    moduleFlag: 'checkin',
    default: { zone: 'below', order: 10, enabled: true },
  },
  {
    id: 'live_news',
    title: 'Anlık Gelişmeler',
    description: 'Canlı vatandaş muhabirliği rayı.',
    icon: 'megaphone-outline',
    zones: ['above', 'below'],
    feedFlag: 'live_news',
    moduleFlag: 'live_news',
    default: { zone: 'below', order: 20, enabled: true },
  },
  {
    id: 'live',
    title: 'Canlı Yayınlar',
    description: 'Şu an yayında olan odaların pencereleri.',
    icon: 'radio-outline',
    zones: ['above', 'below'],
    feedFlag: 'live',
    moduleFlag: 'live',
    default: { zone: 'below', order: 30, enabled: true },
  },
  {
    id: 'polls',
    title: 'Anketler',
    description: 'Aktif topluluk anketleri.',
    icon: 'stats-chart-outline',
    zones: ['above', 'below'],
    feedFlag: 'polls',
    moduleFlag: 'polls',
    default: { zone: 'below', order: 40, enabled: true },
  },
  {
    id: 'help',
    title: 'Dost Zorda',
    description: 'Açık yardım çağrıları — pencere rayı.',
    icon: 'hand-left-outline',
    zones: ['above', 'below', 'inline'],
    feedFlag: 'help',
    moduleFlag: 'help',
    default: { zone: 'inline', order: 10, after: 3, enabled: true },
  },
  {
    id: 'suggestions',
    title: 'Tanış Önerileri',
    description: 'Önerilen kişiler kartı.',
    icon: 'person-add-outline',
    zones: ['inline'],
    feedFlag: 'suggestions',
    moduleFlag: 'tanis',
    default: { zone: 'inline', order: 20, after: 4, enabled: true },
  },
  {
    id: 'pharmacy',
    title: 'Nöbetçi Eczaneler',
    description: 'Nöbetçi/açık eczane pencereleri.',
    icon: 'medkit-outline',
    zones: ['above', 'below', 'inline'],
    moduleFlag: 'pharmacy',
    default: { zone: 'inline', order: 30, after: 6, enabled: false },
  },
];

const CATALOG = new Map(FEED_RAIL_CATALOG.map((rail) => [rail.id, rail]));

function isZone(value: unknown): value is FeedZone {
  return value === 'above' || value === 'below' || value === 'inline';
}

/** `app_settings['feed.layout']` değerini normalize ray listesine çevirir. */
export function parseFeedLayout(raw: unknown): FeedLayoutRail[] {
  const source =
    raw && typeof raw === 'object' && Array.isArray((raw as { rails?: unknown }).rails)
      ? ((raw as { rails: unknown[] }).rails ?? [])
      : [];
  const parsed = new Map<string, FeedLayoutRail>();
  for (const item of source) {
    if (!item || typeof item !== 'object') continue;
    const rail = item as Partial<FeedLayoutRail>;
    const meta = typeof rail.id === 'string' ? CATALOG.get(rail.id) : undefined;
    if (!meta) continue;
    parsed.set(meta.id, {
      id: meta.id,
      zone: isZone(rail.zone) && meta.zones.includes(rail.zone) ? rail.zone : meta.default.zone,
      order: typeof rail.order === 'number' ? rail.order : meta.default.order,
      after:
        typeof rail.after === 'number' && rail.after > 0
          ? Math.floor(rail.after)
          : meta.default.after,
      enabled: rail.enabled !== false,
    });
  }
  // Ayara hiç yazılmamış katalog rayları varsayılan yapılandırmayla eklenir.
  for (const meta of FEED_RAIL_CATALOG) {
    if (!parsed.has(meta.id)) {
      parsed.set(meta.id, { id: meta.id, ...meta.default });
    }
  }
  return [...parsed.values()].sort((a, b) => a.zone.localeCompare(b.zone) || a.order - b.order);
}

export type ResolvedFeedLayout = {
  above: FeedRailMeta[];
  below: FeedRailMeta[];
  inline: { rail: FeedRailMeta; after: number }[];
};

/**
 * Bayraklar + `feed.layout` ayarını birleştirip görünür rayları bölgeye
 * göre çözümler. `enabled:false` veya bayrağı kapalı raylar elenir.
 */
export function useFeedLayout(): ResolvedFeedLayout {
  const flags = useFeatureFlags().data;
  const settings = usePublicSettings().data;

  return useMemo(() => {
    const rails = parseFeedLayout(settings?.[FEED_LAYOUT_SETTING_KEY]);
    const visible = (rail: FeedLayoutRail) => {
      const meta = CATALOG.get(rail.id);
      if (!meta || !rail.enabled) return false;
      if (meta.feedFlag && flags?.[`feed.${meta.feedFlag}`] === false) return false;
      if (meta.moduleFlag && flags?.[`module.${meta.moduleFlag}`] === false) return false;
      return true;
    };
    const pick = (zone: FeedZone) =>
      rails
        .filter((rail) => rail.zone === zone && visible(rail))
        .sort((a, b) => a.order - b.order)
        .map((rail) => CATALOG.get(rail.id) as FeedRailMeta);
    return {
      above: pick('above'),
      below: pick('below'),
      inline: rails
        .filter((rail) => rail.zone === 'inline' && visible(rail))
        .sort((a, b) => (a.after ?? 0) - (b.after ?? 0) || a.order - b.order)
        .map((rail) => ({ rail: CATALOG.get(rail.id) as FeedRailMeta, after: rail.after ?? 3 })),
    };
  }, [flags, settings]);
}
