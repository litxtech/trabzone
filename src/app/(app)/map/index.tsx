import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Button } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { useRouter } from '@/utils/router';
import { haptics } from '@/utils/haptics';

import { AreaResultSheet } from '@/features/explore/components/AreaResultSheet';
import { DrawingOverlay } from '@/features/explore/components/DrawingOverlay';
import { ExploreCategoryChips } from '@/features/explore/components/ExploreCategoryChips';
import {
  EMPTY_EXPLORE_FILTERS,
  ExploreFilterSheet,
  type ExploreFilters,
} from '@/features/explore/components/ExploreFilterSheet';
import { PlaceDetailSheet } from '@/features/explore/components/PlaceDetailSheet';
import { PlaceSuggestModal } from '@/features/explore/components/PlaceSuggestModal';
import { SaveAreaSheet } from '@/features/explore/components/SaveAreaSheet';
import { SavedAreasSheet } from '@/features/explore/components/SavedAreasSheet';
import {
  useAreaSearch,
  useDeleteSavedArea,
  useExploreBootstrap,
  useExploreSearch,
  usePlacesMap,
  useRealEstateMap,
  useSaveArea,
  useSavedAreas,
} from '@/features/explore/hooks/use-explore';
import { pointsFromGeometry } from '@/features/explore/services/explore-service';
import type { AreaSearchResult, District, ExploreSearchItem, SavedArea } from '@/features/explore/types';
import { bboxForCamera, polygonClosedGeoJson } from '@/features/explore/utils/geo';
import { markerFromPoint, toMapPoints } from '@/features/explore/utils/markers';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { useHistoryAtlas } from '@/features/history/hooks/use-history';
import { HistoryCapitalSheet } from '@/features/history/components/HistoryCapitalSheet';
import { HistoryPeriodBar } from '@/features/history/components/HistoryPeriodBar';
import { HISTORY_GOLD } from '@/features/history/constants';
import type { HistoryCity } from '@/features/history/types';
import { MapFloatingControls, MapModeChips, type MapControlKey } from '@/features/map/components/MapChrome';
import { MapCanvas } from '@/features/map/components/MapCanvas';
import { MapDiscoveryPanel, type PanelState } from '@/features/map/components/MapDiscoveryPanel';
import { MapFriendsSheet } from '@/features/map/components/MapFriendsSheet';
import { MapLayersSheet } from '@/features/map/components/MapLayersSheet';
import { MapMyMapSheet } from '@/features/map/components/MapMyMapSheet';
import { MapOnboarding } from '@/features/map/components/MapOnboarding';
import { MapPrivacySheet, type StartShareInput } from '@/features/map/components/MapPrivacySheet';
import { MapQuickSheet } from '@/features/map/components/MapQuickSheet';
import { MapSearchSheet } from '@/features/map/components/MapSearchSheet';
import {
  MapAreaSheet,
  MapPersonSheet,
  MapPostSheet,
} from '@/features/map/components/MapSocialSheets';
import { StoryViewer } from '@/features/feed/components/StoryViewer';
import {
  fetchStoriesForUser,
  type StoryGroup,
} from '@/features/feed/services/stories-service';
import type { MapFocus } from '@/features/map/components/map-canvas-types';
import {
  MAP_CLUSTER_MAX_ZOOM,
  MAP_DEFAULT_CAMERA,
  MAP_DENSITY_POINT_LIMIT,
  MAP_LAYER_LIST,
  MAP_MAX_ZOOM,
  MAP_MODE_LIST,
  MAP_MIN_ZOOM,
  type QuickActionKey,
} from '@/features/map/constants';
import {
  useAddSavedPlace,
  useDeleteSavedPlace,
  useDeviceLocation,
  useLocationPulse,
  useMapExplore,
  useMapFriends,
  useMapPreferences,
  useMapSocial,
  useMapSocialArea,
  useMapSocialHeat,
  useRegions,
  useSaveMapPreferences,
  useSavedPlaces,
  useShareHeartbeat,
  useStartLocationShare,
  useStopAllSharing,
  useStopLocationShare,
  useUnfollowRegion,
} from '@/features/map/hooks/use-map';
import { useMapUi } from '@/features/map/hooks/use-map-ui';
import { useActivities } from '@/features/activity/hooks/use-activities';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { publicMediaUrl, type MediaBucket } from '@/features/media/media-service';
import { useMyProfile } from '@/features/profile/hooks/use-my-profile';
import { useAuthStore } from '@/stores/auth-store';
import { fetchRoute, hasMapboxToken, mapApiMessage, reverseGeocode } from '@/features/map/services/map-service';
import {
  readCachedMapPreferences,
  writeCachedMapPreferences,
} from '@/features/map/services/map-data';
import type {
  LatLng,
  MapCamera,
  MapDensity,
  MapLayerKey,
  MapMode,
  MapPoint,
  MapPreferences,
  MapSearchResult,
  MapSocialFilter,
  MapVisibility,
} from '@/features/map/types';
import { boundsOf, clamp, haversineMeters, zoomForBounds } from '@/features/map/utils/geo';
import { clusterPoints } from '@/features/map/utils/cluster';
import { formatMinutesLeft } from '@/features/map/utils/map-theme';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';

type SheetKey =
  | 'layers'
  | 'quick'
  | 'friends'
  | 'search'
  | 'privacy'
  | 'mymap'
  | 'onboarding'
  | 'filter'
  | 'areas'
  | 'save-area'
  | null;

const DEFAULT_LAYERS = MAP_LAYER_LIST.reduce(
  (accumulator, layer) => {
    // Varsayılan kapalı: tüm katmanlar (işletmeler, emlak, kişiler, gönderi,
    // hikâye, reels vb.) Katmanlar sayfasından kullanıcı açar. Tek istisna
    // "Ben Buradayım" check-in katmanı — otomatik görünür, dilerse kapatılır.
    accumulator[layer.key] = layer.ready && layer.key === 'checkins';
    return accumulator;
  },
  {} as Record<MapLayerKey, boolean>,
);

function radiusForZoom(zoom: number): number {
  return clamp(30 * 2 ** (12 - zoom), 2, 200);
}

function formatRouteDistance(meters: number): string {
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
}

export default function MapScreen() {
  return (
    <FeatureGate feature="module.map" title="Etkileşim Haritası">
      <MapScreenInner />
    </FeatureGate>
  );
}

function MapScreenInner() {
  const { theme } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    lat?: string;
    lng?: string;
    zoom?: string;
    label?: string;
    directions?: string;
    history?: string;
    mode?: string;
    kind?: string;
    category?: string;
    districtId?: string;
    neighborhoodId?: string;
    minPrice?: string;
    maxPrice?: string;
    minM2?: string;
    rooms?: string;
    savedAreaId?: string;
  }>();
  const prefsQuery = useMapPreferences();
  // Önbellekteki tercihler haritayı RPC beklemeden açar; sorgu arka planda
  // taze veriyle günceller. `cachedPrefs` JSON'dan gelen son bilinen tercihler.
  const [cachedPrefs, setCachedPrefs] = useState<MapPreferences | null>(null);
  const [cacheChecked, setCacheChecked] = useState(false);

  useEffect(() => {
    let mounted = true;
    void readCachedMapPreferences()
      .then((cached) => {
        if (mounted) {
          setCachedPrefs(cached);
          setCacheChecked(true);
        }
      })
      .catch(() => {
        if (mounted) {
          setCacheChecked(true);
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (prefsQuery.data) {
      writeCachedMapPreferences(prefsQuery.data);
    }
  }, [prefsQuery.data]);

  // Önbellek cihazda saklanır; hesap değiştiyse eski kullanıcının
  // tercihleri asla gösterilmez.
  const sessionUserId = useAuthStore((state) => state.session?.user?.id);
  const prefs =
    prefsQuery.data ??
    (cachedPrefs && (!sessionUserId || cachedPrefs.userId === sessionUserId)
      ? cachedPrefs
      : null);

  const deepLink = useMemo<MapPoint | null>(() => {
    const first = (value: string | string[] | undefined) =>
      Array.isArray(value) ? value[0] : value;
    const lat = Number(first(params.lat));
    const lng = Number(first(params.lng));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return null;
    }
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return null;
    }
    const zoomValue = Number(first(params.zoom));
    return {
      id: `link:${lat.toFixed(5)}:${lng.toFixed(5)}`,
      kind: 'place',
      lat,
      lng,
      title: first(params.label) ?? 'Paylaşılan konum',
      subtitle: 'Paylaşılan harita bağlantısı',
      meta: Number.isFinite(zoomValue) ? { zoom: zoomValue } : {},
    };
  }, [params.lat, params.lng, params.zoom, params.label]);

  // `directions=1` niyeti: dış haritaya gitmeden, uygulama içi haritada
  // cihaz konumundan hedefe güzergâh çiz.
  const wantsDirections = useMemo(() => {
    const value = Array.isArray(params.directions) ? params.directions[0] : params.directions;
    return value === '1' || value === 'true';
  }, [params.directions]);

  // `/atlas` detayından "Haritada göster" ile gelindiyse tarihî katman
  // otomatik açılır; aksi halde başkent simgeleri katman kapalıyken görünmez.
  // Yönetici `map.history_atlas` bayrağını kapattıysa bağlantı da yok sayılır.
  const historyEnabled = useFeature('map.history_atlas');
  const openHistory = useMemo(() => {
    const value = Array.isArray(params.history) ? params.history[0] : params.history;
    return historyEnabled && (value === '1' || value === 'true');
  }, [params.history, historyEnabled]);

  // Emlak listesinden "Haritada göster" ile gelinen keşif niyeti:
  // `mode=re` yalnız emlak katmanını açar, kalan parametreler ilan
  // filtrelerine uygulanır. `savedAreaId` kayıtlı alan aramasını yükler.
  const exploreIntent = useMemo(() => {
    const first = (value: string | string[] | undefined) =>
      Array.isArray(value) ? value[0] : value;
    const num = (value: string | string[] | undefined) => {
      const parsed = Number(first(value));
      return Number.isFinite(parsed) ? parsed : null;
    };
    const kind = first(params.kind);
    const intent = {
      realEstateOnly: first(params.mode) === 're',
      listingKind:
        kind === 'rent' || kind === 'sale' || kind === 'transfer'
          ? (kind as 'rent' | 'sale' | 'transfer')
          : null,
      category: first(params.category) ?? null,
      districtId: num(params.districtId),
      neighborhoodId: num(params.neighborhoodId),
      minPrice: num(params.minPrice),
      maxPrice: num(params.maxPrice),
      minM2: num(params.minM2),
      rooms: num(params.rooms),
      savedAreaId: first(params.savedAreaId) ?? null,
    };
    return Object.values(intent).some((value) => value != null && value !== false)
      ? intent
      : null;
  }, [
    params.category,
    params.districtId,
    params.kind,
    params.maxPrice,
    params.minM2,
    params.minPrice,
    params.mode,
    params.neighborhoodId,
    params.rooms,
    params.savedAreaId,
  ]);

  if (!prefs && (prefsQuery.isLoading || !cacheChecked)) {
    return <MapPlaceholder onBack={() => router.back()} message="Harita tercihleri yükleniyor" loading />;
  }

  if (!prefs) {
    return (
      <MapPlaceholder
        onBack={() => router.back()}
        message={prefsQuery.error?.message ?? 'Harita tercihleri alınamadı.'}
        onRetry={() => void prefsQuery.refetch()}
      />
    );
  }

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.background }]}>
      <MapExperience
        prefs={prefs}
        topInset={insets.top}
        deepLink={deepLink}
        wantsDirections={wantsDirections}
        openHistory={openHistory}
        exploreIntent={exploreIntent}
      />
    </View>
  );
}

function MapPlaceholder({
  message,
  loading,
  onRetry,
  onBack,
}: {
  message: string;
  loading?: boolean;
  onRetry?: () => void;
  onBack: () => void;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.background, paddingTop: insets.top + 6 }]}>
      <View style={[styles.topRow, styles.placeholderHead]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Geri"
          hitSlop={8}
          onPress={onBack}
          style={[styles.iconButton, { backgroundColor: theme.colors.surfaceMuted, borderColor: theme.colors.border }]}
        >
          <Ionicons name="chevron-back" size={20} color={theme.colors.text} />
        </Pressable>
        <AppText variant="h3">Etkileşim Haritası</AppText>
      </View>

      <View style={styles.placeholderBody}>
        {loading ? <ActivityIndicator color={theme.colors.primary} /> : null}
        <Ionicons
          name={loading ? 'map-outline' : 'cloud-offline-outline'}
          size={26}
          color={theme.colors.textTertiary}
        />
        <AppText variant="body" color="textSecondary" align="center">
          {message}
        </AppText>
        {onRetry ? (
          <Button label="Yeniden dene" variant="secondary" size="sm" fullWidth={false} onPress={onRetry} />
        ) : null}
      </View>
    </View>
  );
}

type ExploreIntent = {
  realEstateOnly: boolean;
  listingKind: 'rent' | 'sale' | 'transfer' | null;
  category: string | null;
  districtId: number | null;
  neighborhoodId: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  minM2: number | null;
  rooms: number | null;
  savedAreaId: string | null;
};

function MapExperience({
  prefs,
  topInset,
  deepLink,
  wantsDirections,
  openHistory,
  exploreIntent,
}: {
  prefs: MapPreferences;
  topInset: number;
  deepLink: MapPoint | null;
  /** Bağlantı `directions=1` ile geldiyse rota otomatik hesaplanır. */
  wantsDirections: boolean;
  /** Bağlantı `history=1` ile geldiyse Türk Tarih Atlası katmanı açılır. */
  openHistory: boolean;
  /** Emlak/keşif bağlantısından gelen filtre ve katman niyeti. */
  exploreIntent: ExploreIntent | null;
}) {
  const { theme } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  // Üstteki yüzen katmanın gerçek yüksekliği; harita kontrolleri bunun altına
  // yerleşir. Ölçüm yapılmadan önce makul bir varsayılan kullanılır.
  const [headerHeight, setHeaderHeight] = useState(0);

  const savePrefs = useSaveMapPreferences();
  // React Query her render'da yeni bir sonuc nesnesi dondurur; `mutate` ve
  // `mutateAsync` ise sabit referanstir. Efekt/callback bagimliliklarina nesnenin
  // kendisi verilirse referans her render'da degisir, `useFocusEffect` her
  // render'da sokulup yeniden kurulur ve kaydet -> render -> kaydet dongusu olusur.
  const savePrefsNow = savePrefs.mutate;
  const saveLastViewOnBlur = savePrefs.mutateAsync;

  const friendsQuery = useMapFriends(Boolean(prefs));
  const savedQuery = useSavedPlaces(Boolean(prefs));
  const regionsQuery = useRegions(Boolean(prefs));
  const addSaved = useAddSavedPlace();
  const deleteSaved = useDeleteSavedPlace();
  const unfollowRegion = useUnfollowRegion();

  const startShare = useStartLocationShare();
  const stopShare = useStopLocationShare();
  const stopAll = useStopAllSharing();
  // Mutation sonucu nesnesi her render'da yenilenir; callback bagimliliklarinda
  // sabit olan `mutate` referanslari kullanilir.
  const addSavedPlace = addSaved.mutate;
  const startShareNow = startShare.mutate;
  const stopAllSharing = stopAll.mutate;

  const location = useDeviceLocation(true);

  const restoredCamera = useMemo<MapCamera>(() => {
    if (prefs.lastView.lat != null && prefs.lastView.lng != null) {
      return {
        lat: prefs.lastView.lat,
        lng: prefs.lastView.lng,
        zoom: prefs.lastView.zoom ?? MAP_DEFAULT_CAMERA.zoom,
      };
    }
    return MAP_DEFAULT_CAMERA;
  }, [prefs.lastView.lat, prefs.lastView.lng, prefs.lastView.zoom]);

  // Derin bağlantı `zoom` parametresini taşır; yoksa 15 kullanılır.
  const deepLinkZoom = useMemo(() => {
    const value = deepLink?.meta?.zoom;
    return typeof value === 'number' && Number.isFinite(value)
      ? Math.min(Math.max(value, MAP_MIN_ZOOM), MAP_MAX_ZOOM)
      : 15;
  }, [deepLink]);

  const [camera, setCamera] = useState<MapCamera>(
    deepLink ? { lat: deepLink.lat, lng: deepLink.lng, zoom: deepLinkZoom } : restoredCamera,
  );
  const [settledCamera, setSettledCamera] = useState<MapCamera>(
    deepLink ? { lat: deepLink.lat, lng: deepLink.lng, zoom: deepLinkZoom } : restoredCamera,
  );
  const [focus, setFocus] = useState<MapFocus | null>(
    deepLink ? { camera: { lat: deepLink.lat, lng: deepLink.lng, zoom: deepLinkZoom }, nonce: 1 } : null,
  );
  const [mode, setMode] = useState<MapMode>(exploreIntent ? 'explore' : prefs.activeMode);
  const [layers, setLayers] = useState<Record<MapLayerKey, boolean>>({
    ...DEFAULT_LAYERS,
    ...prefs.layers,
    ...(openHistory ? { history: true } : {}),
    ...(exploreIntent?.realEstateOnly ? { places: false, realestate: true } : {}),
  });
  const [density, setDensity] = useState<MapDensity>(prefs.density);

  // Atlas bağlantısıyla açılan tarihî katman tercihi de hatırlanır.
  const historyPrimed = useRef(false);
  useEffect(() => {
    if (!openHistory || historyPrimed.current) {
      return;
    }
    historyPrimed.current = true;
    savePrefsNow({ layers: { ...layers, history: true } });
  }, [layers, openHistory, savePrefsNow]);
  const [panel, setPanel] = useState<PanelState>(deepLink ? 'half' : 'compact');
  const [sheet, setSheet] = useState<SheetKey>(prefs.onboardingDone ? null : 'onboarding');
  const [selected, setSelected] = useState<MapPoint | null>(deepLink);
  const [searchedPin, setSearchedPin] = useState<MapPoint | null>(null);
  const [routeLine, setRouteLine] = useState<LatLng[] | null>(null);
  const [routeInfo, setRouteInfo] = useState<{ distanceMeters: number; durationMinutes: number } | null>(
    null,
  );
  const [banner, setBanner] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const [routeBusy, setRouteBusy] = useState(false);
  // Sosyal harita: içerik filtresi çipi, boş bölgeye dokunulan nokta,
  // avatar/gönderi/hikâye dokunuşunda açılan kart durumları.
  const [socialFilter, setSocialFilter] = useState<MapSocialFilter>('all');
  const [areaTap, setAreaTap] = useState<LatLng | null>(null);
  const [areaLabel, setAreaLabel] = useState<string | null>(null);
  const [personPoint, setPersonPoint] = useState<MapPoint | null>(null);
  // Aynı bölgedeki gönderi/reels işaretleri tek kartta yatay kaydırılır.
  const [postGroup, setPostGroup] = useState<MapPoint[]>([]);
  const [storyView, setStoryView] = useState<{
    group: StoryGroup;
    index: number;
    viewers?: boolean;
  } | null>(null);
  // İzleyen listesinden bir profile gidilince geri dönüşte liste aynı
  // karede açık kalsın; focus etkisi bu referanstan geri açar.
  const resumeStoryRef = useRef<{
    group: StoryGroup;
    index: number;
    viewers?: boolean;
  } | null>(null);
  // Harita üstü arayüz öğeleri (başlık, arama, çipler, buton sütunu, alt
  // panel) kullanıcı tarafından tek tek gizlenebilir; `zen` tam ekran modu.
  const {
    chrome: uiChrome,
    zen,
    toggle: toggleChrome,
    toggleZen,
    restore: restoreChrome,
  } = useMapUi();
  const myProfile = useMyProfile();
  const selfAvatar = useMemo(() => {
    const profile = myProfile.data;
    if (!profile) {
      return null;
    }
    const name =
      [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim() ||
      profile.username;
    return { url: mediaPublicUrl('avatar', profile.avatar_path), label: name };
  }, [myProfile.data]);
  // Türk Tarih Atlası katmanı: dönem filtresi ve seçili şehir kartı.
  const [historyPeriod, setHistoryPeriod] = useState<string | null>(null);
  const [historyCity, setHistoryCity] = useState<HistoryCity | null>(null);
  // Aynı niyet için izin istemi ve ağ isteği bir kez çalışır; ekran yeniden
  // çizildiğinde güzergâh tekrar tekrar hesaplanmaz.
  const directionsStarted = useRef(false);

  // ------------------------------------------------------------------
  // Keşfet katmanları: işletmeler + emlak (eski "Trabzon Keşfet" haritasının
  // taşınan hâli). Katman kapalıyken ilgili sorgular devre dışı kalır.
  // ------------------------------------------------------------------
  const [categorySlugs, setCategorySlugs] = useState<string[]>([]);
  const [reCategory, setReCategory] = useState<string | null>(exploreIntent?.category ?? null);
  const [exploreFilters, setExploreFilters] = useState<ExploreFilters>(() => ({
    ...EMPTY_EXPLORE_FILTERS,
    districtId: exploreIntent?.districtId ?? null,
    neighborhoodId: exploreIntent?.neighborhoodId ?? null,
    listingKind: exploreIntent?.listingKind ?? null,
    minPrice: exploreIntent?.minPrice ?? null,
    maxPrice: exploreIntent?.maxPrice ?? null,
    minM2: exploreIntent?.minM2 ?? null,
    rooms: exploreIntent?.rooms ?? null,
  }));
  const [drawing, setDrawing] = useState(false);
  const [drawn, setDrawn] = useState<LatLng[]>([]);
  const [polygon, setPolygon] = useState<LatLng[] | null>(null);
  const [drawClear, setDrawClear] = useState(0);
  const [drawUndo, setDrawUndo] = useState(0);
  const [areaResult, setAreaResult] = useState<AreaSearchResult | null>(null);
  const [areaOpen, setAreaOpen] = useState(false);
  const [saveLabel, setSaveLabel] = useState('');
  const [placeDetailId, setPlaceDetailId] = useState<string | null>(null);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [exploreQuery, setExploreQuery] = useState('');

  const placesOn = layers.places === true;
  const realestateOn = layers.realestate === true;
  const exploreActive = placesOn || realestateOn;

  const exploreBootstrap = useExploreBootstrap({ enabled: exploreActive });
  const savedAreasQuery = useSavedAreas({
    enabled: exploreActive || Boolean(exploreIntent?.savedAreaId),
  });
  const saveArea = useSaveArea();
  const deleteArea = useDeleteSavedArea();
  const areaSearch = useAreaSearch();
  const exploreSearch = useExploreSearch(exploreQuery);

  const viewport = useMemo(
    () => bboxForCamera(settledCamera, width, height),
    [height, settledCamera, width],
  );

  const listingFilters = useMemo(() => {
    const values: Record<string, unknown> = {};
    if (exploreFilters.districtId != null) values.district_id = exploreFilters.districtId;
    if (exploreFilters.neighborhoodId != null) values.neighborhood_id = exploreFilters.neighborhoodId;
    if (exploreFilters.listingKind) values.listing_kind = exploreFilters.listingKind;
    if (reCategory) values.categories = [reCategory];
    if (exploreFilters.minPrice != null) values.min_price = exploreFilters.minPrice;
    if (exploreFilters.maxPrice != null) values.max_price = exploreFilters.maxPrice;
    if (exploreFilters.minM2 != null) values.min_m2 = exploreFilters.minM2;
    if (exploreFilters.rooms != null) values.rooms = exploreFilters.rooms;
    return values;
  }, [exploreFilters, reCategory]);

  const placesQuery = usePlacesMap(viewport, {
    categories: categorySlugs,
    query: null,
    enabled: placesOn && !drawing,
  });
  const listingsQuery = useRealEstateMap(viewport, listingFilters, realestateOn && !drawing);

  const explorePoints = useMemo(() => {
    const places = (placesOn ? placesQuery.data?.items ?? [] : []).filter((item) =>
      item.kind === 'place'
        ? exploreFilters.districtId == null || item.district_id === exploreFilters.districtId
        : true,
    );
    const listings = realestateOn ? listingsQuery.data?.items ?? [] : [];
    return toMapPoints([...places, ...listings]);
  }, [
    exploreFilters.districtId,
    listingsQuery.data?.items,
    placesOn,
    placesQuery.data?.items,
    realestateOn,
  ]);

  const cameraRef = useRef(camera);
  const cameraTick = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingCamera = useRef<MapCamera | null>(null);

  useEffect(() => {
    cameraRef.current = camera;
  }, [camera]);

  // Açılış konumu: konum izni varsa cihaz konumuna, yoksa Trabzon'a
  // (MAP_DEFAULT_CAMERA) bakılır. Yalnızca ilk açılışta bir kez yapılır;
  // kullanıcı haritayı kaydırdıktan sonra konum güncellemesi kamerayı
  // geri sıçratmaz. Derin bağlantı her zaman önceliklidir.
  const centeredOnUser = useRef(false);
  useEffect(() => {
    if (deepLink || centeredOnUser.current) {
      return;
    }
    if (location.status !== 'granted' || !location.point) {
      return;
    }
    centeredOnUser.current = true;
    const target: MapCamera = {
      lat: location.point.lat,
      lng: location.point.lng,
      zoom: 14,
    };
    // Konum arka planda çözülür; kamera hareketi etkileşimler bittikten
    // sonra yapılır (açılış animasyonuyla çakışmaz).
    const task = requestIdleCallback(
      () => {
        setCamera(target);
        setSettledCamera(target);
        setFocus((current) => ({ camera: target, nonce: (current?.nonce ?? 0) + 1 }));
      },
      { timeout: 500 },
    );
    return () => cancelIdleCallback(task);
  }, [deepLink, location.point, location.status]);

  useEffect(() => {
    return () => {
      if (cameraTick.current) {
        clearTimeout(cameraTick.current);
      }
    };
  }, []);

  const handleCameraChange = useCallback((next: MapCamera) => {
    pendingCamera.current = next;
    if (cameraTick.current) {
      return;
    }
    cameraTick.current = setTimeout(() => {
      cameraTick.current = null;
      if (pendingCamera.current) {
        setCamera(pendingCamera.current);
      }
    }, 240);
  }, []);

  useEffect(() => {
    if (!banner) {
      return;
    }
    const timer = setTimeout(() => setBanner(null), 4200);
    return () => clearTimeout(timer);
  }, [banner]);

  // Kamera hareketi durduktan sonra sorgu atılır: her pikselde istek gitmez.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettledCamera(camera);
    }, 600);
    return () => clearTimeout(timer);
  }, [camera]);

  useFocusEffect(
    useCallback(() => {
      return () => {
        void saveLastViewOnBlur({ last_view: cameraRef.current }).catch(() => undefined);
      };
    }, [saveLastViewOnBlur]),
  );

  // İzleyen listesinden profile gidilip geri dönüldüğünde hikâyeyi aynı
  // karede ve liste açık olarak geri açar.
  useFocusEffect(
    useCallback(() => {
      const pending = resumeStoryRef.current;
      if (pending) {
        resumeStoryRef.current = null;
        setStoryView(pending);
      }
    }, []),
  );

  const activeLayers = useMemo(
    () => (Object.keys(layers) as MapLayerKey[]).filter((key) => layers[key]),
    [layers],
  );

  const explore = useMapExplore({
    camera: settledCamera,
    layers: activeLayers,
    radiusKm: radiusForZoom(settledCamera.zoom),
    enabled: Boolean(prefs),
  });

  // Sosyal katmanlar: konumlu gönderiler + reels + hikâyeler + ısı haritası.
  const socialOn = layers.posts === true || layers.stories === true || layers.reels === true;
  const socialExplore = useMapSocial({
    camera: settledCamera,
    layers: activeLayers,
    filter: socialFilter,
    radiusKm:
      socialFilter === 'nearby'
        ? Math.min(radiusForZoom(settledCamera.zoom), 6)
        : radiusForZoom(settledCamera.zoom),
    enabled: Boolean(prefs) && socialOn,
  });
  // "Ben buradayım" check-in'leri: etkileşim haritasında avatar pinleriyle
  // görünür. Eski tercihlerde `checkins` anahtarı yok → tanımsızsa açık say.
  const checkinsOn = layers.checkins !== false;
  const checkinQuery = useActivities(
    'nearby',
    { lat: settledCamera.lat, lng: settledCamera.lng },
    { enabled: checkinsOn },
  );
  const checkinPoints = useMemo<MapPoint[]>(() => {
    if (!checkinsOn) {
      return [];
    }
    const out: MapPoint[] = [];
    const seen = new Set<string>();
    for (const page of checkinQuery.data?.pages ?? []) {
      for (const entry of page.items ?? []) {
        const { post, activity } = entry;
        const lat = activity.place_lat;
        const lng = activity.place_lng;
        if (seen.has(post.id) || !Number.isFinite(lat) || !Number.isFinite(lng)) {
          continue;
        }
        seen.add(post.id);
        out.push({
          id: `checkin:${post.id}`,
          kind: 'checkin' as const,
          lat: lat as number,
          lng: lng as number,
          title: activity.place_name ?? activity.place_label ?? 'Check-in',
          subtitle: post.is_mine ? 'Sen buradasın' : `@${post.author_username}`,
          username: post.author_username,
          avatarPath: post.author_avatar_path,
          avatarUrl: mediaPublicUrl('avatar', post.author_avatar_path),
          emoji: activity.items[0]?.emoji ?? '📍',
          tone: 'success' as const,
          expiresAt: activity.expires_at,
          meta: { postId: post.id, authorId: post.author_id },
        });
      }
    }
    return out;
  }, [checkinsOn, checkinQuery.data]);
  const heatQuery = useMapSocialHeat({
    camera: settledCamera,
    radiusKm: radiusForZoom(settledCamera.zoom),
    enabled: Boolean(prefs) && layers.heatmap === true,
  });
  const areaQuery = useMapSocialArea({
    point: areaTap,
    radiusKm: Math.min(Math.max(radiusForZoom(settledCamera.zoom) / 10, 0.4), 12),
    enabled: areaTap !== null,
  });

  // MarkerView içindeki ağ görselleri ilk çizimde geç kalabilir; işaret
  // avatarları önceden önbelleğe alınır ki halka boş görünmesin.
  useEffect(() => {
    const urls = [...(explore.data?.points ?? []), ...(socialExplore.data ?? []), ...checkinPoints]
      .map((point) => {
        if (point.kind === 'post' || point.kind === 'reel') {
          const meta = point.meta as
            | { media?: { path?: string }[]; bucket?: Exclude<MediaBucket, 'message-media'> }
            | undefined;
          const media = meta?.media;
          const thumb = Array.isArray(media) && media[0]?.path
            ? publicMediaUrl(meta?.bucket ?? 'posts', media[0].path)
            : null;
          return thumb ?? point.avatarUrl ?? mediaPublicUrl('avatar', point.avatarPath);
        }
        return point.avatarUrl ?? mediaPublicUrl('avatar', point.avatarPath);
      })
      .filter((url): url is string => Boolean(url));
    if (urls.length > 0) {
      void Image.prefetch(urls).catch(() => undefined);
    }
  }, [checkinPoints, explore.data?.points, socialExplore.data]);

  // Hikâye işareti: yazarın hikâye grubu çekilip mevcut görüntüleyici açılır.
  const openStoryFor = useCallback((authorId: string | undefined) => {
    if (!authorId) {
      return;
    }
    void fetchStoriesForUser(authorId).then((result) => {
      if (result.ok && result.data) {
        setStoryView({ group: result.data, index: 0 });
      }
    });
  }, []);

  const openProfile = useCallback(
    (username: string | null) => {
      if (username) {
        router.push(`/profile/${username}` as never);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Tarihî başkentler istemci tarafındaki statik atlas verisinden gelir;
  // harita kamerası/yarıçapı bunları etkilemez, kümeleme ortak çalışır.
  // Yönetici panelindeki `map.history_atlas` bayrağı katmanı canlı kapatabilir.
  const historyEnabled = useFeature('map.history_atlas');
  const historyOn = layers.history === true && historyEnabled;
  const historyQuery = useHistoryAtlas(historyOn || historyCity != null);

  // Atlas detayından gelen bağlantı koordinatı bir başkentse harita açılır
  // açılmaz şehir kartı da gösterilir (generic "yer" kartı yerine). Effect
  // yerine render sırası state ayarı: harita verisi gelince tek seferlik.
  const [historyAutoKey, setHistoryAutoKey] = useState<string | null>(null);
  if (
    openHistory &&
    deepLink &&
    !historyCity &&
    historyQuery.data &&
    historyAutoKey !== deepLink.id
  ) {
    setHistoryAutoKey(deepLink.id);
    const city = historyQuery.data.cities.find(
      (item) =>
        Math.abs(item.lat - deepLink.lat) < 0.05 && Math.abs(item.lng - deepLink.lng) < 0.05,
    );
    if (city) {
      setHistoryCity(city);
    }
  }

  const capitalPoints = useMemo<MapPoint[]>(() => {
    if (!historyOn) {
      return [];
    }
    const cities = historyQuery.data?.cities ?? [];
    return cities
      .filter(
        (city) =>
          !historyPeriod ||
          city.capitals.some((link) => link.period === historyPeriod),
      )
      .map((city) => ({
        id: `hist:${city.slug}`,
        kind: 'capital' as const,
        lat: city.lat,
        lng: city.lng,
        title: city.name,
        subtitle: city.capitals
          .map((link) => link.state_name)
          .filter((value, index, all) => all.indexOf(value) === index)
          .slice(0, 2)
          .join(' · '),
        color: HISTORY_GOLD,
        meta: { citySlug: city.slug },
      }));
  }, [historyOn, historyPeriod, historyQuery.data]);

  // Kümeleme yalnızca zoom sakinleşince yeniden hesaplanır: yakınlaştırma/
  // uzaklaştırma animasyonu boyunca marker listesi sabit kalır, avatarlar
  // kaybolup geri gelmez (animasyon bitince tek seferde yeniden kümelenir).
  const [clusterZoom, setClusterZoom] = useState(camera.zoom);
  useEffect(() => {
    const timer = setTimeout(() => setClusterZoom(camera.zoom), 340);
    return () => clearTimeout(timer);
  }, [camera.zoom]);

  const points = useMemo(() => {
    // Sosyal, keşif (mekân/emlak) ve tarihî katmanlar ayrı kümelenir:
    // yoğunluk limiti yalnızca sosyal+keşif noktalarını kısar; başkent
    // işaretleri listenin sonuna düşüp kesilmez.
    const raw = [
      ...(explore.data?.points ?? []),
      ...explorePoints,
      ...(socialExplore.data ?? []),
      ...checkinPoints,
    ];
    // Canlı konum ve check-in avatarları hiçbir zaman kümeye düşmez:
    // yakınlaştırma/uzaklaştırmada avatarın kaybolup belirmesi engellenir.
    const friends = raw.filter(
      (point) => point.kind === 'friend' || point.kind === 'checkin',
    );
    const social = clusterPoints(
      raw.filter((point) => point.kind !== 'friend' && point.kind !== 'checkin'),
      clusterZoom,
    ).slice(0, MAP_DENSITY_POINT_LIMIT[density]);
    const capitals = clusterPoints(capitalPoints, clusterZoom);
    return [...social, ...friends, ...capitals];
  }, [checkinPoints, clusterZoom, capitalPoints, density, explore.data?.points, explorePoints, socialExplore.data]);

  const markers = useMemo(() => {
    if (searchedPin && !points.some((point) => point.id === searchedPin.id)) {
      return [...points, searchedPin];
    }
    return points;
  }, [points, searchedPin]);

  // Aynı bölgede 3+ sosyal paylaşım: işaretlerin etrafında sıcak hale.
  // ~80 m'lik hücrelere gruplar; kümeleme zoom'undan bağımsız çalışır.
  const hotspots = useMemo(() => {
    if (!socialOn) {
      return null;
    }
    const source = socialExplore.data ?? [];
    const cell = 0.0008; // ≈ 80-90 m
    const buckets = new Map<string, { lat: number; lng: number; n: number }>();
    for (const point of source) {
      const key = `${Math.floor(point.lat / cell)}:${Math.floor(point.lng / cell)}`;
      const bucket = buckets.get(key);
      if (bucket) {
        bucket.lat += point.lat;
        bucket.lng += point.lng;
        bucket.n += 1;
      } else {
        buckets.set(key, { lat: point.lat, lng: point.lng, n: 1 });
      }
    }
    const cells = [...buckets.values()].filter((bucket) => bucket.n >= 3);
    const max = Math.max(1, ...cells.map((cell) => cell.n));
    const out = cells.map((bucket) => ({
      lat: bucket.lat / bucket.n,
      lng: bucket.lng / bucket.n,
      intensity: bucket.n,
      // iOS çember yarıçapıyla uyumlu dokunma alanı (m).
      radius: 70 + 90 * Math.min(1, bucket.n / max) + 30,
    }));
    return out.length > 0 ? out : null;
  }, [socialOn, socialExplore.data]);

  const shareActive = Boolean(prefs.activeShare);
  useLocationPulse(shareActive, location.refresh);
  useShareHeartbeat(shareActive && location.status === 'granted', location.point);

  // Harita tam ekran: güzergâh sığdırma hesabı da ekranın tamamını kullanır.
  const mapSize = useMemo(() => ({ width, height }), [height, width]);

  const moveCamera = useCallback((next: MapCamera) => {
    if (cameraTick.current) {
      clearTimeout(cameraTick.current);
      cameraTick.current = null;
    }
    pendingCamera.current = next;
    setCamera(next);
    setFocus({ camera: next, nonce: Date.now() });
  }, []);

  const showBanner = (message: string) => setBanner(message);

  // İşaret dokunuşu harita dokunuşuyla karışmasın: işaret basışından hemen
  // sonra gelen onMapPress yutulur; işaret yakınındaki boş dokunuşlar ise
  // en yakın işarete yönlendirilir (tıklama toleransı).
  const lastMarkerTapAt = useRef(0);

  const handleMarkerPress = useCallback(
    (point: MapPoint) => {
      lastMarkerTapAt.current = Date.now();
      haptics.tap();
      // Tarihî başkent simgesi → şehir bilgi kartı.
      if (point.kind === 'capital') {
        const slug = point.meta?.citySlug as string | undefined;
        const city = historyQuery.data?.cities.find((item) => item.slug === slug);
        if (city) {
          setHistoryCity(city);
          return;
        }
      }
      // Küme dokunuşu: yalnızca gönderi/reels içeren ve ~150 m içine
      // sıkışmış kümeler doğrudan kaydırmalı içerik kartını açar; geniş
      // veya karışık kümeler her zaman yakınlaşır (aynı bölgedeki konum
      // paylaşan kullanıcılar "ısı" baloncuğu olarak toplanır;
      // yaklaştıkça avatarlarına ayrışır).
      if (point.kind === 'cluster') {
        const kinds = (point.meta?.kinds as string[] | undefined) ?? [];
        const members =
          (point.meta?.members as { id: string; lat: number; lng: number }[] | undefined) ??
          [];
        const socialOnly =
          kinds.length > 0 && kinds.every((kind) => kind === 'post' || kind === 'reel');
        const maxDistance = members.reduce(
          (max, member) =>
            Math.max(max, haversineMeters({ lat: member.lat, lng: member.lng }, point)),
          0,
        );
        if (socialOnly && maxDistance <= 150) {
          const group = (socialExplore.data ?? []).filter(
            (item) =>
              (item.kind === 'post' || item.kind === 'reel') &&
              haversineMeters(item, point) <= 150,
          );
          if (group.length > 0) {
            setPostGroup(group);
            return;
          }
        }
        moveCamera({
          lat: point.lat,
          lng: point.lng,
          zoom: Math.min(Math.max(camera.zoom + 2, 12), MAP_CLUSTER_MAX_ZOOM + 1),
        });
        return;
      }
      // Sosyal işaretler: gönderi/reels aynı bölgedeki kardeşleriyle tek
      // kartta açılır (yatay kaydırma), hikâye görüntüleyicisi ve alttan
      // yükselen profil kartı ayrı yüzeylerdedir.
      if (point.kind === 'post' || point.kind === 'reel') {
        const siblings = (socialExplore.data ?? []).filter(
          (item) =>
            (item.kind === 'post' || item.kind === 'reel') &&
            haversineMeters(item, point) <= 80,
        );
        const group =
          siblings.length > 0
            ? [point, ...siblings.filter((item) => item.id !== point.id)]
            : [point];
        setPostGroup(group);
        return;
      }
      if (point.kind === 'story') {
        openStoryFor(point.meta?.author_id as string | undefined);
        return;
      }
      if (point.kind === 'friend') {
        setPersonPoint(point);
        return;
      }
      // Check-in pini → ilgili gönderi detayı (checkin.tsx ile aynı akış).
      if (point.kind === 'checkin') {
        const postId = point.meta?.postId as string | undefined;
        if (postId) {
          router.push(`/post/${postId}` as never);
          return;
        }
      }
      setSelected(point);
      setPanel((current) => (current === 'compact' ? 'half' : current));
    },
    [camera.zoom, historyQuery.data, moveCamera, openStoryFor, router, socialExplore.data],
  );

  const handlePatch = useCallback(
    (patch: {
      visibility?: MapVisibility;
      precision?: 'approximate' | 'exact';
      default_share_minutes?: number;
      ghost_mode?: boolean;
    }) => {
      savePrefsNow(patch, {
        onError: (error) => Alert.alert('Tercih kaydedilemedi', error.message),
      });
    },
    [savePrefsNow],
  );

  const handleStartShare = useCallback(
    async (input: StartShareInput) => {
      setShareError(null);
      let point = location.point;
      if (!point) {
        point = await location.request();
      }
      if (!point) {
        setShareError('Konum alınamadı. Cihaz konum iznini kontrol edip tekrar dene.');
        return;
      }
      startShareNow(
        {
          lat: point.lat,
          lng: point.lng,
          precise: input.precise,
          minutes: input.minutes,
          audience: input.audience,
          viewers: input.viewers,
        },
        {
          onSuccess: () => {
            showBanner(
              input.audience === 'everyone'
                ? 'Konumun herkese yaklaşık olarak gösteriliyor. Süre dolunca erişim kapanır.'
                : 'Süreli konum paylaşımı başladı. Süre dolunca erişim kapanır.',
            );
            setSheet(null);
          },
          onError: (error) => setShareError(error.message),
        },
      );
    },
    [location, startShareNow],
  );

  const handleLocate = useCallback(async () => {
    const point = location.point ?? (await location.request());
    if (!point) {
      Alert.alert(
        'Konum alınamadı',
        'Konum izni verilmediyse haritayı şehir ve mekân aramasıyla kullanmaya devam edebilirsin.',
      );
      return;
    }
    moveCamera({ lat: point.lat, lng: point.lng, zoom: 15 });
    setPanel((current) => (current === 'expanded' ? 'half' : current));
  }, [location, moveCamera]);

  const devicePoint = location.point;
  const requestDevicePoint = location.request;

  const handleDirections = useCallback(
    async (target: LatLng) => {
      if (!hasMapboxToken()) {
        Alert.alert('Güzergâh kullanılamıyor', mapApiMessage('no_token'));
        return;
      }
      // Güzergâh her zaman bulunulan konumdan hesaplanır. Cihaz konumu yoksa
      // izin istenir; harita merkezinden uydurma bir başlangıç kullanılmaz.
      const origin = devicePoint ?? (await requestDevicePoint());
      if (!origin) {
        Alert.alert(
          'Konum gerekli',
          'Yol tarifi uygulama içi haritada bulunduğun konumdan hesaplanır. Konum izni vermeden güzergâh çizilemez.',
        );
        return;
      }
      setRouteBusy(true);
      const response = await fetchRoute({ origin, dest: target });
      setRouteBusy(false);
      if (!response.ok) {
        Alert.alert('Güzergâh oluşturulamadı', mapApiMessage(response.reason));
        return;
      }
      setRouteLine(response.data.geometry);
      setRouteInfo({
        distanceMeters: response.data.distanceMeters,
        durationMinutes: response.data.durationMinutes,
      });
      const bounds = boundsOf([origin, target, ...response.data.geometry]);
      if (bounds) {
        const zoom = zoomForBounds(bounds, mapSize);
        moveCamera({
          lat: (bounds.north + bounds.south) / 2,
          lng: (bounds.east + bounds.west) / 2,
          zoom,
        });
      }
      setPanel('half');
      showBanner(
        `Güzergâh hazır · ${(response.data.distanceMeters / 1000).toFixed(1)} km · ~${response.data.durationMinutes} dk`,
      );
    },
    [devicePoint, mapSize, moveCamera, requestDevicePoint],
  );

  // `Yol tarifi` düğmeleri `/map?directions=1` bağlantısıyla gelir. Harita
  // hazır olduğunda rota bir kez hesaplanır; dış harita uygulaması açılmaz.
  useEffect(() => {
    if (!wantsDirections || !deepLink || directionsStarted.current) {
      return;
    }
    directionsStarted.current = true;
    void handleDirections({ lat: deepLink.lat, lng: deepLink.lng });
  }, [deepLink, handleDirections, wantsDirections]);

  const toggleCategory = useCallback((slug: string) => {
    if (slug === 'all') {
      setCategorySlugs([]);
      return;
    }
    setCategorySlugs((current) =>
      current.includes(slug) ? current.filter((item) => item !== slug) : [...current, slug],
    );
  }, []);

  const handleDrawStart = useCallback(() => {
    haptics.tap();
    setSelected(null);
    setAreaOpen(false);
    setSheet(null);
    setRouteLine(null);
    setRouteInfo(null);
    setDrawing(true);
    setPolygon(null);
    setDrawn([]);
    setDrawClear((value) => value + 1);
  }, []);

  const handleDrawCancel = useCallback(() => {
    setDrawing(false);
    setDrawn([]);
    setPolygon(null);
  }, []);

  const handleDrawComplete = useCallback(() => {
    if (drawn.length < 3) {
      Alert.alert('Alan çok küçük', 'Arama yapabilmek için haritada kapalı bir alan çizmelisin.');
      return;
    }
    const geometry = polygonClosedGeoJson(drawn);
    if (!geometry) {
      Alert.alert('Geometri geçersiz', 'Çizim kapalı bir polygon oluşturmuyor. Yeniden dene.');
      return;
    }

    setDrawing(false);
    setPolygon(drawn);
    const kinds: ('place' | 'real_estate')[] = [
      ...(placesOn ? (['place'] as const) : []),
      ...(realestateOn ? (['real_estate'] as const) : []),
    ];

    areaSearch.mutate(
      {
        polygon: geometry,
        categories:
          reCategory && !placesOn
            ? [reCategory]
            : categorySlugs.length > 0
              ? categorySlugs
              : undefined,
        kinds,
        min_price: exploreFilters.minPrice,
        max_price: exploreFilters.maxPrice,
        min_m2: exploreFilters.minM2,
        listing_kind: exploreFilters.listingKind,
        rooms: exploreFilters.rooms,
      },
      {
        onSuccess: (result) => {
          setAreaResult(result);
          setAreaOpen(true);
          const first = result.places[0] ?? result.listings[0];
          if (first) {
            moveCamera({ lat: first.lat, lng: first.lng, zoom: clamp(camera.zoom, 13, 17) });
          }
        },
        onError: (error) => {
          setPolygon(null);
          Alert.alert('Alan araması yapılamadı', error.message);
        },
      },
    );
  }, [
    areaSearch,
    camera.zoom,
    categorySlugs,
    drawn,
    exploreFilters,
    moveCamera,
    placesOn,
    reCategory,
    realestateOn,
  ]);

  const defaultSaveLabel = useMemo(() => {
    const district =
      exploreBootstrap.data?.districts.find((item) => item.id === exploreFilters.districtId)?.name ??
      'Trabzon';
    return `${district} alan araması`;
  }, [exploreBootstrap.data?.districts, exploreFilters.districtId]);

  const handleSaveArea = useCallback(
    (label: string, notify: boolean) => {
      const geometry = polygon ? polygonClosedGeoJson(polygon) : null;
      if (!geometry) {
        Alert.alert('Kaydedilemedi', 'Önce bir alan çiz.');
        return;
      }
      saveArea.mutate(
        {
          label,
          polygon: geometry,
          notify,
          areaKind: realestateOn && !placesOn ? 'real_estate' : 'map',
          filters: {
            ...listingFilters,
            categories: reCategory ? [reCategory] : categorySlugs,
            kinds: [
              ...(placesOn ? ['place'] : []),
              ...(realestateOn ? ['real_estate'] : []),
            ],
          },
        },
        {
          onSuccess: () => {
            setSheet(null);
            haptics.success();
            showBanner(
              notify
                ? 'Alan kaydedildi. Yeni kayıtlar için bildirim hazırlanacak.'
                : 'Alan kaydedildi.',
            );
          },
          onError: (error) => Alert.alert('Alan kaydedilemedi', error.message),
        },
      );
    },
    [categorySlugs, listingFilters, placesOn, polygon, reCategory, realestateOn, saveArea],
  );

  const openSavedArea = useCallback(
    (area: SavedArea) => {
      const points = pointsFromGeometry(area.geometry);
      if (points.length < 3) {
        Alert.alert('Alan açılamadı', 'Kayıtlı alanın geometrisi eksik.');
        return;
      }
      setSheet(null);
      setDrawn(points);
      setPolygon(points);
      setAreaResult(null);
      const bounds = boundsOf(points);
      if (bounds) {
        moveCamera({
          lat: (bounds.north + bounds.south) / 2,
          lng: (bounds.east + bounds.west) / 2,
          zoom: zoomForBounds(bounds, mapSize),
        });
      }
      const raw = (area.filters ?? {}) as Record<string, unknown>;
      const readNumber = (key: string): number | null => {
        const value = raw[key];
        if (typeof value === 'number' && Number.isFinite(value)) return value;
        if (typeof value === 'string' && value.trim()) {
          const parsed = Number(value);
          return Number.isFinite(parsed) ? parsed : null;
        }
        return null;
      };
      const nextKind = raw.listing_kind ?? raw.listingKind;
      setExploreFilters((current) => ({
        ...current,
        districtId: readNumber('district_id') ?? readNumber('districtId') ?? current.districtId,
        neighborhoodId:
          readNumber('neighborhood_id') ?? readNumber('neighborhoodId') ?? current.neighborhoodId,
        listingKind:
          nextKind === 'rent' || nextKind === 'sale' || nextKind === 'transfer'
            ? nextKind
            : current.listingKind,
        minPrice: readNumber('min_price') ?? readNumber('minPrice') ?? current.minPrice,
        maxPrice: readNumber('max_price') ?? readNumber('maxPrice') ?? current.maxPrice,
        minM2: readNumber('min_m2') ?? readNumber('minM2') ?? current.minM2,
        rooms: readNumber('rooms') ?? current.rooms,
      }));
      const category = raw.category;
      if (typeof category === 'string' && category) {
        setReCategory(category);
      }
      const nextLayers =
        area.area_kind === 'real_estate'
          ? { ...layers, places: false, realestate: true }
          : { ...layers, places: true, realestate: true };
      setLayers(nextLayers);
      savePrefsNow({ layers: nextLayers });
    },
    [layers, mapSize, moveCamera, savePrefsNow],
  );

  // `savedAreaId` bağlantısı: kayıtlı alan listesi gelince geometri ve
  // filtreler bir kez uygulanır; tekrar odaklanmayı kapı engeller.
  const savedAreaApplied = useRef(false);
  useEffect(() => {
    if (!exploreIntent?.savedAreaId || savedAreaApplied.current || !savedAreasQuery.data) {
      return;
    }
    const area = savedAreasQuery.data.find((item) => item.id === exploreIntent.savedAreaId);
    if (area) {
      savedAreaApplied.current = true;
      const timer = setTimeout(() => openSavedArea(area), 0);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [exploreIntent?.savedAreaId, openSavedArea, savedAreasQuery.data]);

  const handleOpenDetail = useCallback(
    (point: MapPoint) => {
      const marker = markerFromPoint(point);
      if (!marker) {
        return;
      }
      if (marker.kind === 'place') {
        setPlaceDetailId(marker.id);
        return;
      }
      router.push(`/marketplace/real-estate/${marker.id}` as never);
    },
    [router],
  );

  const focusExploreItem = useCallback(
    (item: ExploreSearchItem) => {
      setSheet(null);
      setExploreQuery('');
      if (item.kind === 'place') {
        setPlaceDetailId(String(item.id));
        return;
      }
      if (item.kind === 'real_estate') {
        router.push(`/marketplace/real-estate/${item.id}` as never);
        return;
      }
      moveCamera({
        lat: item.lat,
        lng: item.lng,
        zoom: item.kind === 'district' ? 13.2 : 15,
      });
      showBanner(item.title);
    },
    [moveCamera, router],
  );

  const handleControl = useCallback(
    (key: MapControlKey) => {
      switch (key) {
        case 'layers':
          setSheet('layers');
          return;
        case 'locate':
          void handleLocate();
          return;
        case 'draw':
          handleDrawStart();
          return;
        case 'areas':
          setSheet('areas');
          return;
        case 'safety':
          setSheet('privacy');
          return;
        case 'expand':
          setPanel((current) => (current === 'expanded' ? 'compact' : 'expanded'));
          return;
        case 'zen':
          toggleZen();
          return;
        case 'quick':
          setSheet('quick');
          return;
        default:
          return;
      }
    },
    [handleDrawStart, handleLocate, toggleZen],
  );

  const handleMode = useCallback(
    (next: MapMode) => {
      setMode(next);
      setRouteLine(null);
      setRouteInfo(null);
      // Mod geçişi katman ön ayarıdır: moda ait hazır katmanlar açılır,
      // diğer modların katmanları kapanır; bağımsız katmanlar (tarih
      // atlasi, trafik, hava) dokunulmadan kalır. Kamera korunur.
      const preset = MAP_MODE_LIST.find((item) => item.key === next)?.layers ?? [];
      const modeKeys = new Set(MAP_MODE_LIST.flatMap((item) => item.layers));
      const readyKeys = new Set(
        MAP_LAYER_LIST.filter((layer) => layer.ready).map((layer) => layer.key),
      );
      const updated = { ...layers };
      for (const key of Object.keys(updated) as MapLayerKey[]) {
        if (preset.includes(key) && readyKeys.has(key)) {
          updated[key] = true;
        } else if (modeKeys.has(key) && !preset.includes(key)) {
          updated[key] = false;
        }
      }
      setLayers(updated);
      savePrefsNow({ active_mode: next, layers: updated });
    },
    [layers, savePrefsNow],
  );

  const handleToggleLayer = useCallback(
    (key: MapLayerKey) => {
      const next = { ...layers, [key]: !layers[key] };
      setLayers(next);
      // Yan etki state guncelleyicisinin icinde degil, disinda calisir.
      savePrefsNow({ layers: next });
    },
    [layers, savePrefsNow],
  );

  const handleQuick = useCallback(
    (key: QuickActionKey) => {
      setSheet(null);
      switch (key) {
        case 'find_ride':
          router.push('/ride/search');
          return;
        case 'publish_ride':
          router.push('/ride/create');
          return;
        case 'share_location':
        case 'safety':
          setSheet('privacy');
          return;
        case 'friends':
          setSheet('friends');
          return;
        case 'discover_places': {
          // Keşfet modu + mekân/emlak katmanları tek dokunuşla açılır.
          const next = { ...layers, places: true, realestate: true };
          setLayers(next);
          setMode('explore');
          savePrefsNow({ active_mode: 'explore', layers: next });
          return;
        }
        case 'suggest_place':
          setSuggestOpen(true);
          return;
        default:
          return;
      }
    },
    [layers, router, savePrefsNow],
  );

  const handleSearchPick = useCallback(
    (result: MapSearchResult) => {
      const pin: MapPoint = {
        id: `search:${result.id}`,
        kind: 'place',
        lat: result.lat,
        lng: result.lng,
        title: result.shortLabel,
        subtitle: result.label,
      };
      setSearchedPin(pin);
      setSelected(pin);
      setPanel('half');
      setSheet(null);
      moveCamera({ lat: result.lat, lng: result.lng, zoom: result.kind === 'city' ? 11 : 15 });
    },
    [moveCamera],
  );

  const handleSaveResult = useCallback(
    (result: MapSearchResult) => {
      addSavedPlace(
        {
          title: result.shortLabel,
          lat: result.lat,
          lng: result.lng,
          address: result.label,
          category: result.kind,
        },
        {
          onSuccess: () => showBanner(`${result.shortLabel} kaydedildi.`),
          onError: (error) => Alert.alert('Yer kaydedilemedi', error.message),
        },
      );
    },
    [addSavedPlace],
  );

  const handlePanic = useCallback(() => {
    Alert.alert(
      'Tüm paylaşımı durdur',
      'Aktif konum paylaşımların ve görünürlüğün kapatılacak. Devam edilsin mi?',
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Durdur',
          style: 'destructive',
          onPress: () => {
            stopAllSharing(undefined, {
              onSuccess: () => {
                showBanner('Tüm konum paylaşımı durduruldu. Hayalet moduna geçildi.');
                setSheet(null);
              },
              onError: (error) => Alert.alert('İşlem tamamlanamadı', error.message),
            });
          },
        },
      ],
    );
  }, [stopAllSharing]);

  const ghost = prefs.ghostMode;
  const privacyLabel = prefs.activeShare
    ? `Paylaşım · ${formatMinutesLeft(prefs.activeShare.expires_at) ?? 'aktif'}`
    : ghost
      ? 'Hayalet modu'
      : prefs.visibility === 'selected'
        ? 'Seçili kişiler'
        : prefs.visibility === 'everyone'
          ? 'Herkes · yaklaşık'
          : 'Bağlantılar';
  // map_explore sunucu tarafında yalnızca aktif paylaşım oturumu varken ve
  // hayalet modu kapalıyken kullanıcıyı listeler — aynı koşul burada.
  const visibleToOthers = Boolean(prefs.activeShare) && !ghost;

  return (
    <View style={styles.root}>
      {/* Harita tüm ekranı kaplar; başlık, arama ve panel üzerinde yüzer. */}
      <View style={StyleSheet.absoluteFill}>
        <MapCanvas
          initialCamera={camera}
          focus={focus}
          markers={markers}
          route={routeLine}
          polygon={polygon}
          heat={
            layers.heatmap === true
              ? (heatQuery.data ?? []).map((cell) => ({
                  lat: cell.lat,
                  lng: cell.lng,
                  intensity: cell.count,
                }))
              : null
          }
          hotspots={hotspots}
          interactive={!drawing}
          userLocation={location.status === 'granted' ? location.point : null}
          selfAvatar={selfAvatar}
          dark={theme.scheme === 'dark'}
          onMarkerPress={handleMarkerPress}
          onCameraChange={handleCameraChange}
          // Boş bölge dokunuşu: seçim kapanır ve (sosyal katman açıksa)
          // çevredeki gönderi/hikâyeler alttan listelenir. İşaret basışının
          // hemen ardından gelen harita dokunuşu yutulur; işaretin ~44 px
          // yakınına düşen dokunuşlar işarete yönlendirilir (avatar/meda
          // işaretlerinin altındaki adresin seçilmesini önler).
          onMapPress={(point) => {
            if (Date.now() - lastMarkerTapAt.current < 400) {
              return;
            }
            const metersPerPixel =
              (156543.03392 * Math.cos((point.lat * Math.PI) / 180)) /
              2 ** camera.zoom;
            const tolerance = clamp(metersPerPixel * 44, 25, 600);
            let nearest: MapPoint | null = null;
            let nearestDistance = tolerance;
            for (const candidate of markers) {
              const distance = haversineMeters(candidate, point);
              if (distance < nearestDistance) {
                nearest = candidate;
                nearestDistance = distance;
              }
            }
            if (nearest) {
              handleMarkerPress(nearest);
              return;
            }
            setSelected(null);
            if (socialOn) {
              // Isı halesi içine dokunulduysa liste hâlenin merkezinden açılır:
              // o bölgedeki tüm paylaşımlar mesafe sırasıyla gelir.
              const spot = hotspots?.find(
                (candidate) => haversineMeters(candidate, point) <= (candidate.radius ?? 150),
              );
              const center = spot ? { lat: spot.lat, lng: spot.lng } : point;
              setAreaTap(center);
              setAreaLabel(null);
              void reverseGeocode(center).then((result) => {
                if (result.ok) {
                  setAreaLabel(result.data);
                }
              });
            }
          }}
          // Pin bırakma bilinçli bir hareket ister: basılı tutma. Yanlışlıkla
          // dokunuşlar artık yalnızca seçimi kapatır, haritaya pin düşürmez.
          onMapLongPress={(point) => {
            haptics.tap();
            const id = `tap:${point.lat.toFixed(4)}:${point.lng.toFixed(4)}`;
            const pin: MapPoint = {
              id,
              kind: 'place',
              lat: point.lat,
              lng: point.lng,
              title: 'Seçilen nokta',
              subtitle: `${point.lat.toFixed(4)}, ${point.lng.toFixed(4)}`,
            };
            setSearchedPin(pin);
            setSelected(pin);
            setPanel((current) => (current === 'compact' ? 'half' : current));
            void reverseGeocode(point).then((result) => {
              if (!result.ok) {
                return;
              }
              const relabel = (current: MapPoint | null) =>
                current && current.id === id ? { ...current, title: result.data } : current;
              setSearchedPin(relabel);
              setSelected(relabel);
            });
          }}
        />

        {drawing ? (
          <DrawingOverlay
            enabled
            camera={camera}
            onChange={setDrawn}
            clearSignal={drawClear}
            undoSignal={drawUndo}
          />
        ) : null}

        {!zen && uiChrome.controls ? (
          <MapFloatingControls
            onAction={handleControl}
            ghost={ghost}
            expanded={panel === 'expanded'}
            locating={location.requesting}
            topOffset={headerHeight > 0 ? headerHeight + 12 : topInset + 12}
            controls={
              drawing
                ? []
                : exploreActive
                  ? ['layers', 'locate', 'draw', 'areas', 'safety', 'expand', 'zen', 'quick']
                  : undefined
            }
          />
        ) : null}

        {/* Tam ekran (zen) veya gizlenmiş buton sütununda geri getirme
            kapısı; kontroller kapalıyken tek çıkış noktasıdır. */}
        {zen || !uiChrome.controls ? (
          <View
            pointerEvents="box-none"
            style={[
              styles.restoreRow,
              { bottom: insets.bottom + (uiChrome.panel && !zen ? 96 : 22) },
            ]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Harita arayüzünü göster"
              hitSlop={6}
              onPress={() => {
                haptics.tap();
                restoreChrome();
              }}
              style={({ pressed }) => [
                styles.restoreFab,
                theme.shadows.sm,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.border,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}
            >
              <Ionicons name="eye-outline" size={18} color={theme.colors.textSecondary} />
              <AppText variant="caption" color="textSecondary">
                Arayüzü göster
              </AppText>
            </Pressable>
          </View>
        ) : null}

        {/* Zen'de üst satır da gizlidir; çıkış için küçük bir geri düğmesi
            kalır. Konum paylaşımı açıksa yanında minik "görünüyorsun"
            göstergesi durur. */}
        {zen ? (
          <View style={[styles.zenTopRow, { top: topInset + 8 }]} pointerEvents="box-none">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Geri"
              hitSlop={8}
              onPress={() => router.back()}
              style={[
                styles.iconButton,
                theme.shadows.sm,
                { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
              ]}
            >
              <Ionicons name="chevron-back" size={20} color={theme.colors.text} />
            </Pressable>
            {visibleToOthers && uiChrome.visibility ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Haritada görünüyorsun, ayarlar için dokun"
                onPress={() => {
                  haptics.tap();
                  restoreChrome();
                  setSheet('privacy');
                }}
                style={({ pressed }) => [
                  styles.visiblePill,
                  theme.shadows.sm,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: `${theme.colors.success}55`,
                    opacity: pressed ? 0.88 : 1,
                  },
                ]}
              >
                <View style={[styles.visibleDot, { backgroundColor: theme.colors.success }]} />
                <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                  Görünüyorsun
                </AppText>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>

      {/* Üst kenarda okunabilirlik için yumuşak geçiş; haritayı kapatmaz. */}
      <LinearGradient
        pointerEvents="none"
        colors={[
          `${theme.colors.background}D9`,
          `${theme.colors.background}66`,
          `${theme.colors.background}00`,
        ]}
        locations={[0, 0.55, 1]}
        style={[styles.topScrim, { height: headerHeight + 24 }]}
      />

      <View
        pointerEvents="box-none"
        onLayout={(event) => setHeaderHeight(event.nativeEvent.layout.height)}
        style={[styles.topOverlay, { paddingTop: topInset + 6 }]}
      >
        {zen ? null : drawing ? (
          <View
            style={[
              styles.drawCard,
              theme.shadows.card,
              { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
            ]}
          >
            <View style={styles.drawHead}>
              <View style={styles.flex}>
                <AppText variant="bodyStrong">Alan çiz</AppText>
                <AppText variant="caption" color="textTertiary">
                  Parmağınla kapalı bir alan çiz · {drawn.length} nokta
                </AppText>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Çizimi iptal et"
                hitSlop={6}
                onPress={handleDrawCancel}
              >
                <Ionicons name="close" size={20} color={theme.colors.textSecondary} />
              </Pressable>
            </View>
            <View style={styles.drawActions}>
              <Button
                label="Geri al"
                variant="outline"
                size="sm"
                disabled={drawn.length === 0}
                onPress={() => setDrawUndo((value) => value + 1)}
                style={styles.flex}
              />
              <Button
                label="Temizle"
                variant="outline"
                size="sm"
                disabled={drawn.length === 0}
                onPress={() => {
                  setDrawn([]);
                  setDrawClear((value) => value + 1);
                }}
                style={styles.flex}
              />
              <Button
                label={areaSearch.isPending ? 'Aranıyor…' : 'Bu alanda ara'}
                size="sm"
                disabled={drawn.length < 3 || areaSearch.isPending}
                onPress={handleDrawComplete}
                style={styles.flex}
              />
            </View>
          </View>
        ) : (
          <>
        {/* Başlık gizliyken bile geri dönüş her zaman erişilebilir kalır. */}
        {!uiChrome.header ? (
          <View style={styles.topRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Geri"
              hitSlop={8}
              onPress={() => router.back()}
              style={[
                styles.iconButton,
                theme.shadows.sm,
                { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
              ]}
            >
              <Ionicons name="chevron-back" size={20} color={theme.colors.text} />
            </Pressable>
          </View>
        ) : null}
        {uiChrome.header ? (
        <View style={styles.topRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Geri"
            hitSlop={8}
            onPress={() => router.back()}
            style={[
              styles.iconButton,
              theme.shadows.sm,
              { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
            ]}
          >
            <Ionicons name="chevron-back" size={20} color={theme.colors.text} />
          </Pressable>

          <View style={styles.flex} pointerEvents="none">
            <AppText variant="h3" numberOfLines={1}>
              Etkileşim Haritası
            </AppText>
            <AppText variant="caption" color="textSecondary" numberOfLines={1}>
              Trabzon · {radiusForZoom(camera.zoom)} km yarıçap
            </AppText>
          </View>

          {historyEnabled ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Türk Tarih Atlası"
            hitSlop={6}
            onPress={() => {
              haptics.tap();
              router.push('/atlas' as never);
            }}
            style={[
              styles.iconButton,
              theme.shadows.sm,
              {
                backgroundColor: layers.history ? `${HISTORY_GOLD}26` : theme.colors.surface,
                borderColor: layers.history ? HISTORY_GOLD : theme.colors.border,
              },
            ]}
          >
            <Ionicons
              name="sparkles-outline"
              size={19}
              color={layers.history ? HISTORY_GOLD : theme.colors.text}
            />
          </Pressable>
          ) : null}

          {exploreActive ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Haritaya yer öner"
                hitSlop={6}
                onPress={() => {
                  haptics.tap();
                  setSuggestOpen(true);
                }}
                style={[
                  styles.iconButton,
                  theme.shadows.sm,
                  { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
                ]}
              >
                <Ionicons name="add" size={21} color={theme.colors.text} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Keşfet filtreleri"
                hitSlop={6}
                onPress={() => {
                  haptics.tap();
                  setSheet('filter');
                }}
                style={[
                  styles.iconButton,
                  theme.shadows.sm,
                  { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
                ]}
              >
                <Ionicons name="options-outline" size={19} color={theme.colors.text} />
              </Pressable>
            </>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Benim haritam"
            hitSlop={6}
            onPress={() => {
              haptics.tap();
              setSheet('mymap');
            }}
            style={[
              styles.iconButton,
              theme.shadows.sm,
              { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
            ]}
          >
            <Ionicons name="bookmark-outline" size={19} color={theme.colors.text} />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Gizlilik: ${privacyLabel}`}
            onPress={() => {
              haptics.tap();
              setSheet('privacy');
            }}
            style={[
              styles.privacyChip,
              theme.shadows.sm,
              {
                backgroundColor: ghost ? `${theme.colors.success}1F` : `${theme.colors.warning}1F`,
                borderColor: ghost ? `${theme.colors.success}55` : `${theme.colors.warning}55`,
              },
            ]}
          >
            <Ionicons
              name={ghost ? 'eye-off-outline' : 'location'}
              size={13}
              color={ghost ? theme.colors.success : theme.colors.warning}
            />
            <AppText variant="caption" style={{ color: ghost ? theme.colors.success : theme.colors.warning }}>
              {privacyLabel}
            </AppText>
          </Pressable>
        </View>
        ) : null}

        {uiChrome.search ? (
        <Pressable
          accessibilityRole="search"
          accessibilityLabel="Haritada ara"
          onPress={() => {
            haptics.tap();
            setExploreQuery('');
            setSheet('search');
          }}
          style={({ pressed }) => [
            styles.searchBar,
            theme.shadows.sm,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              opacity: pressed ? 0.9 : 1,
            },
          ]}
        >
          <Ionicons name="search-outline" size={18} color={theme.colors.textTertiary} />
          <AppText variant="body" color="textTertiary" style={styles.flex} numberOfLines={1}>
            Şehir, mekân veya adres ara
          </AppText>
          <Ionicons name="mic-outline" size={18} color={theme.colors.textTertiary} />
        </Pressable>
        ) : null}

        {uiChrome.chips ? (
          <>
        <MapModeChips mode={mode} onChange={handleMode} />

        {socialOn ? (
          <SocialFilterChips selected={socialFilter} onChange={setSocialFilter} />
        ) : null}

        {exploreActive ? (
          <ExploreCategoryChips
            categories={exploreBootstrap.data?.place_categories ?? []}
            selected={categorySlugs}
            onToggle={toggleCategory}
            onReset={() => setCategorySlugs([])}
            showPlaces={placesOn}
            onTogglePlaces={() => handleToggleLayer('places')}
            showRealEstate={realestateOn}
            onToggleRealEstate={() => handleToggleLayer('realestate')}
          />
        ) : null}

        {historyOn ? (
          <HistoryPeriodBar period={historyPeriod} onChange={setHistoryPeriod} />
        ) : null}
          </>
        ) : null}

        {visibleToOthers && uiChrome.visibility ? (
          <View
            style={[
              styles.visiblePill,
              theme.shadows.sm,
              {
                backgroundColor: theme.colors.surface,
                borderColor: `${theme.colors.success}55`,
              },
            ]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Haritada görünüyorsun, ayarlar için dokun"
              onPress={() => {
                haptics.tap();
                setSheet('privacy');
              }}
              style={({ pressed }) => [
                styles.visiblePillMain,
                { opacity: pressed ? 0.88 : 1 },
              ]}
            >
              <View style={[styles.visibleDot, { backgroundColor: theme.colors.success }]} />
              <AppText variant="caption" color="textSecondary" style={styles.flex} numberOfLines={1}>
                Şu an haritada görünüyorsun
              </AppText>
              <AppText variant="caption" style={{ color: theme.colors.primaryDeep }}>
                Kapat
              </AppText>
            </Pressable>
            {/* Göstergeyi hızlıca gizleme; katmanlar panelinden geri açılır. */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Göstergeyi gizle"
              hitSlop={6}
              onPress={() => {
                haptics.tap();
                toggleChrome('visibility');
              }}
              style={({ pressed }) => [
                styles.visibleHide,
                {
                  backgroundColor: theme.colors.surfaceMuted,
                  borderColor: theme.colors.border,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}
            >
              <Ionicons name="eye-off-outline" size={13} color={theme.colors.textSecondary} />
            </Pressable>
          </View>
        ) : null}

        {routeBusy || routeInfo ? (
          <View
            style={[
              styles.routePill,
              theme.shadows.sm,
              { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
            ]}
          >
            {routeBusy || !routeInfo ? (
              <ActivityIndicator size="small" color={theme.colors.primaryDeep} />
            ) : (
              <Ionicons name="navigate" size={14} color={theme.colors.primaryDeep} />
            )}
            <AppText variant="caption" color="textSecondary" style={styles.flex}>
              {routeBusy || !routeInfo
                ? 'Güzergâh hesaplanıyor…'
                : `${formatRouteDistance(routeInfo.distanceMeters)} · ${
                    routeInfo.durationMinutes < 1 ? '<1 dk' : `~${routeInfo.durationMinutes} dk`
                  }`}
            </AppText>
            {!routeBusy && routeInfo ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Güzergâhı kapat"
                hitSlop={8}
                onPress={() => {
                  setRouteLine(null);
                  setRouteInfo(null);
                }}
              >
                <Ionicons name="close" size={14} color={theme.colors.textTertiary} />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {banner ? (
          <View
            style={[
              styles.banner,
              { backgroundColor: theme.colors.primarySoft, borderColor: theme.colors.primary },
            ]}
          >
            <Ionicons name="information-circle" size={15} color={theme.colors.primaryDeep} />
            <AppText variant="caption" color="primaryDeep" style={styles.flex}>
              {banner}
            </AppText>
          </View>
        ) : null}
          </>
        )}
      </View>

      {!zen && uiChrome.panel ? (
      <MapDiscoveryPanel
        state={panel}
        onChangeState={setPanel}
        points={markers}
        counts={explore.data?.counts ?? { friends: 0, rides: 0 }}
        selected={selected}
        loading={explore.isFetching || placesQuery.isFetching || listingsQuery.isFetching}
        error={
          explore.isError
            ? explore.error.message
            : placesQuery.isError || listingsQuery.isError
              ? 'Keşfet kayıtları alınamadı. Yakınlaştırıp tekrar dene.'
              : null
        }
        onRetry={() => {
          void explore.refetch();
          void placesQuery.refetch();
          void listingsQuery.refetch();
        }}
        onSelectPoint={(point) => {
          if (point.kind === 'post' || point.kind === 'reel') {
            setPostGroup([point]);
            return;
          }
          if (point.kind === 'story') {
            openStoryFor(point.meta?.author_id as string | undefined);
            return;
          }
          if (point.kind === 'friend') {
            setPersonPoint(point);
            return;
          }
          if (point.kind === 'checkin') {
            const postId = point.meta?.postId as string | undefined;
            if (postId) {
              router.push(`/post/${postId}` as never);
              return;
            }
          }
          setSelected(point);
          setSearchedPin(null);
          // Listeden/avatar şeridinden seçimde harita da işarete gider.
          moveCamera({
            lat: point.lat,
            lng: point.lng,
            zoom: Math.max(camera.zoom, 14),
          });
        }}
        onLocate={() => void handleLocate()}
        onClearSelection={() => setSelected(null)}
        onZoomIn={() => {
          if (!selected) {
            return;
          }
          moveCamera({ lat: selected.lat, lng: selected.lng, zoom: clamp(camera.zoom + 2, 3, 18) });
        }}
        onDirections={(target) => void handleDirections(target)}
        onOpenDetail={handleOpenDetail}
        mode={mode}
        radiusKm={radiusForZoom(settledCamera.zoom)}
        updatedAt={explore.data?.generatedAt ?? null}
        center={settledCamera}
        showOsmAttribution={exploreActive}
      />
      ) : null}

      {sheet === 'layers' ? (
        <MapLayersSheet
          visible
          onClose={() => setSheet(null)}
          layers={layers}
          density={density}
          onToggle={handleToggleLayer}
          chrome={uiChrome}
          onToggleChrome={toggleChrome}
          hiddenLayers={historyEnabled ? undefined : ['history']}
          onDensity={(next) => {
            setDensity(next);
            savePrefs.mutate({ density: next });
          }}
        />
      ) : null}

      {sheet === 'quick' ? (
        <MapQuickSheet visible onClose={() => setSheet(null)} onSelect={handleQuick} />
      ) : null}

      {sheet === 'friends' ? (
        <MapFriendsSheet
          visible
          onClose={() => setSheet(null)}
          friends={friendsQuery.data ?? []}
          loading={friendsQuery.isLoading}
        />
      ) : null}

      {sheet === 'search' ? (
        <MapSearchSheet
          visible
          onClose={() => setSheet(null)}
          onPick={handleSearchPick}
          onSaveResult={handleSaveResult}
          onPickSaved={(place) => {
            const pin: MapPoint = {
              id: `saved:${place.id}`,
              kind: 'place',
              lat: place.lat,
              lng: place.lng,
              title: place.title,
              subtitle: place.address,
            };
            setSearchedPin(pin);
            setSelected(pin);
            setPanel('half');
            setSheet(null);
            moveCamera({ lat: place.lat, lng: place.lng, zoom: 15 });
          }}
          proximity={location.point ?? { lat: camera.lat, lng: camera.lng }}
          saved={savedQuery.data ?? []}
          onQueryChange={setExploreQuery}
          exploreItems={exploreSearch.data?.items ?? []}
          exploreLoading={exploreSearch.isFetching}
          onExplorePick={focusExploreItem}
          onVenuePick={(venue) => {
            setSheet(null);
            setExploreQuery('');
            setPlaceDetailId(venue.id);
          }}
        />
      ) : null}

      {sheet === 'privacy' ? (
        <MapPrivacySheet
          visible
          onClose={() => setSheet(null)}
          prefs={prefs}
          friends={friendsQuery.data ?? []}
          friendsLoading={friendsQuery.isLoading}
          saving={savePrefs.isPending}
          shareBusy={startShare.isPending || stopShare.isPending || stopAll.isPending}
          shareError={shareError}
          locationStatus={location.status}
          onRequestLocation={() => void location.request()}
          onPatch={handlePatch}
          onStartShare={(input) => void handleStartShare(input)}
          onStopShare={() =>
            stopShare.mutate(undefined, {
              onSuccess: () => showBanner('Konum paylaşımı durduruldu.'),
              onError: (error) => setShareError(error.message),
            })
          }
          onPanic={handlePanic}
        />
      ) : null}

      {sheet === 'mymap' ? (
        <MapMyMapSheet
          visible
          onClose={() => setSheet(null)}
          prefs={prefs}
          savedPlaces={savedQuery.data ?? []}
          regions={regionsQuery.data ?? []}
          onDeletePlace={(id) => deleteSaved.mutate(id)}
          onUnfollowRegion={(id) => unfollowRegion.mutate(id)}
          onStopShare={() => stopShare.mutate()}
          onOpenSearch={() => setSheet('search')}
          onOpenSafety={() => setSheet('privacy')}
        />
      ) : null}

      {historyCity ? (
        <HistoryCapitalSheet
          visible
          city={historyCity}
          onClose={() => setHistoryCity(null)}
          onShowOnMap={(city) =>
            moveCamera({ lat: city.lat, lng: city.lng, zoom: 9 })
          }
        />
      ) : null}

      {/* Sosyal harita yüzeyleri: avatar → profil kartı, gönderi → önizleme,
          boş bölge → içerik listesi, hikâye → mevcut görüntüleyici. */}
      <MapPersonSheet
        point={personPoint}
        onClose={() => setPersonPoint(null)}
        onOpenProfile={(username) => {
          setPersonPoint(null);
          openProfile(username);
        }}
      />

      <MapPostSheet
        points={postGroup}
        onClose={() => setPostGroup([])}
        onOpenPost={(postId) => {
          setPostGroup([]);
          router.push(`/post/${postId}` as never);
        }}
        onOpenReel={(reelId) => {
          setPostGroup([]);
          router.push(`/reel/${reelId}` as never);
        }}
        onOpenProfile={openProfile}
        onBrowseArea={(center) => {
          setPostGroup([]);
          setAreaTap(center);
          setAreaLabel(null);
          void reverseGeocode(center).then((result) => {
            if (result.ok) {
              setAreaLabel(result.data);
            }
          });
        }}
      />

      <MapAreaSheet
        visible={areaTap !== null}
        label={areaLabel}
        items={areaQuery.data?.items ?? []}
        loading={areaQuery.isFetching}
        onClose={() => setAreaTap(null)}
        onOpenPost={(postId) => {
          setAreaTap(null);
          router.push(`/post/${postId}` as never);
        }}
        onOpenStories={(authorId) => {
          setAreaTap(null);
          openStoryFor(authorId);
        }}
        onOpenReel={(reelId) => {
          setAreaTap(null);
          router.push(`/reel/${reelId}` as never);
        }}
        onOpenProfile={openProfile}
      />

      {storyView ? (
        <StoryViewer
          key={`${storyView.group.author_id}-${storyView.index}-${storyView.viewers ? 'v' : 'n'}`}
          group={storyView.group}
          groups={[storyView.group]}
          startIndex={storyView.index}
          initialShowViewers={storyView.viewers}
          onOpenProfile={(group) => {
            setStoryView(null);
            openProfile(group.username ?? null);
          }}
          onViewersProfile={(group, index, action) => {
            resumeStoryRef.current = { group, index, viewers: true };
            setStoryView(null);
            action();
          }}
          onClose={() => setStoryView(null)}
        />
      ) : null}

      {sheet === 'filter' ? (
        <ExploreFilterSheet
          visible
          districts={exploreBootstrap.data?.districts ?? []}
          filters={exploreFilters}
          onClose={() => setSheet(null)}
          onApply={(next) => {
            setExploreFilters(next);
            setSheet(null);
            if (next.districtId != null) {
              const district = exploreBootstrap.data?.districts.find(
                (item) => item.id === next.districtId,
              );
              if (district?.lat != null && district.lng != null) {
                moveCamera({ lat: district.lat, lng: district.lng, zoom: 13 });
              }
            }
          }}
          onDistrictFocus={(district: District) => {
            if (district.lat != null && district.lng != null) {
              moveCamera({ lat: district.lat, lng: district.lng, zoom: 13 });
            }
          }}
        />
      ) : null}

      {sheet === 'areas' ? (
        <SavedAreasSheet
          visible
          areas={savedAreasQuery.data ?? []}
          onClose={() => setSheet(null)}
          onOpenArea={openSavedArea}
          onDelete={(area) =>
            Alert.alert('Aramayı sil', `“${area.label}” kalıcı olarak silinsin mi?`, [
              { text: 'Vazgeç', style: 'cancel' },
              {
                text: 'Sil',
                style: 'destructive',
                onPress: () =>
                  deleteArea.mutate(area.id, {
                    onSuccess: () => showBanner('Kayıtlı arama silindi.'),
                    onError: (error) => Alert.alert('Silinemedi', error.message),
                  }),
              },
            ])
          }
        />
      ) : null}

      <AreaResultSheet
        visible={areaOpen}
        result={areaResult}
        onClose={() => setAreaOpen(false)}
        onEdit={() => {
          setAreaOpen(false);
          handleDrawStart();
        }}
        onSave={() => {
          setAreaOpen(false);
          setSaveLabel(defaultSaveLabel);
          setSheet('save-area');
        }}
        onSelectPlace={(place) => {
          setAreaOpen(false);
          setPlaceDetailId(place.id);
        }}
        onSelectListing={(listing) => {
          setAreaOpen(false);
          router.push(`/marketplace/real-estate/${listing.id}` as never);
        }}
      />

      <SaveAreaSheet
        visible={sheet === 'save-area'}
        defaultLabel={saveLabel}
        loading={saveArea.isPending}
        onClose={() => setSheet(null)}
        onSave={handleSaveArea}
      />

      <PlaceDetailSheet
        visible={Boolean(placeDetailId)}
        placeId={placeDetailId}
        onClose={() => {
          setPlaceDetailId(null);
          void placesQuery.refetch();
        }}
        onManage={(id) => {
          setPlaceDetailId(null);
          router.push(`/business/${id}` as never);
        }}
      />

      <PlaceSuggestModal
        visible={suggestOpen}
        initial={location.point ?? { lat: camera.lat, lng: camera.lng }}
        onClose={() => setSuggestOpen(false)}
        onSubmitted={() => {
          setSuggestOpen(false);
          showBanner('Önerin moderasyon kuyruğuna alındı.');
        }}
      />

      {sheet === 'onboarding' ? (
        <MapOnboarding
          visible
          onDone={() => {
            setSheet(null);
            savePrefs.mutate({ onboarding_done: true });
          }}
          onRequestLocation={() => {
            void location.request().then((point) => {
              if (point) {
                showBanner('Konum izni verildi. Paylaşımı yalnızca sen başlattığında kullanılır.');
              }
            });
          }}
          requestingLocation={location.requesting}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  // Harita tam ekran olduğu için tüm arayüz haritanın üzerine mutlak konumla
  // yerleşir; box-none sayesinde boş alanlarda harita hareketi engellenmez.
  topOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    gap: 10,
  },
  topScrim: { position: 'absolute', top: 0, left: 0, right: 0 },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flex: { flex: 1 },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  privacyChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 130,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    height: 46,
    paddingHorizontal: 13,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  placeholderHead: { paddingHorizontal: 16, paddingTop: 6 },
  placeholderBody: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 32 },
  routePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  drawCard: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  drawHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  drawActions: { flexDirection: 'row', gap: 8 },
  restoreRow: {
    position: 'absolute',
    right: 12,
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  restoreFab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  zenBack: { position: 'absolute', left: 16 },
  zenTopRow: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  visiblePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 6,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    alignSelf: 'flex-start',
  },
  visiblePillMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 1,
    paddingLeft: 6,
    paddingVertical: 3,
  },
  visibleHide: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  visibleDot: { width: 7, height: 7, borderRadius: 4 },
});

/** Sosyal katman açıkken mod çiplerinin altında görünen içerik filtresi. */
const SOCIAL_FILTERS: { key: MapSocialFilter; label: string; icon: string }[] = [
  { key: 'all', label: 'Tümü', icon: 'grid-outline' },
  { key: 'posts', label: 'Gönderiler', icon: 'images-outline' },
  { key: 'stories', label: 'Hikâyeler', icon: 'aperture-outline' },
  { key: 'photos', label: 'Fotoğraflar', icon: 'camera-outline' },
  { key: 'videos', label: 'Videolar', icon: 'videocam-outline' },
  { key: 'nearby', label: 'Yakınımda', icon: 'navigate-outline' },
  { key: 'latest', label: 'Son paylaşılanlar', icon: 'time-outline' },
];

function SocialFilterChips({
  selected,
  onChange,
}: {
  selected: MapSocialFilter;
  onChange: (filter: MapSocialFilter) => void;
}) {
  const { theme } = useTheme();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={chipStyles.row}
      keyboardShouldPersistTaps="handled"
    >
      {SOCIAL_FILTERS.map((item) => {
        const active = item.key === selected;
        return (
          <Pressable
            key={item.key}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`${item.label} filtresi`}
            onPress={() => {
              if (!active) {
                haptics.tap();
                onChange(item.key);
              }
            }}
            style={({ pressed }) => [
              chipStyles.chip,
              theme.shadows.sm,
              {
                backgroundColor: active ? theme.colors.accent : theme.colors.surface,
                borderColor: active ? theme.colors.accent : theme.colors.border,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            <Ionicons
              name={item.icon as never}
              size={13}
              color={active ? '#FFFFFF' : theme.colors.textSecondary}
            />
            <AppText
              variant="caption"
              color={active ? undefined : 'textSecondary'}
              style={active ? { color: '#FFFFFF' } : undefined}
            >
              {item.label}
            </AppText>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const chipStyles = StyleSheet.create({
  row: { gap: 8, paddingHorizontal: 16, paddingBottom: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
