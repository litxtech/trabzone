import { useEffect, useMemo, useRef, useState } from 'react';

import type { ExternalPlaceSuggestion } from '@/features/explore/types';
import { searchNearbyPlaces } from '@/features/explore/services/place-search-service';

import { CHECKIN_RADIUS_ESCALATION, CHECKIN_VENUE_CATEGORIES } from '../constants';
import { listNearbyPlaces } from '../services/activity-service';
import type { NearbyPlace, NearbyVenue } from '../types';

function nameKey(value: string): string {
  return value
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function distanceMeters(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLng = (bLng - aLng) * rad;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * 6371000 * Math.asin(Math.sqrt(s)));
}

function internalToVenue(place: NearbyPlace): NearbyVenue {
  return {
    key: `tz:${place.id}`,
    name: place.name,
    categoryLabel: place.category_name,
    icon: place.icon,
    lat: place.lat,
    lng: place.lng,
    distanceM: place.distance_m,
    district: place.district,
    isVerified: place.is_verified,
    rating: place.rating,
    reviewCount: place.review_count,
    coverPath: place.cover_path ?? null,
    checkinsTotal: place.checkins_total ?? 0,
    activeNow: place.active_now,
    source: 'trabzone',
    placeId: place.id,
    needsImport: false,
    external: null,
  };
}

function externalToVenue(place: ExternalPlaceSuggestion, from: { lat: number; lng: number }): NearbyVenue {
  return {
    key: `ext:${place.id}`,
    name: place.name,
    categoryLabel: place.category,
    icon: null,
    lat: place.lat,
    lng: place.lng,
    distanceM: distanceMeters(from.lat, from.lng, place.lat, place.lng),
    district: null,
    isVerified: false,
    rating: place.rating,
    reviewCount: place.ratingCount ?? 0,
    coverPath: null,
    checkinsTotal: 0,
    activeNow: 0,
    source: place.source,
    placeId: null,
    needsImport: true,
    external: place,
  };
}

// Sağlık/eczane sağlayıcıları: yoğun bölgelerde listeyi doldurup kafe/
// restoran/işletmeleri ezmesin diye sona itilir (server/place-nearby.js
// ile aynı kural).
const LOW_TIER_TYPES = new Set([
  'pharmacy', 'hospital', 'clinic', 'doctors', 'dentist', 'veterinary', 'healthcare',
]);
const LOW_TIER_RE =
  /eczane|pharmacy|saglik|hastane|medkit|hospital|clinic|doktor|nobetci|medikal|medical|health/i;

function venueLowTier(venue: NearbyVenue): boolean {
  const types = venue.external?.types;
  if (types?.some((type) => LOW_TIER_TYPES.has(type.toLowerCase()))) {
    return true;
  }
  return LOW_TIER_RE.test(nameKey(`${venue.icon ?? ''} ${venue.categoryLabel ?? ''}`));
}

/**
 * Tek kategorinin listeyi doldurmasını önler: kategoriler round-robin
 * sırayla dizilir (en yakın temsilciler önce), sağlık sağlayıcıları
 * sona taşınır. `mixed` istekte (kategori çipi seçilmedi) sağlık kotası
 * uygulanır; kullanıcı yalnız 'Sağlık' çipini seçtiyse kota devre dışı
 * kalır — tüm sonuçlar zaten bu gruptandır.
 */
function diversifyVenues(venues: NearbyVenue[], mixed: boolean): NearbyVenue[] {
  const normal: NearbyVenue[] = [];
  const low: NearbyVenue[] = [];
  for (const venue of venues) {
    (venueLowTier(venue) ? low : normal).push(venue);
  }
  const buckets = new Map<string, NearbyVenue[]>();
  for (const venue of normal) {
    const key = nameKey(venue.categoryLabel ?? '') || 'diger';
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.push(venue);
    } else {
      buckets.set(key, [venue]);
    }
  }
  const ordered: NearbyVenue[] = [];
  for (let idx = 0; ; idx += 1) {
    let added = false;
    for (const bucket of buckets.values()) {
      const venue = bucket[idx];
      if (venue) {
        ordered.push(venue);
        added = true;
      }
    }
    if (!added) {
      break;
    }
  }
  const lowCap = mixed && normal.length > 0 ? Math.max(2, Math.floor(40 * 0.15)) : low.length;
  return [...ordered, ...low.slice(0, lowCap)];
}

/** Aynı işletme iki listede varsa Trabzone kaydı kazanır (çift kayıt yok). */
function mergeVenues(
  internal: NearbyVenue[],
  external: NearbyVenue[],
  mixed: boolean,
): NearbyVenue[] {
  const out = [...internal];
  for (const venue of external) {
    const dup = out.find(
      (entry) =>
        nameKey(entry.name) === nameKey(venue.name) &&
        distanceMeters(entry.lat, entry.lng, venue.lat, venue.lng) < 80,
    );
    if (!dup) {
      out.push(venue);
    }
  }
  out.sort((a, b) => a.distanceM - b.distanceM);
  return diversifyVenues(out, mixed);
}

type CacheEntry = { venues: NearbyVenue[]; fetchedAt: number };
const cache = new Map<string, CacheEntry>();
const CACHE_TTL = 3 * 60 * 1000;

export type NearbyVenuesState = {
  venues: NearbyVenue[];
  loading: boolean;
  /** Otomatik modda son denenen yarıçap (gösterim için). */
  effectiveRadius: number | null;
  externalFailed: boolean;
  searched: boolean;
};

/**
 * Check-in "yakındaki mekânlar" listesi.
 *
 * İç kayıtlar (place_nearby RPC) + dış sağlayıcılar (/api/place-nearby)
 * birleştirilir; iç kayıt önceliklidir. `radiusM=0` (otomatik) iken az
 * sonuç bulunursa 500m → 1km → 3km denenir. Sonuçlar 3 dk önbellekte
 * kalır; önceki istekler iptal edilir, geç cevap ekranı ezmez.
 */
export function useNearbyVenues(input: {
  lat: number | null;
  lng: number | null;
  radiusM: number;
  categories: string[];
  enabled?: boolean;
}): NearbyVenuesState {
  const { lat, lng, radiusM, categories, enabled = true } = input;
  const catKey = useMemo(() => categories.slice().sort().join(','), [categories]);
  const [state, setState] = useState<NearbyVenuesState>({
    venues: [],
    loading: false,
    effectiveRadius: null,
    externalFailed: false,
    searched: false,
  });
  const requestId = useRef(0);

  useEffect(() => {
    if (!enabled || lat == null || lng == null) {
      const staleId = ++requestId.current;
      queueMicrotask(() => {
        if (staleId === requestId.current) {
          setState({
            venues: [],
            loading: false,
            effectiveRadius: null,
            externalFailed: false,
            searched: false,
          });
        }
      });
      return;
    }

    const dbSlugs = [
      ...new Set(
        categories.flatMap(
          (key) => CHECKIN_VENUE_CATEGORIES.find((c) => c.key === key)?.dbSlugs ?? [],
        ),
      ),
    ];

    const radii = radiusM > 0 ? [radiusM] : CHECKIN_RADIUS_ESCALATION;
    const cacheKey = `${lat.toFixed(3)}:${lng.toFixed(3)}:${radiusM}:${catKey}`;
    const hit = cache.get(cacheKey);
    if (hit && Date.now() - hit.fetchedAt < CACHE_TTL) {
      const cacheId = ++requestId.current;
      queueMicrotask(() => {
        if (cacheId === requestId.current) {
          setState({
            venues: hit.venues,
            loading: false,
            effectiveRadius: radii[radii.length - 1] ?? null,
            externalFailed: false,
            searched: true,
          });
        }
      });
      return;
    }

    const id = ++requestId.current;
    const controller = new AbortController();
    queueMicrotask(() => {
      if (id === requestId.current) {
        setState((prev) => ({ ...prev, loading: true, searched: false }));
      }
    });

    const internalRef: { venues: NearbyVenue[] } = { venues: [] };
    const externalRef: { venues: NearbyVenue[] | null } = { venues: null };
    let effectiveRadius = radii[radii.length - 1] ?? 1000;
    let externalFailed = false;

    const mixed = categories.length === 0;
    const alive = () => !controller.signal.aborted && id === requestId.current;
    // Her kaynak hazır olduğunda listeyi anında güncelle: iç kayıtlar
    // ~100-300ms'de görünür, dış sonuçlar geldiğinde birleşir.
    const publish = (loading: boolean, searched: boolean) => {
      if (!alive()) {
        return;
      }
      setState({
        venues: mergeVenues(internalRef.venues, externalRef.venues ?? [], mixed),
        loading,
        effectiveRadius,
        externalFailed,
        searched,
      });
    };

    // Dış sağlayıcı: tek seferde en geniş yarıçapta istenir; iç liste
    // eskalasyonunu beklemeden arka planda çalışır.
    const externalTask = searchNearbyPlaces({
      lat,
      lng,
      radiusM: effectiveRadius,
      categories,
      limit: 25,
      signal: controller.signal,
    }).then((external) => {
      if (!alive()) {
        return;
      }
      externalRef.venues = external.ok
        ? external.items.map((item) => externalToVenue(item, { lat, lng }))
        : [];
      externalFailed = !external.ok && external.reason !== 'too_short';
      publish(false, true);
      cache.set(cacheKey, {
        venues: mergeVenues(internalRef.venues, externalRef.venues ?? [], mixed),
        fetchedAt: Date.now(),
      });
    });

    void (async () => {
      for (const radius of radii) {
        effectiveRadius = radius;
        const internal = await listNearbyPlaces({
          lat,
          lng,
          radiusM: radius,
          categories: dbSlugs,
          limit: 30,
        });
        if (!alive()) {
          return;
        }
        internalRef.venues = internal.ok ? internal.data.map(internalToVenue) : [];
        // Dış sonuç geldiyse son söz onda; yoksa listeyi şimdi göster.
        publish(externalRef.venues === null, externalRef.venues !== null);
        if (radiusM > 0 || internalRef.venues.length >= 4) {
          break;
        }
      }
      // İç sorgu bitti ama dış hâlâ yoldaysa spinner açık kalır.
      publish(externalRef.venues === null, true);
      await externalTask;
    })();

    return () => controller.abort();
  }, [lat, lng, radiusM, catKey, categories, enabled]);

  return state;
}

/** Mesafe etiketi: 350 m → "350 m", 1.4 km → "1,4 km". */
export function formatDistance(meters: number): string {
  if (meters < 1000) {
    return `${meters} m`;
  }
  const km = meters / 1000;
  return `${km.toFixed(km < 10 ? 1 : 0).replace('.', ',')} km`;
}
