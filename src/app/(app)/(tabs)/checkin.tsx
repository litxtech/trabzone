import Ionicons from '@expo/vector-icons/Ionicons';
import * as Location from 'expo-location';
import { useLocalSearchParams } from 'expo-router';
import { useRouter } from '@/utils/router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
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
import type { ActivityDuration, ActivityItem, NearbyVenue } from '@/features/activity/types';
import { useExternalPlaceSearch } from '@/features/explore/hooks/use-external-place-search';
import { useVenueDiscovery } from '@/features/places/hooks/use-venue';
import type { DiscoverVenue } from '@/features/places/types';
import { PlaceSuggestModal } from '@/features/explore/components/PlaceSuggestModal';
import { importExternalPlace } from '@/features/explore/services/explore-service';
import { MapCanvas } from '@/features/map/components/MapCanvas';
import { useBlockTabSwipe } from '@/features/navigation/tab-swipe';
import type { MapFocus } from '@/features/map/components/map-canvas-types';
import { mapStaticPreview } from '@/features/map/static-map';
import type { MapPoint } from '@/features/map/types';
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
import { layout } from '@/theme';
import { useTheme } from '@/theme/ThemeProvider';
import { toMessage } from '@/utils/error-message';
import { haptics } from '@/utils/haptics';

type LocationState = 'loading' | 'granted' | 'denied';
type PickedVenue = { id: string; name: string } | null;

/** Yakınımda sekmesindeki 4 sütunlu kategori ızgarası. `diger` filtreyi temizler. */
const DISCOVER_CATEGORIES: { key: string; label: string; icon: string }[] = [
  { key: 'kafe', label: 'Kafe', icon: 'cafe-outline' },
  { key: 'restoran', label: 'Restoran', icon: 'restaurant-outline' },
  { key: 'otel', label: 'Otel', icon: 'bed-outline' },
  { key: 'bar', label: 'Bar / Eğlence', icon: 'wine-outline' },
  { key: 'magaza', label: 'Mağaza', icon: 'bag-handle-outline' },
  { key: 'muze', label: 'Tarihi Yerler', icon: 'library-outline' },
  { key: 'park', label: 'Park', icon: 'leaf-outline' },
  { key: 'diger', label: 'Diğer', icon: 'albums-outline' },
];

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
  const [radius, setRadius] = useState(0);
  const [cats, setCats] = useState<string[]>([]);
  const [mapMode, setMapMode] = useState(false);
  const [query, setQuery] = useState('');
  const [internalResults, setInternalResults] = useState<NearbyVenue[]>([]);
  const [importing, setImporting] = useState<string | null>(null);
  const [searchPoint, setSearchPoint] = useState<{ lat: number; lng: number } | null>(null);
  const [cameraMoved, setCameraMoved] = useState<{ lat: number; lng: number } | null>(null);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [locInfoDismissed, setLocInfoDismissed] = useState(false);
  const [mapFocus, setMapFocus] = useState<MapFocus | null>(null);
  const [mapFiltersOpen, setMapFiltersOpen] = useState(false);
  const [mapActiveOnly, setMapActiveOnly] = useState(false);
  const [mapSheetOpen, setMapSheetOpen] = useState(true);
  const insets = useSafeAreaInsets();

  const debouncedQuery = useDebouncedValue(query.trim(), 320);
  const searching = debouncedQuery.length >= 2;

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
    enabled: locationState === 'granted' && !searching && pickerActive,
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

  useEffect(() => {
    if (!searching) {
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
    const seen = new Set(internalResults.map((v) => v.name.toLocaleLowerCase('tr')));
    return [...internalResults, ...external.filter((v) => !seen.has(v.name.toLocaleLowerCase('tr')))];
  }, [searching, nearby.venues, internalResults, externalSearch.items]);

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

  const selectVenue = useCallback(
    async (picked: NearbyVenue) => {
      haptics.tap();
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

  const mapMarkers = useMemo<MapPoint[]>(
    () =>
      venues
        .filter((item) => item.distanceM >= 0)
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
    [venues],
  );

  // --- Adım 2: composer ----------------------------------------------------
  const [activityText, setActivityText] = useState('');
  const [body, setBody] = useState('');
  const [duration, setDuration] = useState<ActivityDuration | 0>(180);
  const [visibility, setVisibility] = useState<'public' | 'followers'>('public');
  const [hideProfile, setHideProfile] = useState(false);
  const [shareLocation, setShareLocation] = useState(false);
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
          // Konum alınamazsa rızasız paylaşılmaz.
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
        ]}
      >
        <View style={[styles.venueThumb, { backgroundColor: theme.colors.primarySoft }]}>
          {thumb ? (
            <AppImage
              source={{ uri: thumb }}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              recycleKey={thumb}
            />
          ) : null}
          {importing === row.key ? (
            <ActivityIndicator size="small" color={theme.colors.primary} />
          ) : !thumb ? (
            <Ionicons
              name={(row.icon as never) || 'location-outline'}
              size={20}
              color={theme.colors.primary}
            />
          ) : null}
          {row.activeNow > 0 ? (
            <View style={[styles.thumbLive, { backgroundColor: theme.colors.success }]}>
              <AppText variant="caption" style={styles.thumbLiveText}>
                {row.activeNow}
              </AppText>
            </View>
          ) : null}
        </View>
        <View style={styles.venueText}>
          <View style={styles.venueNameRow}>
            <AppText variant="bodyStrong" numberOfLines={1} style={styles.venueName}>
              {row.name}
            </AppText>
            {row.isVerified ? (
              <Ionicons name="checkmark-circle" size={14} color={theme.colors.primary} />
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
      <View style={styles.panelHeader}>
        <AppText variant="caption" color="textTertiary">
          {view === 'discover' ? 'Mekân veya konum' : 'Konum'}
        </AppText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Mekân seçimini kapat"
          onPress={() => (view === 'discover' ? setDiscoverTab('near') : setStep('compose'))}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
        >
          <Ionicons name="close" size={18} color={theme.colors.textTertiary} />
        </Pressable>
      </View>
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
              styles.nearMeRow,
              {
                backgroundColor: theme.colors.primarySoft,
                opacity: pressed ? 0.8 : 1,
              },
            ]}
          >
            <Ionicons name="navigate" size={19} color={theme.colors.primary} />
            <View style={styles.nearMeText}>
              <AppText variant="bodyStrong" color="primaryDeep" numberOfLines={1}>
                Yaklaşık konumunu paylaş
              </AppText>
              <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                Mekân adı olmadan — çevrendekiler seni bulur
              </AppText>
            </View>
            <Ionicons name="chevron-forward" size={15} color={theme.colors.primary} />
          </Pressable>
          <View style={styles.panelSearch}>
            <TextField
              placeholder="Mekân veya adres ara…"
              value={query}
              onChangeText={setQuery}
              leftIcon="search-outline"
            />
          </View>

          {!searching && locationState === 'granted' ? (
            <>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filterRow}
                keyboardShouldPersistTaps="handled"
              >
                {CHECKIN_RADIUS_OPTIONS.map((item) => radiusChip(item))}
              </ScrollView>
              <View style={styles.categoryGrid}>
                {CHECKIN_VENUE_CATEGORIES.map((item) => {
                  const active = cats.includes(item.key);
                  return (
                    <Pressable
                      key={item.key}
                      accessibilityRole="button"
                      accessibilityLabel={`Kategori ${item.label}`}
                      onPress={() => {
                        haptics.tap();
                        setCats((prev) =>
                          prev.includes(item.key)
                            ? prev.filter((key) => key !== item.key)
                            : [...prev, item.key],
                        );
                      }}
                      style={({ pressed }) => [
                        styles.categoryCell,
                        {
                          backgroundColor: active
                            ? theme.colors.primarySoft
                            : theme.colors.surfaceMuted,
                          borderColor: active ? theme.colors.primary : 'transparent',
                          opacity: pressed ? 0.8 : 1,
                        },
                      ]}
                    >
                      <Ionicons
                        name={item.icon as never}
                        size={19}
                        color={active ? theme.colors.primary : theme.colors.textSecondary}
                      />
                      <AppText
                        variant="caption"
                        numberOfLines={1}
                        style={{
                          color: active ? theme.colors.primaryDeep : theme.colors.textSecondary,
                        }}
                      >
                        {item.label}
                      </AppText>
                    </Pressable>
                  );
                })}
              </View>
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
                <View style={styles.statusActions}>
                  {searchPoint ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Konumuma dön"
                      onPress={() => {
                        haptics.tap();
                        setSearchPoint(null);
                      }}
                      style={({ pressed }) => [
                        styles.toggleButton,
                        { backgroundColor: theme.colors.primarySoft, opacity: pressed ? 0.7 : 1 },
                      ]}
                    >
                      <Ionicons name="locate-outline" size={14} color={theme.colors.primary} />
                      <AppText variant="caption" color="primary">
                        Konumum
                      </AppText>
                    </Pressable>
                  ) : null}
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
                      styles.toggleButton,
                      {
                        backgroundColor: mapActive
                          ? theme.colors.primarySoft
                          : theme.colors.surfaceMuted,
                        opacity: pressed ? 0.7 : 1,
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
                    >
                      {mapActive ? 'Liste' : 'Harita'}
                    </AppText>
                  </Pressable>
                </View>
              </View>
            </>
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
                markers={mapMarkers}
                userLocation={coords ?? effectiveCenter}
                focus={mapFocus}
                dark={theme.scheme === 'dark'}
                onMarkerPress={(point) => {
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
          ) : (
            <ScrollView
              style={[styles.panelListBox, view === 'discover' && styles.panelFull]}
              nestedScrollEnabled
              contentContainerStyle={styles.panelList}
              keyboardShouldPersistTaps="handled"
            >
              {venues.map((item) => (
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
                          ? 'Bu isimde mekân bulunamadı — yazdıkça yeniden aranır.'
                          : 'Bu yarıçapta mekân yok. Yarıçapı büyüt ya da mekân adıyla ara.'}
                      </AppText>
                      <Button
                        label="Mekân öner"
                        variant="ghost"
                        leftIcon={
                          <Ionicons name="add-circle-outline" size={16} color={theme.colors.primary} />
                        }
                        onPress={() => setSuggestOpen(true)}
                      />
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
          <View style={[styles.railThumb, { backgroundColor: theme.colors.primarySoft }]}>
            {cover ? (
              <AppImage source={{ uri: cover }} style={StyleSheet.absoluteFill} contentFit="cover" recycleKey={v.id} />
            ) : (
              <Ionicons name={(v.icon as never) || 'business-outline'} size={22} color={theme.colors.primary} />
            )}
            {v.active_now > 0 ? (
              <View style={[styles.railLive, { backgroundColor: theme.colors.success }]}>
                <AppText variant="caption" style={styles.railLiveText}>
                  {v.active_now} burada
                </AppText>
              </View>
            ) : null}
          </View>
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

    const nearPeople = (nearActivities.data?.pages ?? [])
      .flatMap((page) => page.items ?? [])
      .slice(0, 20);

    // Harita sekmesi tam ekran: başlık ve sekme çubuğu yerine arama, filtre
    // ve konum kontrolleri haritanın üstüne yüzen kartlar olarak biner.
    if (discoverTab === 'map') {
      // "Şu an burada" hızlı filtresi: pinleri ve alt listeyi birlikte daraltır.
      const mapVenues = mapActiveOnly
        ? venues.filter((item) => item.activeNow > 0)
        : venues;
      const activeCount = venues.filter((item) => item.activeNow > 0).length;
      const mapScreenMarkers: MapPoint[] = (searching ? venues : mapVenues)
        .filter((item) => item.distanceM >= 0)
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
        }));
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

          {mapFiltersOpen && !searching ? (
            <View
              style={[
                styles.mapFilterCard,
                {
                  top: insets.top + 112,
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
              <View style={styles.categoryGrid}>
                {DISCOVER_CATEGORIES.map((item) => {
                  const active =
                    item.key === 'diger' ? cats.length === 0 : cats.includes(item.key);
                  return (
                    <Pressable
                      key={item.key}
                      accessibilityRole="button"
                      accessibilityLabel={`Kategori ${item.label}`}
                      onPress={() => toggleDiscoverCategory(item.key)}
                      style={({ pressed }) => [
                        styles.categoryCell,
                        {
                          backgroundColor: active
                            ? theme.colors.primarySoft
                            : theme.colors.surfaceMuted,
                          borderColor: active ? theme.colors.primary : 'transparent',
                          opacity: pressed ? 0.8 : 1,
                        },
                      ]}
                    >
                      <Ionicons
                        name={item.icon as never}
                        size={19}
                        color={active ? theme.colors.primary : theme.colors.textSecondary}
                      />
                      <AppText
                        variant="caption"
                        numberOfLines={1}
                        style={{
                          color: active ? theme.colors.primaryDeep : theme.colors.textSecondary,
                        }}
                      >
                        {item.label}
                      </AppText>
                    </Pressable>
                  );
                })}
              </View>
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
                  paddingBottom: Math.max(insets.bottom, 10) + 6 + theme.layout.tabBarOverlay,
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
                  paddingBottom: insets.bottom + 12 + theme.layout.tabBarOverlay,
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
            {locationState === 'granted' && !locInfoDismissed ? (
              <View
                style={[
                  styles.locRow,
                  { backgroundColor: theme.colors.primarySoft },
                ]}
              >
                <View
                  style={[
                    styles.locIcon,
                    { backgroundColor: theme.colors.primary },
                  ]}
                >
                  <Ionicons name="navigate" size={14} color={theme.colors.onPrimary} />
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Konumunu kullan, aktiviteni paylaş"
                  onPress={() => {
                    haptics.tap();
                    setView('compose');
                  }}
                  style={styles.locMain}
                >
                  <AppText variant="bodyStrong" color="primaryDeep" numberOfLines={1}>
                    Konumun kullanılıyor
                  </AppText>
                  <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                    Yakındaki mekânlar ve check-in&apos;ler gösteriliyor
                  </AppText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Paylaşım ekranını aç"
                  onPress={() => {
                    haptics.tap();
                    setView('compose');
                  }}
                  style={styles.locAction}
                >
                  <Ionicons name="chevron-forward" size={15} color={theme.colors.primary} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Konum bilgisini kapat"
                  hitSlop={8}
                  onPress={() => {
                    haptics.tap();
                    setLocInfoDismissed(true);
                  }}
                  style={styles.locAction}
                >
                  <Ionicons name="close" size={15} color={theme.colors.textTertiary} />
                </Pressable>
              </View>
            ) : null}

            {locationState === 'denied' ? (
              <View
                style={[
                  styles.locRow,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.border,
                    borderWidth: StyleSheet.hairlineWidth,
                  },
                ]}
              >
                <Ionicons name="location-outline" size={18} color={theme.colors.textTertiary} />
                <View style={styles.locMain}>
                  <AppText variant="bodyStrong" numberOfLines={1}>
                    Konum izni verilmedi
                  </AppText>
                  <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                    Yakınındaki mekânlar için konumunu aç
                  </AppText>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Konum iznini aç"
                  onPress={() => void requestLocation()}
                  style={({ pressed }) => [
                    styles.locAction,
                    { opacity: pressed ? 0.6 : 1 },
                  ]}
                >
                  <AppText variant="caption" color="primary">
                    Aç
                  </AppText>
                </Pressable>
              </View>
            ) : null}

            <TextField
              placeholder="Mekân veya adres ara…"
              value={query}
              onChangeText={setQuery}
              leftIcon="search-outline"
            />

            {!searching ? (
              <>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.filterRow}
                  keyboardShouldPersistTaps="handled"
                >
                  {CHECKIN_RADIUS_OPTIONS.map(radiusChip)}
                </ScrollView>

                <View style={styles.categoryGrid}>
                  {DISCOVER_CATEGORIES.map((item) => {
                    const active =
                      item.key === 'diger' ? cats.length === 0 : cats.includes(item.key);
                    return (
                      <Pressable
                        key={item.key}
                        accessibilityRole="button"
                        accessibilityLabel={`Kategori ${item.label}`}
                        onPress={() => toggleDiscoverCategory(item.key)}
                        style={({ pressed }) => [
                          styles.categoryCell,
                          {
                            backgroundColor: active
                              ? theme.colors.primarySoft
                              : theme.colors.surfaceMuted,
                            borderColor: active ? theme.colors.primary : 'transparent',
                            opacity: pressed ? 0.8 : 1,
                          },
                        ]}
                      >
                        <Ionicons
                          name={item.icon as never}
                          size={19}
                          color={active ? theme.colors.primary : theme.colors.textSecondary}
                        />
                        <AppText
                          variant="caption"
                          numberOfLines={1}
                          style={{
                            color: active ? theme.colors.primaryDeep : theme.colors.textSecondary,
                          }}
                        >
                          {item.label}
                        </AppText>
                      </Pressable>
                    );
                  })}
                </View>
              </>
            ) : null}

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

            {venues.map((item) => (
              <View key={item.key}>{renderVenue({ item })}</View>
            ))}
            {venues.length === 0 ? (
              <View>
                {locationState === 'loading' ||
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
                    <Ionicons
                      name="map-outline"
                      size={26}
                      color={theme.colors.textTertiary}
                    />
                    <AppText variant="body" color="textSecondary" style={styles.stateText}>
                      {searching
                        ? 'Bu isimde mekân bulunamadı — yazdıkça yeniden aranır.'
                        : 'Bu yarıçapta mekân yok. Yarıçapı büyüt ya da mekân adıyla ara.'}
                    </AppText>
                    <Button
                      label="Mekân öner"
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
                  </View>
                ) : null}
              </View>
            ) : null}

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

          </ScrollView>
        ) : (
          <View style={styles.discoverPanelWrap}>{venuePicker}</View>
        )}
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
    return (
      <Screen>
        <ScreenHeader
          title="Ben Buradayım"
          subtitle="Bulunduğun mekânı seç"
          onBack={() => setStep('compose')}
        />
        <View style={styles.venueHost}>{venuePicker}</View>
        {suggestModal}
      </Screen>
    );
  }

  return (
    <Screen scroll contentContainerStyle={styles.composeBody}>
      <ScreenHeader
        title="Ben Buradayım"
        subtitle="Durumunu paylaş"
        onBack={() => setView('discover')}
      />

          {venue ? (
            <View
              style={[
                styles.venueChip,
                { backgroundColor: theme.colors.primarySoft, borderRadius: theme.radius.md },
              ]}
            >
              <Ionicons name="location" size={16} color={theme.colors.primary} />
              <View style={styles.venueChipText}>
                <AppText variant="bodyStrong" color="primaryDeep" numberOfLines={1}>
                  {venue.name}
                </AppText>
                <AppText variant="caption" color="textSecondary">
                  Buraya check-in yapıyorsun
                </AppText>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Mekânı değiştir"
                onPress={() => setStep('venue')}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              >
                <AppText variant="caption" color="primary">
                  Değiştir
                </AppText>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Mekânı kaldır"
                onPress={() => setVenue(null)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              >
                <Ionicons name="close" size={16} color={theme.colors.textTertiary} />
              </Pressable>
            </View>
          ) : shareLocation ? (
            <View
              style={[
                styles.venueChip,
                { backgroundColor: theme.colors.primarySoft, borderRadius: theme.radius.md },
              ]}
            >
              <Ionicons name="navigate" size={16} color={theme.colors.primary} />
              <View style={styles.venueChipText}>
                <AppText variant="bodyStrong" color="primaryDeep" numberOfLines={1}>
                  Yaklaşık konumun
                </AppText>
                <AppText variant="caption" color="textSecondary">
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
                <AppText variant="caption" color="primary">
                  Değiştir
                </AppText>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Konumu kaldır"
                onPress={() => setShareLocation(false)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              >
                <Ionicons name="close" size={16} color={theme.colors.textTertiary} />
              </Pressable>
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Konum ekle"
              onPress={() => setStep('venue')}
              style={({ pressed }) => [
                styles.venueChip,
                {
                  backgroundColor: theme.colors.surfaceMuted,
                  borderRadius: theme.radius.md,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              <Ionicons name="location-outline" size={16} color={theme.colors.primary} />
              <View style={styles.venueChipText}>
                <AppText variant="body" color="primary">
                  Konum ekle
                </AppText>
                <AppText variant="caption" color="textTertiary">
                  {"Mekân check-in'i ya da yaklaşık konumun"}
                </AppText>
              </View>
            </Pressable>
          )}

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
  discoverBody: { paddingTop: 4, paddingBottom: layout.tabBarOverlay + 24, gap: 12 },
  locRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
  },
  locIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  locMain: { flex: 1, gap: 1 },
  locAction: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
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
  panelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 24,
  },
  nearMeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
  },
  nearMeText: { flex: 1, gap: 1 },
  panelSearch: {},
  filterRow: { gap: 8, paddingRight: 12, alignItems: 'center' },
  filterChip: {
    height: 32,
    paddingHorizontal: 13,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  categoryCell: {
    flexBasis: '23%',
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderRadius: 12,
    borderWidth: 1,
  },
  panelToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  panelListBox: { flex: 1, minHeight: 0 },
  panelList: { gap: 8, flexGrow: 1, paddingBottom: 2 },
  // Harita görünümü panelin kalan alanını doldurur; liste ile aynı
  // flex davranışı sayesinde küçük bir kutu gibi kalmaz.
  panelMap: { flex: 1, minHeight: 280, borderRadius: 14, overflow: 'hidden' },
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
  statusActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  checkinCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
  },
  checkinCtaText: { fontWeight: '700' },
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
  list: { paddingHorizontal: 20, gap: 8, paddingBottom: layout.tabBarOverlay + 24, flexGrow: 1 },
  venueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  venueThumb: {
    width: 56,
    height: 56,
    borderRadius: 12,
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
  stateBox: { alignItems: 'center', gap: 12, paddingHorizontal: 32, paddingVertical: 28 },
  stateText: { textAlign: 'center' },
  skipRow: { paddingTop: 12, gap: 10, alignItems: 'center' },
  composeBody: { padding: 20, gap: 16, paddingBottom: layout.tabBarOverlay + 20 },
  venueChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 13,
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
