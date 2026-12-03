import type {
  ShareCardData,
  ShareCardFormat,
  ShareCardFormatId,
  ShareCardTemplateId,
  ShareCardTone,
} from './types';

export const SHARE_CARD_FORMATS: Record<ShareCardFormatId, ShareCardFormat> = {
  square: { id: 'square', label: 'Kare', width: 1080, height: 1080 },
  portrait: { id: 'portrait', label: 'Dikey', width: 1080, height: 1350 },
  story: { id: 'story', label: 'Story', width: 1080, height: 1920 },
};

export const SHARE_CARD_FORMAT_LIST = Object.values(SHARE_CARD_FORMATS);

export type ShareCardTemplate = {
  id: ShareCardTemplateId;
  label: string;
  description: string;
  tones: readonly ShareCardTone[];
  supportsMedia: boolean;
  supportsImagePosition: boolean;
  eligible: (data: ShareCardData) => boolean;
  recommendedScore: (data: ShareCardData) => number;
};

/**
 * İleride admin panelinden yönetilebilecek şablon kayıtları.
 * `enabled/sortOrder/default` alanları şimdilik istemci tarafında sabittir;
 * remote config veya `share_card_templates` tablosu geldiğinde yalnızca bu
 * metadata'nın kaynağı değişir, kart çizim kodu aynı kalır.
 */
const TEMPLATE_ADMIN_META: Record<
  ShareCardTemplateId,
  { enabled: boolean; sortOrder: number; isDefault: boolean }
> = {
  'x-minimal': { enabled: false, sortOrder: 10, isDefault: false },
  'clean-white': { enabled: true, sortOrder: 15, isDefault: true },
  'premium-glass': { enabled: false, sortOrder: 20, isDefault: false },
  aurora: { enabled: false, sortOrder: 25, isDefault: false },
  editorial: { enabled: false, sortOrder: 30, isDefault: false },
  spotlight: { enabled: false, sortOrder: 35, isDefault: false },
  'photo-focus': { enabled: false, sortOrder: 40, isDefault: false },
  quote: { enabled: false, sortOrder: 50, isDefault: false },
  'breaking-news': { enabled: false, sortOrder: 60, isDefault: false },
  karadeniz: { enabled: false, sortOrder: 70, isDefault: false },
};

const hasMedia = (data: ShareCardData) => data.media.length > 0;
const isNewsLike = (data: ShareCardData) => data.kind === 'news' || data.kind === 'live';
const bodyLength = (data: ShareCardData) => data.body.replace(/\s+/g, ' ').trim().length;

export const SHARE_CARD_TEMPLATES: readonly ShareCardTemplate[] = [
  {
    id: 'x-minimal',
    label: 'X Minimal',
    description: 'Sade, hızlı okunan sosyal kart',
    tones: ['light', 'dark'],
    supportsMedia: true,
    supportsImagePosition: true,
    eligible: () => true,
    recommendedScore: (data) => (hasMedia(data) ? 62 : 58) + Math.min(bodyLength(data) / 40, 8),
  },
  {
    id: 'clean-white',
    label: 'Beyaz Minimal',
    description: 'Saf beyaz zemin, net tipografi',
    tones: ['light'],
    supportsMedia: true,
    supportsImagePosition: true,
    eligible: () => true,
    recommendedScore: (data) => (hasMedia(data) ? 55 : 57) + Math.min(bodyLength(data) / 60, 6),
  },
  {
    id: 'premium-glass',
    label: 'Premium Glass',
    description: 'Cam yüzeyli premium görünüm',
    tones: ['dark'],
    supportsMedia: true,
    supportsImagePosition: true,
    eligible: () => true,
    recommendedScore: (data) => (hasMedia(data) ? 74 : 52) + (data.kind === 'post' ? 6 : 0),
  },
  {
    id: 'aurora',
    label: 'Aurora',
    description: 'Yumuşak gradient ve cam yüzey',
    tones: ['light', 'dark'],
    supportsMedia: true,
    supportsImagePosition: true,
    eligible: () => true,
    recommendedScore: (data) => (hasMedia(data) ? 58 : 55) + Math.min(bodyLength(data) / 80, 5),
  },
  {
    id: 'editorial',
    label: 'Editorial',
    description: 'Haber ve uzun metinler için',
    tones: ['light', 'dark'],
    supportsMedia: true,
    supportsImagePosition: true,
    eligible: (data) => isNewsLike(data) || bodyLength(data) > 180,
    recommendedScore: (data) =>
      data.kind === 'news'
        ? 96
        : data.kind === 'live'
          ? 78
          : 66 + Math.min(bodyLength(data) / 80, 10),
  },
  {
    id: 'spotlight',
    label: 'Spotlight',
    description: 'Cesur tipografi odaklı kart',
    tones: ['light', 'dark'],
    supportsMedia: true,
    supportsImagePosition: true,
    eligible: (data) => bodyLength(data) > 0,
    recommendedScore: (data) =>
      Math.min(bodyLength(data) / 60, 10) + (hasMedia(data) ? 4 : 0) + (isNewsLike(data) ? 4 : 0),
  },
  {
    id: 'photo-focus',
    label: 'Photo Focus',
    description: 'Görseli öne çıkaran tam kare',
    tones: ['light', 'dark'],
    supportsMedia: true,
    supportsImagePosition: false,
    eligible: hasMedia,
    recommendedScore: (data) => (hasMedia(data) ? 88 : 0) - Math.min(bodyLength(data) / 120, 6),
  },
  {
    id: 'quote',
    label: 'Quote Card',
    description: 'Kısa ve etkili metinler',
    tones: ['light', 'dark'],
    supportsMedia: false,
    supportsImagePosition: false,
    eligible: (data) => bodyLength(data) > 0 && bodyLength(data) <= 320,
    recommendedScore: (data) => {
      const len = bodyLength(data);
      if (hasMedia(data) || len > 320 || len < 12) return 0;
      return 92 - Math.abs(len - 110) / 8;
    },
  },
  {
    id: 'breaking-news',
    label: 'Anlık Gelişme',
    description: 'Haber ve son gelişmeler için',
    tones: ['dark'],
    supportsMedia: true,
    supportsImagePosition: true,
    eligible: isNewsLike,
    recommendedScore: (data) => (data.kind === 'live' ? 98 : data.kind === 'news' ? 82 : 0),
  },
  {
    id: 'karadeniz',
    label: 'Karadeniz',
    description: 'Trabzon’a özel deniz kimliği',
    tones: ['dark'],
    supportsMedia: true,
    supportsImagePosition: true,
    eligible: () => true,
    recommendedScore: () => 54,
  },
];

function adminMeta(id: ShareCardTemplateId) {
  return TEMPLATE_ADMIN_META[id];
}

export function shareCardTemplatesFor(data: ShareCardData): ShareCardTemplate[] {
  return SHARE_CARD_TEMPLATES.filter((template) => {
    const meta = adminMeta(template.id);
    return meta.enabled && template.eligible(data);
  })
    .slice()
    .sort((a, b) => adminMeta(a.id).sortOrder - adminMeta(b.id).sortOrder);
}

export function recommendedShareCardTemplate(data: ShareCardData): ShareCardTemplate {
  const firstTemplate = SHARE_CARD_TEMPLATES[0] as ShareCardTemplate;
  const templates = shareCardTemplatesFor(data);
  const fallback = templates[0] ?? firstTemplate;
  if (!fallback) {
    return firstTemplate;
  }
  const defaultMeta = SHARE_CARD_TEMPLATES.find((template) => adminMeta(template.id).isDefault);
  if (defaultMeta && templates.some((template) => template.id === defaultMeta.id)) {
    return defaultMeta;
  }
  return templates.reduce((best, template) =>
    template.recommendedScore(data) > best.recommendedScore(data) ? template : best,
  );
}
