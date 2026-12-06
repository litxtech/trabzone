import Ionicons from '@expo/vector-icons/Ionicons';
import { Image as ExpoImage } from 'expo-image';
import type { FlashListRef } from '@shopify/flash-list';
import { useIsFocused } from 'expo-router';
import { useRouter } from '@/utils/router';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import { AppText, Screen, Skeleton, QuickRefreshControl } from '@/components/ui';
import { SelectSheet } from '@/components/ui/SelectSheet';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useDiscoverPeople } from '@/features/discovery/hooks/use-discover';
import type { DiscoverProfile, DiscoverSort } from '@/features/discovery/services/discover-service';
import { DiscoverPersonCard } from '@/features/discovery/components/DiscoverPersonCard';
import { ExploreGrid } from '@/features/discovery/components/ExploreGrid';
import { ExploreViewer } from '@/features/discovery/components/ExploreViewer';
import { useTabScrollTop } from '@/features/navigation/tab-scroll';
import { useExploreFeed, useExploreNewCount } from '@/features/discovery/hooks/use-explore';
import { exploreMediaUrls, isExplorePost, isVisualMedia } from '@/features/discovery/utils/explore-media';
import type { FeedPost } from '@/features/feed/services/feed-service';
import { PROVINCES } from '@/features/profile/constants/regions';
import { useFollowingIds, useToggleFollow } from '@/features/profile/hooks/use-follow';
import { useMyProfile } from '@/features/profile/hooks/use-my-profile';
import { useStartDirectConversation } from '@/features/messaging/hooks/use-chat';

import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';

const SORTS: { key: DiscoverSort; label: string; icon: React.ComponentProps<typeof Ionicons>['name'] }[] = [
  { key: 'popular', label: 'Popüler', icon: 'flame-outline' },
  { key: 'new', label: 'Yeni üyeler', icon: 'sparkles-outline' },
  { key: 'city', label: 'Şehir', icon: 'location-outline' },
];

/** "Yeni gönderiler" hapının ekranda kalma süresi — bildirim gibi kısa. */
const PILL_SHOW_MS = 5000;

export default function DiscoverScreen() {
  return (
    <FeatureGate feature="tab.discover" title="Keşfet">
      <DiscoverScreenInner />
    </FeatureGate>
  );
}

function DiscoverScreenInner() {
  const { theme } = useTheme();
  const router = useRouter();
  const { data: profile } = useMyProfile();
  const { data: followingIds } = useFollowingIds();
  const toggleFollow = useToggleFollow();
  const startChat = useStartDirectConversation();

  const [query, setQuery] = useState('');
  const [city, setCity] = useState<string | null>(null);
  const [sort, setSort] = useState<DiscoverSort>('popular');
  const [cityOpen, setCityOpen] = useState(false);
  // Kişi keşfi ızgaranın üstünde overlay olarak açılır; ızgara mount'ta kalır,
  // böylece mod değişiminde ve görüntüleyici kapanışında kaydırma konumu
  // ile önbellek aynen korunur.
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [searchFocused, setSearchFocused] = useState(false);

  const gridRef = useRef<FlashListRef<FeedPost>>(null);
  const peopleScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  const debouncedQuery = useDebouncedValue(query, 350);
  const hasQuery = debouncedQuery.trim().length > 0;
  const showPeople = peopleOpen || hasQuery;
  const effectiveCity = sort === 'city' ? city : null;
  const discovery = useDiscoverPeople({
    query: debouncedQuery,
    city: effectiveCity,
    sort,
    enabled: showPeople,
  });

  // Öneri akışı: mevcut feed_list'in "popular" sıralaması. Yalnızca fotoğraf
  // veya video taşıyan klasik gönderiler ızgaraya girer.
  const feed = useExploreFeed();
  const explorePosts = useMemo(() => {
    const all = feed.data?.pages.flatMap((page) => page.items) ?? [];
    // Sayfalar arası skor kayması seyrek de olsa aynı gönderiyi iki kez
    // getirebilir; ızgarada çift anahtar boş/bozuk hücre üretir.
    const seen = new Set<string>();
    return all.filter((post) => {
      if (!isExplorePost(post) || seen.has(post.id)) {
        return false;
      }
      seen.add(post.id);
      return true;
    });
  }, [feed.data]);

  // Istemci tarafı filtre (medyasız/aktivite/haber/bozuk) bir sayfanın
  // tamamını eleyebilir; o durumda onEndReached hiç tetiklenmediği için
  // keşfet yanlışlıkla boş görünür. Filtrelenmiş içerik azken sonraki
  // sayfalar zincirleme çekilir; sayfa tavanı runaway'i durdurur.
  const pageCount = feed.data?.pages.length ?? 0;
  const {
    isLoading: feedLoading,
    isError: feedError,
    hasNextPage: feedHasNext,
    isFetchingNextPage: feedFetchingNext,
    fetchNextPage: feedFetchNext,
  } = feed;
  useEffect(() => {
    if (
      !feedLoading &&
      !feedError &&
      feedHasNext &&
      !feedFetchingNext &&
      explorePosts.length < 12 &&
      pageCount < 8
    ) {
      void feedFetchNext();
    }
  }, [
    feedLoading,
    feedError,
    feedHasNext,
    feedFetchingNext,
    feedFetchNext,
    explorePosts.length,
    pageCount,
  ]);

  // İlk ekran kutularının görselleri arka planda önden indirilir: sekme
  // açıldığında ızgara spinner'sız, görüntüleyici beklemeden boyanır.
  useEffect(() => {
    if (explorePosts.length === 0) {
      return;
    }
    const urls = explorePosts.slice(0, 12).flatMap((post) => {
      const media = post.media.find(isVisualMedia);
      if (!media) {
        return [];
      }
      const { uri, thumbUri } = exploreMediaUrls(media);
      const first = thumbUri ?? uri;
      return first ? [first] : [];
    });
    if (urls.length > 0) {
      void ExpoImage.prefetch(urls).catch(() => {});
    }
  }, [explorePosts]);

  const following = useMemo(() => new Set(followingIds ?? []), [followingIds]);
  const profiles = discovery.data ?? [];

  const openPost = useCallback(
    (post: FeedPost, index: number) => {
      // Dokunsal geri bildirim ızgara hücresinin onPressIn'inde verilir; burada
      // tekrarlanmaz. Index, ızgaranın bozuk-filtreli dizisiyle kayabileceği
      // için gönderi kimliğiyle doğrulanır.
      const realIndex = explorePosts.findIndex((item) => item.id === post.id);
      setViewerIndex(realIndex >= 0 ? realIndex : index);
    },
    [explorePosts],
  );

  const closeViewer = useCallback(() => setViewerIndex(null), []);

  const loadMoreExplore = useCallback(() => {
    if (feed.hasNextPage && !feed.isFetchingNextPage) {
      void feed.fetchNextPage();
    }
  }, [feed]);

  const openChat = useCallback(
    (person: DiscoverProfile) => {
      startChat.mutate(person.id, {
        onSuccess: ({ id }) => router.push(`/chat/${id}` as never),
      });
    },
    [router, startChat],
  );

  // Alt menüde Keşfet'e yeniden basılınca görünen listenin başına sarar:
  // kişi katmanı açıksa o, değilse içerik ızgarası.
  const scrollToTop = useCallback(() => {
    if (showPeople) {
      peopleScrollRef.current?.scrollTo({ y: 0, animated: true });
    } else {
      gridRef.current?.scrollToTop({ animated: true });
    }
  }, [showPeople]);
  useTabScrollTop('discover', scrollToTop);

  // Arka plan yenilik algılaması: listenin en yeni gönderisinden sonra gelen
  // uygun içerik 45 sn'de bir sayılır. Liste kaydırma sırasında aniden
  // değişmez; hap dokununca (veya yenileyince) refetch yeni sıralamayı
  // uygular. Overlay/görüntüleyici açıkken yoklama durur.
  const focused = useIsFocused();
  // Uygulama arka plandayken hap sorgusu da durur — boşa istek atılmaz.
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) =>
      setAppActive(next === 'active'),
    );
    return () => sub.remove();
  }, []);
  const newestSeen = useMemo(() => {
    let latest = 0;
    for (const post of explorePosts) {
      const ts = Date.parse(post.created_at);
      if (Number.isFinite(ts) && ts > latest) {
        latest = ts;
      }
    }
    return latest > 0 ? new Date(latest).toISOString() : null;
  }, [explorePosts]);
  // Hap/yenileme dokunuşunda basamak sunucunun saydığı en yeni adaya
  // çekilir: ilk sayfaya giremeyen veya istemci filtrelerinde elenen
  // gönderiler yüzünden hap yapışkan kalmaz; sonrasında gelen gerçek
  // yenilikler yine sayılır.
  const [ackUntil, setAckUntil] = useState<string | null>(null);
  const effectiveSince = useMemo(() => {
    const latest = Math.max(
      newestSeen ? Date.parse(newestSeen) : 0,
      ackUntil ? Date.parse(ackUntil) : 0,
    );
    return latest > 0 ? new Date(latest).toISOString() : null;
  }, [newestSeen, ackUntil]);
  const newPillEnabled = focused && appActive && viewerIndex === null && !showPeople;
  const newCountData = useExploreNewCount(effectiveSince, newPillEnabled).data;
  const newPostCount = newCountData?.count ?? 0;

  // Hap bildirim gibi davranır: sayım arttığında birkaç saniyeliğine
  // görünür, sonra kendiliğinden kalkar — medya üstünde kalıcı durmaz.
  // Aynı sayım tekrar hap göstermez; yeni artış gelirse yeniden çıkar.
  const [pill, setPill] = useState<{ count: number; hidden: boolean }>({
    count: 0,
    hidden: false,
  });
  // Render sırasında durum ayarı (React'in önerdiği prev-karşılaştırma
  // kalıbı): sayım yükselirse hap yeniden görünür, düşerse/sıfırlanırsa
  // gizli kalır — sonraki artışta tekrar çıkabilir.
  if (newPostCount > pill.count) {
    setPill({ count: newPostCount, hidden: false });
  } else if (newPostCount < pill.count) {
    setPill({ count: newPostCount, hidden: true });
  }
  const pillVisible = newPostCount > 0 && !pill.hidden;
  useEffect(() => {
    if (!pillVisible) {
      return;
    }
    const timer = setTimeout(() => setPill((s) => ({ ...s, hidden: true })), PILL_SHOW_MS);
    return () => clearTimeout(timer);
  }, [pillVisible]);

  const refreshExplore = useCallback(() => {
    setAckUntil(newCountData?.newest ?? effectiveSince);
    void feed.refetch();
  }, [feed, newCountData, effectiveSince]);

  const applyNewPosts = useCallback(() => {
    haptics.tap();
    setPill((s) => ({ ...s, hidden: true }));
    gridRef.current?.scrollToTop({ animated: true });
    refreshExplore();
  }, [refreshExplore]);

  /**
   * Instagram tarzı ince arama satırı: yumuşak gri pill içinde büyüteç +
   * metin alanı; sağdaki kare düğme kişi katmanıyla ızgara arasında geçiş
   * yapar (kişi katmanı açıkken ızgara simgesine döner). Hem ızgara
   * başlığında hem kişi katmanının tepesinde aynen kullanılır.
   */
  const headerCard = (
    <View style={styles.searchRow}>
      <View
        style={[
          styles.searchPill,
          {
            backgroundColor: theme.colors.inputBackground,
            borderColor: searchFocused ? theme.colors.primary : 'transparent',
            borderWidth: searchFocused ? 1.5 : 0,
          },
        ]}
      >
        <Ionicons
          name="search"
          size={16}
          color={searchFocused ? theme.colors.primary : theme.colors.textTertiary}
        />
        <TextInput
          value={query}
          onChangeText={setQuery}
          onFocus={() => setSearchFocused(true)}
          onBlur={() => setSearchFocused(false)}
          placeholder="Ara"
          placeholderTextColor={theme.colors.textTertiary}
          selectionColor={theme.colors.primary}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          style={[styles.searchInput, theme.typography.body, { color: theme.colors.text }]}
        />
        {query.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Aramayı temizle"
            hitSlop={10}
            onPress={() => setQuery('')}
          >
            <Ionicons name="close-circle" size={17} color={theme.colors.textTertiary} />
          </Pressable>
        ) : null}
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={showPeople ? 'Izgara görünümüne dön' : 'Kişileri keşfet'}
        onPress={() => {
          haptics.tap();
          if (showPeople) {
            setPeopleOpen(false);
            setQuery('');
          } else {
            setPeopleOpen(true);
          }
        }}
        style={({ pressed }) => [
          styles.peopleButton,
          {
            backgroundColor: showPeople
              ? theme.colors.primarySoft
              : theme.colors.inputBackground,
            opacity: pressed ? 0.7 : 1,
          },
        ]}
      >
        <Ionicons
          name={showPeople ? 'grid-outline' : 'people-outline'}
          size={19}
          color={showPeople ? theme.colors.primaryDeep : theme.colors.textSecondary}
        />
      </Pressable>
    </View>
  );

  return (
    <Screen
      edges={['top', 'left', 'right']}
      padded={false}
      keyboardAware
      style={styles.screen}
    >
      <View style={styles.body}>
        <ExploreGrid
          posts={explorePosts}
          // Filtre boşken sonraki sayfa çekiliyorsa "içerik yok" yerine
          // iskelet gösterilir; gerçek boşluk ancak akış bitince yazılır.
          loading={feed.isLoading || (explorePosts.length === 0 && Boolean(feed.hasNextPage))}
          error={feed.isError}
          hasNextPage={feed.hasNextPage}
          fetchingNextPage={feed.isFetchingNextPage}
          refreshing={feed.isRefetching && !feed.isFetchingNextPage}
          listRef={gridRef}
          contentContainerStyle={{ paddingBottom: theme.layout.tabBarOverlay + 24 }}
          onEndReached={loadMoreExplore}
          onRetry={() => void feed.refetch()}
          onRefresh={refreshExplore}
          onOpenPost={openPost}
          playbackSuspended={viewerIndex !== null || showPeople}
          header={<View style={styles.headerCardWrap}>{headerCard}</View>}
        />

        {/* Yeni içerik hapı: sayım artınca kısa süre görünür; dokununca
            başa sarar + refetch yeni sıralamayı uygular (Instagram kalıbı). */}
        {pillVisible && newPostCount > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${newPostCount} yeni gönderi — göster`}
            onPress={applyNewPosts}
            style={({ pressed }) => [
              styles.newPill,
              {
                backgroundColor: theme.colors.primary,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            <Ionicons name="arrow-up" size={13} color="#FFFFFF" />
            <AppText variant="caption" color="#FFFFFF">
              Yeni gönderiler
            </AppText>
          </Pressable>
        ) : null}

        {showPeople ? (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.background }]}>
            <ScrollView
              ref={peopleScrollRef}
              style={styles.peopleScroll}
              contentContainerStyle={[
                styles.peopleContent,
                {
                  paddingHorizontal: theme.layout.screenPadding,
                  paddingBottom: theme.layout.tabBarOverlay + 32,
                },
              ]}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              refreshControl={
                <QuickRefreshControl
                  refreshing={discovery.isRefetching}
                  onRefresh={() => void discovery.refetch()}
                  tintColor={theme.colors.primary}
                  colors={[theme.colors.primary]}
                />
              }
            >
              {headerCard}

              <View style={styles.sortRow}>
                {!hasQuery ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="İçerik ızgarasına dön"
                    onPress={() => {
                      haptics.selection();
                      setPeopleOpen(false);
                    }}
                    style={({ pressed }) => [
                      styles.backChip,
                      {
                        backgroundColor: theme.colors.surface,
                        borderColor: theme.colors.border,
                        opacity: pressed ? 0.75 : 1,
                      },
                    ]}
                  >
                    <Ionicons name="grid-outline" size={14} color={theme.colors.textSecondary} />
                    <AppText variant="label" color="textSecondary">
                      İçerik
                    </AppText>
                  </Pressable>
                ) : null}
                <View
                  style={[
                    styles.segment,
                    { backgroundColor: theme.colors.surfaceMuted },
                  ]}
                >
                  {SORTS.map((item) => {
                    const active = sort === item.key;
                    return (
                      <Pressable
                        key={item.key}
                        accessibilityRole="button"
                        accessibilityLabel={item.label}
                        accessibilityState={{ selected: active }}
                        onPress={() => {
                          haptics.selection();
                          setSort(item.key);
                          if (item.key === 'city' && !city) {
                            setCityOpen(true);
                          }
                        }}
                        style={({ pressed }) => [
                          styles.segmentItem,
                          {
                            backgroundColor: active ? theme.colors.surface : 'transparent',
                            borderColor: active ? theme.colors.border : 'transparent',
                            opacity: pressed ? 0.75 : 1,
                          },
                        ]}
                      >
                        <Ionicons
                          name={item.icon}
                          size={14}
                          color={active ? theme.colors.primaryDeep : theme.colors.textSecondary}
                        />
                        <AppText
                          variant="label"
                          color={active ? 'primaryDeep' : 'textSecondary'}
                        >
                          {item.label}
                        </AppText>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {sort === 'city' ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Şehir seç"
                  onPress={() => {
                    haptics.selection();
                    setCityOpen(true);
                  }}
                  style={({ pressed }) => [
                    styles.cityCard,
                    {
                      backgroundColor: theme.colors.surface,
                      borderColor: theme.colors.border,
                      opacity: pressed ? 0.8 : 1,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.cityIcon,
                      { backgroundColor: theme.colors.primarySoft },
                    ]}
                  >
                    <Ionicons name="location" size={17} color={theme.colors.primaryDeep} />
                  </View>
                  <View style={styles.cityText}>
                    <AppText variant="caption" color="textTertiary">
                      Konum
                    </AppText>
                    <AppText
                      variant="bodyStrong"
                      numberOfLines={1}
                      color={city || profile?.city ? 'text' : 'textTertiary'}
                    >
                      {city ?? profile?.city ?? 'Şehir seç'}
                    </AppText>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={theme.colors.textTertiary} />
                </Pressable>
              ) : null}

              {discovery.isLoading ? (
                <View style={styles.skeletons}>
                  {[0, 1, 2, 3, 4].map((key) => (
                    <Skeleton key={key} height={116} radius={18} />
                  ))}
                </View>
              ) : discovery.isError ? (
                <View style={styles.state}>
                  <Ionicons name="cloud-offline-outline" size={28} color={theme.colors.textSecondary} />
                  <AppText variant="body" color="textSecondary" align="center">
                    Keşfet yüklenemedi. Tekrar denemek için dokun.
                  </AppText>
                  <Pressable accessibilityRole="button" accessibilityLabel="Tekrar dene" onPress={() => void discovery.refetch()}>
                    <AppText variant="label" color="primaryDeep">
                      Tekrar dene
                    </AppText>
                  </Pressable>
                </View>
              ) : profiles.length === 0 ? (
                <View style={styles.state}>
                  <View style={[styles.stateIcon, { backgroundColor: theme.colors.primarySoft }]}>
                    <Ionicons name="people-outline" size={24} color={theme.colors.primaryDeep} />
                  </View>
                  <AppText variant="bodyStrong" align="center">
                    Sonuç bulunamadı
                  </AppText>
                  <AppText variant="body" color="textSecondary" align="center">
                    Farklı bir isim veya şehir deneyebilirsin.
                  </AppText>
                </View>
              ) : (
                <View style={styles.list}>
                  {profiles.map((person) => (
                    <DiscoverPersonCard
                      key={person.id}
                      person={person}
                      following={following.has(person.id)}
                      pending={
                        toggleFollow.isPending &&
                        toggleFollow.variables?.userId === person.id
                      }
                      onOpen={(p) => router.push(`/profile/${p.username}` as never)}
                      onFollow={(p) =>
                        toggleFollow.mutate({
                          userId: p.id,
                          follow: !following.has(p.id),
                        })
                      }
                      onMessage={openChat}
                    />
                  ))}
                </View>
              )}

              {startChat.isPending ? (
                <ActivityIndicator color={theme.colors.primary} style={styles.busy} />
              ) : null}
            </ScrollView>
          </View>
        ) : null}
      </View>

      {viewerIndex !== null && explorePosts.length > 0 ? (
        <ExploreViewer
          posts={explorePosts}
          initialIndex={viewerIndex}
          onClose={closeViewer}
          onLoadMore={loadMoreExplore}
        />
      ) : null}

      <SelectSheet
        visible={cityOpen}
        title="Şehir seç"
        options={PROVINCES}
        value={city}
        onClose={() => setCityOpen(false)}
        onSelect={(value) => {
          setCity(value);
          setSort('city');
          setCityOpen(false);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { flex: 1 },
  // Yeni gönderi bildirimi: arama satırının altında, ızgaranın üstünde
  // merkezde yüzen küçük hap (başlık kartı ~50px yer kaplar).
  newPill: {
    position: 'absolute',
    top: 56,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    zIndex: 3,
  },
  // Arama satırı ızgara başlığında ekran kenar payıyla hizalanır.
  headerCardWrap: { paddingHorizontal: 14, marginTop: 4, marginBottom: 10 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  searchPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 38,
    paddingHorizontal: 12,
    borderRadius: 11,
  },
  searchInput: { flex: 1, minWidth: 0, paddingVertical: 0 },
  peopleButton: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  peopleScroll: { flex: 1 },
  peopleContent: { paddingTop: 12, paddingBottom: 32 },
  sortRow: { flexDirection: 'row', gap: 8, marginTop: 12, alignItems: 'center' },
  backChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 36,
  },
  segment: {
    flex: 1,
    flexDirection: 'row',
    gap: 2,
    padding: 4,
    borderRadius: 14,
  },
  segmentItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 34,
  },
  cityCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: 10,
  },
  cityIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cityText: { flex: 1, gap: 1 },
  list: { gap: 10, marginTop: 14 },
  skeletons: { gap: 9, marginTop: 14 },
  state: { paddingVertical: 44, alignItems: 'center', gap: 9 },
  stateIcon: { width: 52, height: 52, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  busy: { paddingVertical: 16 },
});
