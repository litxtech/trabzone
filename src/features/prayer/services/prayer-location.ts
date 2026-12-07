import * as Location from 'expo-location';
import { Platform } from 'react-native';

import {
  fetchGeoCities,
  fetchGeoCityDistricts,
} from '@/features/explore/services/explore-service';
import type { District, GeoCity } from '@/features/explore/types';
import { unwrap } from '@/utils/result';

import type { PrayerCoords, PrayerDistrictRef, PrayerGeoRef, PrayerPrefs } from '../types';

export type PrayerPermission = 'granted' | 'denied' | 'undetermined' | 'unsupported';

export type PrayerLocation = {
  coords: PrayerCoords;
  /** "Akçaabat, Trabzon" gibi görünen etiket; çözülemezse null. */
  label: string | null;
  city: PrayerGeoRef | null;
  district: PrayerDistrictRef | null;
  source: 'gps' | 'manual';
};

export type PrayerLocationState =
  | { status: 'ready'; location: PrayerLocation; permission: PrayerPermission }
  | { status: 'manual'; location: PrayerLocation; permission: PrayerPermission }
  | { status: 'needs_location'; permission: PrayerPermission }
  | { status: 'denied'; permission: PrayerPermission }
  | { status: 'unsupported' };

function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLng = (bLng - aLng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function toCityRef(city: GeoCity): PrayerGeoRef {
  return { id: city.id, name: city.name, slug: city.slug, lat: city.lat, lng: city.lng };
}

function toDistrictRef(district: District): PrayerDistrictRef {
  return {
    id: district.id,
    name: district.name,
    slug: district.slug,
    lat: district.lat,
    lng: district.lng,
  };
}

let citiesCache: { at: number; items: GeoCity[] } | null = null;
const districtsCache = new Map<string, { at: number; items: District[] }>();
const CITIES_TTL_MS = 24 * 60 * 60 * 1000;
const DISTRICTS_TTL_MS = 60 * 60 * 1000;

async function loadCities(): Promise<GeoCity[]> {
  if (citiesCache && Date.now() - citiesCache.at < CITIES_TTL_MS) {
    return citiesCache.items;
  }
  const items = await unwrap(fetchGeoCities());
  citiesCache = { at: Date.now(), items };
  return items;
}

async function loadDistricts(cityId: string): Promise<District[]> {
  const cached = districtsCache.get(cityId);
  if (cached && Date.now() - cached.at < DISTRICTS_TTL_MS) {
    return cached.items;
  }
  const items = await unwrap(fetchGeoCityDistricts(cityId));
  districtsCache.set(cityId, { at: Date.now(), items });
  return items;
}

/** Koordinata en yakın ili bulur (~81 il, km mesafe). */
async function nearestCity(lat: number, lng: number): Promise<GeoCity | null> {
  const cities = await loadCities();
  let best: GeoCity | null = null;
  let bestKm = Infinity;
  for (const city of cities) {
    if (city.lat == null || city.lng == null) continue;
    const km = haversineKm(lat, lng, city.lat, city.lng);
    if (km < bestKm) {
      bestKm = km;
      best = city;
    }
  }
  // ~250 km ötesi "Türkiye dışında" sayılır; yine de en yakın il döner —
  // kullanıcı yurt dışındaysa AlAdhan dünya çapında çalışır.
  return best;
}

async function nearestDistrict(city: GeoCity, lat: number, lng: number): Promise<District | null> {
  try {
    const districts = await loadDistricts(city.id);
    let best: District | null = null;
    let bestKm = Infinity;
    for (const district of districts) {
      if (district.lat == null || district.lng == null) continue;
      const km = haversineKm(lat, lng, district.lat, district.lng);
      if (km < bestKm) {
        bestKm = km;
        best = district;
      }
    }
    return best;
  } catch {
    return null;
  }
}

export async function prayerLocationPermission(): Promise<PrayerPermission> {
  if (Platform.OS === 'web') {
    // Web'de tarayıcı geolocation ayrı izin akışı ister; expo-location
    // web destekler ama güvenilir değil — manuel seçime düşeriz.
    return 'unsupported';
  }
  try {
    const current = await Location.getForegroundPermissionsAsync();
    if (current.granted) return 'granted';
    return current.canAskAgain ? 'undetermined' : 'denied';
  } catch {
    return 'unsupported';
  }
}

/**
 * Manuel seçimden kaynaklanan konum. Koordinat ilçe > il merkezi
 * sırasıyla çözülür; il/ilçe yoksa null.
 */
export function manualPrayerLocation(prefs: PrayerPrefs): PrayerLocation | null {
  const city = prefs.city;
  if (!city) return null;
  const district = prefs.district;
  const lat = district?.lat ?? city.lat ?? prefs.coords?.lat ?? null;
  const lng = district?.lng ?? city.lng ?? prefs.coords?.lng ?? null;
  if (lat == null || lng == null) return null;
  const label = [district?.name, city.name].filter(Boolean).join(', ');
  return {
    coords: { lat, lng },
    label: label || null,
    city,
    district,
    source: 'manual',
  };
}

/**
 * Etkin konumu çözer.
 *
 * - `manual` mod + şehir seçiliyse GPS'e hiç bakılmaz (manuel öncelikli).
 * - `auto` modda izin varsa tek seferlik güncel konum alınır; il/ilçe
 *   en yakın merkez noktalarına göre etiketlenir. Sürekli GPS takibi
 *   yapılmaz — çağıran taraf bunu uygulama açılışı/ön plana dönüşte
 *   ve en az 6 saat arayla tetikler.
 */
export async function resolvePrayerLocation(
  prefs: PrayerPrefs,
  options: { prompt?: boolean } = {},
): Promise<PrayerLocationState> {
  if (prefs.location_mode === 'manual') {
    const manual = manualPrayerLocation(prefs);
    if (manual) {
      return {
        status: 'manual',
        location: manual,
        permission: await prayerLocationPermission(),
      };
    }
    // Manuel seçilmiş ama veri eksik → şehir seçimine yönlendir.
    return { status: 'needs_location', permission: await prayerLocationPermission() };
  }

  if (Platform.OS === 'web') {
    return { status: 'unsupported' };
  }

  let permission = await prayerLocationPermission();
  if (permission === 'undetermined' && options.prompt) {
    try {
      const result = await Location.requestForegroundPermissionsAsync();
      permission = result.granted ? 'granted' : result.canAskAgain ? 'undetermined' : 'denied';
    } catch {
      permission = 'denied';
    }
  }
  if (permission !== 'granted') {
    return permission === 'denied'
      ? { status: 'denied', permission }
      : { status: 'needs_location', permission };
  }

  try {
    const position = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    const { latitude: lat, longitude: lng } = position.coords;
    const city = await nearestCity(lat, lng);
    const district = city ? await nearestDistrict(city, lat, lng) : null;
    const label = [district?.name, city?.name].filter(Boolean).join(', ');
    return {
      status: 'ready',
      permission,
      location: {
        coords: { lat, lng },
        label: label || null,
        city: city ? toCityRef(city) : null,
        district: district ? toDistrictRef(district) : null,
        source: 'gps',
      },
    };
  } catch {
    return { status: 'needs_location', permission };
  }
}
