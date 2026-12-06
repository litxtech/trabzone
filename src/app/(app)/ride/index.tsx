import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams } from 'expo-router';
import { useRouter } from '@/utils/router';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Switch,
  TextInput,
  View,
} from 'react-native';

import {
  ActionSheet,
  AppText,
  Badge,
  Button,
  IconButton,
  type ActionSheetItem,
} from '@/components/ui';
import { Screen } from '@/components/ui/Screen';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { AdPlacementSlot, interleaveRows, useAdPlacement } from '@/features/ads';
import { useTheme } from '@/theme/ThemeProvider';

import {
  RideEmptyState,
  RideQuickAction,
  RideRouteBlock,
  RideSection,
  StatusPill,
} from '@/features/ride/components/RideBits';
import { RideMapPreview } from '@/features/ride/components/RideMapPreview';
import { SHOW_SAMPLE_RIDE_CARDS, sampleRideOffers } from '@/features/ride/data/sample-offers';
import { RideOfferCard } from '@/features/ride/components/RideOfferCard';
import { RideRequestCard } from '@/features/ride/components/RideRequestCard';
import { RideHeader } from '@/features/ride/components/RideHeader';
import {
  useMyTrips,
  useRideDiscoverRequests,
  useRideOffer,
  useRideOffersRealtime,
  useRideProfile,
  useRideSearch,
} from '@/features/ride/hooks/use-ride';
import type {
  RideDiscoverRequest,
  RideMode,
  RideScope,
  RideSearchItem,
} from '@/features/ride/types';
import {
  SCOPE_LABEL,
  VERIFICATION_STATUS_LABEL,
  dayLabel,
  formatMoney,
  formatTime,
} from '@/features/ride/utils/format';
import { isIdentityVerified } from '@/features/ride/utils/identity';
import { useMyProfile } from '@/features/profile/hooks/use-my-profile';
import { haptics } from '@/utils/haptics';

type When = 'any' | 'today' | 'tomorrow' | 'week';

const WHEN_LABEL: Record<When, string> = {
  any: 'Esnek',
  today: 'Bugün',
  tomorrow: 'Yarın',
  week: '7 gün',
};

type FeedFilter = 'all' | 'offers' | 'requests';

const FEED_FILTERS: { key: FeedFilter; label: string; icon: React.ComponentProps<typeof Ionicons>['name'] }[] = [
  { key: 'all', label: 'Tümü', icon: 'compass-outline' },
  { key: 'offers', label: 'Yolculuklar', icon: 'car-outline' },
  { key: 'requests', label: 'Yolcu talepleri', icon: 'hand-left-outline' },
];

type FeedEntry =
  | { kind: 'offer'; at: number; offer: RideSearchItem }
  | { kind: 'request'; at: number; request: RideDiscoverRequest };

const MENU_ITEMS: ActionSheetItem[] = [
  {
    key: 'requests',
    label: 'Yolcu taleplerim',
    icon: 'hand-left-outline',
    description: 'Açık taleplerini görüntüle',
  },
  { key: 'favorites', label: 'Favori güzergâhlar', icon: 'heart-outline' },
  { key: 'safety', label: 'Güvenlik merkezi', icon: 'shield-checkmark-outline' },
  { key: 'messages', label: 'Mesajlar', icon: 'chatbubbles-outline' },
  { key: 'verification', label: 'Doğrulamalar', icon: 'id-card-outline' },
  { key: 'archive', label: 'Arşiv ve raporlar', icon: 'archive-outline' },
  { key: 'policy', label: 'Yolculuk anlaşması', icon: 'document-text-outline' },
];

export default function RideLobbyScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const profile = useRideProfile();
  const trips = useMyTrips('upcoming');
  // Açık ekran görünürken ilan kartları canlı güncellenir.
  useRideOffersRealtime();

  // /ride/search adresi bu sayfaya yönlenir; gelen parametreler aramayı
  // hazır açar (ör. favori güzergâhtan gelen origin/dest).
  const params = useLocalSearchParams<{
    scope?: string;
    origin?: string;
    dest?: string;
    when?: string;
  }>();

  const [scope, setScope] = useState<RideScope>(
    params.scope === 'intercity' ? 'intercity' : 'intracity',
  );
  const [mode, setMode] = useState<RideMode | 'all'>('all');
  const [origin, setOrigin] = useState(params.origin ?? '');
  const [dest, setDest] = useState(params.dest ?? '');
  const [when, setWhen] = useState<When>(() => {
    if (
      params.when === 'any' ||
      params.when === 'today' ||
      params.when === 'tomorrow' ||
      params.when === 'week'
    ) {
      return params.when;
    }
    return 'any';
  });
  const [seats, setSeats] = useState(1);
  const [showFilters, setShowFilters] = useState(false);
  const [mapMode, setMapMode] = useState(false);
  const [onlyAc, setOnlyAc] = useState(false);
  const [noSmoking, setNoSmoking] = useState(false);
  const [womenOnly, setWomenOnly] = useState(false);
  const [accessible, setAccessible] = useState(false);
  const [minRating, setMinRating] = useState<number | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('all');
  const [now, setNow] = useState(() => Date.now());

  const debouncedOrigin = useDebouncedValue(origin, 450);
  const debouncedDest = useDebouncedValue(dest, 450);

  // Keşfet akışı: sürücü ilanları + yolcu talepleri birlikte gelir.
  // Kalkışı geçen kayıtlar sunucuda `expired` olur; istemci de beklemeden
  // düşürsün diye her 30 sn'de yerel saat tazelenir.
  const offersFeed = useRideSearch({ scope: 'all', mode: 'all', limit: 24 }, 45_000);
  const requestsFeed = useRideDiscoverRequests({ scope: 'all', limit: 24 });
  const { data: myProfile } = useMyProfile();

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const upcoming = trips.data?.[0] ?? null;
  // Profildeki alan senkronsuz kalabildiği için onaylı belge kaydı da hesaba katılır.
  const identityApproved = isIdentityVerified(profile.data);

  const liveOffers = useMemo(() => {
    const items = offersFeed.data?.items ?? [];
    const filtered = items.filter(
      (item) =>
        (item.status === 'published' || item.status === 'full') &&
        new Date(item.depart_at).getTime() > now - 5 * 60_000,
    );
    // TEST: örnek kartlar — test bitince kaldır (bkz. data/sample-offers.ts)
    return SHOW_SAMPLE_RIDE_CARDS ? [...filtered, ...sampleRideOffers()] : filtered;
  }, [offersFeed.data, now]);

  const liveRequests = useMemo(() => {
    const items = requestsFeed.data?.items ?? [];
    return items.filter(
      (item) =>
        item.status === 'open' &&
        new Date(item.latest_depart).getTime() > now - 5 * 60_000,
    );
  }, [requestsFeed.data, now]);

  const feed = useMemo<FeedEntry[]>(() => {
    const entries: FeedEntry[] = [];
    if (feedFilter !== 'requests') {
      for (const offer of liveOffers) {
        entries.push({
          kind: 'offer',
          at: new Date(offer.depart_at).getTime(),
          offer,
        });
      }
    }
    if (feedFilter !== 'offers') {
      for (const request of liveRequests) {
        entries.push({
          kind: 'request',
          at: new Date(request.earliest_depart).getTime(),
          request,
        });
      }
    }
    return entries.sort((a, b) => a.at - b.at).slice(0, 16);
  }, [feedFilter, liveOffers, liveRequests]);

  const feedLoading = offersFeed.isLoading || requestsFeed.isLoading;
  const feedError = offersFeed.isError && requestsFeed.isError;
  const feedEmpty = !feedLoading && !feedError && feed.length === 0;
  const greeting = myProfile?.first_name?.trim()
    ? `Merhaba ${myProfile.first_name.trim()}`
    : 'Merhaba';

  const activeFilterCount = [
    onlyAc,
    noSmoking,
    womenOnly,
    accessible,
    minRating != null,
    mode !== 'all',
    seats !== 1,
  ].filter(Boolean).length;

  // Formda ölçüt varsa keşfet akışı yerine filtreli sonuç listesi gösterilir.
  const searchActive =
    debouncedOrigin.trim() !== '' ||
    debouncedDest.trim() !== '' ||
    when !== 'any' ||
    scope !== 'intracity' ||
    activeFilterCount > 0;

  const window = useMemo(() => {
    const nowDate = new Date();
    if (when === 'any') {
      return { from: null, to: null };
    }
    const from = new Date(nowDate);
    if (when === 'tomorrow') {
      from.setDate(from.getDate() + 1);
      from.setHours(0, 0, 0, 0);
    }
    const to = new Date(from);
    if (when === 'week') {
      to.setDate(to.getDate() + 7);
    } else {
      to.setHours(23, 59, 59, 999);
    }
    return { from: from.toISOString(), to: to.toISOString() };
  }, [when]);

  const search = useRideSearch(
    {
      scope,
      mode,
      originCity: debouncedOrigin.trim() || null,
      destCity: debouncedDest.trim() || null,
      departFrom: window.from,
      departTo: window.to,
      seats,
      hasAc: onlyAc,
      noSmoking,
      womenOnly,
      accessible,
      minRating,
      limit: 30,
    },
    undefined,
    searchActive,
  );

  const offers = useMemo(() => search.data?.items ?? [], [search.data?.items]);
  const ads = useAdPlacement('ride_list', offers.length, {
    enabled: searchActive && !mapMode,
  });
  const rows = useMemo(
    () => interleaveRows(offers, ads.positions, (offer) => offer.id),
    [ads.positions, offers],
  );
  const first = search.data?.items[0] ?? null;
  const topOffer = useRideOffer(mapMode && searchActive && first ? first.id : null);

  const refreshFeed = () => {
    void offersFeed.refetch();
    void requestsFeed.refetch();
  };

  const clearSearch = () => {
    haptics.selection();
    setOrigin('');
    setDest('');
    setWhen('any');
    setScope('intracity');
    setMode('all');
    setSeats(1);
    setOnlyAc(false);
    setNoSmoking(false);
    setWomenOnly(false);
    setAccessible(false);
    setMinRating(null);
    setMapMode(false);
  };

  const handleMenu = (key: string) => {
    setMenuOpen(false);
    switch (key) {
      case 'requests':
        router.navigate('/ride/requests' as never);
        break;
      case 'favorites':
        router.navigate('/ride/favorites' as never);
        break;
      case 'safety':
        router.navigate('/ride/safety' as never);
        break;
      case 'messages':
        router.navigate('/messages' as never);
        break;
      case 'verification':
        router.navigate('/ride/verification' as never);
        break;
      case 'archive':
        router.navigate('/ride/archive' as never);
        break;
      case 'policy':
        router.navigate('/ride/policy' as never);
        break;
      default:
        break;
    }
  };

  return (
    <Screen
      edges={['top', 'left', 'right', 'bottom']}
      scroll
      padded
      contentContainerStyle={styles.page}
    >
      <RideHeader
        title="Yolculuk"
        subtitle="Nereden nereye?"
        right={
          <View style={styles.headerActions}>
            <IconButton
              name="car-outline"
              accessibilityLabel="Garajım"
              variant="surface"
              size={19}
              onPress={() => router.navigate('/ride/garage' as never)}
            />
            <IconButton
              name="receipt-outline"
              accessibilityLabel="Yolculuklarım"
              variant="surface"
              size={19}
              onPress={() => router.navigate('/ride/trips' as never)}
            />
            <IconButton
              name="ellipsis-horizontal"
              accessibilityLabel="Diğer işlemler"
              variant="surface"
              size={19}
              onPress={() => setMenuOpen(true)}
            />
          </View>
        }
      />

      <LinearGradient
        colors={theme.gradients.aurora}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.hero}
      >
        <View style={styles.heroTop}>
          <View style={styles.heroBadge}>
            <Ionicons name="compass" size={13} color="#FFFFFF" />
            <AppText variant="caption" style={styles.heroBadgeText}>
              KEŞFET
            </AppText>
          </View>
          <AppText variant="caption" style={styles.heroHint}>
            {liveOffers.length + liveRequests.length} aktif paylaşım
          </AppText>
        </View>
        <AppText variant="h2" style={styles.heroTitle}>
          {greeting}
        </AppText>
        <AppText variant="caption" style={styles.heroSubtitle}>
          Aktif yolculuk paylaşımları ve yolcu talepleri seni bekliyor. Kalkış zamanı
          geçen paylaşımlar otomatik olarak kalkar.
        </AppText>
      </LinearGradient>

      <View style={styles.quickRow}>
        <RideQuickAction
          icon="add-circle-outline"
          title="Yolculuk paylaş"
          subtitle="Araçla ilan ver"
          tone="primary"
          onPress={() => router.navigate('/ride/create' as never)}
        />
        <RideQuickAction
          icon="hand-left-outline"
          title="Yolcu talebi"
          subtitle="Nereye gideceğini yaz"
          tone="accent"
          onPress={() => router.navigate('/ride/request' as never)}
        />
      </View>

      <RideSection bare title="Yolculuk ara" subtitle="Güzergâh, tarih ve tercihlere göre bul">
        <View
          style={[
            styles.searchCard,
            { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
          ]}
        >
          <View style={[styles.segment, { backgroundColor: theme.colors.surfaceMuted }]}>
            {(['intracity', 'intercity'] as RideScope[]).map((item) => {
              const active = scope === item;
              return (
                <Pressable
                  key={item}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setScope(item)}
                  style={[
                    styles.segmentItem,
                    {
                      backgroundColor: active ? theme.colors.surface : 'transparent',
                      borderColor: active ? theme.colors.border : 'transparent',
                    },
                  ]}
                >
                  <Ionicons
                    name={item === 'intracity' ? 'business-outline' : 'trail-sign-outline'}
                    size={14}
                    color={active ? theme.colors.primaryDeep : theme.colors.textTertiary}
                  />
                  <AppText
                    variant="label"
                    color={active ? 'primaryDeep' : 'textTertiary'}
                    numberOfLines={1}
                  >
                    {SCOPE_LABEL[item]}
                  </AppText>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.inputs}>
            <View style={styles.inputRow}>
              <View style={[styles.inputDot, { backgroundColor: theme.colors.success }]} />
              <TextInput
                value={origin}
                onChangeText={setOrigin}
                placeholder="Nereden?"
                placeholderTextColor={theme.colors.textTertiary}
                style={[styles.input, theme.typography.body, { color: theme.colors.text }]}
                returnKeyType="next"
                accessibilityLabel="Kalkış noktası"
              />
            </View>
            <View
              style={[styles.inputConnector, { backgroundColor: theme.colors.borderStrong }]}
            />
            <View style={styles.inputRow}>
              <View style={[styles.inputDot, { backgroundColor: theme.colors.primary }]} />
              <TextInput
                value={dest}
                onChangeText={setDest}
                placeholder="Nereye?"
                placeholderTextColor={theme.colors.textTertiary}
                style={[styles.input, theme.typography.body, { color: theme.colors.text }]}
                returnKeyType="search"
                accessibilityLabel="Varış noktası"
              />
            </View>
          </View>

          <View style={styles.searchFoot}>
            <View style={styles.chips}>
              {(['any', 'today', 'tomorrow', 'week'] as When[]).map((item) => {
                const active = when === item;
                return (
                  <Pressable
                    key={item}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => setWhen(item)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? theme.colors.primarySoft : 'transparent',
                        borderColor: active ? theme.colors.primary : theme.colors.border,
                      },
                    ]}
                  >
                    <AppText variant="caption" color={active ? 'primaryDeep' : 'textSecondary'}>
                      {WHEN_LABEL[item]}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: showFilters }}
              onPress={() => setShowFilters((value) => !value)}
              style={styles.filterButton}
            >
              <Ionicons name="options-outline" size={15} color={theme.colors.primaryDeep} />
              <AppText variant="label" color="primaryDeep">
                Filtreler
              </AppText>
              {activeFilterCount ? (
                <Badge label={String(activeFilterCount)} tone="primary" />
              ) : null}
              <Ionicons
                name={showFilters ? 'chevron-up' : 'chevron-down'}
                size={15}
                color={theme.colors.textTertiary}
              />
            </Pressable>
          </View>

          {showFilters ? (
            <View style={[styles.advFilters, { borderTopColor: theme.colors.divider }]}>
              <AppText variant="caption" color="textTertiary">
                Yolculuk türü
              </AppText>
              <View style={styles.chips}>
                {(['all', 'instant', 'scheduled'] as const).map((item) => {
                  const active = mode === item;
                  return (
                    <Pressable
                      key={item}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => setMode(item)}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: active ? theme.colors.accentSoft : 'transparent',
                          borderColor: active ? theme.colors.accent : theme.colors.border,
                        },
                      ]}
                    >
                      <AppText variant="caption" color={active ? 'accent' : 'textSecondary'}>
                        {item === 'all' ? 'Tümü' : item === 'instant' ? 'Anlık' : 'Planlı'}
                      </AppText>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.switchRow}>
                <AppText variant="body" color="textSecondary" style={styles.flex}>
                  Koltuk sayısı
                </AppText>
                <View style={styles.seatStepper}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Koltuk azalt"
                    onPress={() => setSeats((value) => Math.max(1, value - 1))}
                    style={[styles.stepBtn, { borderColor: theme.colors.border }]}
                  >
                    <Ionicons name="remove" size={14} color={theme.colors.text} />
                  </Pressable>
                  <AppText variant="label">{seats}</AppText>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Koltuk artır"
                    onPress={() => setSeats((value) => Math.min(8, value + 1))}
                    style={[styles.stepBtn, { borderColor: theme.colors.border }]}
                  >
                    <Ionicons name="add" size={14} color={theme.colors.text} />
                  </Pressable>
                </View>
              </View>

              {[
                { label: 'Klima', value: onlyAc, set: setOnlyAc },
                { label: 'Sigarasız', value: noSmoking, set: setNoSmoking },
                { label: 'Yalnızca kadın', value: womenOnly, set: setWomenOnly },
                { label: 'Erişilebilir araç', value: accessible, set: setAccessible },
              ].map((filter) => (
                <View key={filter.label} style={styles.switchRow}>
                  <AppText variant="body" color="textSecondary" style={styles.flex}>
                    {filter.label}
                  </AppText>
                  <Switch
                    value={filter.value}
                    onValueChange={filter.set}
                    trackColor={{ false: theme.colors.surfaceMuted, true: theme.colors.primarySoft }}
                    thumbColor={filter.value ? theme.colors.primary : theme.colors.textTertiary}
                  />
                </View>
              ))}

              <View style={styles.ratingRow}>
                <AppText variant="body" color="textSecondary">
                  Minimum puan
                </AppText>
                <View style={styles.chips}>
                  {[null, 4, 4.5].map((value) => {
                    const active = minRating === value;
                    return (
                      <Pressable
                        key={String(value)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => setMinRating(value)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? theme.colors.primarySoft : 'transparent',
                            borderColor: active ? theme.colors.primary : theme.colors.border,
                          },
                        ]}
                      >
                        <AppText variant="caption" color={active ? 'primaryDeep' : 'textSecondary'}>
                          {value == null ? 'Hepsi' : `${value}+`}
                        </AppText>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </View>
          ) : null}
        </View>
      </RideSection>

      <View style={styles.section}>
        <View style={styles.sectionHead}>
          <View style={styles.flex}>
            <AppText variant="title">{searchActive ? 'Sonuçlar' : 'Keşfet'}</AppText>
            <AppText variant="caption" color="textTertiary" numberOfLines={2}>
              {searchActive
                ? `${search.data?.total ?? 0} sonuç · mesafe ve uygunluğa göre`
                : 'Aktif yolculuk paylaşımları ve yolcu talepleri. Kalkışı geçenler otomatik kalkar.'}
            </AppText>
          </View>
          {searchActive ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Aramayı temizle"
                hitSlop={8}
                onPress={clearSearch}
                style={({ pressed }) => [
                  styles.clearButton,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.border,
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}
              >
                <AppText variant="caption" color="primaryDeep">
                  Temizle
                </AppText>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={mapMode ? 'Liste görünümü' : 'Harita görünümü'}
                hitSlop={8}
                onPress={() => setMapMode((value) => !value)}
                style={({ pressed }) => [
                  styles.refreshButton,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.border,
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}
              >
                <Ionicons
                  name={mapMode ? 'list-outline' : 'map-outline'}
                  size={16}
                  color={theme.colors.primaryDeep}
                />
              </Pressable>
            </>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Keşfeti yenile"
              hitSlop={8}
              onPress={() => {
                haptics.selection();
                refreshFeed();
              }}
              style={({ pressed }) => [
                styles.refreshButton,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.border,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}
            >
              <Ionicons name="refresh" size={16} color={theme.colors.primaryDeep} />
            </Pressable>
          )}
        </View>

        {searchActive ? (
          search.isLoading ? (
            <View style={styles.center}>
              <ActivityIndicator color={theme.colors.primary} />
              <AppText variant="caption" color="textTertiary">
                Yolculuklar eşleştiriliyor…
              </AppText>
            </View>
          ) : search.isError ? (
            <RideEmptyState
              icon="cloud-offline-outline"
              title="Arama başarısız"
              message={search.error.message}
              action={
                <Button
                  label="Tekrar dene"
                  variant="secondary"
                  size="sm"
                  fullWidth={false}
                  onPress={() => void search.refetch()}
                />
              }
            />
          ) : mapMode ? (
            <View style={styles.list}>
              {topOffer.data ? (
                <>
                  <RideMapPreview
                    origin={{ lat: topOffer.data.origin_lat, lng: topOffer.data.origin_lng }}
                    dest={{ lat: topOffer.data.dest_lat, lng: topOffer.data.dest_lng }}
                    distanceMeters={topOffer.data.distance_meters}
                    height={240}
                    label={`${topOffer.data.origin_label} → ${topOffer.data.dest_label}`}
                  />
                  <AppText variant="caption" color="textTertiary">
                    Harita görünümü ilk sonucun gerçek koordinatlarını gösterir. Tüm
                    sonuçların harita üzerinde işaretlenmesi için sunucunun arama yanıtına
                    koordinat eklemesi gerekir; uydurma konum gösterilmez.
                  </AppText>
                  {first ? <RideOfferCard offer={first} /> : null}
                </>
              ) : (
                <RideEmptyState
                  icon="map-outline"
                  title="Haritada gösterilecek sonuç yok"
                  message="Arama sonucu bulunamadı. Filtreleri gevşetip tekrar dene."
                  action={
                    <Button
                      label="Liste görünümü"
                      variant="secondary"
                      size="sm"
                      fullWidth={false}
                      onPress={() => setMapMode(false)}
                    />
                  }
                />
              )}
              {search.data?.items.slice(1).map((offer) => (
                <RideOfferCard key={offer.id} offer={offer} />
              ))}
            </View>
          ) : offers.length === 0 ? (
            <RideEmptyState
              icon="car-outline"
              title="Uygun yolculuk bulunamadı"
              message="Bu filtrelerle eşleşen ilan yok. Yolcu talebi oluşturarak sürücülerin sana ulaşmasını sağlayabilirsin."
              action={
                <View style={styles.emptyActions}>
                  <Button
                    label="Yolcu talebi oluştur"
                    onPress={() =>
                      router.navigate({
                        pathname: '/ride/request',
                        params: { origin: debouncedOrigin, dest: debouncedDest, scope },
                      } as never)
                    }
                  />
                  <Button
                    label="Favori güzergâha kaydet"
                    variant="secondary"
                    onPress={() =>
                      router.navigate({
                        pathname: '/ride/favorites',
                        params: { origin: debouncedOrigin, dest: debouncedDest, scope },
                      } as never)
                    }
                  />
                </View>
              }
            />
          ) : (
            <View style={styles.list}>
              {rows.map((row) =>
                row.type === 'ad' ? (
                  <AdPlacementSlot
                    key={row.key}
                    slot={ads.slotAt(row.after)}
                    placement="ride_list"
                    onHide={ads.hide}
                    style={styles.adSlot}
                  />
                ) : (
                  <RideOfferCard key={row.key} offer={row.item} />
                ),
              )}
              <AppText variant="caption" color="textTertiary" align="center">
                {search.data?.total ?? 0} sonuçtan {search.data?.items.length ?? 0} tanesi
                gösteriliyor.
                {search.data?.map_note ? ` ${search.data.map_note}` : ''}
              </AppText>
            </View>
          )
        ) : feedLoading ? (
          <View style={styles.center}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        ) : feedError ? (
          <RideEmptyState
            icon="cloud-offline-outline"
            title="Keşfet yüklenemedi"
            message="Bağlantını kontrol edip tekrar dene."
            action={
              <Button
                label="Tekrar dene"
                variant="secondary"
                size="sm"
                fullWidth={false}
                onPress={refreshFeed}
              />
            }
          />
        ) : feedEmpty ? (
          <RideEmptyState
            icon="compass-outline"
            title="Keşfet şimdilik sakin"
            message="Şu anda aktif yolculuk paylaşımı ya da yolcu talebi yok. İlk paylaşımı sen yapabilirsin."
            action={
              <Button
                label="Yolculuk paylaş"
                variant="secondary"
                size="sm"
                fullWidth={false}
                onPress={() => router.navigate('/ride/create' as never)}
              />
            }
          />
        ) : (
          <>
            <View style={styles.filters}>
              {FEED_FILTERS.map((item) => {
                const active = feedFilter === item.key;
                return (
                  <Pressable
                    key={item.key}
                    accessibilityRole="button"
                    accessibilityLabel={item.label}
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      haptics.selection();
                      setFeedFilter(item.key);
                    }}
                    style={[
                      styles.filterPill,
                      {
                        backgroundColor: active ? theme.colors.primary : theme.colors.surface,
                        borderColor: active ? theme.colors.primary : theme.colors.border,
                      },
                    ]}
                  >
                    <Ionicons
                      name={item.icon}
                      size={13}
                      color={active ? theme.colors.onPrimary : theme.colors.textSecondary}
                    />
                    <AppText variant="caption" color={active ? 'onPrimary' : 'textSecondary'}>
                      {item.label}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
            <View style={styles.list}>
              {feed.map((entry) =>
                entry.kind === 'offer' ? (
                  <RideOfferCard key={`offer-${entry.offer.id}`} offer={entry.offer} />
                ) : (
                  <RideRequestCard key={`request-${entry.request.id}`} request={entry.request} />
                ),
              )}
            </View>
          </>
        )}
      </View>

      {!identityApproved ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Kimlik doğrulaması"
          onPress={() => router.navigate('/ride/verification' as never)}
          style={[
            styles.notice,
            {
              backgroundColor: theme.colors.warningSoft,
              borderColor: theme.colors.warning,
            },
          ]}
        >
          <Ionicons name="shield-half-outline" size={17} color={theme.colors.warning} />
          <View style={styles.flex}>
            <AppText variant="label">Kimlik doğrulaması</AppText>
            <AppText variant="caption" color="textSecondary" numberOfLines={1}>
              {profile.data
                ? `${VERIFICATION_STATUS_LABEL[profile.data.identity_status] ?? profile.data.identity_status} · Rezervasyon için gerekli`
                : 'Rezervasyon için gerekli'}
            </AppText>
          </View>
          <AppText variant="label" color="primaryDeep">
            Doğrula
          </AppText>
          <Ionicons name="chevron-forward" size={15} color={theme.colors.textTertiary} />
        </Pressable>
      ) : null}

      {upcoming ? (
        <View style={styles.section}>
          <View style={styles.sectionHead}>
            <AppText variant="title" style={styles.flex}>
              Yaklaşan yolculuğun
            </AppText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tüm yolculuklarım"
              onPress={() => router.navigate('/ride/trips' as never)}
              hitSlop={8}
            >
              <AppText variant="caption" color="primaryDeep">
                Tümü
              </AppText>
            </Pressable>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${upcoming.origin_label} - ${upcoming.dest_label} yaklaşan yolculuğu`}
            onPress={() => router.navigate(`/ride/trips/${upcoming.id}` as never)}
            style={({ pressed }) => [
              styles.upcomingCard,
              {
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.border,
                opacity: pressed ? 0.86 : 1,
              },
            ]}
          >
            <View style={styles.upcomingTop}>
              <View style={styles.flex}>
                <RideRouteBlock
                  origin={upcoming.origin_label}
                  dest={upcoming.dest_label}
                  emphasis
                />
              </View>
              <StatusPill status={upcoming.status} />
            </View>
            <View style={[styles.upcomingMeta, { borderTopColor: theme.colors.divider }]}>
              <Ionicons name="calendar-outline" size={13} color={theme.colors.textTertiary} />
              <AppText variant="caption" color="textSecondary">
                {dayLabel(upcoming.depart_at)} · {formatTime(upcoming.depart_at)}
              </AppText>
              <AppText variant="caption" color="textTertiary">
                ·
              </AppText>
              <AppText variant="caption" color="textSecondary">
                {upcoming.seats} koltuk
              </AppText>
              <View style={styles.flex} />
              <AppText variant="label" color="primaryDeep">
                {formatMoney(upcoming.total_cents, upcoming.currency)}
              </AppText>
            </View>
          </Pressable>
        </View>
      ) : null}

      <AppText variant="caption" color="textTertiary" align="center" style={styles.footnote}>
        Masraf paylaşımıdır; ticari taşımacılık değildir. Acil durumda 112’yi ara.
      </AppText>

      <ActionSheet
        visible={menuOpen}
        title="Yolculuk araçları"
        items={MENU_ITEMS}
        onSelect={handleMenu}
        onClose={() => setMenuOpen(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { width: '100%', maxWidth: 880, alignSelf: 'center', gap: 14 },
  flex: { flex: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  hero: {
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 15,
    gap: 5,
    overflow: 'hidden',
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  heroBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  heroBadgeText: { color: '#FFFFFF', letterSpacing: 1.1, fontSize: 10.5 },
  heroHint: { color: 'rgba(255,255,255,0.82)' },
  heroTitle: { color: '#FFFFFF' },
  heroSubtitle: { color: 'rgba(255,255,255,0.84)', lineHeight: 17 },
  filters: { flexDirection: 'row', gap: 7, flexWrap: 'wrap' },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 31,
  },
  refreshButton: {
    width: 34,
    height: 34,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  clearButton: {
    paddingHorizontal: 12,
    height: 34,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  searchCard: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 13,
    gap: 11,
  },
  segment: { flexDirection: 'row', padding: 3, borderRadius: 12, gap: 3 },
  segmentItem: {
    flex: 1,
    minHeight: 36,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  inputs: { gap: 0 },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 3 },
  inputDot: { width: 8, height: 8, borderRadius: 4 },
  inputConnector: { width: 1, height: 10, marginLeft: 3.5, opacity: 0.7 },
  input: { flex: 1, paddingVertical: 4 },
  searchFoot: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  chips: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  filterButton: { flexDirection: 'row', alignItems: 'center', gap: 5, marginLeft: 'auto' },
  advFilters: { gap: 9, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
  seatStepper: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  stepBtn: {
    width: 26,
    height: 26,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  ratingRow: { gap: 6, paddingTop: 2 },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  section: { gap: 8 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  adSlot: { paddingVertical: 0 },
  upcomingCard: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 13,
    gap: 10,
  },
  upcomingTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  upcomingMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 9,
  },
  center: { paddingVertical: 40, alignItems: 'center', gap: 8 },
  list: { gap: 8 },
  emptyActions: { gap: 8, width: '100%' },
  footnote: { opacity: 0.85, marginTop: 2 },
});
