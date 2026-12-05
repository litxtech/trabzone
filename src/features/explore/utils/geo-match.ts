import type { District, GeoCity, Neighborhood } from '../types';

/**
 * Harita geocode sonuçlarını yerel il/ilçe/mahalle kayıtlarıyla eşleştirir.
 *
 * Mapbox "Cumhuriyet Mahallesi", "Ortahisar", "İstanbul" gibi adlar döndürür;
 * tablodaki kayıtlar "Cumhuriyet", "Ortahisar", "İstanbul" şeklindedir.
 * Karşılaştırma Türkçe büyük/küçük harf, ek ('Mahallesi', 'İlçesi'…) ve
 * aksan farklarına duyarsızdır.
 */

const TR_FOLD: Record<string, string> = {
  'ı': 'i',
  'ş': 's',
  'ğ': 'g',
  'ç': 'c',
  'ö': 'o',
  'ü': 'u',
  'â': 'a',
  'î': 'i',
  'û': 'u',
};

/** Karşılaştırma için adı sade forma indirger. */
export function normalizeGeoName(name: string): string {
  let s = name.toLocaleLowerCase('tr');
  s = s.replace(/[ışğçöüâîû]/g, (ch) => TR_FOLD[ch] ?? ch);
  s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  s = s.replace(/\b(mahallesi|mahalle|mah\.?|mh\.?|ilcesi|ili|koyu)\b/g, ' ');
  return s.replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function matchName<T extends { name: string }>(items: T[], geoName: string | null): T | null {
  if (!geoName) {
    return null;
  }
  const target = normalizeGeoName(geoName);
  if (!target) {
    return null;
  }
  const normalized = items.map((item) => ({ item, key: normalizeGeoName(item.name) }));
  return (
    normalized.find((entry) => entry.key === target)?.item ??
    normalized.find(
      (entry) =>
        entry.key.length > 2 && (entry.key.startsWith(target) || target.startsWith(entry.key)),
    )?.item ??
    null
  );
}

export function matchGeoCity(cities: GeoCity[] | null | undefined, name: string | null) {
  return matchName(cities ?? [], name);
}

export function matchDistrict(districts: District[] | null | undefined, name: string | null) {
  return matchName(districts ?? [], name);
}

export function matchNeighborhood(
  neighborhoods: Neighborhood[] | null | undefined,
  name: string | null,
) {
  return matchName(neighborhoods ?? [], name);
}
