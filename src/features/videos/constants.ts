import type { VideoSort } from './types';

/** Keşfet ve yükleme ekranında ortak kategori listesi. */
export const VIDEO_CATEGORIES: { code: string; label: string }[] = [
  { code: 'trabzon', label: 'Trabzon' },
  { code: 'travel', label: 'Gezi ve seyahat' },
  { code: 'nature', label: 'Kamp ve doğa' },
  { code: 'food', label: 'Yemek' },
  { code: 'sports', label: 'Spor' },
  { code: 'education', label: 'Eğitim' },
  { code: 'tech', label: 'Teknoloji' },
  { code: 'entertainment', label: 'Eğlence' },
  { code: 'documentary', label: 'Belgesel' },
  { code: 'interview', label: 'Röportaj' },
  { code: 'culture', label: 'Kültür ve sanat' },
  { code: 'other', label: 'Diğer' },
];

export const VIDEO_CATEGORY_LABEL: Record<string, string> = Object.fromEntries(
  VIDEO_CATEGORIES.map((category) => [category.code, category.label]),
);

export const VIDEO_SORTS: { key: VideoSort; label: string }[] = [
  { key: 'recommended', label: 'Önerilen' },
  { key: 'new', label: 'Yeni' },
  { key: 'popular', label: 'En çok izlenen' },
  { key: 'following', label: 'Bağlantı kurduklarım' },
];

export const VIDEO_BUCKET = 'videos';
/** Spec başlangıç üst sınırı: 60 dakika. */
export const MAX_VIDEO_DURATION_MS = 60 * 60 * 1000;
export const MAX_TITLE_LENGTH = 160;
export const MAX_DESCRIPTION_LENGTH = 2000;
export const MAX_TAGS = 10;
