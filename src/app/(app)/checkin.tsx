import Ionicons from '@expo/vector-icons/Ionicons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { LinearGradient } from 'expo-linear-gradient';
import * as Location from 'expo-location';
import { useLocalSearchParams } from 'expo-router';
import { useRouter } from '@/utils/router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  AppImage,
  AppText,
  Avatar,
  Button,
  IconButton,
  Screen,
  ScreenHeader,
  SkeletonBlock,
  TextField,
} from '@/components/ui';
import { AppImage as UIImage } from '@/components/ui/AppImage';
import {
  ACTIVITY_DURATIONS,
  ACTIVITY_MAX_ITEMS,
  CHECKIN_RADIUS_OPTIONS,
  CHECKIN_VENUE_CATEGORIES,
} from '@/features/activity/constants';
import { useActivities, useCreateActivity } from '@/features/activity/hooks/use-activities';
import { formatDistance, useNearbyVenues } from '@/features/activity/hooks/use-nearby-venues';
import { searchPlaces } from '@/features/activity/services/activity-service';
import type { ActivityDuration, ActivityEntry, ActivityItem, NearbyVenue } from '@/features/activity/types';
import { useExternalPlaceSearch } from '@/features/explore/hooks/use-external-place-search';
import { useVenueDiscovery } from '@/features/places/hooks/use-venue';
import { venueGradient } from '@/features/places/venue-gradient';
import type { DiscoverVenue } from '@/features/places/types';
import { PlaceSuggestModal } from '@/features/explore/components/PlaceSuggestModal';
import { importExternalPlace } from '@/features/explore/services/explore-service';
import { MapCanvas } from '@/features/map/components/MapCanvas';
import { useBlockTabSwipe } from '@/features/navigation/tab-swipe';
import type { MapFocus } from '@/features/map/components/map-canvas-types';
import { mapStaticPreview } from '@/features/map/static-map';
import {
  reverseGeocodeDetailed,
  searchPlaces as searchMapPlaces,
} from '@/features/map/services/map-service';
import type { MapPoint, MapSearchResult } from '@/features/map/types';
import { pickMedia, type PickedAsset } from '@/features/media/media-picker';
import { publicMediaUrl } from '@/features/media/media-service';
import {
  uploadMedia,
  uploadVideoWithPoster,
  type UploadedMedia,
} from '@/features/media/media-service';
import { VideoThumbnail } from '@/features/media/components/VideoThumbnail';
import { generateVideoPoster, prepareVideoForUpload } from '@/features/media/video-service';
import { useMyProfile } from '@/features/profile/hooks/use-my-profile';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useTheme } from '@/theme/ThemeProvider';
import { toMessage } from '@/utils/error-message';
import { haptics } from '@/utils/haptics';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';

type LocationState = 'loading' | 'granted' | 'denied';
type PickedVenue = { id: string; name: string } | null;

/** Yakınımda sekmesindeki kategori çipleri. `diger` filtreyi temizler. */
const DISCOVER_CATEGORIES: { key: string; label: string; icon: string; color: string }[] = [
  { key: 'kafe', label: 'Kafe', icon: 'cafe-outline', color: '#A05C2C' },
  { key: 'restoran', label: 'Restoran', icon: 'restaurant-outline', color: '#E8590C' },
  { key: 'otel', label: 'Otel', icon: 'bed-outline', color: '#1C7ED6' },
  { key: 'bar', label: 'Bar / Eğlence', icon: 'wine-outline', color: '#D6336C' },
  { key: 'magaza', label: 'Mağaza', icon: 'bag-handle-outline', color: '#7048E8' },
  { key: 'muze', label: 'Tarihi Yerler', icon: 'library-outline', color: '#0B7285' },
  { key: 'park', label: 'Park', icon: 'leaf-outline', color: '#2F9E44' },
  { key: 'diger', label: 'Tümü', icon: 'grid-outline', color: '#64748B' },
];

/** Adres/bölge arama sonucu türü → satır ikonu. */
const GEO_ICONS: Record<MapSearchResult['kind'], string> = {
  city: 'business-outline',
  district: 'map-outline',
  neighborhood: 'home-outline',
  address: 'location-outline',
  place: 'flag-outline',
};

/** Kategori → renkli emoji: harita işaretlerinde modern/"3D" simge görünümü. */
const VENUE_CATEGORY_EMOJI: Record<string, string> = {
  kafe: '☕',
  restoran: '🍽️',
  otel: '🏨',
  bar: '🍸',
  avm: '🏬',
  magaza: '🛍️',
  park: '🌳',
  spor: '🏋️',
  universite: '🎓',
  hastane: '🏥',
  muze: '🏛️',
  turistik: '📸',
};

/** Sağlık/eczane gibi sosyal olmayan kategoriler — öneri ve listelerin en
    sonuna atılır; kafe, restoran, alışveriş merkezi öne çıkar. */
const VENUE_LOW_RE =
  /eczane|pharmacy|saglik|sağlık|hastane|medkit|hospital|clinic|doktor|nobetci|nöbetçi/i;

const venueLowPriority = (v: NearbyVenue) =>
  VENUE_LOW_RE.test(`${v.icon ?? ''} ${v.categoryLabel ?? ''}`);

/** Eczane pinleri bu haritada GÖSTERİLMEZ — nöbetçi eczane özelliğinin
    kendi haritası var (/eczaneler/harita). Dış sağlayıcı sonuçları da
    aynı kurala tabi. */
const VENUE_PHARMACY_RE = /eczane|pharmacy|nobetci|nöbetçi/i;

const isPharmacyVenue = (v: NearbyVenue) =>
  VENUE_PHARMACY_RE.test(`${v.icon ?? ''} ${v.categoryLabel ?? ''}`);

/** Harita üstündeki "burada olanlar" avatar rayının görünürlük tercihi
    (cihazda saklanır — kullanıcı gizlerse tüm harita görünümlerinde
    kapalı kalır). */
const MAP_PEOPLE_KEY = 'trabzone.checkin.mapPeople.v1';

/**
 * "Ben Buradayım" — mekân keşfi + aktivite composer tek akışta.
 *
 * Adım 1 (Neredesin?): konum açıksa yarıçap + kategori filtreleriyle
 * çevredeki işletmeler listelenir; Trabzone kayıtları önce, harita
 * sağlayıcısı sonuçları sonra. Mekân isteğe bağlı — atlanabilir.
 *
 * Adım 2 (Ne yapıyorsun?): seçili mekân çipi + serbest metin aktivite,
 * not, medya, süre, görünürlük ve "profilde gizle" seçeneği. Yayın
 * tek aktivite sistemi üzerinden akar (activity_create + place_id =
 * check-in).
 */
export default function CheckinScreen() {
  return (
    <FeatureGate feature="module.checkin" title="Ben Buradayım">
      <CheckinScreenInner />
    </FeatureGate>
  );
}

function CheckinScreenInner() {
  const { theme } = useTheme();
  const router = useRouter();
  const { data: profile } = useMyProfile();
  const createActivity = useCreateActivity();
  const params = useLocalSearchParams<{ place?: string; name?: string }>();

  const prefilledVenue: PickedVenue =
    typeof params.place === 'string' && params.place.length > 0
      ? {
          id: params.place,
          name:
            typeof params.name === 'string' && params.name.length > 0
              ? decodeURIComponent(params.name)
              : 'Mekân',
        }
      : null;

  // Varsayılan açılış composer: mekân seçimi isteğe bağlı ikinci adım.
  const [step, setStep] = useState<'venue' | 'compose'>('compose');
  const [venue, setVenue] = useState<PickedVenue>(prefilledVenue);
  // Ben Buradayim 2.0: ana ekran mekan kesfi; paylasim 'compose' gorunumu.
  const [view, setView] = useState<'discover' | 'compose'>(prefilledVenue ? 'compose' : 'discover');
  const [discoverTab, setDiscoverTab] = useState<'near' | 'map'>('near');

  // --- Adım 1: mekân keşfi -------------------------------------------------
  const [locationState, setLocationState] = useState<LocationState>('loading');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [radius, setRadius] = useState(3000);
  const [cats, setCats] = useState<string[]>([]);
  const [mapMode, setMapMode] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [showAllVenues, setShowAllVenues] = useState(false);
  const [mapPicked, setMapPicked] = useState<NearbyVenue | null>(null);
  const [query, setQuery] = useState('');
  const [internalResults, setInternalResults] = useState<NearbyVenue[]>([]);
  const [importing, setImporting] = useState<string | null>(null);
  const [searchPoint, setSearchPoint] = useState<{ lat: number; lng: number } | null>(null);
  const [cameraMoved, setCameraMoved] = useState<{ lat: number; lng: number } | null>(null);
  const [suggestOpen, setSuggestOpen] = useState(false);
  /** Görünen merkezin ilçe/mahalle etiketi (reverse geocode). */
  const [area, setArea] = useState<{
    neighborhood: string | null;
    district: string | null;
    city: string | null;
  } | null>(null);
  const [geoResults, setGeoResults] = useState<MapSearchResult[]>([]);
  const areaPoint = useRef<{ lat: number; lng: number } | null>(null);
  const [pulse] = useState(() => new Animated.Value(0));
  const [mapFocus, setMapFocus] = useState<MapFocus | null>(null);
  const [mapFiltersOpen, setMapFiltersOpen] = useState(false);
  const [mapActiveOnly, setMapActiveOnly] = useState(false);
  const [mapSheetOpen, setMapSheetOpen] = useState(true);
  const insets = useSafeAreaInsets();

  // "Burada olanlar" avatar rayı: görünürlük tercihi cihazda saklanır;
  // null = AsyncStorage henüz okunmadı (flash'ı önler).
  const [peopleRailHidden, setPeopleRailHidden] = useState<boolean | null>(null);
  useEffect(() => {
    void AsyncStorage.getItem(MAP_PEOPLE_KEY)
      .then((raw) => setPeopleRailHidden(raw === '1'))
      .catch(() => setPeopleRailHidden(false));
  }, []);
  const togglePeopleRail = useCallback(() => {
    haptics.tap();
    setPeopleRailHidden((hidden) => {
      const next = !(hidden ?? false);
      void AsyncStorage.setItem(MAP_PEOPLE_KEY, next ? '1' : '0').catch(
        () => undefined,
      );
      return next;
    });
  }, []);

  const debouncedQuery = useDebouncedValue(query.trim(), 220);
  const needle = query.trim().toLocaleLowerCase('tr');
  const searching = needle.length >= 2;

  // Hero'daki konum halkası — "canlı" hissi için sürekli nabız verir.
  useEffect(() => {
    const anim = Animated.loop(
      Animated.timing(pulse, {
        toValue: 1,
        duration: 1500,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    );
    anim.start();
    return () => anim.stop();
  }, [pulse]);

  const requestLocation = useCallback(async () => {
    setLocationState('loading');
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        setLocationState('denied');
        return;
      }
      // Bilinen son konum anında listeyi başlatır; GPS kilitlenince
      // hassas konum gelir ve yalnızca anlamlı kaydıysa yeniden aranır.
      const last = await Location.getLastKnownPositionAsync({ maxAge: 120_000 });
      if (last) {
        setCoords({ lat: last.coords.latitude, lng: last.coords.longitude });
        setLocationState('granted');
      }
      const current = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      setCoords((prev) => {
        const next = { lat: current.coords.latitude, lng: current.coords.longitude };
        if (
          prev &&
          Math.abs(prev.lat - next.lat) < 0.001 &&
          Math.abs(prev.lng - next.lng) < 0.001
        ) {
          return prev;
        }
        return next;
      });
      setLocationState('granted');
    } catch {
      // Anlık konum zaman aşımına uğrayabilir; izin varsa "izinsiz" gösterme.
      // Önce son bilinen konuma düş, o da yoksa mevcut durumu koru.
      try {
        const permission = await Location.getForegroundPermissionsAsync();
        if (!permission.granted) {
          setLocationState('denied');
          return;
        }
        const last = await Location.getLastKnownPositionAsync({ maxAge: 300_000 });
        if (last) {
          setCoords({ lat: last.coords.latitude, lng: last.coords.longitude });
          setLocationState('granted');
          return;
        }
      } catch {
        // izin sorgusu da başarısız — aşağıda genel karara düş
      }
      setLocationState((prev) => (prev === 'granted' ? prev : 'denied'));
    }
  }, []);

  /** "Konumuma git" — taze konum alıp harita kamerasını kullanıcıya taşır. */
  const locateMe = useCallback(async () => {
    haptics.tap();
    try {
      const permission = await Location.getForegroundPermissionsAsync();
      if (!permission.granted) {
        await requestLocation();
        return;
      }
      const current = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const point = { lat: current.coords.latitude, lng: current.coords.longitude };
      setCoords(point);
      setLocationState('granted');
      setSearchPoint(null);
      setCameraMoved(null);
      setMapFocus({
        camera: { lat: point.lat, lng: point.lng, zoom: 16 },
        nonce: Date.now(),
      });
    } catch {
      // Anlık konum alınamadı — bilinen son konuma düş.
      try {
        const last = await Location.getLastKnownPositionAsync({ maxAge: 300_000 });
        if (last) {
          const point = { lat: last.coords.latitude, lng: last.coords.longitude };
          setCoords(point);
          setLocationState('granted');
          setSearchPoint(null);
          setCameraMoved(null);
          setMapFocus({
            camera: { lat: point.lat, lng: point.lng, zoom: 16 },
            nonce: Date.now(),
          });
          return;
        }
      } catch {
        // yoksay
      }
      await requestLocation();
    }
  }, [requestLocation]);

  const pickerActive = step === 'venue' || view === 'discover';

  useEffect(() => {
    if (!pickerActive) {
      return;
    }
    const timer = setTimeout(() => void requestLocation(), 0);
    return () => clearTimeout(timer);
  }, [pickerActive, requestLocation]);

  const effectiveCenter = searchPoint ?? coords;
  // Keşif sekmesinde harita görünümü sekme durumundan türetilir; composer
  // akışında (adım 1) kendi `mapMode` geçişi kullanılır.
  const mapActive = view === 'discover' ? discoverTab === 'map' : mapMode;
  // İnteraktif harita açıkken sekme swipe'ı kapanır: haritayı kaydırmak
  // isteyen kullanıcı yanlışlıkla başka sekmeye gönderilmez.
  useBlockTabSwipe(mapActive);

  const nearby = useNearbyVenues({
    lat: effectiveCenter?.lat ?? null,
    lng: effectiveCenter?.lng ?? null,
    radiusM: radius,
    categories: cats,
    // Konum izni yoksa bile adres aramasıyla işaretlenen nokta taranır.
    enabled: (locationState === 'granted' || searchPoint !== null) && !searching && pickerActive,
  });

  const discCoords = coords;
  const discActive = useVenueDiscovery({
    lat: discCoords?.lat ?? null,
    lng: discCoords?.lng ?? null,
    mode: 'active',
    radiusM: 20000,
    enabled: view === 'discover',
  });
  const discFriends = useVenueDiscovery({
    lat: discCoords?.lat ?? null,
    lng: discCoords?.lng ?? null,
    mode: 'friends',
    radiusM: 40000,
    enabled: view === 'discover',
  });
  const discNew = useVenueDiscovery({
    lat: discCoords?.lat ?? null,
    lng: discCoords?.lng ?? null,
    mode: 'new',
    radiusM: 40000,
    enabled: view === 'discover',
  });
  const nearActivities = useActivities('nearby', coords);

  const externalSearch = useExternalPlaceSearch({
    query: debouncedQuery,
    around: effectiveCenter ?? coords,
    enabled: searching && pickerActive,
  });

  // İlçe/mahalle etiketi: görünen merkez (konum ya da işaretlenen nokta)
  // ~300 m'den fazla kayınca yeniden çözülür.
  useEffect(() => {
    if (!effectiveCenter || (locationState !== 'granted' && !searchPoint)) {
      return;
    }
    const prev = areaPoint.current;
    if (
      prev &&
      Math.abs(prev.lat - effectiveCenter.lat) < 0.0025 &&
      Math.abs(prev.lng - effectiveCenter.lng) < 0.003
    ) {
      return;
    }
    areaPoint.current = { ...effectiveCenter };
    let cancelled = false;
    void reverseGeocodeDetailed(effectiveCenter).then((result) => {
      if (!cancelled && result.ok) {
        setArea({
          neighborhood: result.data.neighborhood,
          district: result.data.district,
          city: result.data.city,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [effectiveCenter, locationState, searchPoint]);

  // "Tam konum" araması: işletme sonuçlarının yanında adres/bölge
  // eşleşmeleri de çıkar; seçilen satır arama merkezini o noktaya taşır.
  useEffect(() => {
    let cancelled = false;
    if (!searching) {
      queueMicrotask(() => {
        if (!cancelled) {
          setGeoResults([]);
        }
      });
    } else if (debouncedQuery.length >= 2) {
      void searchMapPlaces(debouncedQuery, {
        proximity: effectiveCenter ?? coords,
        limit: 6,
      }).then((result) => {
        if (!cancelled) {
          setGeoResults(result.ok ? result.data : []);
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [debouncedQuery, searching, effectiveCenter, coords]);

  useEffect(() => {
    if (!searching || debouncedQuery.length < 2) {
      return;
    }
    let cancelled = false;
    void searchPlaces(debouncedQuery).then((result) => {
      if (cancelled || !result.ok) {
        return;
      }
      setInternalResults(
        result.data.map((place) => ({
          key: `tz:${place.id}`,
          name: place.name,
          categoryLabel: null,
          icon: null,
          lat: coords?.lat ?? 0,
          lng: coords?.lng ?? 0,
          distanceM: -1,
          district: place.district,
          isVerified: place.is_verified,
          rating: null,
          reviewCount: 0,
          coverPath: null,
          checkinsTotal: 0,
          activeNow: 0,
          source: 'trabzone' as const,
          placeId: place.id,
          needsImport: false,
          external: null,
        })),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [debouncedQuery, searching, coords]);

  /** Harf harf anlık öneri: ağdaki arama debounce beklerken eldeki yakın
      mekânlar ve son iç arama sonuçları ada göre süzülür. */
  const instantVenues = useMemo(() => {
    if (!searching) {
      return [];
    }
    const seen = new Set<string>();
    const matched = [...nearby.venues, ...internalResults].filter((v) => {
      const name = v.name.toLocaleLowerCase('tr');
      if (!name.includes(needle) || seen.has(v.key)) {
        return false;
      }
      seen.add(v.key);
      return true;
    });
    return matched.sort(
      (a, b) =>
        Number(venueLowPriority(a)) - Number(venueLowPriority(b)) ||
        (a.distanceM >= 0 ? a.distanceM : Number.MAX_SAFE_INTEGER) -
          (b.distanceM >= 0 ? b.distanceM : Number.MAX_SAFE_INTEGER),
    );
  }, [searching, needle, nearby.venues, internalResults]);

  const venues = useMemo<NearbyVenue[]>(() => {
    if (!searching) {
      return nearby.venues;
    }
    const external = (externalSearch.items ?? []).map((item) => ({
      key: `ext:${item.id}`,
      name: item.name,
      categoryLabel: item.category,
      icon: null,
      lat: item.lat,
      lng: item.lng,
      distanceM: -1,
      district: null,
      isVerified: false,
      rating: item.rating,
      reviewCount: item.ratingCount ?? 0,
      coverPath: null,
      checkinsTotal: 0,
      activeNow: 0,
      source: item.source,
      placeId: null,
      needsImport: true,
      external: item,
    }));
    const seen = new Set(instantVenues.map((v) => v.name.toLocaleLowerCase('tr')));
    const merged = [...instantVenues];
    for (const v of [...internalResults, ...external]) {
      const name = v.name.toLocaleLowerCase('tr');
      if (seen.has(name)) {
        continue;
      }
      seen.add(name);
      merged.push(v);
    }
    merged.sort((a, b) => Number(venueLowPriority(a)) - Number(venueLowPriority(b)));
    return merged;
  }, [searching, nearby.venues, instantVenues, internalResults, externalSearch.items]);

  /** Öneriler: en yakın mekânlar önce; tek kategorinin (ör. yalnızca
      eczane kayıtlarının) listeyi doldurmasını çeşitlilik üst sınırıyla
      engelle — aynı kategoriden en fazla 2 öneri gösterilir. */
  const suggestedVenues = useMemo(() => {
    const sorted = [...venues].sort(
      (a, b) =>
        Number(venueLowPriority(a)) - Number(venueLowPriority(b)) ||
        (a.distanceM >= 0 ? a.distanceM : Number.MAX_SAFE_INTEGER) -
          (b.distanceM >= 0 ? b.distanceM : Number.MAX_SAFE_INTEGER),
    );
    const picked: NearbyVenue[] = [];
    const counts = new Map<string, number>();
    for (const v of sorted) {
      const key = v.categoryLabel ?? 'diger';
      const count = counts.get(key) ?? 0;
      if (count >= 2 || picked.length >= 6) {
        continue;
      }
      counts.set(key, count + 1);
      picked.push(v);
    }
    // Havuz tek tipse (ör. bölgede gerçekten sadece eczane var) öneriler
    // boş kalmasın: kalan sıralı kayıtlarla doldurulur.
    for (const v of sorted) {
      if (picked.length >= 6) {
        break;
      }
      if (!picked.includes(v)) {
        picked.push(v);
      }
    }
    return picked;
  }, [venues]);

  /** Tam liste de tek kategoriyle dolmasın: kategoriler mesafe sırasıyla
      round-robin dolaşılır; listenin başı çeşitli kalır. */
  const diverseVenues = useMemo(() => {
    const sorted = [...venues].sort(
      (a, b) =>
        (a.distanceM >= 0 ? a.distanceM : Number.MAX_SAFE_INTEGER) -
        (b.distanceM >= 0 ? b.distanceM : Number.MAX_SAFE_INTEGER),
    );
    const buckets = new Map<string, NearbyVenue[]>();
    for (const v of sorted) {
      const key = v.categoryLabel ?? 'diger';
      const bucket = buckets.get(key);
      if (bucket) {
        bucket.push(v);
      } else {
        buckets.set(key, [v]);
      }
    }
    const out: NearbyVenue[] = [];
    const low: NearbyVenue[] = [];
    let moved = true;
    while (moved) {
      moved = false;
      for (const [key, bucket] of buckets) {
        if (VENUE_LOW_RE.test(key)) {
          continue;
        }
        const next = bucket.shift();
        if (next) {
          out.push(next);
          moved = true;
        }
      }
    }
    for (const [key, bucket] of buckets) {
      if (VENUE_LOW_RE.test(key)) {
        low.push(...bucket);
      }
    }
    return [...out, ...low];
  }, [venues]);

  // Hero satırı: geocode ilçesi → şehir → ilk Trabzone mekânının ilçesi.
  const displayDistrict =
    area?.district ?? area?.city ?? venues.find((v) => v.district)?.district ?? null;
  const liveTotal = venues.reduce((sum, v) => sum + v.activeNow, 0);

  const handleCameraChange = useCallback(
    (camera: { lat: number; lng: number }) => {
      const center = searchPoint ?? coords;
      if (!center) {
        return;
      }
      // ~150m'den fazla kaydırmada "bu alanda ara" göster
      const moved =
        Math.abs(camera.lat - center.lat) > 0.0014 || Math.abs(camera.lng - center.lng) > 0.0017;
      setCameraMoved(moved ? { lat: camera.lat, lng: camera.lng } : null);
    },
    [searchPoint, coords],
  );

  const searchThisArea = useCallback(() => {
    if (!cameraMoved) {
      return;
    }
    haptics.tap();
    setSearchPoint(cameraMoved);
    setCameraMoved(null);
  }, [cameraMoved]);

  /** Adres/bölge sonucuna dokunma: arama merkezi o noktaya taşınır. */
  const applyGeoResult = useCallback((item: MapSearchResult) => {
    haptics.tap();
    const point = { lat: item.lat, lng: item.lng };
    setSearchPoint(point);
    setCameraMoved(null);
    setQuery('');
    setArea({
      neighborhood: null,
      district: item.kind === 'district' ? item.shortLabel : null,
      city: item.kind === 'city' ? item.shortLabel : null,
    });
    areaPoint.current = point;
    setMapFocus({
      camera: { lat: point.lat, lng: point.lng, zoom: 15 },
      nonce: Date.now(),
    });
  }, []);

  const selectVenue = useCallback(
    async (picked: NearbyVenue) => {
      haptics.tap();
      Keyboard.dismiss();
      setMapPicked(null);
      setMapMode(false);
      if (!picked.needsImport && picked.placeId) {
        setVenue({ id: picked.placeId, name: picked.name });
        setStep('compose');
        setView('compose');
        return;
      }
      const external = picked.external;
      if (!external) {
        return;
      }
      setImporting(picked.key);
      try {
        const result = await importExternalPlace({
          name: external.name,
          lat: external.lat,
          lng: external.lng,
          address: external.address || null,
          phone: external.phone,
          website: external.website,
          provider: external.source,
          externalId: external.externalId ?? null,
          rating: external.rating,
          ratingCount: external.ratingCount,
        });
        if (result.ok && result.data?.place_id) {
          setVenue({ id: result.data.place_id, name: result.data.name ?? picked.name });
          setStep('compose');
          setView('compose');
        } else if (!result.ok) {
          Alert.alert('Mekân eklenemedi', result.error?.message ?? 'Tekrar dene.');
        }
      } finally {
        setImporting(null);
      }
    },
    [],
  );

  /**
   * Keşif haritasında pin dokunuşu: mekân detay sayfasını açar.
   * Check-in akışı liste kartlarındaki "Check-in" düğmesinden başlar;
   * harita salt gezinme içindir. Harita dışı sağlayıcı sonucu önce
   * Trabzone'a aktarılır, sonra detay açılır.
   */
  const openVenueFromMap = useCallback(
    async (picked: NearbyVenue) => {
      haptics.tap();
      if (!picked.needsImport && picked.placeId) {
        router.push(`/places/${picked.placeId}` as never);
        return;
      }
      const external = picked.external;
      if (!external) {
        void selectVenue(picked);
        return;
      }
      setImporting(picked.key);
      try {
        const result = await importExternalPlace({
          name: external.name,
          lat: external.lat,
          lng: external.lng,
          address: external.address || null,
          phone: external.phone,
          website: external.website,
          provider: external.source,
          externalId: external.externalId ?? null,
          rating: external.rating,
          ratingCount: external.ratingCount,
        });
        if (result.ok && result.data?.place_id) {
          router.push(`/places/${result.data.place_id}` as never);
        } else if (!result.ok) {
          Alert.alert('Mekân eklenemedi', result.error?.message ?? 'Tekrar dene.');
        }
      } finally {
        setImporting(null);
      }
    },
    [router, selectVenue],
  );

  const venueMarkerMeta = useCallback(
    (v: NearbyVenue): { icon: string | null; emoji: string | null } => {
      const label = (v.categoryLabel ?? '').toLocaleLowerCase('tr');
      const cat = v.icon
        ? CHECKIN_VENUE_CATEGORIES.find((c) => c.icon === v.icon)
        : CHECKIN_VENUE_CATEGORIES.find(
            (c) => label.includes(c.label.toLocaleLowerCase('tr')) || label.includes(c.key),
          );
      return {
        icon: v.icon ?? cat?.icon ?? null,
        emoji: cat ? (VENUE_CATEGORY_EMOJI[cat.key] ?? null) : null,
      };
    },
    [],
  );

  const mapMarkers = useMemo<MapPoint[]>(
    () =>
      venues
        // Eczaneler bu haritada yok; geçerli koordinatı olan tüm mekânlar
        // (arama sonuçları dahil) pinlenir.
        .filter(
          (item) =>
            !isPharmacyVenue(item) && Number.isFinite(item.lat) && Number.isFinite(item.lng),
        )
        .map((item) => {
          const meta = venueMarkerMeta(item);
          return {
            id: item.key,
            kind: 'place' as const,
            lat: item.lat,
            lng: item.lng,
            title: item.name,
            subtitle: item.categoryLabel,
            icon: meta.icon,
            emoji: meta.emoji,
            tone: item.activeNow > 0 ? ('success' as const) : ('primary' as const),
            label: item.activeNow > 0 ? `${item.activeNow} burada` : null,
            meta: { venue: item },
          };
        }),
    [venues, venueMarkerMeta],
  );

  // Aktif "Ben buradayım" paylaşımları: Snapchat tarzı avatar pinleri.
  // Aynı mekândaki kişiler tek yığın pinde toplanır — pinler üst üste
  // binmez; grup pini avatar kümesi + sayı rozeti gösterir.
  const checkinMarkers = useMemo<MapPoint[]>(() => {
    const groups = new Map<string, ActivityEntry[]>();
    const seen = new Set<string>();
    for (const page of nearActivities.data?.pages ?? []) {
      for (const entry of page.items ?? []) {
        const { post, activity } = entry;
        const lat = activity.place_lat;
        const lng = activity.place_lng;
        if (seen.has(post.id) || !Number.isFinite(lat) || !Number.isFinite(lng)) {
          continue;
        }
        seen.add(post.id);
        const key =
          activity.place_id ??
          `geo:${(lat as number).toFixed(4)}:${(lng as number).toFixed(4)}`;
        const bucket = groups.get(key);
        if (bucket) {
          bucket.push(entry);
        } else {
          groups.set(key, [entry]);
        }
      }
    }
    const out: MapPoint[] = [];
    for (const [key, entries] of groups) {
      const first = entries[0]!;
      const { post, activity } = first;
      const avatars = entries
        .map((item) => mediaPublicUrl('avatar', item.post.author_avatar_path))
        .filter((url): url is string => Boolean(url))
        .slice(0, 3);
      if (entries.length === 1) {
        out.push({
          id: `checkin:${post.id}`,
          kind: 'checkin' as const,
          lat: activity.place_lat as number,
          lng: activity.place_lng as number,
          title: activity.place_name ?? activity.place_label ?? 'Check-in',
          subtitle: post.is_mine ? 'Sen buradasın' : `@${post.author_username}`,
          username: post.author_username,
          avatarPath: post.author_avatar_path,
          avatarUrl: mediaPublicUrl('avatar', post.author_avatar_path),
          emoji: activity.items[0]?.emoji ?? '📍',
          tone: 'success' as const,
          meta: { entry: first, placeId: activity.place_id ?? null },
        });
        continue;
      }
      out.push({
        id: `checkin-group:${key}`,
        kind: 'checkin' as const,
        lat: activity.place_lat as number,
        lng: activity.place_lng as number,
        title: activity.place_name ?? activity.place_label ?? 'Check-in',
        subtitle: `${entries.length} kişi burada`,
        count: entries.length,
        label: `${entries.length} kişi`,
        avatarUrl: avatars[0] ?? null,
        emoji: activity.items[0]?.emoji ?? '📍',
        tone: 'success' as const,
        meta: {
          group: entries,
          groupAvatars: avatars,
          placeId: activity.place_id ?? null,
        },
      });
    }
    return out;
  }, [nearActivities.data]);

  // Check-in yığını olan mekânlarda ayrıca 'place' pini çizilmez — aynı
  // noktada iki pin üst üste binmez, avatar pini mekânı da temsil eder.
  const checkinPlaceIds = useMemo(() => {
    const ids = new Set<string>();
    for (const marker of checkinMarkers) {
      const placeId = marker.meta?.placeId as string | null | undefined;
      if (placeId) {
        ids.add(placeId);
      }
    }
    return ids;
  }, [checkinMarkers]);

  // Harita üstü avatar rayı: check-in atmış kişiler (en yeni önce).
  const checkinPeople = useMemo(
    () =>
      (nearActivities.data?.pages ?? [])
        .flatMap((page) => page.items ?? [])
        .slice(0, 30),
    [nearActivities.data],
  );

  const allMapMarkers = useMemo<MapPoint[]>(
    () => [
      // Check-in yığını olan mekânın place pini avatar pininin altında
      // kalır — çizilmez; avatar pini mekânı da temsil eder.
      ...mapMarkers.filter((point) => {
        const venue = point.meta?.venue as NearbyVenue | undefined;
        return !(venue?.placeId && checkinPlaceIds.has(venue.placeId));
      }),
      ...checkinMarkers,
    ],
    [mapMarkers, checkinMarkers, checkinPlaceIds],
  );

  const openCheckinPoint = useCallback(
    (entry: ActivityEntry) => {
      haptics.tap();
      router.push(`/post/${entry.post.id}` as never);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Yığın pinine dokunma: mekân kaydı varsa mekân sayfasına (orada
  // "şu an kimler var" listesi de görünür), yoksa ilk check-in'e gider.
  const openCheckinGroup = useCallback(
    (point: MapPoint) => {
      const group = (point.meta?.group as ActivityEntry[] | undefined) ?? [];
      const placeId = (point.meta?.placeId as string | null | undefined) ?? null;
      haptics.tap();
      if (placeId) {
        router.push(`/places/${placeId}` as never);
      } else if (group[0]) {
        router.push(`/post/${group[0].post.id}` as never);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const focusCheckin = useCallback((entry: ActivityEntry) => {
    haptics.tap();
    const lat = entry.activity.place_lat;
    const lng = entry.activity.place_lng;
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      setMapFocus({
        camera: { lat: lat as number, lng: lng as number, zoom: 16.5 },
        nonce: Date.now(),
      });
    }
  }, []);

  // Harita üstü "burada olanlar" rayı: yatay kaydırılan avatar çipleri;
  // dokunulan kişiye kamera odaklanır. Sondaki göz düğmesi rayı gizler —
  // tercih cihazda saklanır; gizliyken küçük sayaç düğmesi geri açar.
  const renderPeopleRail = (top: number) => {
    if (peopleRailHidden === null || checkinPeople.length === 0) {
      return null;
    }
    if (peopleRailHidden) {
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Burada olanları göster"
          onPress={togglePeopleRail}
          style={({ pressed }) => [
            styles.peopleReopen,
            {
              top,
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
        >
          <Ionicons name="people" size={14} color={theme.colors.primary} />
          <AppText variant="caption" color="primary">
            {checkinPeople.length}
          </AppText>
        </Pressable>
      );
    }
    return (
      <View style={[styles.peopleRail, { top }]} pointerEvents="box-none">
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.peopleRailContent}
          keyboardShouldPersistTaps="handled"
        >
          {checkinPeople.map((entry) => {
            const name = entry.post.is_mine
              ? 'Sen'
              : entry.post.author_first_name?.trim() ||
                `@${entry.post.author_username ?? ''}`;
            return (
              <Pressable
                key={entry.post.id}
                accessibilityRole="button"
                accessibilityLabel={`${name} check-in'ine git`}
                onPress={() => focusCheckin(entry)}
                style={({ pressed }) => [
                  styles.personChip,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.border,
                    opacity: pressed ? 0.8 : 1,
                  },
                ]}
              >
                <Avatar
                  size={26}
                  uri={mediaPublicUrl('avatar', entry.post.author_avatar_path)}
                  name={name}
                />
                <AppText variant="caption" numberOfLines={1} style={styles.personName}>
                  {name}
                </AppText>
              </Pressable>
            );
          })}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Kişi listesini gizle"
            onPress={togglePeopleRail}
            hitSlop={6}
            style={({ pressed }) => [
              styles.personToggle,
              {
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.border,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Ionicons
              name="eye-off-outline"
              size={14}
              color={theme.colors.textSecondary}
            />
          </Pressable>
        </ScrollView>
      </View>
    );
  };

  // --- Adım 2: composer ----------------------------------------------------
  const [activityText, setActivityText] = useState('');
  const [body, setBody] = useState('');
  const [duration, setDuration] = useState<ActivityDuration | 0>(180);
  const [visibility, setVisibility] = useState<'public' | 'followers'>('public');
  const [hideProfile, setHideProfile] = useState(false);
  // Varsayılan açık: check-in'ler Etkileşim Haritası'na otomatik düşsün.
  // Composer'daki çip kullanıcıya izni gösterir; X ile paylaşım kapatılabilir.
  const [shareLocation, setShareLocation] = useState(true);
  const [asset, setAsset] = useState<PickedAsset | null>(null);
  const [assetPoster, setAssetPoster] = useState<{ for: string; uri: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const pickAsset = useCallback(async (kind: 'image' | 'video') => {
    const picked = await pickMedia({ source: 'library', kind, multiple: false, limit: 1 });
    if (picked?.length) {
      haptics.tap();
      const next = picked[0]!;
      setAsset(next);
      setAssetPoster(null);
      if (next.mediaType === 'video') {
        // Kodlama ve kapak seçim anında başlar: "Paylaş" hazır sonucu kullanır,
        // paylaşım sırasında uzun bekleme oluşmaz.
        void prepareVideoForUpload({
          uri: next.uri,
          durationMs: next.durationMs,
          width: next.width,
          height: next.height,
          size: next.fileSize,
        });
        void generateVideoPoster(next.uri).then((poster) => {
          if (poster) {
            setAssetPoster({ for: next.uri, uri: poster.uri });
          }
        });
      }
    }
  }, []);

  const submit = useCallback(async () => {
    const activityItems: ActivityItem[] = activityText
      .split(/[,·]/)
      .map((part) => part.trim())
      .filter(Boolean)
      .slice(0, ACTIVITY_MAX_ITEMS)
      .map((label) => ({ code: 'custom', label }));
    if (activityItems.length === 0) {
      haptics.warning();
      Alert.alert('Aktivite yaz', 'Ne yaptığını kısaca yazmalısın.');
      return;
    }
    if (!profile?.id) {
      Alert.alert('Oturum gerekli', 'Paylaşmak için giriş yapmalısın.');
      return;
    }

    setBusy(true);
    try {
      let media: UploadedMedia[] = [];
      if (asset) {
        const result =
          asset.mediaType === 'video'
            ? await uploadVideoWithPoster({
                bucket: 'posts',
                folder: profile.id,
                uri: asset.uri,
                mime: asset.mimeType,
                fileName: asset.fileName,
                durationMs: asset.durationMs,
                width: asset.width,
                height: asset.height,
                fileSize: asset.fileSize,
              }).then((res) => (res.ok ? { ok: true as const, data: res.data.video } : res))
            : await uploadMedia({
                bucket: 'posts',
                folder: profile.id,
                uri: asset.uri,
                mime: asset.mimeType,
                fileName: asset.fileName,
                width: asset.width,
                height: asset.height,
              });
        if (!result.ok) {
          Alert.alert('Yükleme başarısız', result.error.message);
          return;
        }
        media = [result.data];
      }

      let lat: number | null = null;
      let lng: number | null = null;
      if (shareLocation && !venue) {
        try {
          const current = await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.Balanced,
          });
          lat = current.coords.latitude;
          lng = current.coords.longitude;
        } catch {
          // İzin hiç istenmemişse bir kez sor; verilmezse rızasız paylaşılmaz.
          try {
            const perm = await Location.requestForegroundPermissionsAsync();
            if (perm.granted) {
              const current = await Location.getCurrentPositionAsync({
                accuracy: Location.Accuracy.Balanced,
              });
              lat = current.coords.latitude;
              lng = current.coords.longitude;
            }
          } catch {
            // Konum alınamazsa rızasız paylaşılmaz.
          }
        }
      }

      await createActivity.mutateAsync({
        items: activityItems,
        body: body.trim() || null,
        media: media.map((item) => ({
          storage_path: item.path,
          thumbnail_path: item.thumbnailPath ?? null,
          media_type: item.mediaType,
          width: item.width,
          height: item.height,
          duration_ms: item.durationMs,
        })),
        visibility,
        placeLabel: venue?.name ?? null,
        placeLat: lat,
        placeLng: lng,
        shareLocation: shareLocation && lat !== null,
        durationMinutes: duration,
        placeId: venue?.id ?? null,
        hideFromProfile: hideProfile,
      });
      haptics.success();
      router.back();
    } catch (error) {
      Alert.alert('Paylaşılamadı', toMessage(error));
    } finally {
      setBusy(false);
    }
  }, [
    activityText,
    profile,
    asset,
    shareLocation,
    venue,
    createActivity,
    body,
    visibility,
    duration,
    hideProfile,
    router,
  ]);

  const renderVenue = ({ item: row }: { item: NearbyVenue }) => {
    const thumb =
      (row.coverPath ? publicMediaUrl('place-media', row.coverPath) : null) ??
      mapStaticPreview({ lat: row.lat, lng: row.lng, width: 220, height: 160, dark: theme.scheme === 'dark' });
    const meta = [
      row.categoryLabel,
      row.district,
      row.distanceM >= 0 ? formatDistance(row.distanceM) : null,
      row.rating ? `★ ${row.rating.toFixed(1)}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${row.name} mekânı`}
        onPress={() =>
          view === 'discover' && row.placeId
            ? router.push(`/places/${row.placeId}` as never)
            : void selectVenue(row)
        }
        disabled={importing !== null}
        style={({ pressed }) => [
          styles.venueRow,
          {
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.border,
            opacity: pressed || importing === row.key ? 0.8 : 1,
          },
          theme.shadows.xs,
        ]}
      >
        <LinearGradient
          colors={[venueGradient(row.key)[0], venueGradient(row.key)[1]]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.venueThumb}
        >
          {thumb ? (
            <AppImage
              source={{ uri: thumb }}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              recycleKey={thumb}
            />
          ) : null}
          {importing === row.key ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : !thumb ? (
            <Ionicons
              name={(row.icon as never) || 'location'}
              size={20}
              color="#FFFFFF"
            />
          ) : null}
          {row.activeNow > 0 ? (
            <View style={[styles.thumbLive, { backgroundColor: theme.colors.success }]}>
              <AppText variant="caption" style={styles.thumbLiveText}>
                {row.activeNow}
              </AppText>
            </View>
          ) : null}
        </LinearGradient>
        <View style={styles.venueText}>
          <View style={styles.venueNameRow}>
            <AppText variant="bodyStrong" numberOfLines={1} style={styles.venueName}>
              {row.name}
            </AppText>
            {row.isVerified ? (
              <VerifiedBadge name="checkmark-circle" size={14} color={theme.colors.primary} />
            ) : null}
          </View>
          {meta ? (
            <AppText variant="caption" color="textSecondary" numberOfLines={1}>
              {meta}
            </AppText>
          ) : null}
          <View style={styles.venueMetaRow}>
            {row.activeNow > 0 ? (
              <View style={[styles.nowPill, { backgroundColor: theme.colors.successSoft }]}>
                <View style={[styles.activeDot, { backgroundColor: theme.colors.success }]} />
                <AppText variant="caption" color="success">
                  {row.activeNow} şu an burada
                </AppText>
              </View>
            ) : null}
            {row.checkinsTotal > 0 ? (
              <View style={[styles.nowPill, { backgroundColor: theme.colors.surfaceMuted }]}>
                <Ionicons name="location" size={10} color={theme.colors.textSecondary} />
                <AppText variant="caption" color="textSecondary">
                  {row.checkinsTotal} check-in
                </AppText>
              </View>
            ) : null}
            {row.needsImport ? (
              <AppText variant="caption" color="textTertiary">
                Haritada
              </AppText>
            ) : null}
          </View>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${row.name} mekânına check-in yap`}
          onPress={() => void selectVenue(row)}
          style={({ pressed }) => [
            styles.checkinCta,
            { backgroundColor: theme.colors.primary, opacity: pressed ? 0.8 : 1 },
          ]}
        >
          <Ionicons name="location" size={11} color={theme.colors.onPrimary} />
          <AppText variant="caption" color="#FFFFFF" style={styles.checkinCtaText}>
            Check-in
          </AppText>
        </Pressable>
      </Pressable>
    );
  };

  /** Tek satırlık mesafe filtre butonu — hem Yakınımda hem Mekânlar/Harita panelinde. */
  const radiusChip = (item: { radius: number; label: string }) => {
    const active = radius === item.radius;
    return (
      <Pressable
        key={item.radius}
        accessibilityRole="button"
        accessibilityLabel={`Yarıçap ${item.label}`}
        onPress={() => {
          haptics.tap();
          setRadius(item.radius);
        }}
        style={({ pressed }) => [
          styles.filterChip,
          {
            backgroundColor: active ? theme.colors.primary : theme.colors.surfaceMuted,
            opacity: pressed ? 0.8 : 1,
          },
        ]}
      >
        <AppText
          variant="caption"
          style={{ color: active ? theme.colors.onPrimary : theme.colors.textSecondary }}
        >
          {item.label}
        </AppText>
      </Pressable>
    );
  };

  const toggleDiscoverCategory = useCallback(
    (key: string) => {
      haptics.tap();
      if (key === 'diger') {
        setCats([]);
        return;
      }
      setCats((prev) =>
        prev.includes(key) ? prev.filter((entry) => entry !== key) : [...prev, key],
      );
    },
    [],
  );

  const venuePicker = (
    <View style={styles.venuePanel}>
      {/* Keşif bağlamında panel kapatma; composer'da ScreenHeader zaten geri verir. */}
      {view === 'discover' ? (
        <View style={styles.panelHeader}>
          <AppText variant="caption" color="textTertiary">
            Mekân veya konum
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Mekân seçimini kapat"
            onPress={() => setDiscoverTab('near')}
            style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          >
            <Ionicons name="close" size={18} color={theme.colors.textTertiary} />
          </Pressable>
        </View>
      ) : null}

      {/* Kompakt konum satırı: ilçe · şehir + değiştirme çipi; büyük renkli
          kart yerine küçük modern alan (spec: konum alanı kompakt olmalı). */}
      {view !== 'discover' && !searching ? (
        <View style={styles.locMini}>
          <View style={[styles.locMiniIcon, { backgroundColor: theme.colors.primarySoft }]}>
            <Ionicons name="navigate" size={13} color={theme.colors.primary} />
          </View>
          <View style={styles.flex}>
            <AppText variant="bodyStrong" numberOfLines={1}>
              {displayDistrict ?? 'Konum belirleniyor…'}
              {area?.city ? `, ${area.city}` : ''}
            </AppText>
            <AppText variant="caption" color="textTertiary" numberOfLines={1}>
              {[
                searchPoint ? 'Seçtiğin nokta çevresi' : area?.neighborhood,
                `${venues.length} mekân`,
                liveTotal > 0 ? `${liveTotal} kişi aktif` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </AppText>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Konumu değiştir"
            onPress={() => {
              haptics.tap();
              setMapMode(true);
            }}
            style={({ pressed }) => [
              styles.locMiniBtn,
              {
                backgroundColor: theme.colors.primarySoft,
                opacity: pressed ? 0.8 : 1,
              },
            ]}
          >
            <AppText variant="caption" color="primaryDeep" style={styles.quickBtnText}>
              Değiştir
            </AppText>
          </Pressable>
        </View>
      ) : null}

      {/* Arama + kompakt filtre simgesi; mesafe/kategori çipleri açılır
          filtre kartına taşındı (spec: arama ön planda, filtre isteğe bağlı). */}
      <View style={styles.searchRowWrap}>
        <View style={styles.flex}>
          <TextField
            placeholder="Mekân veya adres ara…"
            value={query}
            onChangeText={setQuery}
            leftIcon="search-outline"
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Mesafe ve kategori filtreleri"
          accessibilityState={{ expanded: filtersOpen }}
          onPress={() => {
            haptics.tap();
            setFiltersOpen((v) => !v);
          }}
          style={({ pressed }) => [
            styles.filterBtn,
            {
              backgroundColor:
                filtersOpen || radius !== 3000 || cats.length > 0
                  ? theme.colors.primarySoft
                  : theme.colors.surface,
              borderColor:
                filtersOpen || radius !== 3000 || cats.length > 0
                  ? theme.colors.primary
                  : theme.colors.border,
              opacity: pressed ? 0.8 : 1,
            },
          ]}
        >
          <Ionicons
            name="options-outline"
            size={18}
            color={
              filtersOpen || radius !== 3000 || cats.length > 0
                ? theme.colors.primary
                : theme.colors.textSecondary
            }
          />
          {radius !== 3000 || cats.length > 0 ? (
            <View style={[styles.filterDot, { backgroundColor: theme.colors.primary }]} />
          ) : null}
        </Pressable>
      </View>

      {!searching ? (
        <View style={styles.quickRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Yaklaşık konumumu paylaş"
            onPress={() => {
              haptics.tap();
              setShareLocation(true);
              setStep('compose');
              setView('compose');
            }}
            style={({ pressed }) => [
              styles.quickBtn,
              {
                backgroundColor: theme.colors.primarySoft,
                borderColor: theme.colors.primary,
                opacity: pressed ? 0.8 : 1,
              },
            ]}
          >
            <Ionicons name="navigate" size={14} color={theme.colors.primary} />
            <AppText variant="caption" color="primaryDeep" style={styles.quickBtnText}>
              Yaklaşık konumum
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={mapActive ? 'Liste görünümü' : 'Harita görünümü'}
            onPress={() => {
              haptics.tap();
              if (view === 'discover') {
                setDiscoverTab(mapActive ? 'near' : 'map');
              } else {
                setMapMode((v) => !v);
              }
            }}
            style={({ pressed }) => [
              styles.quickBtn,
              {
                backgroundColor: mapActive
                  ? theme.colors.primarySoft
                  : theme.colors.surfaceMuted,
                borderColor: mapActive ? theme.colors.primary : 'transparent',
                opacity: pressed ? 0.8 : 1,
              },
            ]}
          >
            <Ionicons
              name={mapActive ? 'list-outline' : 'map-outline'}
              size={14}
              color={mapActive ? theme.colors.primary : theme.colors.textSecondary}
            />
            <AppText
              variant="caption"
              color={mapActive ? 'primary' : 'textSecondary'}
              style={styles.quickBtnText}
            >
              {mapActive ? 'Liste' : 'Harita'}
            </AppText>
          </Pressable>
          {searchPoint ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Konumuma dön"
              onPress={() => {
                haptics.tap();
                setSearchPoint(null);
              }}
              style={({ pressed }) => [
                styles.quickBtn,
                {
                  backgroundColor: theme.colors.primarySoft,
                  borderColor: theme.colors.primary,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              <Ionicons name="locate-outline" size={14} color={theme.colors.primary} />
              <AppText variant="caption" color="primary" style={styles.quickBtnText}>
                Konumum
              </AppText>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {!searching && locationState === 'granted' && (view === 'discover' || filtersOpen) ? (
        <View
          style={[
            styles.filterPanel,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
            },
          ]}
        >
          <View style={styles.meterRow}>
            <AppText variant="caption" color="textTertiary">
              Mesafe
            </AppText>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterRow}
              keyboardShouldPersistTaps="handled"
            >
              {CHECKIN_RADIUS_OPTIONS.map((item) => radiusChip(item))}
            </ScrollView>
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterRow}
            keyboardShouldPersistTaps="handled"
          >
            {CHECKIN_VENUE_CATEGORIES.map((item) => {
              const active = cats.includes(item.key);
              const color =
                DISCOVER_CATEGORIES.find((c) => c.key === item.key)?.color ??
                theme.colors.primary;
              return (
                <Pressable
                  key={item.key}
                  accessibilityRole="button"
                  accessibilityLabel={`Kategori ${item.label}`}
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    haptics.tap();
                    setCats((prev) =>
                      prev.includes(item.key)
                        ? prev.filter((key) => key !== item.key)
                        : [...prev, item.key],
                    );
                  }}
                  style={({ pressed }) => [
                    styles.catChip,
                    {
                      backgroundColor: active ? color : theme.colors.surfaceMuted,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}
                >
                  <Ionicons
                    name={item.icon as never}
                    size={14}
                    color={active ? '#FFFFFF' : color}
                  />
                  <AppText
                    variant="caption"
                    numberOfLines={1}
                    style={{
                      color: active ? '#FFFFFF' : theme.colors.text,
                      fontWeight: '600',
                    }}
                  >
                    {item.label}
                  </AppText>
                </Pressable>
              );
            })}
          </ScrollView>
          <View style={styles.panelToggle}>
            <View style={styles.statusLeft}>
              <View
                style={[
                  styles.statusDot,
                  {
                    backgroundColor: nearby.loading
                      ? theme.colors.warning
                      : theme.colors.success,
                  },
                ]}
              />
              <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                {nearby.loading
                  ? 'Çevre taranıyor…'
                  : `Yakınında ${venues.length} mekân${nearby.effectiveRadius ? ` · ${formatDistance(nearby.effectiveRadius)}` : ''}`}
              </AppText>
            </View>
          </View>
        </View>
      ) : null}

      {/* Durum satırı filtre paneli kapalıyken de görünür: "N mekân · 3 km". */}
      {!searching && locationState === 'granted' && view !== 'discover' && !filtersOpen ? (
        <View style={styles.panelToggle}>
          <View style={styles.statusLeft}>
            <View
              style={[
                styles.statusDot,
                {
                  backgroundColor: nearby.loading
                    ? theme.colors.warning
                    : theme.colors.success,
                },
              ]}
            />
            <AppText variant="caption" color="textSecondary" numberOfLines={1}>
              {nearby.loading
                ? 'Çevre taranıyor…'
                : `Yakınında ${venues.length} mekân${nearby.effectiveRadius ? ` · ${formatDistance(nearby.effectiveRadius)}` : ''}`}
            </AppText>
          </View>
        </View>
      ) : null}

          {locationState === 'denied' && !searching ? (
            <View style={styles.stateBox}>
              <Ionicons name="location-outline" size={28} color={theme.colors.textTertiary} />
              <AppText variant="body" color="textSecondary" style={styles.stateText}>
                Çevrendeki işletmeleri görmek için konumunu aç — ya da yukarıdan mekân adıyla ara.
              </AppText>
              <Button
                label="Konumu aç"
                leftIcon={<Ionicons name="locate-outline" size={16} color={theme.colors.onPrimary} />}
                onPress={() => void requestLocation()}
              />
            </View>
          ) : null}

          {mapActive && effectiveCenter ? (
            <View style={[styles.panelMap, view === 'discover' && styles.panelFull]}>
              <MapCanvas
                initialCamera={{ lat: effectiveCenter.lat, lng: effectiveCenter.lng, zoom: 15 }}
                markers={allMapMarkers}
                userLocation={coords ?? effectiveCenter}
                focus={mapFocus}
                dark={theme.scheme === 'dark'}
                onMarkerPress={(point) => {
                  const checkin = (point.meta?.entry as ActivityEntry | undefined) ?? null;
                  if (checkin) {
                    openCheckinPoint(checkin);
                    return;
                  }
                  if (point.meta?.group) {
                    openCheckinGroup(point);
                    return;
                  }
                  const picked = (point.meta?.venue as NearbyVenue | undefined) ?? null;
                  if (picked) {
                    if (view === 'discover') {
                      void openVenueFromMap(picked);
                    } else {
                      void selectVenue(picked);
                    }
                  }
                }}
                onCameraChange={handleCameraChange}
              />
              {renderPeopleRail(10)}
              {cameraMoved ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Bu alanda ara"
                  onPress={searchThisArea}
                  style={({ pressed }) => [
                    styles.areaPill,
                    {
                      backgroundColor: theme.colors.surface,
                      borderColor: theme.colors.border,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}
                >
                  <Ionicons name="search" size={13} color={theme.colors.primary} />
                  <AppText variant="caption" color="primary">
                    Bu alanda ara
                  </AppText>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Konumuma git"
                onPress={() => void locateMe()}
                style={({ pressed }) => [
                  styles.locateFab,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.border,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}
              >
                <Ionicons name="locate" size={18} color={theme.colors.primary} />
              </Pressable>
              {!searching && nearby.loading ? (
                <View
                  style={[
                    styles.mapScanning,
                    {
                      backgroundColor: theme.colors.surface,
                      borderColor: theme.colors.border,
                    },
                  ]}
                  pointerEvents="none"
                >
                  <ActivityIndicator size="small" color={theme.colors.primary} />
                  <AppText variant="caption" color="textSecondary">
                    Çevre taranıyor…
                  </AppText>
                </View>
              ) : null}
            </View>
          ) : view !== 'discover' && !searching && !showAllVenues ? (
            /* Öneri görünümü: en anlamlı mekânlar dikey kompakt listede;
               altta "Tüm yakın mekânları gör" tam listeye geçirir. Liste
               kendi içinde kayar ve sürükleyince klavye kapanır. */
            <ScrollView
              style={styles.pickRailWrap}
              contentContainerStyle={styles.suggestListContent}
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
            >
              {suggestedVenues.length > 0 ? (
                <>
                  <View style={styles.suggestList}>
                    {suggestedVenues.map((item) => (
                      <View key={item.key}>{renderVenue({ item })}</View>
                    ))}
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Tüm yakın mekânları gör"
                    onPress={() => {
                      haptics.tap();
                      setShowAllVenues(true);
                    }}
                    style={({ pressed }) => [
                      styles.seeAllBtn,
                      {
                        backgroundColor: theme.colors.surface,
                        borderColor: theme.colors.border,
                        opacity: pressed ? 0.85 : 1,
                      },
                    ]}
                  >
                    <Ionicons name="list" size={15} color={theme.colors.primary} />
                    <AppText variant="bodyStrong" color="primary" style={styles.flex}>
                      Tüm yakın mekânları gör
                    </AppText>
                    <AppText variant="caption" color="textTertiary">
                      {venues.length}
                    </AppText>
                    <Ionicons name="chevron-forward" size={15} color={theme.colors.textTertiary} />
                  </Pressable>
                  {effectiveCenter ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Mekânları haritada gör"
                      onPress={() => {
                        haptics.tap();
                        setMapMode(true);
                      }}
                      style={({ pressed }) => [
                        styles.seeAllBtn,
                        {
                          backgroundColor: theme.colors.surfaceMuted,
                          borderColor: theme.colors.border,
                          opacity: pressed ? 0.85 : 1,
                        },
                      ]}
                    >
                      <Ionicons name="map-outline" size={15} color={theme.colors.textSecondary} />
                      <AppText variant="bodyStrong" color="textSecondary" style={styles.flex}>
                        Haritada keşfet
                      </AppText>
                      <Ionicons
                        name="chevron-forward"
                        size={15}
                        color={theme.colors.textTertiary}
                      />
                    </Pressable>
                  ) : null}
                </>
              ) : locationState === 'loading' ||
                nearby.loading ||
                (searching && externalSearch.loading) ? (
                <View style={styles.skeletonList}>
                  {[0, 1, 2, 3].map((index) => (
                    <View key={index} style={styles.skeletonRow}>
                      <SkeletonBlock
                        style={[
                          styles.venueThumb,
                          { backgroundColor: theme.colors.surfaceMuted },
                        ]}
                      />
                      <View style={styles.skeletonText}>
                        <SkeletonBlock
                          style={{
                            width: '55%',
                            height: 13,
                            borderRadius: 6,
                            backgroundColor: theme.colors.surfaceMuted,
                          }}
                        />
                        <SkeletonBlock
                          style={{
                            width: '80%',
                            height: 10,
                            borderRadius: 5,
                            backgroundColor: theme.colors.surfaceMuted,
                          }}
                        />
                      </View>
                    </View>
                  ))}
                </View>
              ) : locationState === 'granted' || searching ? (
                <View style={styles.stateBox}>
                  <Ionicons name="map-outline" size={28} color={theme.colors.textTertiary} />
                  <AppText variant="body" color="textSecondary" style={styles.stateText}>
                    {searching
                      ? 'Aradığın yer Trabzone’da yok mu?'
                      : 'Bu yarıçapta mekân yok. Yarıçapı büyüt ya da mekân adıyla ara.'}
                  </AppText>
                  <Button
                    label="Yeni Mekân Ekle"
                    variant="ghost"
                    leftIcon={
                      <Ionicons name="add-circle-outline" size={16} color={theme.colors.primary} />
                    }
                    onPress={() => setSuggestOpen(true)}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Önerilerimi gör"
                    onPress={() => router.push('/places/my-suggestions' as never)}
                    hitSlop={6}
                  >
                    <AppText variant="caption" color="primary">
                      Önerilerimi görüntüle
                    </AppText>
                  </Pressable>
                </View>
              ) : null}
              <AppText variant="caption" color="textTertiary" align="center">
                Mekân bulamadın mı? Paneli kapatıp konumsuz da paylaşabilirsin.
              </AppText>
            </ScrollView>
          ) : (
            <ScrollView
              style={[styles.panelListBox, view === 'discover' && styles.panelFull]}
              nestedScrollEnabled
              contentContainerStyle={styles.panelList}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
            >
              {/* "Tümünü gör" açıkken önerilere dönüş satırı. */}
              {view !== 'discover' && !searching && showAllVenues ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Önerilere dön"
                  onPress={() => {
                    haptics.tap();
                    setShowAllVenues(false);
                  }}
                  style={({ pressed }) => [
                    styles.seeAllBtn,
                    {
                      backgroundColor: theme.colors.surface,
                      borderColor: theme.colors.border,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}
                >
                  <Ionicons name="sparkles-outline" size={15} color={theme.colors.primary} />
                  <AppText variant="bodyStrong" color="primary" style={styles.flex}>
                    Önerilere dön
                  </AppText>
                  <Ionicons name="chevron-back" size={15} color={theme.colors.textTertiary} />
                </Pressable>
              ) : null}
              {(searching || view === 'discover' ? venues : diverseVenues).map((item) => (
                <View key={item.key}>{renderVenue({ item })}</View>
              ))}
              {venues.length === 0 ? (
                <View>
                  {locationState === 'loading' ||
                  nearby.loading ||
                  (searching && externalSearch.loading) ? (
                    <View style={styles.skeletonList}>
                      {[0, 1, 2, 3, 4].map((index) => (
                        <View key={index} style={styles.skeletonRow}>
                          <SkeletonBlock
                            style={[styles.venueThumb, { backgroundColor: theme.colors.surfaceMuted }]}
                          />
                          <View style={styles.skeletonText}>
                            <SkeletonBlock
                              style={{ width: '55%', height: 13, borderRadius: 6, backgroundColor: theme.colors.surfaceMuted }}
                            />
                            <SkeletonBlock
                              style={{ width: '80%', height: 10, borderRadius: 5, backgroundColor: theme.colors.surfaceMuted }}
                            />
                          </View>
                        </View>
                      ))}
                    </View>
                  ) : locationState === 'granted' || searching ? (
                    <View style={styles.stateBox}>
                      <Ionicons name="map-outline" size={28} color={theme.colors.textTertiary} />
                      <AppText variant="body" color="textSecondary" style={styles.stateText}>
                        {searching
                          ? 'Aradığın yer Trabzone’da yok mu?'
                          : 'Bu yarıçapta mekân yok. Yarıçapı büyüt ya da mekân adıyla ara.'}
                      </AppText>
                      <Button
                        label="Yeni Mekân Ekle"
                        variant="ghost"
                        leftIcon={
                          <Ionicons name="add-circle-outline" size={16} color={theme.colors.primary} />
                        }
                        onPress={() => setSuggestOpen(true)}
                      />
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Önerilerimi gör"
                        onPress={() => router.push('/places/my-suggestions' as never)}
                        hitSlop={6}
                      >
                        <AppText variant="caption" color="primary">
                          Önerilerimi görüntüle
                        </AppText>
                      </Pressable>
                    </View>
                  ) : null}
                </View>
              ) : null}
              <View style={styles.skipRow}>
                <AppText variant="caption" color="textTertiary" align="center">
                  Mekân bulamadın mı? Paneli kapatıp konumsuz da paylaşabilirsin.
                </AppText>
              </View>
            </ScrollView>
          )}
    </View>
  );

  // --- Ben Buradayım 2.0: keşif görünümü (Yakınımda / Harita) ---
  if (view === 'discover') {
    const segBtn = (key: 'near' | 'map', label: string, icon: string) => {
      const active = discoverTab === key;
      return (
        <Pressable
          key={key}
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={() => {
            haptics.tap();
            setDiscoverTab(key);
          }}
          style={[
            styles.segChip,
            { backgroundColor: active ? theme.colors.primary : 'transparent' },
          ]}
        >
          <Ionicons
            name={icon as never}
            size={13}
            color={active ? theme.colors.onPrimary : theme.colors.textSecondary}
          />
          <AppText
            variant="caption"
            style={{ color: active ? theme.colors.onPrimary : theme.colors.textSecondary }}
          >
            {label}
          </AppText>
        </Pressable>
      );
    };

    const venueCard = (v: DiscoverVenue) => {
      const cover = v.cover_path ? publicMediaUrl('place-media', v.cover_path) : null;
      const meta = [v.category_name, v.district, v.distance_m != null ? formatDistance(v.distance_m) : null]
        .filter(Boolean)
        .join(' · ');
      return (
        <Pressable
          key={v.id}
          accessibilityRole="button"
          accessibilityLabel={`${v.name} mekân sayfası`}
          onPress={() => router.push(`/places/${v.id}` as never)}
          style={({ pressed }) => [
            styles.railCard,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              opacity: pressed ? 0.9 : 1,
            },
          ]}
        >
          <LinearGradient
            colors={[venueGradient(v.id)[0], venueGradient(v.id)[1]]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.railThumb}
          >
            {cover ? (
              <AppImage source={{ uri: cover }} style={StyleSheet.absoluteFill} contentFit="cover" recycleKey={v.id} />
            ) : (
              <Ionicons name={(v.icon as never) || 'business'} size={22} color="#FFFFFF" />
            )}
            {v.active_now > 0 ? (
              <View style={[styles.railLive, { backgroundColor: theme.colors.success }]}>
                <AppText variant="caption" style={styles.railLiveText}>
                  {v.active_now} burada
                </AppText>
              </View>
            ) : null}
          </LinearGradient>
          <View style={styles.railBody}>
            <AppText variant="bodyStrong" numberOfLines={1}>
              {v.name}
            </AppText>
            {meta ? (
              <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                {meta}
              </AppText>
            ) : null}
            <View style={styles.railMeta}>
              {v.checkins_total > 0 ? (
                <AppText variant="caption" color="textTertiary">
                  {v.checkins_total} check-in
                </AppText>
              ) : null}
              {v.friends_here > 0 ? (
                <AppText variant="caption" color="primaryDeep">
                  {v.friends_here} bağlantı burada
                </AppText>
              ) : null}
            </View>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${v.name} mekânına check-in yap`}
            onPress={() => {
              haptics.tap();
              setVenue({ id: v.id, name: v.name });
              setStep('compose');
              setView('compose');
            }}
            style={({ pressed }) => [
              styles.railCta,
              { backgroundColor: theme.colors.primarySoft, opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <Ionicons name="location" size={11} color={theme.colors.primary} />
            <AppText variant="caption" color="primary" style={styles.checkinCtaText}>
              Check-in
            </AppText>
          </Pressable>
        </Pressable>
      );
    };

    const rail = (title: string, icon: string, items: DiscoverVenue[]) =>
      items.length === 0 ? null : (
        <View style={styles.railSection}>
          <View style={styles.railHeader}>
            <Ionicons name={icon as never} size={14} color={theme.colors.textSecondary} />
            <AppText variant="bodyStrong">{title}</AppText>
          </View>
          <FlatList
            horizontal
            showsHorizontalScrollIndicator={false}
            data={items}
            keyExtractor={(v) => v.id}
            renderItem={({ item }) => venueCard(item)}
            contentContainerStyle={styles.railList}
          />
        </View>
      );

    /** Yatay "En yakın mekânlar" rayındaki kart. */
    const nearCard = (v: NearbyVenue) => {
      const thumb =
        (v.coverPath ? publicMediaUrl('place-media', v.coverPath) : null) ??
        mapStaticPreview({
          lat: v.lat,
          lng: v.lng,
          width: 300,
          height: 176,
          dark: theme.scheme === 'dark',
        });
      const meta = [
        v.categoryLabel,
        v.district,
        v.distanceM >= 0 ? formatDistance(v.distanceM) : null,
        v.rating ? `★ ${v.rating.toFixed(1)}` : null,
      ]
        .filter(Boolean)
        .join(' · ');
      return (
        <Pressable
          key={v.key}
          accessibilityRole="button"
          accessibilityLabel={`${v.name} mekânı`}
          onPress={() =>
            v.placeId ? router.push(`/places/${v.placeId}` as never) : void selectVenue(v)
          }
          disabled={importing !== null}
          style={({ pressed }) => [
            styles.nearCard,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              opacity: pressed || importing === v.key ? 0.85 : 1,
            },
          ]}
        >
          <LinearGradient
            colors={[venueGradient(v.key)[0], venueGradient(v.key)[1]]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.nearThumb}
          >
            {thumb ? (
              <AppImage
                source={{ uri: thumb }}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                recycleKey={v.key}
              />
            ) : (
              <Ionicons
                name={(v.icon as never) || 'location'}
                size={22}
                color="#FFFFFF"
              />
            )}
            {v.activeNow > 0 ? (
              <View style={[styles.nearLive, { backgroundColor: theme.colors.success }]}>
                <AppText variant="caption" style={styles.nearLiveText}>
                  {v.activeNow} burada
                </AppText>
              </View>
            ) : null}
            {importing === v.key ? (
              <View style={styles.nearBusy}>
                <ActivityIndicator size="small" color="#FFFFFF" />
              </View>
            ) : null}
          </LinearGradient>
          <View style={styles.nearBody}>
            <View style={styles.venueNameRow}>
              <AppText variant="bodyStrong" numberOfLines={1} style={styles.venueName}>
                {v.name}
              </AppText>
              {v.isVerified ? (
                <VerifiedBadge name="checkmark-circle" size={13} color={theme.colors.primary} />
              ) : null}
            </View>
            {meta ? (
              <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                {meta}
              </AppText>
            ) : null}
            <View style={styles.nearFoot}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${v.name} mekânına check-in yap`}
                onPress={() => void selectVenue(v)}
                style={({ pressed }) => [
                  styles.nearCta,
                  { backgroundColor: theme.colors.primary, opacity: pressed ? 0.8 : 1 },
                ]}
              >
                <Ionicons name="location" size={11} color={theme.colors.onPrimary} />
                <AppText variant="caption" style={[styles.checkinCtaText, { color: theme.colors.onPrimary }]}>
                  Check-in
                </AppText>
              </Pressable>
              {v.needsImport ? (
                <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                  Eklenecek
                </AppText>
              ) : null}
            </View>
          </View>
        </Pressable>
      );
    };

    /** Ray sonundaki "haritada keşfet" kartı. */
    const mapPeek = (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Mekânları haritada gör"
        onPress={() => {
          haptics.tap();
          setDiscoverTab('map');
        }}
        style={({ pressed }) => [
          styles.nearCard,
          styles.nearPeek,
          { backgroundColor: theme.colors.primarySoft, opacity: pressed ? 0.85 : 1 },
        ]}
      >
        <Ionicons name="map" size={20} color={theme.colors.primary} />
        <AppText variant="caption" color="primary" style={styles.checkinCtaText} align="center">
          Haritada keşfet
        </AppText>
      </Pressable>
    );

    /** Aramadaki adres/bölge satırı — dokununca arama o noktaya taşınır. */
    const geoRow = (item: MapSearchResult) => (
      <Pressable
        key={item.id}
        accessibilityRole="button"
        accessibilityLabel={`${item.shortLabel} konumunda ara`}
        onPress={() => applyGeoResult(item)}
        style={({ pressed }) => [
          styles.geoRow,
          {
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.border,
            opacity: pressed ? 0.85 : 1,
          },
        ]}
      >
        <View style={[styles.geoIcon, { backgroundColor: theme.colors.accentSoft }]}>
          <Ionicons name={GEO_ICONS[item.kind] as never} size={15} color={theme.colors.accent} />
        </View>
        <View style={styles.geoText}>
          <AppText variant="bodyStrong" numberOfLines={1}>
            {item.shortLabel}
          </AppText>
          <AppText variant="caption" color="textSecondary" numberOfLines={1}>
            {item.label}
          </AppText>
        </View>
        <Ionicons name="chevron-forward" size={14} color={theme.colors.textTertiary} />
      </Pressable>
    );

    const nearPeople = (nearActivities.data?.pages ?? [])
      .flatMap((page) => page.items ?? [])
      .slice(0, 20);

    // Harita sekmesi tam ekran: başlık ve sekme çubuğu yerine arama, filtre
    // ve konum kontrolleri haritanın üstüne yüzen kartlar olarak biner.
    if (discoverTab === 'map') {
      // "Şu an burada" hızlı filtresi: pinleri ve alt listeyi birlikte daraltır.
      // Eczaneler bu haritada yok — nöbetçi eczane özelliğinin kendi haritası var.
      const socialVenues = venues.filter((item) => !isPharmacyVenue(item));
      const mapVenues = mapActiveOnly
        ? socialVenues.filter((item) => item.activeNow > 0)
        : socialVenues;
      const activeCount = socialVenues.filter((item) => item.activeNow > 0).length;
      const mapScreenMarkers: MapPoint[] = [
        ...(searching ? socialVenues : mapVenues)
          .filter(
            (item) =>
              Number.isFinite(item.lat) &&
              Number.isFinite(item.lng) &&
              !(item.placeId && checkinPlaceIds.has(item.placeId)),
          )
          .map((item) => ({
          id: item.key,
          kind: 'place' as const,
          lat: item.lat,
          lng: item.lng,
          title: item.name,
          subtitle: item.categoryLabel,
            tone: item.activeNow > 0 ? ('success' as const) : ('primary' as const),
            label: item.activeNow > 0 ? `${item.activeNow} burada` : null,
            meta: { venue: item },
          })),
        ...checkinMarkers,
      ];
      return (
        <View style={styles.mapScreen}>
          {effectiveCenter ? (
            <MapCanvas
              initialCamera={{ lat: effectiveCenter.lat, lng: effectiveCenter.lng, zoom: 15 }}
              markers={mapScreenMarkers}
              userLocation={coords ?? effectiveCenter}
              focus={mapFocus}
              dark={theme.scheme === 'dark'}
              onMarkerPress={(point) => {
                const checkin = (point.meta?.entry as ActivityEntry | undefined) ?? null;
                if (checkin) {
                  openCheckinPoint(checkin);
                  return;
                }
                if (point.meta?.group) {
                  openCheckinGroup(point);
                  return;
                }
                const picked = (point.meta?.venue as NearbyVenue | undefined) ?? null;
                if (picked) {
                  void openVenueFromMap(picked);
                }
              }}
              onCameraChange={handleCameraChange}
            />
          ) : (
            <View style={styles.mapFallback}>
              {locationState === 'loading' ? (
                <ActivityIndicator color={theme.colors.primary} />
              ) : (
                <Ionicons name="map-outline" size={30} color={theme.colors.textTertiary} />
              )}
              <AppText variant="body" color="textSecondary" align="center">
                {locationState === 'denied'
                  ? 'Haritada çevrendeki mekânları görmek için konumunu aç.'
                  : 'Konum bekleniyor…'}
              </AppText>
              {locationState === 'denied' ? (
                <Button
                  label="Konumu aç"
                  leftIcon={
                    <Ionicons name="locate-outline" size={16} color={theme.colors.onPrimary} />
                  }
                  onPress={() => void requestLocation()}
                />
              ) : null}
            </View>
          )}

          <View style={[styles.mapTopBar, { paddingTop: insets.top + 8 }]}>
            <IconButton
              name="chevron-down"
              accessibilityLabel="Listeye dön"
              variant="glass"
              color={theme.colors.text}
              onPress={() => {
                haptics.tap();
                setDiscoverTab('near');
              }}
            />
            <View style={styles.mapSearch}>
              <TextField
                placeholder="Mekân veya adres ara…"
                value={query}
                onChangeText={setQuery}
                leftIcon="search-outline"
              />
            </View>
            <IconButton
              name={mapFiltersOpen ? 'options' : 'options-outline'}
              accessibilityLabel={mapFiltersOpen ? 'Filtreleri kapat' : 'Filtreler'}
              variant="glass"
              color={mapFiltersOpen ? theme.colors.primary : theme.colors.text}
              disabled={searching}
              onPress={() => {
                haptics.tap();
                setMapFiltersOpen((open) => !open);
              }}
            />
          </View>

          {!searching ? (
            <View style={[styles.mapQuickRow, { top: insets.top + 62 }]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  mapActiveOnly ? 'Tüm mekânları göster' : 'Şu an burada olanları göster'
                }
                accessibilityState={{ selected: mapActiveOnly }}
                onPress={() => {
                  haptics.tap();
                  setMapActiveOnly((on) => !on);
                }}
                style={({ pressed }) => [
                  styles.mapQuickChip,
                  {
                    backgroundColor: mapActiveOnly
                      ? theme.colors.primary
                      : theme.colors.surface,
                    borderColor: mapActiveOnly ? theme.colors.primary : theme.colors.border,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}
              >
                <View
                  style={[
                    styles.mapQuickDot,
                    { backgroundColor: mapActiveOnly ? '#ffffff' : theme.colors.success },
                  ]}
                />
                <AppText
                  variant="caption"
                  style={{
                    color: mapActiveOnly ? theme.colors.onPrimary : theme.colors.text,
                  }}
                >
                  Şu an burada · {activeCount}
                </AppText>
              </Pressable>
              {cameraMoved ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Bu alanda ara"
                  onPress={searchThisArea}
                  style={({ pressed }) => [
                    styles.mapQuickChip,
                    styles.mapQuickArea,
                    {
                      backgroundColor: theme.colors.surface,
                      borderColor: theme.colors.border,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}
                >
                  <Ionicons name="search" size={12} color={theme.colors.primary} />
                  <AppText variant="caption" color="primary">
                    Bu alanda ara
                  </AppText>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {renderPeopleRail(insets.top + 98)}

          {mapFiltersOpen && !searching ? (
            <View
              style={[
                styles.mapFilterCard,
                {
                  top:
                    insets.top +
                    112 +
                    (peopleRailHidden === false && checkinPeople.length > 0 ? 30 : 0),
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filterRow}
                keyboardShouldPersistTaps="handled"
              >
                {CHECKIN_RADIUS_OPTIONS.map(radiusChip)}
              </ScrollView>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filterRow}
                keyboardShouldPersistTaps="handled"
              >
                {DISCOVER_CATEGORIES.map((item) => {
                  const active =
                    item.key === 'diger' ? cats.length === 0 : cats.includes(item.key);
                  return (
                    <Pressable
                      key={item.key}
                      accessibilityRole="button"
                      accessibilityLabel={`Kategori ${item.label}`}
                      accessibilityState={{ selected: active }}
                      onPress={() => toggleDiscoverCategory(item.key)}
                      style={({ pressed }) => [
                        styles.catChip,
                        {
                          backgroundColor: active
                            ? item.color
                            : theme.colors.surfaceMuted,
                          opacity: pressed ? 0.85 : 1,
                        },
                      ]}
                    >
                      <Ionicons
                        name={item.icon as never}
                        size={14}
                        color={active ? '#FFFFFF' : item.color}
                      />
                      <AppText
                        variant="caption"
                        numberOfLines={1}
                        style={{
                          color: active ? '#FFFFFF' : theme.colors.text,
                          fontWeight: '600',
                        }}
                      >
                        {item.label}
                      </AppText>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          ) : null}

          {searching && cameraMoved ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Bu alanda ara"
              onPress={searchThisArea}
              style={({ pressed }) => [
                styles.mapAreaPill,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.border,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}
            >
              <Ionicons name="search" size={13} color={theme.colors.primary} />
              <AppText variant="caption" color="primary">
                Bu alanda ara
              </AppText>
            </Pressable>
          ) : null}

          {searching ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Konumuma git"
              onPress={() => void locateMe()}
              style={({ pressed }) => [
                styles.locateFab,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.border,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}
            >
              <Ionicons name="locate" size={18} color={theme.colors.primary} />
            </Pressable>
          ) : null}

          {!searching && nearby.loading ? (
            <View
              style={[
                styles.mapScanning,
                styles.mapScanningScreen,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.border,
                },
              ]}
              pointerEvents="none"
            >
              <ActivityIndicator size="small" color={theme.colors.primary} />
              <AppText variant="caption" color="textSecondary">
                Çevre taranıyor…
              </AppText>
            </View>
          ) : null}

          {!searching ? (
            <View
              style={[
                styles.mapSheet,
                {
                  backgroundColor: theme.colors.surface,
                  borderTopColor: theme.colors.border,
                  paddingBottom: Math.max(insets.bottom, 10) + 12,
                },
              ]}
            >
              <View style={styles.mapSheetHandle} />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={mapSheetOpen ? 'Listeyi kapat' : 'Listeyi aç'}
                onPress={() => {
                  haptics.tap();
                  setMapSheetOpen((open) => !open);
                }}
                style={({ pressed }) => [
                  styles.mapSheetHeader,
                  { opacity: pressed ? 0.8 : 1 },
                ]}
              >
                <View style={styles.mapSheetTitle}>
                  <View
                    style={[
                      styles.mapQuickDot,
                      { backgroundColor: theme.colors.primary },
                    ]}
                  />
                  <AppText variant="caption" color="textSecondary">
                    {mapActiveOnly
                      ? `Şu an burada · ${mapVenues.length} mekân`
                      : `Yakınındaki ${mapVenues.length} mekân`}
                  </AppText>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Liste görünümüne geç"
                  onPress={() => {
                    haptics.tap();
                    setDiscoverTab('near');
                  }}
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.mapSheetListBtn,
                    { opacity: pressed ? 0.7 : 1 },
                  ]}
                >
                  <AppText variant="caption" color="primary">
                    Liste
                  </AppText>
                  <Ionicons name="chevron-forward" size={13} color={theme.colors.primary} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Konumuma git"
                  onPress={() => void locateMe()}
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.mapLocateInline,
                    {
                      backgroundColor: theme.colors.surfaceMuted,
                      borderColor: theme.colors.border,
                      opacity: pressed ? 0.7 : 1,
                    },
                  ]}
                >
                  <Ionicons name="locate" size={15} color={theme.colors.primary} />
                </Pressable>
                <Ionicons
                  name={mapSheetOpen ? 'chevron-down' : 'chevron-up'}
                  size={16}
                  color={theme.colors.textTertiary}
                />
              </Pressable>
              {mapSheetOpen ? (
                <ScrollView
                  style={styles.mapSheetList}
                  nestedScrollEnabled
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                >
                  {mapVenues.map((item) => (
                    <View key={item.key}>{renderVenue({ item })}</View>
                  ))}
                  {mapVenues.length === 0 && !nearby.loading ? (
                    <AppText
                      variant="body"
                      color="textSecondary"
                      align="center"
                      style={styles.mapResultsEmpty}
                    >
                      {mapActiveOnly
                        ? 'Şu an burada olan mekân yok — filtreyi kapatmayı dene.'
                        : nearby.loading
                          ? 'Mekânlar yükleniyor…'
                          : 'Bu mesafede mekân bulunamadı.'}
                    </AppText>
                  ) : null}
                </ScrollView>
              ) : null}
            </View>
          ) : null}

          {searching ? (
            <View
              style={[
                styles.mapResults,
                {
                  backgroundColor: theme.colors.surface,
                  borderTopColor: theme.colors.border,
                  paddingBottom: insets.bottom + 12,
                },
              ]}
            >
              <ScrollView
                style={styles.mapResultsScroll}
                nestedScrollEnabled
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                {venues.map((item) => (
                  <View key={item.key}>{renderVenue({ item })}</View>
                ))}
                {venues.length === 0 &&
                !nearby.loading &&
                !(searching && externalSearch.loading) ? (
                  <AppText
                    variant="body"
                    color="textSecondary"
                    align="center"
                    style={styles.mapResultsEmpty}
                  >
                    Bu isimde mekân bulunamadı — yazdıkça yeniden aranır.
                  </AppText>
                ) : null}
              </ScrollView>
            </View>
          ) : null}
        </View>
      );
    }

    return (
      <Screen>
        <ScreenHeader
          title="Ben Buradayım"
          subtitle="Mekânları keşfet, check-in yap"
          onBack={router.canGoBack() ? () => router.back() : undefined}
        />
        <View style={[styles.segRow, { backgroundColor: theme.colors.surfaceMuted }]}>
          {segBtn('near', 'Yakınımda', 'radio-outline')}
          {segBtn('map', 'Harita', 'map-outline')}
        </View>
        {discoverTab === 'near' ? (
          <ScrollView
            contentContainerStyle={styles.discoverBody}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {locationState === 'granted' || searchPoint ? (
              <LinearGradient
                colors={[theme.gradients.aurora[0], theme.gradients.aurora[1]]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={[styles.heroCard, theme.shadows.card]}
              >
                <View style={styles.heroBadgeWrap}>
                  <Animated.View
                    style={[
                      styles.heroPulse,
                      {
                        opacity: pulse.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0.5, 0],
                        }),
                        transform: [
                          {
                            scale: pulse.interpolate({
                              inputRange: [0, 1],
                              outputRange: [1, 2],
                            }),
                          },
                        ],
                      },
                    ]}
                  />
                  <View style={styles.heroBadge}>
                    <Ionicons name="navigate" size={15} color="#FFFFFF" />
                  </View>
                </View>
                <View style={styles.heroText}>
                  <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={1}>
                    {searchPoint
                      ? `${displayDistrict ?? 'Seçtiğin nokta'} civarında arıyorsun`
                      : displayDistrict
                        ? `${displayDistrict} civarındasın`
                        : 'Konumun kullanılıyor'}
                  </AppText>
                  <AppText
                    variant="caption"
                    color="rgba(255,255,255,0.82)"
                    numberOfLines={1}
                  >
                    {[
                      area?.neighborhood,
                      `${venues.length} mekân`,
                      liveTotal > 0 ? `${liveTotal} kişi şu an aktif` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </AppText>
                </View>
                {searchPoint ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Konumuma dön"
                    onPress={() => {
                      haptics.tap();
                      setSearchPoint(null);
                      setCameraMoved(null);
                    }}
                    style={({ pressed }) => [
                      styles.heroCta,
                      { opacity: pressed ? 0.85 : 1 },
                    ]}
                  >
                    <Ionicons name="locate" size={13} color={theme.colors.primary} />
                    <AppText variant="caption" color="primary" style={styles.checkinCtaText}>
                      Konumum
                    </AppText>
                  </Pressable>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Durumunu paylaş"
                    onPress={() => {
                      haptics.tap();
                      setView('compose');
                    }}
                    style={({ pressed }) => [
                      styles.heroCta,
                      { opacity: pressed ? 0.85 : 1 },
                    ]}
                  >
                    <Ionicons name="radio" size={13} color={theme.colors.primary} />
                    <AppText variant="caption" color="primary" style={styles.checkinCtaText}>
                      Paylaş
                    </AppText>
                  </Pressable>
                )}
              </LinearGradient>
            ) : (
              <View
                style={[
                  styles.heroCard,
                  { backgroundColor: theme.colors.surface },
                  theme.shadows.xs,
                ]}
              >
                {locationState === 'loading' ? (
                  <>
                    <ActivityIndicator size="small" color={theme.colors.primary} />
                    <View style={styles.heroText}>
                      <AppText variant="bodyStrong">Konumun bulunuyor…</AppText>
                      <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                        Yakın mekânlar hazırlanıyor
                      </AppText>
                    </View>
                  </>
                ) : (
                  <>
                    <View
                      style={[
                        styles.heroBadge,
                        { backgroundColor: theme.colors.surfaceMuted },
                      ]}
                    >
                      <Ionicons
                        name="location-outline"
                        size={16}
                        color={theme.colors.textTertiary}
                      />
                    </View>
                    <View style={styles.heroText}>
                      <AppText variant="bodyStrong">Konum kapalı</AppText>
                      <AppText variant="caption" color="textSecondary" numberOfLines={2}>
                        Çevrendeki işletmeler için konumunu aç ya da adıyla ara
                      </AppText>
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Konumu aç"
                      onPress={() => void requestLocation()}
                      style={({ pressed }) => [
                        styles.heroCta,
                        {
                          backgroundColor: theme.colors.primarySoft,
                          opacity: pressed ? 0.8 : 1,
                        },
                      ]}
                    >
                      <Ionicons name="locate" size={13} color={theme.colors.primary} />
                      <AppText variant="caption" color="primary" style={styles.checkinCtaText}>
                        Aç
                      </AppText>
                    </Pressable>
                  </>
                )}
              </View>
            )}

            <TextField
              placeholder="Mekân veya adres ara…"
              value={query}
              onChangeText={setQuery}
              leftIcon="search-outline"
            />

            {!searching ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Canlı mekânları aç"
                onPress={() => {
                  haptics.tap();
                  router.push('/checkins' as never);
                }}
                style={({ pressed }) => [
                  styles.livePeek,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.border,
                    opacity: pressed ? 0.85 : 1,
                  },
                  theme.shadows.xs,
                ]}
              >
                <View
                  style={[
                    styles.livePeekIcon,
                    { backgroundColor: theme.colors.successSoft },
                  ]}
                >
                  <Ionicons name="people" size={15} color={theme.colors.success} />
                </View>
                <View style={styles.livePeekText}>
                  <AppText variant="bodyStrong" numberOfLines={1}>
                    Canlı Mekânlar
                  </AppText>
                  <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                    {liveTotal > 0
                      ? `Şu an ${liveTotal} kişi aktif · kim nerede gör`
                      : 'Hangi mekânda kimler var gör'}
                  </AppText>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={15}
                  color={theme.colors.textTertiary}
                />
              </Pressable>
            ) : null}

            {!searching ? (
              <>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.filterRow}
                  keyboardShouldPersistTaps="handled"
                >
                  {DISCOVER_CATEGORIES.map((item) => {
                    const active =
                      item.key === 'diger' ? cats.length === 0 : cats.includes(item.key);
                    return (
                      <Pressable
                        key={item.key}
                        accessibilityRole="button"
                        accessibilityLabel={`Kategori ${item.label}`}
                        accessibilityState={{ selected: active }}
                        onPress={() => toggleDiscoverCategory(item.key)}
                        style={({ pressed }) => [
                          styles.catChip,
                          {
                            backgroundColor: active
                              ? item.color
                              : theme.colors.surfaceMuted,
                            opacity: pressed ? 0.85 : 1,
                          },
                        ]}
                      >
                        <Ionicons
                          name={item.icon as never}
                          size={14}
                          color={active ? '#FFFFFF' : item.color}
                        />
                        <AppText
                          variant="caption"
                          numberOfLines={1}
                          style={{
                            color: active ? '#FFFFFF' : theme.colors.text,
                            fontWeight: '600',
                          }}
                        >
                          {item.label}
                        </AppText>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.filterRow}
                  keyboardShouldPersistTaps="handled"
                >
                  {CHECKIN_RADIUS_OPTIONS.map(radiusChip)}
                </ScrollView>
              </>
            ) : null}

            {!searching ? (
              <View style={styles.nearStatusRow}>
                <View style={styles.statusLeft}>
                  <View
                    style={[
                      styles.statusDot,
                      {
                        backgroundColor: nearby.loading
                          ? theme.colors.warning
                          : theme.colors.success,
                      },
                    ]}
                  />
                  <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                    {nearby.loading
                      ? 'Çevre taranıyor…'
                      : `${venues.length} mekân${nearby.effectiveRadius ? ` · ${formatDistance(nearby.effectiveRadius)}` : ''}`}
                  </AppText>
                </View>
                {searchPoint ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Konumuma dön"
                    onPress={() => {
                      haptics.tap();
                      setSearchPoint(null);
                      setCameraMoved(null);
                    }}
                    style={({ pressed }) => [
                      styles.toggleButton,
                      { backgroundColor: theme.colors.primarySoft, opacity: pressed ? 0.7 : 1 },
                    ]}
                  >
                    <Ionicons name="locate-outline" size={13} color={theme.colors.primary} />
                    <AppText variant="caption" color="primary">
                      Konumum
                    </AppText>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Harita görünümü"
                  onPress={() => {
                    haptics.tap();
                    setDiscoverTab('map');
                  }}
                  style={({ pressed }) => [
                    styles.mapLink,
                    { opacity: pressed ? 0.6 : 1 },
                  ]}
                >
                  <Ionicons name="map-outline" size={13} color={theme.colors.primary} />
                  <AppText variant="caption" color="primary">
                    Harita
                  </AppText>
                </Pressable>
              </View>
            ) : null}

            {searching ? (
              <>
                {venues.length > 0 ? (
                  <View style={styles.resultList}>
                    <View style={styles.railHeader}>
                      <Ionicons
                        name="storefront-outline"
                        size={14}
                        color={theme.colors.textSecondary}
                      />
                      <AppText variant="bodyStrong">Mekânlar</AppText>
                      <AppText variant="caption" color="textTertiary">
                        {venues.length}
                      </AppText>
                    </View>
                    {venues.map((item) => (
                      <View key={item.key}>{renderVenue({ item })}</View>
                    ))}
                  </View>
                ) : null}
                {venues.length === 0 && externalSearch.loading ? (
                  <View style={styles.skeletonList}>
                    {[0, 1, 2].map((index) => (
                      <View key={index} style={styles.skeletonRow}>
                        <SkeletonBlock
                          style={[
                            styles.venueThumb,
                            { backgroundColor: theme.colors.surfaceMuted },
                          ]}
                        />
                        <View style={styles.skeletonText}>
                          <SkeletonBlock
                            style={{
                              width: '55%',
                              height: 13,
                              borderRadius: 6,
                              backgroundColor: theme.colors.surfaceMuted,
                            }}
                          />
                          <SkeletonBlock
                            style={{
                              width: '80%',
                              height: 10,
                              borderRadius: 5,
                              backgroundColor: theme.colors.surfaceMuted,
                            }}
                          />
                        </View>
                      </View>
                    ))}
                  </View>
                ) : null}

                {geoResults.length > 0 ? (
                  <View style={styles.resultList}>
                    <View style={styles.railHeader}>
                      <Ionicons
                        name="map-outline"
                        size={14}
                        color={theme.colors.textSecondary}
                      />
                      <AppText variant="bodyStrong">Adresler ve bölgeler</AppText>
                    </View>
                    {geoResults.map((item) => geoRow(item))}
                  </View>
                ) : null}

                {venues.length === 0 &&
                geoResults.length === 0 &&
                !externalSearch.loading ? (
                  <View style={styles.stateBox}>
                    <Ionicons
                      name="search-outline"
                      size={26}
                      color={theme.colors.textTertiary}
                    />
                    <AppText variant="body" color="textSecondary" style={styles.stateText}>
                      Bu isimde sonuç bulunamadı — yazdıkça yeniden aranır.
                    </AppText>
                  </View>
                ) : null}

                {/* Herhangi bir işletme: haritada tam konumunu işaretleyip ekleme */}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="İşletmeni ekle"
                  onPress={() => {
                    haptics.tap();
                    setSuggestOpen(true);
                  }}
                  style={({ pressed }) => [
                    styles.addBizRow,
                    { backgroundColor: theme.colors.accentSoft, opacity: pressed ? 0.85 : 1 },
                  ]}
                >
                  <View style={[styles.geoIcon, { backgroundColor: theme.colors.surface }]}>
                    <Ionicons name="add-circle" size={18} color={theme.colors.accent} />
                  </View>
                  <View style={styles.geoText}>
                    <AppText variant="bodyStrong" color="accent" numberOfLines={1}>
                      İşletmeni ekle
                    </AppText>
                    <AppText variant="caption" color="textSecondary" numberOfLines={2}>
                      Aradığın yer listede yoksa haritada tam konumunu işaretleyip ekle
                    </AppText>
                  </View>
                  <Ionicons name="chevron-forward" size={15} color={theme.colors.accent} />
                </Pressable>
              </>
            ) : venues.length > 0 ? (
              <View style={styles.railSection}>
                <View style={styles.railHeader}>
                  <Ionicons
                    name="navigate-outline"
                    size={14}
                    color={theme.colors.textSecondary}
                  />
                  <AppText variant="bodyStrong">En yakın mekânlar</AppText>
                  <AppText variant="caption" color="textTertiary">
                    {venues.length}
                  </AppText>
                  <View style={styles.railHeaderSpacer} />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Mekânları haritada gör"
                    hitSlop={6}
                    onPress={() => {
                      haptics.tap();
                      setDiscoverTab('map');
                    }}
                    style={({ pressed }) => [{ opacity: pressed ? 0.6 : 1 }]}
                  >
                    <AppText variant="caption" color="primary">
                      Haritada gör
                    </AppText>
                  </Pressable>
                </View>
                <FlatList
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  data={venues.slice(0, 20)}
                  keyExtractor={(v) => v.key}
                  renderItem={({ item }) => nearCard(item)}
                  contentContainerStyle={styles.railList}
                  ListFooterComponent={mapPeek}
                  keyboardShouldPersistTaps="handled"
                />
              </View>
            ) : locationState === 'loading' || nearby.loading ? (
              <View style={styles.railSkeletonRow}>
                {[0, 1, 2].map((index) => (
                  <SkeletonBlock
                    key={index}
                    style={[
                      styles.nearCardSkel,
                      { backgroundColor: theme.colors.surfaceMuted },
                    ]}
                  />
                ))}
              </View>
            ) : locationState === 'granted' ? (
              <View style={styles.stateBox}>
                <Ionicons name="map-outline" size={26} color={theme.colors.textTertiary} />
                <AppText variant="body" color="textSecondary" style={styles.stateText}>
                  Aradığın yer Trabzone’da yok mu?
                </AppText>
                <Button
                  label="Yeni Mekân Ekle"
                  variant="ghost"
                  leftIcon={
                    <Ionicons
                      name="add-circle-outline"
                      size={16}
                      color={theme.colors.primary}
                    />
                  }
                  onPress={() => setSuggestOpen(true)}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Önerilerimi gör"
                  onPress={() => router.push('/places/my-suggestions' as never)}
                  hitSlop={6}
                >
                  <AppText variant="caption" color="primary">
                    Önerilerimi görüntüle
                  </AppText>
                </Pressable>
              </View>
            ) : null}

            {!searching ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Durumunu paylaş"
                  onPress={() => {
                    haptics.tap();
                    setView('compose');
                  }}
                  style={({ pressed }) => [
                    styles.browseRow,
                    { borderColor: theme.colors.border, opacity: pressed ? 0.8 : 1 },
                  ]}
                >
                  <Ionicons name="radio-outline" size={16} color={theme.colors.primary} />
                  <AppText variant="caption" color="primaryDeep" style={{ flex: 1 }}>
                    Durumunu paylaş — mekân seç ya da konumsuz devam et
                  </AppText>
                  <Ionicons name="chevron-forward" size={14} color={theme.colors.primary} />
                </Pressable>

                {nearPeople.length > 0 ? (
              <View style={styles.railSection}>
                <View style={styles.railHeader}>
                  <Ionicons name="people-outline" size={14} color={theme.colors.textSecondary} />
                  <AppText variant="bodyStrong">Yakınındaki aktiviteler</AppText>
                </View>
                <FlatList
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  data={nearPeople}
                  keyExtractor={(e) => e.post.id}
                  contentContainerStyle={styles.railList}
                  renderItem={({ item: e }) => {
                    const name =
                      [e.post.author_first_name, e.post.author_last_name].filter(Boolean).join(' ') ||
                      (e.post.author_username ? `@${e.post.author_username}` : 'Kullanıcı');
                    const first = e.activity?.items?.[0];
                    return (
                      <Pressable
                        onPress={() =>
                          e.post.author_username
                            ? router.push(`/profile/${e.post.author_username}` as never)
                            : null
                        }
                        style={[
                          styles.personCardD,
                          { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
                        ]}
                      >
                        <Avatar
                          uri={mediaPublicUrl('avatar', e.post.author_avatar_path)}
                          name={name}
                          size={38}
                          recycleKey={e.post.author_id}
                        />
                        <AppText variant="caption" numberOfLines={1} style={styles.personNameD}>
                          {name}
                        </AppText>
                        {first ? (
                          <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                            {first.emoji ? `${first.emoji} ` : ''}{first.label}
                          </AppText>
                        ) : null}
                        {e.activity?.place_name ? (
                          <AppText variant="caption" color="primaryDeep" numberOfLines={1}>
                            {e.activity.place_name}
                          </AppText>
                        ) : null}
                      </Pressable>
                    );
                  }}
                />
              </View>
            ) : null}

                {rail('Hareketli mekânlar', 'flame-outline', discActive.data ?? [])}
                {rail('Bağlantılarının olduğu mekânlar', 'people-circle-outline', discFriends.data ?? [])}
                {rail('Yeni keşfedilenler', 'sparkles-outline', discNew.data ?? [])}
              </>
            ) : null}
          </ScrollView>
        ) : (
          <View style={styles.discoverPanelWrap}>{venuePicker}</View>
        )}
        <PlaceSuggestModal
          visible={suggestOpen}
          initial={effectiveCenter ?? null}
          onClose={() => setSuggestOpen(false)}
          onSubmitted={() => setSuggestOpen(false)}
        />
      </Screen>
    );
  }

  const suggestModal = (
    <PlaceSuggestModal
      visible={suggestOpen}
      initial={effectiveCenter ?? null}
      onClose={() => setSuggestOpen(false)}
      onSubmitted={() => setSuggestOpen(false)}
    />
  );

  // Mekân seçim paneli kendi içinde tam boyutlanır: başlık sabit, liste
  // panelin kalanını doldurur ve içeride kayar (iç içe scroll yok).
  if (step === 'venue') {
    const mapFull = mapMode && effectiveCenter;
    return (
      <Screen>
        <ScreenHeader
          title="Ben Buradayım"
          subtitle={mapFull ? 'Haritadan mekân seç' : 'Bulunduğun mekânı seç'}
          onBack={() => {
            if (mapFull) {
              // Haritadan seçim yapmadan çıkış: listeye geri döner.
              setMapMode(false);
              setMapPicked(null);
            } else {
              setStep('compose');
            }
          }}
        />
        {mapFull ? (
          /* Tam ekran harita: mekân işaretlerine dokununca altta seçim
             kartı açılır; üst geri tuşu seçim yapmadan çıkar. */
          <View style={styles.fullMap}>
            <MapCanvas
              initialCamera={{ lat: effectiveCenter.lat, lng: effectiveCenter.lng, zoom: 15 }}
              markers={allMapMarkers}
              userLocation={coords ?? effectiveCenter}
              focus={mapFocus}
              dark={theme.scheme === 'dark'}
              onMarkerPress={(point) => {
                const checkin = (point.meta?.entry as ActivityEntry | undefined) ?? null;
                if (checkin) {
                  openCheckinPoint(checkin);
                  return;
                }
                if (point.meta?.group) {
                  openCheckinGroup(point);
                  return;
                }
                const picked = (point.meta?.venue as NearbyVenue | undefined) ?? null;
                setMapPicked(picked);
              }}
              onCameraChange={handleCameraChange}
            />
            {cameraMoved ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Bu alanda ara"
                onPress={searchThisArea}
                style={({ pressed }) => [
                  styles.areaPill,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.border,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}
              >
                <Ionicons name="search" size={13} color={theme.colors.primary} />
                <AppText variant="caption" color="primary">
                  Bu alanda ara
                </AppText>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Listeye dön"
              onPress={() => {
                haptics.tap();
                setMapMode(false);
                setMapPicked(null);
              }}
              style={({ pressed }) => [
                styles.mapBackFab,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.border,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}
            >
              <Ionicons name="list" size={17} color={theme.colors.primary} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Konumuma git"
              onPress={() => void locateMe()}
              style={({ pressed }) => [
                styles.locateFab,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.border,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}
            >
              <Ionicons name="locate" size={18} color={theme.colors.primary} />
            </Pressable>
            {!searching && nearby.loading ? (
              <View
                style={[
                  styles.mapScanning,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.border,
                  },
                ]}
                pointerEvents="none"
              >
                <ActivityIndicator size="small" color={theme.colors.primary} />
                <AppText variant="caption" color="textSecondary">
                  Çevre taranıyor…
                </AppText>
              </View>
            ) : null}
            {mapPicked ? (
              /* Marker seçimi: kompakt alt kart — bilgi + check-in + kapat. */
              <View
                style={[
                  styles.mapPickCard,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.border,
                  },
                  theme.shadows.card,
                ]}
              >
                <LinearGradient
                  colors={[venueGradient(mapPicked.key)[0], venueGradient(mapPicked.key)[1]]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.venueThumb}
                >
                  {(() => {
                    const thumb = mapPicked.coverPath
                      ? publicMediaUrl('place-media', mapPicked.coverPath)
                      : null;
                    return thumb ? (
                      <UIImage
                        source={{ uri: thumb }}
                        style={StyleSheet.absoluteFill}
                        contentFit="cover"
                        recycleKey={mapPicked.key}
                      />
                    ) : (
                      <Ionicons
                        name={(mapPicked.icon as never) || 'location'}
                        size={20}
                        color="#FFFFFF"
                      />
                    );
                  })()}
                </LinearGradient>
                <View style={styles.flex}>
                  <AppText variant="bodyStrong" numberOfLines={1}>
                    {mapPicked.name}
                  </AppText>
                  <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                    {[
                      mapPicked.categoryLabel,
                      mapPicked.district,
                      mapPicked.distanceM >= 0 ? formatDistance(mapPicked.distanceM) : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </AppText>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${mapPicked.name} mekânını seç`}
                  onPress={() => void selectVenue(mapPicked)}
                  style={({ pressed }) => [
                    styles.checkinCta,
                    { backgroundColor: theme.colors.primary, opacity: pressed ? 0.8 : 1 },
                  ]}
                >
                  <Ionicons name="location" size={11} color={theme.colors.onPrimary} />
                  <AppText variant="caption" color="#FFFFFF" style={styles.checkinCtaText}>
                    Check-in
                  </AppText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Seçimi kapat"
                  hitSlop={8}
                  onPress={() => setMapPicked(null)}
                >
                  <Ionicons name="close" size={18} color={theme.colors.textTertiary} />
                </Pressable>
              </View>
            ) : (
              <View
                style={[
                  styles.mapHintPill,
                  { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
                ]}
                pointerEvents="none"
              >
                <Ionicons name="hand-left-outline" size={13} color={theme.colors.textSecondary} />
                <AppText variant="caption" color="textSecondary">
                  Bir mekân işaretine dokun — seçmeden çıkmak için sol üstteki geri.
                </AppText>
              </View>
            )}
          </View>
        ) : (
          /* Klavye açıkken liste sonuçların altında kalmaz; panel daralır. */
          <KeyboardAvoidingView
            style={styles.venueHost}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            {venuePicker}
          </KeyboardAvoidingView>
        )}
        {suggestModal}
      </Screen>
    );
  }

  return (
    <Screen
      scroll
      edges={['left', 'right', 'bottom']}
      contentContainerStyle={styles.composeBody}
      footer={
        <View
          style={[
            styles.composeFooter,
            { backgroundColor: theme.colors.background, borderTopColor: theme.colors.divider },
          ]}
        >
          <Button
            label={busy ? 'Paylaşılıyor…' : venue ? 'Check-in yap' : 'Paylaş'}
            loading={busy}
            onPress={() => void submit()}
            fullWidth
            leftIcon={
              <Ionicons
                name={venue ? 'location' : 'radio'}
                size={17}
                color={theme.colors.onPrimary}
              />
            }
          />
        </View>
      }
    >
      <ScreenHeader
        title="Ben Buradayım"
        subtitle="Durumunu paylaş"
        onBack={() => setView('discover')}
      />

      {/* Hero — canlı gradient; konum bağlamı içindeki yarı saydam chip'te */}
      <LinearGradient
        colors={['#12275E', theme.colors.primaryDeep, theme.colors.primary, '#5B4BE8']}
        locations={[0, 0.45, 0.8, 1]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.composeHero}
      >
        <View style={[styles.composeHeroOrb, styles.composeHeroOrbA]} pointerEvents="none" />
        <View style={[styles.composeHeroOrb, styles.composeHeroOrbB]} pointerEvents="none" />

        <View style={styles.composeHeroIcon}>
          <Ionicons name="radio" size={22} color="#FFFFFF" />
        </View>
        <AppText variant="h2" color="#FFFFFF" align="center">
          Sesini paylaş
        </AppText>
        <AppText
          variant="body"
          color="rgba(255,255,255,0.82)"
          align="center"
          style={styles.composeHeroSub}
        >
          Neredesin, ne yapıyorsun — paylaştığında haritada görünürsün.
        </AppText>

        {venue ? (
          <View style={styles.composeHeroVenue}>
            <Ionicons name="location" size={16} color="#FFFFFF" />
            <View style={styles.venueChipText}>
              <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={1}>
                {venue.name}
              </AppText>
              <AppText variant="caption" color="rgba(255,255,255,0.7)">
                Buraya check-in yapıyorsun
              </AppText>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Mekânı değiştir"
              onPress={() => setStep('venue')}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            >
              <AppText variant="caption" color="#FFFFFF">
                Değiştir
              </AppText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Mekânı kaldır"
              onPress={() => setVenue(null)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            >
              <Ionicons name="close" size={16} color="rgba(255,255,255,0.8)" />
            </Pressable>
          </View>
        ) : shareLocation ? (
          <View style={styles.composeHeroVenue}>
            <Ionicons name="navigate" size={16} color="#FFFFFF" />
            <View style={styles.venueChipText}>
              <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={1}>
                Yaklaşık konumun
              </AppText>
              <AppText variant="caption" color="rgba(255,255,255,0.7)">
                Koordinatların paylaşılacak (~110 m)
              </AppText>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Konumunu değiştir"
              onPress={() => {
                setShareLocation(false);
                setStep('venue');
              }}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            >
              <AppText variant="caption" color="#FFFFFF">
                Değiştir
              </AppText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Konumu kaldır"
              onPress={() => setShareLocation(false)}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
            >
              <Ionicons name="close" size={16} color="rgba(255,255,255,0.8)" />
            </Pressable>
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Konum ekle"
            onPress={() => setStep('venue')}
            style={({ pressed }) => [styles.composeHeroVenue, { opacity: pressed ? 0.8 : 1 }]}
          >
            <Ionicons name="location-outline" size={16} color="#FFFFFF" />
            <View style={styles.venueChipText}>
              <AppText variant="body" color="#FFFFFF">
                Konum ekle
              </AppText>
              <AppText variant="caption" color="rgba(255,255,255,0.7)">
                {"Mekân check-in'i ya da yaklaşık konumun"}
              </AppText>
            </View>
            <Ionicons name="chevron-forward" size={15} color="rgba(255,255,255,0.8)" />
          </Pressable>
        )}
      </LinearGradient>

          <View style={styles.field}>
            <AppText variant="bodyStrong">Ne yapıyorsun?</AppText>
            <TextField
              placeholder="Örn: Kahvedeyim, yanında arkadaşımla sohbet ediyorum"
              value={activityText}
              onChangeText={setActivityText}
            />
            <AppText variant="caption" color="textTertiary">
              Virgülle birden fazla aktivite yazabilirsin (en fazla {ACTIVITY_MAX_ITEMS}).
            </AppText>
          </View>

          <View style={styles.field}>
            <AppText variant="bodyStrong">İstersen bir şeyler yaz</AppText>
            <TextField
              placeholder="İstediğin gibi yaz… Örn: Çay var; katılmak isteyen?"
              value={body}
              onChangeText={setBody}
              multiline
              style={styles.bodyInput}
            />
          </View>

          <View style={styles.field}>
            <AppText variant="bodyStrong">Medya (isteğe bağlı)</AppText>
            {asset ? (
              <View style={styles.assetRow}>
                {asset.mediaType === 'video' ? (
                  <VideoThumbnail
                    posterUri={assetPoster?.for === asset.uri ? assetPoster.uri : null}
                    style={styles.assetThumb}
                  />
                ) : (
                  <UIImage source={{ uri: asset.uri }} style={styles.assetThumb} contentFit="cover" />
                )}
                <View style={styles.assetText}>
                  <AppText variant="caption" numberOfLines={1}>
                    {asset.fileName ?? 'medya'}
                  </AppText>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Medyayı kaldır"
                  onPress={() => setAsset(null)}
                  style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                >
                  <Ionicons name="close-circle" size={20} color={theme.colors.textTertiary} />
                </Pressable>
              </View>
            ) : (
              <View style={styles.mediaRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Fotoğraf ekle"
                  onPress={() => void pickAsset('image')}
                  style={({ pressed }) => [
                    styles.mediaButton,
                    { backgroundColor: theme.colors.surfaceMuted, opacity: pressed ? 0.8 : 1 },
                  ]}
                >
                  <Ionicons name="image-outline" size={18} color={theme.colors.primary} />
                  <AppText variant="caption" color="primary">
                    Fotoğraf
                  </AppText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Video ekle"
                  onPress={() => void pickAsset('video')}
                  style={({ pressed }) => [
                    styles.mediaButton,
                    { backgroundColor: theme.colors.surfaceMuted, opacity: pressed ? 0.8 : 1 },
                  ]}
                >
                  <Ionicons name="videocam-outline" size={18} color={theme.colors.primary} />
                  <AppText variant="caption" color="primary">
                    Video
                  </AppText>
                </Pressable>
              </View>
            )}
          </View>

          <View style={styles.field}>
            <AppText variant="bodyStrong">Süre</AppText>
            <View style={styles.durationRow}>
              {ACTIVITY_DURATIONS.map((option) => (
                <Pressable
                  key={option.minutes}
                  accessibilityRole="button"
                  accessibilityLabel={`Süre ${option.label}`}
                  onPress={() => {
                    haptics.tap();
                    setDuration(option.minutes);
                  }}
                  style={[
                    styles.chip,
                    {
                      backgroundColor:
                        duration === option.minutes
                          ? theme.colors.primary
                          : theme.colors.surfaceMuted,
                    },
                  ]}
                >
                  <AppText
                    variant="caption"
                    style={{
                      color:
                        duration === option.minutes ? theme.colors.onPrimary : theme.colors.text,
                    }}
                  >
                    {option.label}
                  </AppText>
                </Pressable>
              ))}
            </View>
          </View>

          <View style={styles.field}>
            <AppText variant="bodyStrong">Kimler görsün?</AppText>
            <View style={styles.durationRow}>
              {(
                [
                  { key: 'public', label: 'Herkese açık' },
                  { key: 'followers', label: 'Bağlantılar' },
                ] as const
              ).map((option) => (
                <Pressable
                  key={option.key}
                  accessibilityRole="button"
                  accessibilityLabel={option.label}
                  onPress={() => {
                    haptics.tap();
                    setVisibility(option.key);
                  }}
                  style={[
                    styles.chip,
                    styles.chipFlex,
                    {
                      backgroundColor:
                        visibility === option.key
                          ? theme.colors.primary
                          : theme.colors.surfaceMuted,
                    },
                  ]}
                >
                  <AppText
                    variant="caption"
                    style={{
                      color:
                        visibility === option.key ? theme.colors.onPrimary : theme.colors.text,
                    }}
                  >
                    {option.label}
                  </AppText>
                </Pressable>
              ))}
            </View>
          </View>

          <View
            style={[
              styles.switchRow,
              { borderColor: theme.colors.border, borderRadius: theme.radius.md },
            ]}
          >
            <View style={styles.switchText}>
              <AppText variant="body">Profilde gizle</AppText>
              <AppText variant="caption" color="textTertiary">
                Mekânda görünürsün ama profil geçmişinde listelenmez
              </AppText>
            </View>
            <Switch
              value={hideProfile}
              onValueChange={setHideProfile}
              trackColor={{ true: theme.colors.primary }}
            />
          </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  // --- Ben Buradayım 2.0 keşif görünümü ---
  segRow: {
    flexDirection: 'row',
    gap: 4,
    marginBottom: 8,
    borderRadius: 12,
    padding: 3,
  },
  segChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 7,
    borderRadius: 9,
  },
  discoverPanelWrap: { flex: 1, paddingBottom: 12 },
  venueHost: { flex: 1, paddingBottom: 12 },
  // Yüzen tab kapsülü içerik üstünde durur; son satırlar altında kalmasın.
  discoverBody: { paddingTop: 4, paddingBottom: 32, gap: 12 },
  heroCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 13,
    overflow: 'hidden',
  },
  heroBadgeWrap: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroPulse: {
    position: 'absolute',
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.35)',
  },
  heroBadge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.24)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroText: { flex: 1, gap: 2 },
  heroCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
  },
  catChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 999,
  },
  nearCard: {
    width: 168,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  nearPeek: { alignItems: 'center', justifyContent: 'center', gap: 8, padding: 14 },
  nearThumb: {
    height: 92,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  nearLive: {
    position: 'absolute',
    top: 6,
    left: 6,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  nearLiveText: { color: '#FFFFFF', fontSize: 9, fontWeight: '800' },
  nearBusy: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nearBody: { padding: 10, gap: 4 },
  nearFoot: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  nearCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
  },
  nearCardSkel: { width: 168, height: 158, borderRadius: 16 },
  railSkeletonRow: { flexDirection: 'row', gap: 10 },
  railHeaderSpacer: { flex: 1 },
  resultList: { gap: 8 },
  geoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  geoIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  geoText: { flex: 1, gap: 1 },
  addBizRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    padding: 12,
  },
  nearStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  mapLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  panelFull: { flex: 1, maxHeight: undefined },
  railSection: { marginBottom: 16 },
  railHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  railList: { gap: 10, paddingRight: 8 },
  railCard: {
    width: 210,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    padding: 8,
    gap: 8,
  },
  railThumb: { width: 52, height: 52, borderRadius: 12, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  railLive: {
    position: 'absolute',
    bottom: 3,
    left: 3,
    right: 3,
    borderRadius: 6,
    paddingVertical: 1,
    alignItems: 'center',
  },
  railLiveText: { color: '#fff', fontSize: 8, fontWeight: '700' },
  railBody: { flex: 1, gap: 2 },
  railMeta: { flexDirection: 'row', gap: 8 },
  railCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 999,
  },
  personCardD: {
    width: 112,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    alignItems: 'center',
    gap: 4,
  },
  personNameD: { fontWeight: '600' },
  browseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 4,
  },

  searchBox: { paddingHorizontal: 20, paddingBottom: 10 },
  venuePanel: { flex: 1, gap: 10 },
  locMini: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingVertical: 2,
    paddingHorizontal: 2,
  },
  locMiniIcon: {
    width: 26,
    height: 26,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  locMiniBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  searchRowWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  flex: { flex: 1 },
  filterBtn: {
    width: 42,
    height: 42,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterDot: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  filterPanel: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    gap: 8,
  },
  seeAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  pickRailWrap: { flex: 1 },
  suggestListContent: { gap: 10, paddingBottom: 8 },
  suggestList: { gap: 8 },
  panelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 24,
  },
  quickRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  quickBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  quickBtnText: { fontWeight: '600' },
  meterRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  filterRow: { gap: 8, paddingRight: 12, alignItems: 'center' },
  filterChip: {
    height: 32,
    paddingHorizontal: 13,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  panelToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  panelListBox: { flex: 1, minHeight: 0 },
  panelList: { gap: 6, flexGrow: 1, paddingBottom: 2 },
  // Harita görünümü panelin kalan alanını doldurur; liste ile aynı
  // flex davranışı sayesinde küçük bir kutu gibi kalmaz.
  panelMap: { flex: 1, minHeight: 280, borderRadius: 14, overflow: 'hidden' },
  fullMap: { flex: 1 },
  mapBackFab: {
    position: 'absolute',
    top: 12,
    right: 12,
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mapPickCard: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  mapHintPill: {
    position: 'absolute',
    left: 24,
    right: 24,
    bottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  chips: { paddingHorizontal: 20, gap: 8, paddingBottom: 8 },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipFlex: { flex: 1 },
  viewToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 8,
    gap: 8,
  },
  statusLeft: { flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  checkinCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
  },
  checkinCtaText: { fontWeight: '700' },
  livePeek: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  livePeekIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  livePeekText: { flex: 1, gap: 1 },
  skeletonList: { gap: 10 },
  skeletonRow: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 4 },
  skeletonText: { flex: 1, gap: 7 },
  toggleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
  },
  list: { paddingHorizontal: 20, gap: 8, paddingBottom: 32, flexGrow: 1 },
  venueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  venueThumb: {
    width: 46,
    height: 46,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  thumbLive: {
    position: 'absolute',
    top: 5,
    right: 5,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  thumbLiveText: { color: '#FFFFFF', fontSize: 10, fontWeight: '700' },
  venueMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  nowPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
  },
  venueText: { flex: 1, gap: 2 },
  venueNameRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  venueName: { flexShrink: 1 },
  activeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
  },
  activeDot: { width: 6, height: 6, borderRadius: 3 },
  mapWrap: { flex: 1, margin: 12, borderRadius: 16, overflow: 'hidden' },
  areaPill: {
    position: 'absolute',
    top: 12,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  locateFab: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  mapScreen: { flex: 1, backgroundColor: '#000' },
  mapFallback: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 32,
    backgroundColor: '#0B1220',
  },
  mapTopBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 8,
  },
  mapSearch: { flex: 1 },
  mapFilterCard: {
    position: 'absolute',
    left: 12,
    right: 12,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    gap: 10,
    zIndex: 3,
  },
  mapAreaPill: {
    position: 'absolute',
    bottom: 62,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    zIndex: 2,
  },
  mapResults: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: '58%',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
    zIndex: 4,
  },
  mapResultsScroll: { flexGrow: 0 },
  mapResultsEmpty: { paddingVertical: 28 },
  mapScanning: {
    position: 'absolute',
    top: '38%',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    zIndex: 2,
  },
  mapScanningScreen: { top: '34%' },
  peopleRail: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 5,
  },
  peopleRailContent: {
    gap: 6,
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  personChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 3,
    paddingRight: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  personName: { maxWidth: 76, fontSize: 11 },
  personToggle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  peopleReopen: {
    position: 'absolute',
    right: 10,
    zIndex: 5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  mapQuickRow: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    zIndex: 2,
  },
  mapQuickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  mapQuickArea: { flexShrink: 1 },
  mapQuickDot: { width: 7, height: 7, borderRadius: 4 },
  mapSheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: '42%',
    borderTopWidth: StyleSheet.hairlineWidth,
    zIndex: 3,
  },
  mapSheetHandle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(120,120,128,0.35)',
    marginTop: 8,
    marginBottom: 2,
  },
  mapSheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  mapSheetTitle: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  mapSheetListBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  mapLocateInline: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mapSheetList: { flexGrow: 0 },
  stateBox: { alignItems: 'center', gap: 10, paddingHorizontal: 28, paddingVertical: 20 },
  stateText: { textAlign: 'center' },
  skipRow: { paddingTop: 8, gap: 8, alignItems: 'center' },
  composeBody: { padding: 20, gap: 16, paddingBottom: 32 },
  composeHero: {
    borderRadius: 26,
    paddingVertical: 24,
    paddingHorizontal: 18,
    alignItems: 'center',
    gap: 10,
    overflow: 'hidden',
  },
  composeHeroOrb: {
    position: 'absolute',
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  composeHeroOrbA: { width: 180, height: 180, top: -70, right: -50 },
  composeHeroOrbB: {
    width: 120,
    height: 120,
    bottom: -60,
    left: -40,
    backgroundColor: 'rgba(124,77,255,0.18)',
  },
  composeHeroIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  composeHeroSub: { lineHeight: 21, maxWidth: 320 },
  composeHeroVenue: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 16,
    marginTop: 4,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.3)',
  },
  composeFooter: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 10,
  },
  venueChipText: { flex: 1, gap: 1 },
  field: { gap: 8 },
  bodyInput: { minHeight: 90, textAlignVertical: 'top' },
  mediaRow: { flexDirection: 'row', gap: 10 },
  mediaButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 46,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
  },
  assetRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  assetThumb: { width: 64, height: 40, borderRadius: 8, overflow: 'hidden' },
  assetText: { flex: 1 },
  durationRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    padding: 13,
  },
  switchText: { flex: 1, gap: 2 },
});
