'use strict';

/**
 * Çevredeki işletmeler (metin sorgusu olmadan, kategori + yarıçap ile).
 *
 *   nearbyPlaces({ lat, lng, radiusM, categories, limit })
 *
 * Sağlayıcılar:
 *   - OpenStreetMap/Overpass: anahtarsız, her zaman aktif. Kategori grupları
 *     OSM etiketlerine çevrilip around:<r> sorgusu atılır.
 *   - Google Places `searchNearby`: GOOGLE_MAPS_API_KEY tanımlanınca otomatik
 *     devreye girer; sonuçlar OSM ile birleştirilir.
 *
 * Yanıt öğeleri `place-search.js` ile aynı `ExternalPlace` şeklindedir;
 * istemci iki uç noktayı aynı tiple tüketir.
 */

// overpass-api.de yoğunlukta sık 502 döner; sırayla yedeklere düş.
// Not: overpass.osm.ch yalnızca İsviçre verisi barındırır — listede yok.
const OVERPASS_URLS = [
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const NOMINATIM_MIN_INTERVAL_MS = 1100;
const GOOGLE_NEARBY_URL = 'https://places.googleapis.com/v1/places:searchNearby';
const REQUEST_TIMEOUT_MS = 12000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map();

function envValue(name) {
  const value = process.env[name];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function googleKey() {
  return envValue('GOOGLE_MAPS_API_KEY') || envValue('GOOGLE_PLACES_API_KEY');
}

function clamp(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    return min;
  }
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** Koordinatlar için yuvarlamasız sınırlama (clamp tam sayıya yuvarlar). */
function clampCoord(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    return min;
  }
  return Math.min(max, Math.max(min, n));
}

function nameKey(value) {
  return String(value || '')
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function distanceMeters(aLat, aLng, bLat, bLng) {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLng = (bLng - aLng) * rad;
  const s =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Math.round(2 * 6371000 * Math.asin(Math.sqrt(s)));
}

// ---------------------------------------------------------------------------
// Check-in kategori grupları → sağlayıcı etiketleri
// ---------------------------------------------------------------------------

/**
 * Her grup: Overpass etiket filtresi parçaları + Google includedTypes.
 * 'diger' anahtarsız geniş taramadır; kategori seçilmezse tüm gruplar birleşir.
 */
const CATEGORY_GROUPS = {
  kafe: {
    overpass: ['nwr["amenity"="cafe"]'],
    google: ['cafe'],
    label: 'Kafe',
  },
  restoran: {
    overpass: ['nwr["amenity"~"^(restaurant|fast_food|food_court|ice_cream)$"]'],
    google: ['restaurant', 'fast_food_restaurant'],
    label: 'Restoran',
  },
  otel: {
    overpass: ['nwr["tourism"~"^(hotel|guest_house|hostel|motel|apartment|alpine_hut|chalet)$"]'],
    google: ['hotel', 'guest_house', 'hostel', 'motel'],
    label: 'Otel',
  },
  bar: {
    overpass: ['nwr["amenity"~"^(bar|pub|nightclub|biergarten)$"]'],
    google: ['bar', 'night_club', 'pub'],
    label: 'Bar / Eğlence',
  },
  avm: {
    overpass: ['nwr["shop"~"^(mall|department_store|supermarket)$"]'],
    google: ['shopping_mall', 'department_store', 'supermarket'],
    label: 'AVM / Market',
  },
  magaza: {
    overpass: ['nwr["shop"]["name"]'],
    google: ['store', 'clothing_store', 'convenience_store', 'electronics_store'],
    label: 'Mağaza',
  },
  park: {
    overpass: [
      'nwr["leisure"~"^(park|garden|picnic_table|playground)$"]',
      'nwr["natural"="beach"]',
      'nwr["leisure"="beach_resort"]',
    ],
    google: ['park'],
    label: 'Park / Sahil',
  },
  spor: {
    overpass: [
      'nwr["leisure"~"^(fitness_centre|sports_centre|stadium|pitch|swimming_pool)$"]',
      'nwr["amenity"~"^(dojo)$"]',
    ],
    google: ['gym', 'stadium', 'sports_club'],
    label: 'Spor',
  },
  universite: {
    overpass: ['nwr["amenity"~"^(university|college)$"]'],
    google: ['university'],
    label: 'Üniversite',
  },
  hastane: {
    overpass: [
      'nwr["amenity"~"^(hospital|clinic|doctors|pharmacy)$"]',
      'nwr["healthcare"]["name"]',
    ],
    google: ['hospital', 'pharmacy', 'doctor'],
    label: 'Sağlık',
  },
  muze: {
    overpass: [
      'nwr["tourism"~"^(museum|gallery|artwork)$"]',
      'nwr["historic"]["name"]',
    ],
    google: ['museum', 'art_gallery'],
    label: 'Müze / Tarihî',
  },
  turistik: {
    overpass: [
      'nwr["tourism"~"^(attraction|viewpoint|picnic_site|theme_park)$"]',
    ],
    google: ['tourist_attraction'],
    label: 'Turistik',
  },
};

const ALL_GROUP_KEYS = Object.keys(CATEGORY_GROUPS);

function groupsFor(categories) {
  const keys = Array.isArray(categories)
    ? categories.filter((key) => CATEGORY_GROUPS[key])
    : [];
  return keys.length > 0 ? keys : ALL_GROUP_KEYS;
}

// ---------------------------------------------------------------------------
// Overpass
// ---------------------------------------------------------------------------

function overpassQuery({ lat, lng, radiusM, groupKeys, limit }) {
  // `nwr` ilişki kayıtlarını da tarar ve sunucuyu yorar; POI için node+way yeterli.
  const parts = groupKeys.flatMap((key) =>
    CATEGORY_GROUPS[key].overpass.flatMap((selector) =>
      ['node', 'way'].map((kind) =>
        selector.replace(/^nwr/, `${kind}(around:${radiusM},${lat},${lng})`),
      ),
    ),
  );
  return [
    `[out:json][timeout:8];`,
    `(${parts.join('')});`,
    `out center tags ${Math.min(limit * 2, 120)};`,
  ].join('');
}

function osmTagAddress(tags) {
  const parts = [
    tags['addr:street'],
    tags['addr:housenumber'],
    tags['addr:neighbourhood'] || tags['addr:suburb'],
    tags['addr:district'] || tags['addr:city'],
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : null;
}

function osmElementCategory(tags) {
  const value =
    tags.amenity || tags.shop || tags.tourism || tags.leisure || tags.healthcare || tags.historic;
  const LABELS = {
    cafe: 'Kafe',
    restaurant: 'Restoran',
    fast_food: 'Fast food',
    bar: 'Bar',
    pub: 'Pub',
    nightclub: 'Gece kulübü',
    biergarten: 'Bira bahçesi',
    hotel: 'Otel',
    guest_house: 'Pansiyon',
    hostel: 'Hostel',
    motel: 'Motel',
    mall: 'AVM',
    department_store: 'Mağaza',
    supermarket: 'Market',
    park: 'Park',
    garden: 'Park',
    playground: 'Çocuk parkı',
    beach: 'Plaj',
    beach_resort: 'Plaj tesisi',
    fitness_centre: 'Spor salonu',
    sports_centre: 'Spor tesisi',
    stadium: 'Stadyum',
    pitch: 'Saha',
    swimming_pool: 'Havuz',
    university: 'Üniversite',
    college: 'Yüksekokul',
    hospital: 'Hastane',
    clinic: 'Klinik',
    doctors: 'Doktor',
    pharmacy: 'Eczane',
    museum: 'Müze',
    gallery: 'Galeri',
    artwork: 'Sanat eseri',
    attraction: 'Gezilecek yer',
    viewpoint: 'Seyir noktası',
    picnic_site: 'Piknik alanı',
    theme_park: 'Tema park',
    castle: 'Kale',
    monument: 'Anıt',
    ruins: 'Ören yeri',
  };
  return LABELS[value] || (tags.historic ? 'Tarihî yer' : tags.shop ? 'Mağaza' : null);
}

function overpassElement({ element, lat, lng }) {
  const tags = element.tags || {};
  const name = typeof tags.name === 'string' ? tags.name.trim() : '';
  if (!name) {
    return null;
  }
  const point =
    typeof element.lat === 'number' && typeof element.lon === 'number'
      ? { lat: element.lat, lng: element.lon }
      : element.center && typeof element.center.lat === 'number'
        ? { lat: element.center.lat, lng: element.center.lon }
        : null;
  if (!point) {
    return null;
  }
  const externalId = `${element.type}/${element.id}`;
  return {
    id: `osm:${externalId}`,
    source: 'osm',
    sources: ['osm'],
    name,
    address: osmTagAddress(tags),
    lat: point.lat,
    lng: point.lng,
    category: osmElementCategory(tags),
    types: [tags.amenity || tags.shop || tags.tourism || tags.leisure || tags.healthcare || tags.historic]
      .filter(Boolean),
    phone: tags.phone || tags['contact:phone'] || null,
    website: tags.website || tags['contact:website'] || null,
    rating: null,
    ratingCount: null,
    closed: false,
    externalId,
    distance_m: distanceMeters(lat, lng, point.lat, point.lng),
  };
}

async function searchOverpassNearby({ lat, lng, radiusM, groupKeys, limit, signal }) {
  const body = overpassQuery({ lat, lng, radiusM, groupKeys, limit });
  // Overpass aşamasına toplam bütçe: yansılar yavaşsa Nominatim'e hızlı düş.
  const stageDeadline = Date.now() + 11000;
  let response = null;
  let lastStatus = 0;
  for (const url of OVERPASS_URLS) {
    const remaining = stageDeadline - Date.now();
    if (remaining <= 800) {
      break;
    }
    const attempt = new AbortController();
    const timeout = setTimeout(() => attempt.abort(), Math.min(9000, remaining));
    const onAbort = () => attempt.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded; charset=utf-8',
          'user-agent': 'trabzone-place-nearby/1.0 (+https://trabzoneapp.com)',
        },
        body: `data=${encodeURIComponent(body)}`,
        signal: attempt.signal,
      });
      lastStatus = response.status;
      if (response.ok) {
        break;
      }
    } catch (error) {
      if (signal?.aborted) {
        throw error;
      }
      lastStatus = 0;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onAbort);
    }
  }
  if (!response || !response.ok) {
    return { items: [], error: `osm_http_${lastStatus || 'network'}` };
  }
  const payload = await response.json();
  const elements = Array.isArray(payload.elements) ? payload.elements : [];
  const items = [];
  for (const element of elements) {
    const item = overpassElement({ element, lat, lng });
    if (item) {
      items.push(item);
    }
  }
  return { items, error: null };
}

// ---------------------------------------------------------------------------
// Nominatim yedeği — Overpass yansıları kapalıyken kategori-anahtarlı
// viewbox araması. place-search.js'teki OSM sağlayıcısıyla aynı altyapı.
// ---------------------------------------------------------------------------

let nominatimQueue = Promise.resolve();
let nominatimLastCallAt = 0;

/** Nominatim isteklerini saniyede bir ile sınırlar (kullanım politikası). */
function scheduleNominatim(task) {
  const run = nominatimQueue.then(async () => {
    const wait = NOMINATIM_MIN_INTERVAL_MS - (Date.now() - nominatimLastCallAt);
    if (wait > 0) {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    nominatimLastCallAt = Date.now();
    return task();
  });
  nominatimQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** Grup anahtarını Nominatim'de sonuç veren İngilizce OSM tipine çevirir. */
const NOMINATIM_KEYWORDS = {
  kafe: 'cafe',
  restoran: 'restaurant',
  otel: 'hotel',
  bar: 'bar',
  avm: 'shopping mall',
  magaza: 'supermarket',
  park: 'park',
  spor: 'fitness',
  universite: 'university',
  hastane: 'hospital',
  muze: 'museum',
  turistik: 'attraction',
};

/** Yarıçapı derece bbox'una çevirir (Nominatim viewbox: sol,üst,sağ,alt). */
function viewboxFor(lat, lng, radiusM) {
  const dLat = radiusM / 111320;
  const dLng = radiusM / (111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  return [lng - dLng, lat + dLat, lng + dLng, lat - dLat].map((v) => v.toFixed(5)).join(',');
}

function nominatimItem(result, lat, lng) {
  const tags = result.extratags && typeof result.extratags === 'object' ? result.extratags : {};
  const displayName = typeof result.display_name === 'string' ? result.display_name : '';
  const name =
    (typeof result.name === 'string' && result.name.trim()) ||
    (typeof tags.name === 'string' && tags.name.trim()) ||
    (displayName ? displayName.split(',')[0].trim() : '');
  const pointLat = Number(result.lat);
  const pointLng = Number(result.lon);
  if (!name || !Number.isFinite(pointLat) || !Number.isFinite(pointLng)) {
    return null;
  }
  const externalId =
    result.osm_type && result.osm_id ? `${result.osm_type}/${result.osm_id}` : null;
  return {
    id: externalId ? `osm:${externalId}` : `osm:${pointLat},${pointLng},${nameKey(name)}`,
    source: 'osm',
    sources: ['osm'],
    name,
    address: displayName.slice(0, 400),
    lat: pointLat,
    lng: pointLng,
    category: osmElementCategory({
      amenity: result.category === 'amenity' ? result.type : undefined,
      shop: result.category === 'shop' ? result.type : undefined,
      tourism: result.category === 'tourism' ? result.type : undefined,
      leisure: result.category === 'leisure' ? result.type : undefined,
    }),
    types: [result.category, result.type].filter(
      (value) => typeof value === 'string' && value.length > 0,
    ),
    phone: tags.phone || tags['contact:phone'] || null,
    website: tags.website || tags['contact:website'] || null,
    rating: null,
    ratingCount: null,
    closed: false,
    externalId,
    distance_m: distanceMeters(lat, lng, pointLat, pointLng),
  };
}

async function searchNominatimNearby({ lat, lng, radiusM, groupKeys, limit }) {
  // Sorgu başına tek anahtar kelime; 'tümü' durumunda sosyal check-in için
  // en anlamlı gruplarla sınırlı tutulur (1 istek/sn kotası).
  const keys =
    groupKeys.length <= 4 ? groupKeys : ['kafe', 'restoran', 'bar', 'avm', 'park', 'turistik'];
  const viewbox = viewboxFor(lat, lng, radiusM);
  const items = [];
  // Erken çıkış: yeterli sonuç toplandıysa kalan kategori istekleri
  // yapılmaz (her istek ~1sn kota bekler — liste geç açılmasın).
  const enough = Math.max(6, Math.min(limit, 14));
  // Süre bütçesi: kategori zinciri tek seferde ~7sn'yi aşmasın; az
  // sonuçla da olsa hızlı dönmek geç dönmekten iyi.
  const deadline = Date.now() + 7000;
  for (const key of keys.slice(0, 6)) {
    if (Date.now() > deadline) {
      break;
    }
    const keyword = NOMINATIM_KEYWORDS[key];
    if (!keyword) {
      continue;
    }
    try {
      const result = await scheduleNominatim(async () => {
        const params = new URLSearchParams({
          q: keyword,
          format: 'jsonv2',
          addressdetails: '0',
          extratags: '1',
          namedetails: '0',
          viewbox,
          bounded: '1',
          limit: '12',
          'accept-language': 'tr',
        });
        const url = `${NOMINATIM_URL}?${params.toString()}`;
        if (process.env.PLACE_NEARBY_DEBUG === '1') {
          console.error('[place-nearby] fetch %s', url);
        }
        const response = await fetch(url, {
          headers: { 'user-agent': 'trabzone-place-nearby/1.0 (+https://trabzoneapp.com)' },
        });
        if (!response.ok) {
          return { error: `osm_http_${response.status}` };
        }
        return { body: await response.json() };
      });
      if (result.error || !Array.isArray(result.body)) {
        if (process.env.PLACE_NEARBY_DEBUG === '1') {
          console.error('[place-nearby] nominatim %s -> %s', keyword, result.error || 'not_array');
        }
        continue;
      }
      if (process.env.PLACE_NEARBY_DEBUG === '1') {
        console.error('[place-nearby] nominatim %s -> %d raw', keyword, result.body.length);
      }
      for (const raw of result.body) {
        const item = nominatimItem(raw, lat, lng);
        if (item && item.distance_m <= radiusM * 1.5) {
          items.push(item);
        }
      }
    } catch {
      // Tek grup hatası listeyi bozmaz.
    }
    if (items.length >= enough) {
      break;
    }
  }
  return { items, error: null };
}

// ---------------------------------------------------------------------------
// Google Places Nearby (anahtar tanımlıysa)
// ---------------------------------------------------------------------------

async function searchGoogleNearby({ lat, lng, radiusM, groupKeys, limit, signal }) {
  const key = googleKey();
  if (!key) {
    return { items: [], error: 'not_configured' };
  }
  const includedTypes = [
    ...new Set(groupKeys.flatMap((keyItem) => CATEGORY_GROUPS[keyItem].google)),
  ].slice(0, 50);
  const response = await fetch(GOOGLE_NEARBY_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-goog-api-key': key,
      'x-goog-fieldmask':
        'places.id,places.displayName,places.location,places.primaryTypeDisplayName,' +
        'places.formattedAddress,places.rating,places.userRatingCount,' +
        'places.nationalPhoneNumber,places.websiteUri',
    },
    body: JSON.stringify({
      includedTypes,
      maxResultCount: Math.min(limit, 20),
      rankPreference: 'DISTANCE',
      locationRestriction: {
        circle: { center: { latitude: lat, longitude: lng }, radius: Math.min(radiusM, 50000) },
      },
      languageCode: 'tr',
    }),
    signal,
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    return { items: [], error: `google_http_${response.status}`, detail: detail.slice(0, 300) };
  }
  const payload = await response.json();
  const places = Array.isArray(payload.places) ? payload.places : [];
  const items = [];
  for (const place of places) {
    const point = place.location;
    const name = place.displayName && place.displayName.text;
    if (!point || !name) {
      continue;
    }
    items.push({
      id: `google:${place.id || `${point.latitude},${point.longitude}`}`,
      source: 'google',
      sources: ['google'],
      name,
      address: place.formattedAddress || null,
      lat: point.latitude,
      lng: point.longitude,
      category: (place.primaryTypeDisplayName && place.primaryTypeDisplayName.text) || null,
      types: [],
      phone: place.nationalPhoneNumber || null,
      website: place.websiteUri || null,
      rating: typeof place.rating === 'number' ? place.rating : null,
      ratingCount: typeof place.userRatingCount === 'number' ? place.userRatingCount : null,
      closed: false,
      externalId: place.id || null,
      distance_m: distanceMeters(lat, lng, point.latitude, point.longitude),
    });
  }
  return { items, error: null };
}

// ---------------------------------------------------------------------------
// Birleştirme + genel akış
// ---------------------------------------------------------------------------

// Sağlık/eczane sağlayıcıları: check-in listesinde başı çekmesin diye
// sona itilir. OSM tipi veya yerelleşmiş kategori etiketiyle yakalanır.
const LOW_TIER_TYPES = new Set([
  'pharmacy', 'hospital', 'clinic', 'doctors', 'dentist', 'veterinary', 'healthcare',
]);
const LOW_TIER_RE = /eczane|pharmacy|hastane|hospital|klinik|clinic|doktor|doctor|saglik|medikal|medical/i;

function isLowTier(item) {
  const types = Array.isArray(item.types) ? item.types : [];
  if (types.some((type) => LOW_TIER_TYPES.has(String(type).toLowerCase()))) {
    return true;
  }
  return LOW_TIER_RE.test(nameKey(item.category || ''));
}

/**
 * Tek kategorinin (ör. eczane) listeyi doldurmasını önler:
 *   - kategoriler round-robin sırayla dizilir (en yakın temsilciler önce),
 *   - sağlık sağlayıcıları listenin sonuna taşınır,
 *   - karışık istekte (kategori filtresi yok) sağlık kotası uygulanır.
 * Kullanıcı yalnız 'Sağlık' kategorisini seçtiyse tüm öğeler low-tier'dır;
 * kota devre dışı kalır ve sıralama fiilen mesafeye döner.
 */
function diversifyNearby(items, { mixed, limit }) {
  const normal = [];
  const low = [];
  for (const item of items) {
    (isLowTier(item) ? low : normal).push(item);
  }
  const buckets = new Map();
  for (const item of normal) {
    const key = nameKey(item.category || '') || 'diger';
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.push(item);
    } else {
      buckets.set(key, [item]);
    }
  }
  const ordered = [];
  for (let idx = 0; ; idx += 1) {
    let added = false;
    for (const bucket of buckets.values()) {
      if (bucket[idx]) {
        ordered.push(bucket[idx]);
        added = true;
      }
    }
    if (!added) {
      break;
    }
  }
  const lowCap = mixed && normal.length > 0 ? Math.max(2, Math.floor(limit * 0.15)) : low.length;
  return [...ordered, ...low.slice(0, lowCap)];
}

function mergeNearby(lists, opts) {
  const out = [];
  for (const item of lists.flat()) {
    const key = nameKey(item.name);
    const dup = out.find(
      (entry) =>
        entry._key === key &&
        distanceMeters(entry.lat, entry.lng, item.lat, item.lng) < 80,
    );
    if (dup) {
      dup.sources = [...new Set([...dup.sources, ...item.sources])];
      // Zengin alanlar hangi sağlayıcıdan geliyorsa orada kalır; yalnızca
      // boş alanlar diğer kaynaktan doldurulur.
      for (const field of ['phone', 'website', 'rating', 'ratingCount', 'address', 'category']) {
        if (dup[field] == null && item[field] != null) {
          dup[field] = item[field];
        }
      }
      continue;
    }
    out.push({ ...item, _key: key });
  }
  out.sort((a, b) => (a.distance_m ?? 0) - (b.distance_m ?? 0));
  return diversifyNearby(
    out.map(({ _key, ...item }) => item),
    { mixed: !opts || opts.mixed, limit: (opts && opts.limit) || 25 },
  );
}

function cacheRead(key) {
  const hit = cache.get(key);
  if (!hit) {
    return null;
  }
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

function cacheWrite(key, value) {
  if (cache.size > 400) {
    const first = cache.keys().next().value;
    cache.delete(first);
  }
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

/**
 * @returns {Promise<{configured: boolean, providers: string[], items: any[], errors: string[]}>}
 */
async function nearbyPlaces({ lat, lng, radiusM, categories, limit }) {
  const center = {
    lat: clampCoord(lat, -90, 90),
    lng: clampCoord(lng, -180, 180),
  };
  const radius = clamp(radiusM, 100, 10000);
  const maxItems = clamp(limit, 1, 40);
  const groupKeys = groupsFor(categories);
  const cacheKey = [
    center.lat.toFixed(4),
    center.lng.toFixed(4),
    radius,
    groupKeys.slice().sort().join(','),
    maxItems,
  ].join(':');
  const cached = cacheRead(cacheKey);
  if (cached) {
    return cached;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const errors = [];
  const providers = [];
  try {
    // Overpass + Nominatim paralel: yansılar kararsız olduğu için ikisi
    // aynı anda koşar; sonuçlar mergeNearby ile tekilleştirilir. Overpass
    // hızlı dönerse Nominatim kuyruğu gereksiz bekleme yaratmaz.
    const [osm, nominatim, google] = await Promise.all([
      searchOverpassNearby({
        lat: center.lat,
        lng: center.lng,
        radiusM: radius,
        groupKeys,
        limit: maxItems,
        signal: controller.signal,
      }).catch((error) => ({
        items: [],
        error: error && error.name === 'AbortError' ? 'osm_timeout' : 'osm_failed',
      })),
      searchNominatimNearby({
        lat: center.lat,
        lng: center.lng,
        radiusM: radius,
        groupKeys,
        limit: maxItems,
      }).catch((error) => ({
        items: [],
        error: error && error.name === 'AbortError' ? 'osm_timeout' : 'osm_failed',
      })),
      searchGoogleNearby({
        lat: center.lat,
        lng: center.lng,
        radiusM: radius,
        groupKeys,
        limit: maxItems,
        signal: controller.signal,
      }).catch((error) => ({
        items: [],
        error: error && error.name === 'AbortError' ? 'google_timeout' : 'google_failed',
      })),
    ]);
    for (const result of [osm, nominatim, google]) {
      if (result.error && result.error !== 'not_configured') {
        errors.push(result.error);
        if (result.detail) {
          console.error('[place-nearby]', result.error, result.detail);
        }
      }
    }
    if (osm.items.length > 0 || nominatim.items.length > 0) {
      providers.push('osm');
    }
    if (google.items.length > 0) {
      providers.push('google');
    }
    const mixed = !Array.isArray(categories)
      || categories.filter((key) => CATEGORY_GROUPS[key]).length === 0;
    const items = mergeNearby([google.items, osm.items, nominatim.items], {
      mixed,
      limit: maxItems,
    }).slice(0, maxItems);
    const value = { configured: true, providers, items, errors };
    if (items.length > 0) {
      cacheWrite(cacheKey, value);
    }
    return value;
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = { nearbyPlaces, searchNominatimNearby, CATEGORY_GROUPS };
