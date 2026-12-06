import Ionicons from '@expo/vector-icons/Ionicons';

import { usePublicSettings } from '@/features/flags/hooks/use-feature-flags';

import { SUPPORTER_PRICE_LABEL } from './types';

export type SubscriptionBenefit = {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  text: string;
  tint: string;
};

export type SubscriptionContent = {
  priceLabel: string;
  heroTitle: string;
  heroText: string;
  heroExpiredTitle: string;
  heroExpiredText: string;
  /** {date} yerine bitiş tarihi yazılır. */
  usageNote: string;
  benefits: SubscriptionBenefit[];
};

export const DEFAULT_BENEFITS: SubscriptionBenefit[] = [
  { icon: 'chatbubbles', title: 'Sınırsız mesajlaşma', text: 'Ücretsizde günde 100 mesaj; Destekçi sınırsız yazar', tint: '#0EA5E9' },
  { icon: 'call', title: 'Sesli ve görüntülü arama', text: 'İnternet üzerinden ücretsiz ara', tint: '#16A34A' },
  { icon: 'location', title: 'Ben Buradayım', text: 'Aktiviteni duyur, yakındakilere katıl', tint: '#F59E0B' },
  { icon: 'people', title: 'Tanışma', text: 'Şehirden yeni insanlarla tanış', tint: '#E5484D' },
  { icon: 'mic', title: 'Sesli odalar', text: 'Konsey canlı sohbetlerine katıl', tint: '#8057F4' },
  { icon: 'heart', title: 'Destekçi rozeti', text: 'Profilinde özel destekçi işareti', tint: '#4169F5' },
];

export const DEFAULT_CONTENT: SubscriptionContent = {
  priceLabel: SUPPORTER_PRICE_LABEL,
  heroTitle: 'Şehrimizin platformu, birlikte büyüyelim!',
  heroText:
    'Sınırsız mesaj, sesli ve görüntülü arama, Ben Buradayım, Tanışma ve sesli odalar için Destekçi aboneliği — şehrin dijital geleceğine katkı.',
  heroExpiredTitle: 'Aboneliğiniz sona erdi.',
  heroExpiredText:
    'Mesajlaşma günde 100 mesajla sınırlı; arama, Ben Buradayım, Tanışma ve sesli odalar kapalı. Sınırsız erişim için Destekçi aboneliğinizi başlatabilirsiniz.',
  usageNote:
    '31 günlük platform kullanım hakkınız başladı. {date} tarihine kadar Destekçi aboneliğinizi almayı unutmayın.',
  benefits: DEFAULT_BENEFITS,
};

function asText(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value : fallback;
}

function asBenefits(value: unknown): SubscriptionBenefit[] {
  if (!Array.isArray(value)) {
    return DEFAULT_BENEFITS;
  }
  const items = value
    .map((item) => {
      if (typeof item !== 'object' || item === null) {
        return null;
      }
      const row = item as Record<string, unknown>;
      if (typeof row.title !== 'string' || !row.title.trim()) {
        return null;
      }
      return {
        icon: (typeof row.icon === 'string' && row.icon
          ? row.icon
          : 'sparkles') as SubscriptionBenefit['icon'],
        title: row.title,
        text: typeof row.text === 'string' ? row.text : '',
        tint: typeof row.tint === 'string' && row.tint ? row.tint : '#4169F5',
      };
    })
    .filter((item): item is SubscriptionBenefit => item !== null);
  return items.length ? items : DEFAULT_BENEFITS;
}

/**
 * Abonelik ekranlarının metin/fiyat/hak listesi içeriği.
 * `subscription.*` app_settings anahtarlarından okunur; admin paneli
 * (/admin/subscription) değişince tüm cihazlara yansır. Ayar yoksa
 * kod içindeki varsayılanlar kullanılır.
 */
export function useSubscriptionContent(): SubscriptionContent {
  const { data } = usePublicSettings();
  const settings = data ?? {};
  return {
    priceLabel: asText(settings['subscription.price_label'], DEFAULT_CONTENT.priceLabel),
    heroTitle: asText(settings['subscription.hero_title'], DEFAULT_CONTENT.heroTitle),
    heroText: asText(settings['subscription.hero_text'], DEFAULT_CONTENT.heroText),
    heroExpiredTitle: asText(
      settings['subscription.hero_expired_title'],
      DEFAULT_CONTENT.heroExpiredTitle,
    ),
    heroExpiredText: asText(
      settings['subscription.hero_expired_text'],
      DEFAULT_CONTENT.heroExpiredText,
    ),
    usageNote: asText(settings['subscription.usage_note'], DEFAULT_CONTENT.usageNote),
    benefits: asBenefits(settings['subscription.benefits']),
  };
}
