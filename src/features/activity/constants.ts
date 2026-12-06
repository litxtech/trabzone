import type { ActivityDuration, ActivityItem } from './types';

export const ACTIVITY_PRESETS: Required<ActivityItem>[] = [
  { code: 'coffee', emoji: '☕', label: 'Kahvedeyim' },
  { code: 'walking', emoji: '🚶', label: 'Geziyorum' },
  { code: 'sports', emoji: '🏋️', label: 'Spordayım' },
  { code: 'social', emoji: '👥', label: 'Sosyalleşiyorum' },
  { code: 'food', emoji: '🍽️', label: 'Yemek yiyorum' },
  { code: 'working', emoji: '💻', label: 'Çalışıyorum' },
  { code: 'event', emoji: '🎉', label: 'Etkinlikteyim' },
  { code: 'gaming', emoji: '🎮', label: 'Oyun oynuyorum' },
  { code: 'view', emoji: '🌄', label: 'Manzara izliyorum' },
  { code: 'shopping', emoji: '🛍️', label: 'Alışverişteyim' },
  { code: 'travel', emoji: '🚗', label: 'Yoldayım' },
];

/** İlk ekranda gösterilen hazır seçenek sayısı; kalanı "Daha Fazla" altında. */
export const ACTIVITY_PRESET_VISIBLE = 6;

export const ACTIVITY_DURATIONS: { minutes: ActivityDuration | 0; label: string }[] = [
  { minutes: 0, label: 'Süresiz' },
  { minutes: 60, label: '1 saat' },
  { minutes: 180, label: '3 saat' },
  { minutes: 360, label: '6 saat' },
  { minutes: 720, label: '12 saat' },
  { minutes: 1440, label: '24 saat' },
];

export const ACTIVITY_MAX_ITEMS = 5;

/**
 * Check-in keşif filtreleri. `key` sunucudaki kategori grubuyla aynıdır
 * (/api/place-nearby `cats` parametresi); `dbSlugs` Trabzone
 * place_categories slug'larına karşılık gelir (place_nearby filtresi).
 */
export const CHECKIN_VENUE_CATEGORIES: {
  key: string;
  label: string;
  icon: string;
  dbSlugs: string[];
}[] = [
  { key: 'kafe', label: 'Kafe', icon: 'cafe-outline', dbSlugs: ['kafe'] },
  {
    key: 'restoran',
    label: 'Restoran',
    icon: 'restaurant-outline',
    dbSlugs: ['restoran', 'lokanta', 'kahvalti', 'pastane', 'firin'],
  },
  {
    key: 'otel',
    label: 'Otel',
    icon: 'bed-outline',
    dbSlugs: ['otel', 'pansiyon', 'apart-otel', 'bungalov', 'konaklama-tesisi'],
  },
  { key: 'bar', label: 'Bar / Eğlence', icon: 'wine-outline', dbSlugs: [] },
  { key: 'avm', label: 'AVM', icon: 'storefront-outline', dbSlugs: ['avm', 'market'] },
  {
    key: 'magaza',
    label: 'Mağaza',
    icon: 'bag-handle-outline',
    dbSlugs: ['alisveris', 'giyim', 'elektronik', 'mobilya', 'kuyumcu'],
  },
  { key: 'park', label: 'Park / Sahil', icon: 'leaf-outline', dbSlugs: ['park'] },
  { key: 'spor', label: 'Spor', icon: 'barbell-outline', dbSlugs: ['spor-salonu'] },
  { key: 'universite', label: 'Üniversite', icon: 'school-outline', dbSlugs: [] },
  {
    key: 'hastane',
    label: 'Sağlık',
    icon: 'medkit-outline',
    // 'eczane' kasıtlı yok: eczane kayıtları nöbetçi eczane özelliğinin
    // kendi haritasında (/eczaneler/harita) gösterilir, check-in akışına girmez.
    dbSlugs: ['saglik'],
  },
  {
    key: 'muze',
    label: 'Müze / Tarihî',
    icon: 'library-outline',
    dbSlugs: ['tarihi-kulturel'],
  },
  {
    key: 'turistik',
    label: 'Turistik',
    icon: 'camera-outline',
    dbSlugs: ['turistik-yer', 'gezilecek-nokta'],
  },
];

/** Check-in arama yarıçapı seçenekleri (metre). 0 = otomatik eskalasyon. */
export const CHECKIN_RADIUS_OPTIONS: { radius: number; label: string }[] = [
  { radius: 0, label: 'Otomatik' },
  { radius: 500, label: '500 m' },
  { radius: 1000, label: '1 km' },
  { radius: 3000, label: '3 km' },
  { radius: 5000, label: '5 km' },
  { radius: 10000, label: '10 km' },
];

/** Otomatik modda az sonuç bulunursa sırayla denenen yarıçaplar. */
export const CHECKIN_RADIUS_ESCALATION = [500, 1000, 3000];
