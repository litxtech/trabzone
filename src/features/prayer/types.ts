/** Ezan Vakitleri — namaz vakitleri, kullanıcı tercihleri ve ses kütüphanesi tipleri. */

import type Ionicons from '@expo/vector-icons/Ionicons';

export type PrayerKey = 'imsak' | 'sunrise' | 'dhuhr' | 'asr' | 'maghrib' | 'isha';

export const PRAYER_KEYS: readonly PrayerKey[] = [
  'imsak',
  'sunrise',
  'dhuhr',
  'asr',
  'maghrib',
  'isha',
];

export const PRAYER_LABELS: Record<PrayerKey, string> = {
  imsak: 'İmsak',
  sunrise: 'Güneş',
  dhuhr: 'Öğle',
  asr: 'İkindi',
  maghrib: 'Akşam',
  isha: 'Yatsı',
};

/** Namaz adı (bildirim metinleri için): "İmsak namazı" yerine "Sabah namazı" gibi kullanılmaz; vakit adıyla gider. */
export const PRAYER_TITLES: Record<PrayerKey, string> = {
  imsak: 'İmsak Vakti',
  sunrise: 'Güneş Vakti',
  dhuhr: 'Öğle Vakti',
  asr: 'İkindi Vakti',
  maghrib: 'Akşam Vakti',
  isha: 'Yatsı Vakti',
};

/** Vakit satırlarında kullanılan Ionicons simgesi. */
export const PRAYER_ICONS: Record<PrayerKey, React.ComponentProps<typeof Ionicons>['name']> = {
  imsak: 'cloudy-night-outline',
  sunrise: 'sunny-outline',
  dhuhr: 'sunny',
  asr: 'partly-sunny-outline',
  maghrib: 'moon-outline',
  isha: 'moon',
};

export type PrayerTime = {
  /** Konumun yerel saati "HH:MM". */
  time: string;
  /** Aynı anın UTC ISO karşılığı (edge function hesaplar); yoksa null. */
  utc: string | null;
};

export type PrayerHijri = {
  day: string | null;
  month: string | null;
  year: string | null;
  weekday: string | null;
};

export type PrayerDay = {
  /** Gregorius tarih "YYYY-MM-DD". */
  date: string;
  readable: string | null;
  hijri: PrayerHijri | null;
  timings: Record<PrayerKey, PrayerTime>;
};

export type PrayerMonthMeta = {
  source?: string;
  method?: number;
  methodName?: string | null;
  timezone?: string | null;
  cache?: 'hit' | 'miss' | 'stale';
  fetched_at?: string;
};

export type PrayerMonth = {
  year: number;
  month: number;
  days: PrayerDay[];
  meta: PrayerMonthMeta;
};

export type PrayerCoords = { lat: number; lng: number };

export type PrayerGeoRef = {
  id: string;
  name: string;
  slug: string;
  lat: number | null;
  lng: number | null;
};

export type PrayerDistrictRef = {
  id: number;
  name: string;
  slug: string;
  lat: number | null;
  lng: number | null;
};

export type PrayerNotifyEntry = {
  enabled: boolean;
  sound_id: string | null;
};

export type PrayerPrefs = {
  saved: boolean;
  location_mode: 'auto' | 'manual';
  city: PrayerGeoRef | null;
  district: PrayerDistrictRef | null;
  coords: PrayerCoords | null;
  location_label: string | null;
  location_updated_at: string | null;
  notify_enabled: boolean;
  sound_enabled: boolean;
  sound_mode: 'default' | 'custom';
  sound_id: string | null;
  /** Bildirim sesi: 'ezan' seçili sesin paket dosyasını çalar (yoksa sistem), 'system' telefonun varsayılanı. */
  notify_sound: 'ezan' | 'system';
  prayer_notify: Partial<Record<PrayerKey, PrayerNotifyEntry>>;
  default_sound: PrayerSound | null;
  custom_sound: PrayerSound | null;
  /** custom geçerliyse o, değilse admin varsayılanı; ikisi de yoksa null. */
  effective_sound: PrayerSound | null;
  sounds: PrayerSound[];
  system: {
    notify_enabled: boolean;
    api_method: number;
  };
};

export type PrayerPrefsInput = {
  location_mode: 'auto' | 'manual';
  city_id: string | null;
  district_id: number | null;
  lat: number | null;
  lng: number | null;
  location_label: string | null;
  notify_enabled: boolean;
  sound_enabled: boolean;
  sound_mode: 'default' | 'custom';
  sound_id: string | null;
  notify_sound: 'ezan' | 'system';
  prayer_notify: Partial<Record<PrayerKey, PrayerNotifyEntry>>;
};

export type PrayerSound = {
  id: string;
  title: string;
  description: string | null;
  duration_sec: number | null;
  mime: string | null;
  sort_order: number;
  is_default: boolean;
  /** `prayer-audio` kovasındaki nesne yolu. */
  path: string;
  /**
   * Uygulama paketi içindeki bildirim sesi dosyası (res/raw / iOS bundle).
   * Doluysa uygulama kapalıyken de bildirim bu sesle çalabilir; boşsa ses
   * yalnızca uygulama içinden dinlenir, bildirimde sistem sesi kullanılır.
   */
  bundled_file: string | null;
};
