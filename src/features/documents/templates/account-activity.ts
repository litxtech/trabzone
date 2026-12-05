import type { AccountActivityPdfInput } from '@/features/account-activity/types';

import type { PdfDocumentSpec, PdfSectionSpec } from '../types';

/**
 * Hesap verisi PDF'i — kullanıcının kendi işlem geçmişi + uygulama
 * kullanım süresi. Satır metinleri sunucuda `activity_event_templates`
 * üzerinden Türkçe üretilir; burada yalnızca kategori başlıkları ve
 * tarih biçimi eklenir.
 */

const CATEGORY_LABEL: Record<string, string> = {
  account_security: 'Hesap ve güvenlik',
  posts: 'Paylaşımlar ve etkileşimler',
  connections: 'Bağlantılar',
  profile: 'Profil',
  messaging: 'Mesajlaşma',
  map: 'Harita',
  match: 'Eşleşme',
  premium: 'Abonelik',
  support_security: 'Destek ve güvenlik',
  other: 'Diğer işlemler',
};

const CATEGORY_ORDER = [
  'account_security',
  'posts',
  'connections',
  'profile',
  'messaging',
  'map',
  'match',
  'premium',
  'support_security',
  'other',
];

function formatDateTime(iso: string, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('tr-TR', {
      timeZone: timezone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (hours > 0) {
    return `${hours} sa ${minutes} dk`;
  }
  if (minutes > 0) {
    return `${minutes} dk`;
  }
  return `${total} sn`;
}

export function buildAccountActivitySpec(input: AccountActivityPdfInput): PdfDocumentSpec {
  const sections: PdfSectionSpec[] = [];

  if (input.usage) {
    sections.push({
      title: 'Uygulama kullanım süresi',
      subtitle: 'Tüm cihazlardaki toplam aktif kullanım',
      meta: [
        { label: 'Bugün', value: formatDuration(input.usage.today) },
        { label: 'Son 7 gün', value: formatDuration(input.usage.week) },
        { label: 'Toplam', value: formatDuration(input.usage.total) },
      ],
    });
  }

  const byCategory = new Map<string, AccountActivityPdfInput['items']>();
  for (const item of input.items) {
    const list = byCategory.get(item.category) ?? [];
    list.push(item);
    byCategory.set(item.category, list);
  }

  for (const category of CATEGORY_ORDER) {
    const items = byCategory.get(category);
    if (!items?.length) {
      continue;
    }
    sections.push({
      title: CATEGORY_LABEL[category] ?? 'İşlemler',
      subtitle: `${items.length} kayıt`,
      table: {
        columns: [
          { label: 'Tarih', align: 'left', width: '22%' },
          { label: 'İşlem', align: 'left', width: '30%' },
          { label: 'Açıklama', align: 'left' },
        ],
        rows: items.map((item) => [
          formatDateTime(item.occurred_at, input.timezone),
          item.title,
          item.body,
        ]),
        compact: true,
      },
    });
  }

  if (input.items.length === 0) {
    sections.push({
      paragraphs: ['Bu dönemde kayıtlı işlem bulunmuyor.'],
      tone: 'muted',
    });
  }

  return {
    kind: 'generic',
    title: 'Hesap Verileri Raporu',
    subtitle: 'İşlem geçmişi ve uygulama kullanımı',
    badge: { label: 'Kişisel veri', tone: 'primary' },
    meta: [
      { label: 'Hesap', value: input.displayName || 'Trabzone üyesi' },
      {
        label: 'Dönem',
        value: input.period
          ? `${formatDateTime(input.period.from, input.timezone)} — ${formatDateTime(input.period.to, input.timezone)}`
          : 'Tüm kayıtlar',
      },
      { label: 'Toplam işlem', value: `${input.total}` },
    ],
    sections,
    legalNote:
      'Bu belge yalnızca hesap sahibinin talebiyle oluşturulmuş kişisel veri dökümüdür; ' +
      'resmi delil niteliği taşımaz. İşlem geçmişi, kayıt tutulmaya başlandığı tarihten ' +
      'itibaren sunucuda saklanan olayları içerir.',
    footerNote: 'Trabzone hesap verisi dışa aktarımı',
  };
}
