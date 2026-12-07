import type Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, type ComponentProps } from 'react';

import { useFeatureFlags, usePublicSettings } from '@/features/flags/hooks/use-feature-flags';

/**
 * Hamburger menü yapılandırması.
 *
 * Öğeler `app_settings` tablosundaki `drawer.menu` genel ayarında tutulur:
 * yönetici paneli → "Uygulama Menüsü" sayfası etiket/ipucu/simge/bağlantıyı
 * düzenler, öğeleri gizler ve bölüm içinde yukarı/aşağı taşır. Ayar
 * `is_public` olduğu için istemci `app_public_settings` RPC'si üzerinden
 * okur; ayar yoksa ya da bozuksa buradaki varsayılan liste kullanılır.
 *
 * `module` alanı doluysa ilgili `module.*` özellik bayrağı da denetlenir:
 * modül kapalıyken öğe gizli kalır (mevcut davranış korunur).
 */

export type DrawerItemType = 'link' | 'store' | 'share';
export type DrawerItemTone = 'default' | 'primary' | 'danger';
export type DrawerItemBadge = 'safety';

export type DrawerItem = {
  /** Kararlı kimlik — yönetici düzenlemeleri bu kimlikle eşleşir. */
  id: string;
  /** Bölüm anahtarı: DRAWER_SECTIONS içinden biri. */
  section: string;
  type: DrawerItemType;
  /** null → bileşen kendi dinamik etiketini üretir (örn. Konsey adı). */
  label: string | null;
  hint: string | null;
  /** link: Ionicons adı. */
  icon: string | null;
  /** link: uygulama içi rota ('/map' gibi). */
  href: string | null;
  /** store/share: dış bağlantı. */
  url: string | null;
  /** `module.*` özellik bayrağı anahtarı (bayrak kapalıysa öğe gizlenir). */
  module: string | null;
  tone: DrawerItemTone;
  /** Dinamik rozet kaynağı ('safety' → okunmamış başvuru sayısı). */
  badge: DrawerItemBadge | null;
  hidden: boolean;
  order: number;
};

export type DrawerMenuConfig = {
  version: 1;
  items: DrawerItem[];
};

export const DRAWER_MENU_SETTING_KEY = 'drawer.menu';

export type DrawerSectionMeta = {
  key: string;
  title: string;
  /** Vitrin gibi serbest başlık kullanan bölümlerde ikinci satır. */
  subtitle?: string;
};

/** Bölümlerin görünüm sırası sabittir; öğeler bölüm içinde `order` ile dizilir. */
export const DRAWER_SECTIONS: DrawerSectionMeta[] = [
  { key: 'kesfet', title: 'Keşfet' },
  { key: 'canli', title: 'Canlı Yayın' },
  { key: 'topluluk', title: 'Topluluk' },
  { key: 'yolculuk', title: 'Yolculuk' },
  { key: 'saglik', title: 'Sağlık' },
  { key: 'destek', title: 'Destek ve güvenlik' },
  {
    key: 'vitrin',
    title: 'Trabzone’u Keşfet ve Paylaş',
    subtitle: 'Trabzone’u arkadaşlarınla paylaş, uygulamamızı indir.',
  },
];

export const APP_STORE_URL = 'https://apps.apple.com/tr/app/trabzone/id6825082780?l=tr';
export const PLAY_STORE_URL =
  'https://play.google.com/store/apps/details?id=com.litxtech.trabzone&pcampaignid=web_share';

const link = (
  id: string,
  section: string,
  order: number,
  input: Partial<DrawerItem> & { label: string },
): DrawerItem => ({
  id,
  section,
  type: 'link',
  label: input.label,
  hint: input.hint ?? null,
  icon: input.icon ?? 'ellipse-outline',
  href: input.href ?? null,
  url: null,
  module: input.module ?? null,
  tone: input.tone ?? 'default',
  badge: input.badge ?? null,
  hidden: input.hidden ?? false,
  order,
});

export const DEFAULT_DRAWER_ITEMS: DrawerItem[] = [
  link('checkin', 'kesfet', 5, {
    label: 'Ben Buradayım',
    hint: 'Konumunu paylaş · çevreni keşfet',
    icon: 'location-outline',
    href: '/checkin',
    module: 'checkin',
    tone: 'primary',
  }),
  link('map', 'kesfet', 10, {
    label: 'Etkileşim Haritası',
    hint: 'Bağlantılar · Yolculuk · Mekân',
    icon: 'map',
    href: '/map',
    module: 'map',
  }),
  link('real-estate', 'kesfet', 20, {
    label: 'Trabzone Emlak',
    icon: 'home-outline',
    href: '/marketplace/real-estate',
    module: 'real_estate',
  }),
  link('marketplace', 'kesfet', 30, {
    label: 'Marketplace',
    icon: 'storefront-outline',
    href: '/marketplace',
    module: 'marketplace',
  }),
  link('blog', 'kesfet', 40, {
    label: 'Trabzon Blog',
    hint: 'Gezi · Yaşam · Yerel rehberler',
    icon: 'newspaper-outline',
    href: '/blog',
    module: 'blog',
  }),
  link('live', 'canli', 50, {
    label: 'Canlı yayınlar',
    hint: 'Şu an yayında olanlar',
    icon: 'radio-outline',
    href: '/live',
    module: 'live',
    tone: 'primary',
  }),
  // Topluluk Masası etiketi `community.name` ayarından gelir; yönetici
  // burada etiket girerse o değer baskın olur.
  link('community', 'topluluk', 55, {
    label: '',
    hint: 'Fikirlerini paylaş, topluluğa katıl.',
    icon: 'chatbubbles-outline',
    href: '/topluluk-masasi',
    module: 'community',
    tone: 'primary',
  }),
  // Konsey etiketi `konsey.display_name` ayarından gelir; yönetici burada
  // etiket girerse o değer baskın olur.
  link('konsey', 'topluluk', 60, {
    label: '',
    hint: 'Canlı sesli topluluk · basılı tut & konuş',
    icon: 'people-outline',
    href: '/konsey',
    module: 'konsey',
    tone: 'primary',
  }),
  link('dost-zorda', 'topluluk', 65, {
    label: 'Dost Zorda',
    hint: 'Topluluk yardımlaşması · yardım iste veya yardım et',
    icon: 'heart-half-outline',
    href: '/help',
    module: 'help',
    tone: 'primary',
  }),
  link('ride', 'yolculuk', 70, {
    label: 'Yolculuk Paylaşımı',
    hint: 'Ara · Paylaş · Rezervasyon',
    icon: 'car-sport',
    href: '/ride',
    module: 'ride',
    tone: 'primary',
  }),
  link('ride-safety', 'yolculuk', 80, {
    label: 'Güvenlik merkezi',
    icon: 'shield-half-outline',
    href: '/ride/safety',
    module: 'ride',
  }),
  link('pharmacy', 'saglik', 90, {
    label: 'Eczaneler',
    hint: 'Nöbetçi eczane · Adres · Yol tarifi',
    icon: 'medkit',
    href: '/eczaneler',
    module: 'pharmacy',
    tone: 'primary',
  }),
  link('earthquake', 'saglik', 100, {
    label: 'Deprem Merkezi',
    hint: 'Trabzon ve çevresindeki son depremler',
    icon: 'pulse-outline',
    href: '/deprem',
    module: 'earthquake',
  }),
  link('settings', 'saglik', 102, {
    label: 'Ayarlar',
    hint: 'Profil · Gizlilik · Görünüm',
    icon: 'settings-outline',
    href: '/settings',
  }),
  link('prayer', 'saglik', 105, {
    label: 'Ezan Vakitleri',
    hint: 'Namaz vakitleri · bildirim · ses',
    icon: 'alarm-outline',
    href: '/namaz',
    module: 'prayer',
  }),
];

const SECTION_KEYS = new Set(DRAWER_SECTIONS.map((section) => section.key));
const ITEM_TYPES = new Set<DrawerItemType>(['link', 'store', 'share']);

/**
 * Ürün kararıyla menüden tamamen kaldırılan öğeler. `hidden` bayrağından
 * farklı olarak sunucu yapılandırması veya varsayılan kaydı bunları geri
 * getiremez; girişler yalnızca kod değişikliğiyle döner.
 */
const DRAWER_REMOVED_IDS = new Set<string>([
  // Caps girişi profil hamburgerine taşındı; ana menüde sunucu
  // yapılandırmasıyla bile geri gelmez.
  'caps',
  // Check-in Dünyam (keşif/puan/rozet) kişisel istatistik ekranı olduğu
  // için profil hamburgerine taşındı; ana menüde geri gelmez.
  'checkin-world',
]);

/** Sunucudan gelen tek bir öğe kaydını doğrular/normalize eder. */
function normalizeItem(raw: unknown): DrawerItem | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const id = typeof record.id === 'string' ? record.id.trim() : '';
  if (!id || id.length > 60) return null;
  const section = typeof record.section === 'string' ? record.section : '';
  if (!SECTION_KEYS.has(section)) return null;
  const type = record.type as DrawerItemType;
  if (!ITEM_TYPES.has(type)) return null;
  const str = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
  const tone: DrawerItemTone =
    record.tone === 'primary' || record.tone === 'danger' ? record.tone : 'default';
  return {
    id,
    section,
    type,
    label: str(record.label),
    hint: str(record.hint),
    icon: str(record.icon),
    href: str(record.href),
    url: str(record.url),
    module: str(record.module),
    tone,
    badge: record.badge === 'safety' ? 'safety' : null,
    hidden: record.hidden === true,
    order: typeof record.order === 'number' && Number.isFinite(record.order) ? record.order : 0,
  };
}

/** `app_settings['drawer.menu']` değerini öğe listesine çevirir. */
export function parseDrawerMenuConfig(raw: unknown): DrawerItem[] {
  if (typeof raw !== 'object' || raw === null) return [];
  const items = (raw as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  return items
    .map(normalizeItem)
    .filter((item): item is DrawerItem => item !== null);
}

/**
 * Sunucu yapılandırmasını varsayılanlarla birleştirir:
 *  - aynı kimlikli kayıtlar varsayılanın üstüne yazılır (label/hint/url/
 *    hidden/order/section dahil),
 *  - varsayılanda olmayan kayıtlar "özel öğe" olarak eklenir,
 *  - yapılandırmada hiç karşılığı olmayan varsayılanlar olduğu gibi kalır
 *    (uygulamaya sonradan eklenen butonlar menüde görünmeye devam eder).
 */
export function resolveDrawerItems(remoteItems: DrawerItem[]): DrawerItem[] {
  const remote = new Map(remoteItems.map((item) => [item.id, item]));
  const merged = DEFAULT_DRAWER_ITEMS.map((item) => {
    const override = remote.get(item.id);
    if (!override) return item;
    // 'settings' konumu ürün kararıyla sabitlendi (Deprem Merkezi altı);
    // uzak yapılandırma etiketi/ipucu değiştirebilir ama bölümü değil.
    const section = item.id === 'settings' ? item.section : override.section;
    return { ...item, ...override, section, type: item.type };
  });
  const custom = remoteItems.filter(
    (item) => !DEFAULT_DRAWER_ITEMS.some((base) => base.id === item.id),
  );
  return [...merged, ...custom].sort((a, b) => a.order - b.order);
}

/** Menüyü bölümlere göre gruplandırılmış, görünür öğelerle döndürür. */
export function useDrawerMenuItems(): { section: DrawerSectionMeta; items: DrawerItem[] }[] {
  const settings = usePublicSettings();
  const flags = useFeatureFlags().data;

  return useMemo(() => {
    const remote = parseDrawerMenuConfig(settings.data?.[DRAWER_MENU_SETTING_KEY]);
    const items = resolveDrawerItems(remote).filter((item) => {
      if (DRAWER_REMOVED_IDS.has(item.id)) return false;
      if (item.hidden) return false;
      if (item.module && flags?.[`module.${item.module}`] === false) return false;
      return true;
    });
    return DRAWER_SECTIONS.map((section) => ({
      section,
      items: items.filter((item) => item.section === section.key),
    })).filter((group) => group.items.length > 0);
  }, [settings.data, flags]);
}

export function drawerIcon(name: string | null): ComponentProps<typeof Ionicons>['name'] {
  return (name ?? 'ellipse-outline') as ComponentProps<typeof Ionicons>['name'];
}
