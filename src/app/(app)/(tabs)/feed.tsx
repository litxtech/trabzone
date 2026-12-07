import Ionicons from '@expo/vector-icons/Ionicons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { FlashList, type FlashListRef, type ViewToken } from '@shopify/flash-list';
import { useRouter } from '@/utils/router';
import { useScreenActive } from '@/hooks/use-screen-active';
import { useQueryClient } from '@tanstack/react-query';
import { Profiler, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, StyleSheet, View } from 'react-native';

import { FeedHeader } from '@/components/navigation/FeedHeader';
import { useFeatureFlags, usePublicSettings } from '@/features/flags/hooks/use-feature-flags';
import { AppText, Screen, Skeleton, QuickRefreshControl } from '@/components/ui';
import { layout } from '@/theme';
import { useTheme } from '@/theme/ThemeProvider';

import { PostCard } from '@/features/feed/components/PostCard';
import { SmartComposer } from '@/features/feed/components/SmartComposer';
import { StoriesRail, type StoryAvatarTarget } from '@/features/feed/components/StoriesRail';
import { StoryViewer } from '@/features/feed/components/StoryViewer';
import { useFeedLayout } from '@/features/feed/layout';
import { FeedRail } from '@/features/feed/rails';
import { useTabScrollTop } from '@/features/navigation/tab-scroll';
import { fetchReels, reelQueryKeys } from '@/features/reels/services/reels-service';
import { unwrap } from '@/utils/result';
import { useFeed } from '@/features/feed/hooks/use-feed';
import { useStoryFeed } from '@/features/feed/hooks/use-stories';
import type { FeedPost } from '@/features/feed/services/feed-service';
import type { StoryGroup } from '@/features/feed/services/stories-service';
import { prefetchProfileView } from '@/features/profile/hooks/use-profile-view';
import { trackContentViews, useViewSettings } from '@/features/views/use-content-views';
import {
  clearFeedVideoStates,
  setFeedVideoStates,
  type FeedVideoState,
} from '@/features/feed/video/feed-video-store';
import { clearPostBodyExpansions } from '@/features/feed/post-body-expansion';
import { perf } from '@/perf';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';
import {
  AdPlacementSlot,
  interleaveRows,
  useAdPlacement,
  type AdPlacementKey,
  type AdRow,
} from '@/features/ads';

const AD_PLACEMENT: AdPlacementKey = 'feed_home';
const COMPOSER_HIDDEN_KEY = 'trabzone.feed.composerHidden.v1';
/** Akış satırı: organik gönderi, reklam ya da gönderilerin arasındaki "Tanış" öneri kartı. */
type FeedRow = AdRow<FeedPost> | { type: 'rail'; key: string; rail: string; card: boolean };

export default function FeedScreen() {
  return (
    <FeatureGate feature="tab.feed" title="Akış">
      <FeedScreenInner />
    </FeatureGate>
  );
}

function FeedScreenInner() {
  const { theme } = useTheme();
  const router = useRouter();
  const flags = useFeatureFlags().data;
  // Yönetici panelindeki feed.* bayrakları akış üst bölümlerini canlı açar/kapatır.
  const feedOn = (key: string) => flags?.[`feed.${key}`] !== false;
  const listRef = useRef<FlashListRef<FeedRow>>(null);

  const [story, setStory] = useState<{
    group: StoryGroup;
    index: number;
    viewers?: boolean;
  } | null>(null);
  // Hikâye izlerken avatar'a basılıp profile geçilirse, akışa dönüşte
  // aynı grup/index'ten devam etmek için bekleyen konum.
  const resumeStoryRef = useRef<{ group: StoryGroup; index: number; viewers?: boolean } | null>(
    null,
  );
  // Hikâye kapanış animasyonunun hedefi: raydaki avatarların pencere
  // koordinatları; StoriesRail doldurur, StoryViewer okur.
  const storyAvatarRefs = useRef(new Map<string, StoryAvatarTarget | null>());
  // StoryViewer kapanırken yazarın avatar konumunu ölçer; bulunamazsa
  // null döner ve hikâye aşağı kayarak solar.
  const measureStoryAvatar = useCallback(
    (authorId: string) =>
      new Promise<{ x: number; y: number; width: number; height: number } | null>((resolve) => {
        const node = storyAvatarRefs.current.get(authorId);
        if (!node) {
          resolve(null);
          return;
        }
        node.measureInWindow((x, y, width, height) => {
          resolve(width > 0 && height > 0 ? { x, y, width, height } : null);
        });
      }),
    [],
  );

  // Smart Composer kapatilinca yerine kucuk bir "paylas" hapı gelir;
  // bos alana dokunma veya X ile kapatilir, hap ile geri acilir.
  // Son tercih AsyncStorage'da tutulur: uygulama yeniden açıldığında
  // kapaliysa hap olarak bekler, aciksa kart olarak gelir.
  // `null` = tercih henüz okunmadı; o karede composer blogu cizilmez.
  const [composerHidden, setComposerHiddenState] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    void AsyncStorage.getItem(COMPOSER_HIDDEN_KEY).then((value) => {
      if (alive) {
        setComposerHiddenState(value === '1');
      }
    });
    return () => {
      alive = false;
    };
  }, []);
  const setComposerHidden = useCallback((hidden: boolean) => {
    setComposerHiddenState(hidden);
    void AsyncStorage.setItem(COMPOSER_HIDDEN_KEY, hidden ? '1' : '0').catch(() => undefined);
  }, []);

  const feed = useFeed('all', null);
  // Hikâye rayındaki sırayla (önce kendi hikâyesi) tüm gruplar: izleyici
  // bir kişinin hikâyesi bitince Instagram'daki gibi sonrakine geçer.
  const { data: storyGroups } = useStoryFeed();
  const orderedStoryGroups = useMemo(() => {
    const list = storyGroups ?? [];
    return [...list.filter((g) => g.is_me), ...list.filter((g) => !g.is_me)];
  }, [storyGroups]);
  const viewSettings = useViewSettings();
  const queryClient = useQueryClient();

  // Reels sekmesi açıldığında ilk sayfa + ilk oynatıcının video yüklemesi
  // beklemesin diye akış ekranı mount olurken beslemeyi önceden çeker.
  useEffect(() => {
    void queryClient.prefetchInfiniteQuery({
      queryKey: reelQueryKeys.feed,
      queryFn: ({ pageParam }) => unwrap(fetchReels({ cursor: pageParam as string | null })),
      initialPageParam: null as string | null,
    });
  }, [queryClient]);

  // Alt menüde "Akış" sekmesine yeniden basıldığında liste başa sarılır;
  // akışın en altına inen kullanıcı tek dokunuşla yukarı döner.
  const scrollToTop = useCallback(() => {
    listRef.current?.scrollToTop({ animated: true });
  }, []);
  useTabScrollTop('feed', scrollToTop);

  // Nöbetçi eczane kısayolu akıştan kaldırıldı: sağlık kısayolları hamburger
  // menüsünde (DrawerMenu → Sağlık) tek yerden yönetiliyor. Böylece akışın
  // üstü eczane duyurusuyla kaplanmaz ve iki farklı yerde tekrar etmez.
  const posts = useMemo(() => feed.data?.pages.flatMap((page) => page.items) ?? [], [feed.data]);

  // Görünen ilk yazların profil başlıkları önden çekilir: kullanıcı
  // avatar/isme dokunduğunda profil ekranı skeleton'suz açılır.
  // Etkileşimler bittikten sonra çalışır; prefetchQuery staleTime'a
  // saygı duyduğu için tekrarlar ucuzdur.
  useEffect(() => {
    const handles = [
      ...new Set(
        posts.map((post) => post.author_username).filter((name): name is string => Boolean(name)),
      ),
    ].slice(0, 10);
    if (handles.length === 0) {
      return;
    }
    const task = setTimeout(() => {
      for (const handle of handles) {
        prefetchProfileView(queryClient, handle);
      }
    }, 300);
    return () => clearTimeout(task);
  }, [posts, queryClient]);
  const adPlacement = AD_PLACEMENT;
  const ads = useAdPlacement(adPlacement, posts.length);
  // `social.post_create` kapalıysa akıllı paylaşım alanı da gizlenir.
  const postCreateOn = flags?.['social.post_create'] !== false;
  // `app.maintenance_banner` açıkken akışın en üstünde duyuru bandı görünür;
  // metin `app.maintenance_message` genel ayarından gelir.
  const publicSettings = usePublicSettings().data;
  const maintenanceBannerOn = flags?.['app.maintenance_banner'] === true;
  const maintenanceMessage =
    typeof publicSettings?.['app.maintenance_message'] === 'string'
      ? (publicSettings['app.maintenance_message'] as string)
      : 'Trabzone kısa bir bakımda. Kısa süre içinde geri döneceğiz.';
  // Akış düzeni (`feed.layout` ayarı): yönetici paneli rayları açar/kapatır,
  // bölge ve sıralarını canlı düzenler — katalogda olmayan ya da kapalı
  // raylar çözümlenmez.
  const layout = useFeedLayout();
  // Check-in'ler gönderi kartı olarak değil, `checkins` rayı açıkken pencere
  // rayında listelenir; ray kapalıysa gönderiler normal kart olarak kalır.
  const checkinsRailOn = useMemo(
    () =>
      layout.above.some((rail) => rail.id === 'checkins') ||
      layout.below.some((rail) => rail.id === 'checkins') ||
      layout.inline.some((entry) => entry.rail.id === 'checkins'),
    [layout],
  );
  const feedPosts = useMemo(
    () => posts.filter((post) => !(checkinsRailOn && post.activity)),
    [posts, checkinsRailOn],
  );
  const rows = useMemo<FeedRow[]>(() => {
    const merged: FeedRow[] = interleaveRows(feedPosts, ads.positions, (post) => post.id);
    if (feedPosts.length === 0) {
      return merged;
    }
    // Gönderi arası raylar: her biri ayarlanan organik sıradan sonra kurulur;
    // aynı sıraya denk gelen raylar order alanıyla alt alta dizilir.
    const offsets = new Map<number, number>();
    for (const entry of layout.inline) {
      const target = merged.findIndex(
        (row) => row.type === 'item' && row.index === entry.after - 1,
      );
      const base = target >= 0 ? target : merged.length - 1;
      const count = offsets.get(base) ?? 0;
      merged.splice(base + 1 + count, 0, {
        type: 'rail',
        rail: entry.rail.id,
        key: `rail-${entry.rail.id}`,
        card: entry.rail.id === 'suggestions',
      });
      offsets.set(base, count + 1);
    }
    return merged;
  }, [ads.positions, feedPosts, layout.inline]);

  // Tek videolu gönderilerin akıştaki sırası: görünürlük değişiminde en üstteki
  // videoyu `active`, komşularını `warm` (ön yükleme) olarak işaretlemek için.
  const videoPostOrder = useMemo(() => {
    const ids: string[] = [];
    for (const row of rows) {
      if (row.type !== 'item') {
        continue;
      }
      const media = row.item.media;
      // Yalnızca normal gönderi kartları FeedVideoSurface kullanır; aktivite,
      // anlık gelişme ve haber kartları kendi medya bloklarına sahiptir —
      // bunlar "active" slot'unu boşa harcamasın diye dışarıda bırakılır.
      const isPlainPost =
        !row.item.activity &&
        !row.item.live_news &&
        !row.item.news?.title &&
        !row.item.source?.title;
      if (isPlainPost && media?.length === 1 && media[0]?.media_type === 'video') {
        ids.push(row.item.id);
      }
    }
    return ids;
  }, [rows]);
  const videoOrderRef = useRef(videoPostOrder);
  const videoStatesRef = useRef<{ id: string; state: FeedVideoState }[]>([]);
  useEffect(() => {
    videoOrderRef.current = videoPostOrder;
  }, [videoPostOrder]);

  // Ekran odağı kaybedince (profil, başka sekme, pushed ekran) akış
  // videolarının tamamı `hidden`'a çekilir ve ses kesilir; geri dönünce
  // son görünürlük durumu aynen geri yüklenir.
  const isFocused = useScreenActive();
  const feedActive = useRef(isFocused);
  useEffect(() => {
    feedActive.current = isFocused;
    if (!isFocused) {
      setFeedVideoStates([]);
      // "Tümünü göster" gövde genişletmeleri blur'da kapanır — eskiden her
      // PostCard kendi `useIsFocused` effect'iyle yapıyordu; artık ekran
      // tek noktadan temizler, yalnızca açık kartlar render olur.
      clearPostBodyExpansions();
      return;
    }
    if (videoStatesRef.current.length > 0) {
      setFeedVideoStates(videoStatesRef.current);
    }
    // Hikâye izlerken avatar'a basılıp profile gidildiyse, akışa dönüşte
    // hikâye aynı kişide ve aynı karede yeniden açılır.
    const pending = resumeStoryRef.current;
    if (pending) {
      resumeStoryRef.current = null;
      setStory(pending);
    }
  }, [isFocused]);

  // Gerçek görüntüleme: kart en az %50 görünür ve eşik süresi kadar ekranda
  // kalmalı. Arka plan sekmesinde zamanlayıcı çalışmaz; kayıt sunucuda
  // hesap bazlı olarak tekilleştirilir.
  const viewabilityConfig = useMemo(
    () => ({
      itemVisiblePercentThreshold: Math.round(
        Math.min(Math.max(viewSettings.min_visible_ratio, 0.1), 1) * 100,
      ),
      minimumViewTime: Math.max(0, viewSettings.min_visible_ms),
    }),
    [viewSettings.min_visible_ratio, viewSettings.min_visible_ms],
  );

  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: ViewToken<FeedRow>[] }) => {
      if (!feedActive.current) return;
      const visible = viewableItems
        .filter((entry) => entry.isViewable && entry.item?.type === 'item')
        .map((entry) => ({
          type: 'post' as const,
          id: (entry.item as Extract<AdRow<FeedPost>, { type: 'item' }>).item.id,
          surface: 'feed',
        }));
      if (visible.length > 0) {
        void trackContentViews(visible);
      }
    },
    [],
  );

  // Akıllı video oynatma: en üstteki görünür video `active` (tek sesli
  // oynatıcı), bir önceki ve bir sonraki video `warm` (tamponlanır,
  // duraklatılmış kalır); gerisi `hidden` (poster, oynatıcı yok).
  // İzlenme takibinden ayrı bir çiftte çalışır: `minimumViewTime` olmadan
  // kaydırma anında geçiş yapar — yoksa üstteki video eşik süresi boyunca
  // sesli oynamaya devam ediyordu ("ses geç kesiliyor" sorunu).
  const onVideoViewableChanged = useCallback(
    ({ viewableItems }: { viewableItems: ViewToken<FeedRow>[] }) => {
      const order = videoOrderRef.current;
      const viewableIds = new Set(
        viewableItems
          .filter((entry) => entry.isViewable && entry.item?.type === 'item')
          .map((entry) => (entry.item as Extract<AdRow<FeedPost>, { type: 'item' }>).item.id),
      );
      const activeIndex = order.findIndex((id) => viewableIds.has(id));
      const start = Math.max(0, activeIndex - 1);
      const entries = (activeIndex < 0 ? [] : order.slice(start, activeIndex + 2)).map((id, i) => ({
        id,
        state: (i + start === activeIndex ? 'active' : 'warm') as FeedVideoState,
      }));
      // Son durum saklanır: ekran odağı kaybedip geri aldığında (ör. profil
      // ziyareti) viewability yeniden tetiklenmediği için buradan geri
      // yüklenir; aksi halde video arkadan oynamaya devam ediyordu.
      videoStatesRef.current = entries;
      if (feedActive.current) setFeedVideoStates(entries);
    },
    [],
  );

  const viewabilityPairs = useMemo(
    () => [
      // İzlenme kaydı: eşik süresi + oran admin ayarından.
      { viewabilityConfig, onViewableItemsChanged },
      // Video ses/oynatma geçişi: anlık — bekleme yok.
      {
        viewabilityConfig: {
          itemVisiblePercentThreshold: Math.round(
            Math.min(Math.max(viewSettings.min_visible_ratio, 0.1), 1) * 100,
          ),
        },
        onViewableItemsChanged: onVideoViewableChanged,
      },
    ],
    [
      onViewableItemsChanged,
      onVideoViewableChanged,
      viewSettings.min_visible_ratio,
      viewabilityConfig,
    ],
  );

  // Akış ekranı kapanınca video durumlarını temizle; kartlar zaten sökülür
  // ve oynatıcılar leave ederken duraklatılır.
  useEffect(() => () => clearFeedVideoStates(), []);

  const refresh = useCallback(() => {
    void feed.refetch();
  }, [feed]);

  // Sabit referanslar: StoryViewer'in zamanlayicisi ve video efektleri her
  // parent render'inda yeniden kurulmasin (yoksa ilerleme cubugu basa doner).
  const closeStory = useCallback(() => setStory(null), []);
  const openStory = useCallback((group: StoryGroup, index: number) => {
    setStory({ group, index });
  }, []);
  const openStoryComposer = useCallback(() => {
    router.push('/compose/story-camera' as never);
  }, [router]);

  // Hikâye üst çubuğundaki avatar/isme dokunma: izleyiciyi kapatıp profile
  // git; kullanıcı akışa dönünce `resumeStoryRef` üzerinden aynı kareden
  // devam edilir.
  const openProfileFromStory = useCallback(
    (group: StoryGroup, index: number) => {
      resumeStoryRef.current = { group, index };
      setStory(null);
      router.push(`/profile/${group.username}` as never);
    },
    [router],
  );

  // Görüntüleyenler listesinden bir profile gidince geri dönüşte liste
  // aynı hikâyede açık kalsın; `resumeStoryRef` focus etkisinde geri açar.
  const openViewersProfile = useCallback((group: StoryGroup, index: number, action: () => void) => {
    resumeStoryRef.current = { group, index, viewers: true };
    setStory(null);
    action();
  }, []);

  const renderRow = useCallback(
    ({ item }: { item: FeedRow }) =>
      item.type === 'item' ? (
        <View style={styles.cardWrap}>
          <PostCard post={item.item} />
          <View style={[styles.divider, { backgroundColor: theme.colors.divider }]} />
        </View>
      ) : item.type === 'rail' ? (
        <View>
          {/* Gönderi arası ray: `feed.layout` ayarının inline bölümü —
              hangi rayın kaçıncı gönderiden sonra geleceği yöneticiden
              canlı düzenlenir. Kart görünümü isteyenler (örn. Tanış)
              cardWrap içinde çizilir. */}
          {item.card ? (
            <View style={styles.cardWrap}>
              <FeedRail id={item.rail} />
              <View style={[styles.divider, { backgroundColor: theme.colors.divider }]} />
            </View>
          ) : (
            <>
              <FeedRail id={item.rail} />
              <View style={styles.cardWrap}>
                <View style={[styles.divider, { backgroundColor: theme.colors.divider }]} />
              </View>
            </>
          )}
        </View>
      ) : (
        <View style={styles.cardWrap}>
          <AdPlacementSlot
            slot={ads.slotAt(item.after)}
            placement={adPlacement}
            onHide={ads.hide}
            style={styles.adSlot}
          />
          <View style={[styles.divider, { backgroundColor: theme.colors.divider }]} />
        </View>
      ),
    [adPlacement, ads, theme.colors.divider],
  );

  const header = (
    <View>
      {maintenanceBannerOn ? (
        <View
          style={[
            styles.maintenanceBanner,
            { backgroundColor: theme.colors.warningSoft, borderColor: theme.colors.warning },
          ]}
        >
          <Ionicons name="construct-outline" size={15} color={theme.colors.warning} />
          <AppText variant="caption" color="text" style={{ flex: 1 }}>
            {maintenanceMessage}
          </AppText>
        </View>
      ) : null}

      {feedOn('stories') ? (
        <View style={styles.storiesWrap}>
          <StoriesRail
            onCreate={openStoryComposer}
            onOpen={openStory}
            avatarRefs={storyAvatarRefs}
          />
        </View>
      ) : null}

      {/* Composer üstü raylar: `feed.layout` ayarının 'above' bölgesi —
          varsayılan Konsey; yönetici panelinden sıra ve görünürlük canlı
          değiştirilebilir. */}
      {layout.above.map((rail) => (
        <FeedRail key={rail.id} id={rail.id} />
      ))}

      {/* Smart Composer: hikayelerin hemen altında, Anlık Gelişmeler'in
          üstünde. Input'a dokununca liste başa kayar ki klavye kartı
          örtmesin. Kapatılınca küçük açma hapı kalır. */}
      {feedOn('composer') && postCreateOn && composerHidden !== null ? (
        // Arkadaki kapatma katmani listenin tamamen arkasında kalır; bu sarmalayıcı
        // dokunuş claim etmez ki kart üstünden başlayan kaydırmalar çalışsın.
        <View style={styles.composerWrap}>
          {composerHidden ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Paylaşım alanını aç"
              onPress={() => setComposerHidden(false)}
              style={({ pressed }) => [
                styles.composerReopen,
                {
                  backgroundColor:
                    theme.scheme === 'dark' ? theme.colors.background : theme.colors.glass,
                  borderColor: theme.colors.glassBorder,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}
            >
              <Ionicons name="create-outline" size={15} color={theme.colors.primaryDeep} />
              <AppText variant="label" color="primaryDeep">
                Ne paylaşmak istersin?
              </AppText>
            </Pressable>
          ) : (
            <SmartComposer onFocusRequest={scrollToTop} onDismiss={() => setComposerHidden(true)} />
          )}
        </View>
      ) : null}

      {/* Composer altı raylar: `feed.layout` ayarının 'below' bölgesi —
          check-in, anlık gelişme, canlı yayın, anket vb. pencere rayları
          yönetici sırasıyla dizilir. */}
      {layout.below.map((rail) => (
        <FeedRail key={rail.id} id={rail.id} />
      ))}
    </View>
  );

  const empty = (
    <View style={styles.empty}>
      {feed.isError ? (
        <Ionicons name="cloud-offline-outline" size={30} color={theme.colors.textSecondary} />
      ) : (
        <View style={[styles.emptyIcon, { backgroundColor: theme.colors.primarySoft }]}>
          <Ionicons name="sparkles-outline" size={26} color={theme.colors.primaryDeep} />
        </View>
      )}
      <AppText variant="h3" align="center">
        {feed.isError ? 'Akış yüklenemedi' : 'Akış henüz sakin'}
      </AppText>
      <AppText variant="body" color="textSecondary" align="center">
        {feed.isError
          ? 'Bağlantını kontrol edip tekrar dene.'
          : 'İlk gönderiyi paylaşarak Trabzone topluluğunu başlat.'}
      </AppText>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={feed.isError ? 'Tekrar dene' : 'Gönderi paylaş'}
        onPress={() => (feed.isError ? refresh() : router.push('/compose/post' as never))}
        style={({ pressed }) => [
          styles.emptyButton,
          {
            backgroundColor: theme.colors.primary,
            opacity: pressed ? 0.8 : 1,
          },
        ]}
      >
        <Ionicons
          name={feed.isError ? 'refresh' : 'add'}
          size={17}
          color={theme.colors.onPrimary}
        />
        <AppText variant="label" color="onPrimary">
          {feed.isError ? 'Tekrar dene' : 'Gönderi paylaş'}
        </AppText>
      </Pressable>
    </View>
  );

  return (
    <Screen edges={['left', 'right']} padded={false} keyboardAware>
      {/* Sabit kompakt baslik: kaydirma listesinin disinda yasar, bu yuzden
          akis kaydirilirken yerinden oynamaz ve scroll konumu korunur. */}
      <FeedHeader />

      <View style={styles.body}>
        {/* Composer acikken listenin bos alanlarina dokunmak karti kapatir.
          Arkada durur: kartlarin ve kontrollerin kendi dokunuslari once
          onlara gider, yalnizca bosluklar buraya duser. */}
        {feedOn('composer') && postCreateOn && composerHidden === false ? (
          <Pressable
            accessibilityLabel="Paylaşım alanını kapat"
            onPress={() => {
              Keyboard.dismiss();
              setComposerHidden(true);
            }}
            style={StyleSheet.absoluteFill}
          />
        ) : null}

        {feed.isLoading ? (
          <View style={styles.loading}>
            {[0, 1, 2].map((key) => (
              <View key={key} style={styles.skeletonCard}>
                <View style={styles.skeletonHead}>
                  <Skeleton height={42} width={42} radius={21} />
                  <View style={styles.skeletonHeadText}>
                    <Skeleton height={12} width="45%" radius={4} />
                    <Skeleton height={10} width="30%" radius={4} />
                  </View>
                </View>
                <Skeleton height={14} width="88%" radius={4} />
                <Skeleton height={200} radius={18} />
              </View>
            ))}
          </View>
        ) : (
          // Dev-yalnız: commit sürelerini ölçer (odak geçişi kaça mal
          // oluyor?). 8ms üstü commit'ler logcat/Metro'ya basılır.
          <Profiler
            id="feed-list"
            onRender={(_id, _phase, actualDuration) => {
              if (__DEV__ && actualDuration > 8) {
                console.log(`[feed-commit] ${Math.round(actualDuration)}ms`);
              }
            }}
          >
          <FlashList
            ref={listRef}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            style={styles.list}
            data={rows}
            renderItem={renderRow}
            keyExtractor={(row) => row.key}
            getItemType={(row) => row.type}
            ListHeaderComponent={header}
            ListEmptyComponent={empty}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            // Hizli kaydirirken hucrelerin bos kalmamasi icin gorunum disinda
            // biraz daha fazla icerik hazir tutulur (FlashList varsayilani 250px).
            // Android'de daha dusuk tutulur: `src/perf` tek karar noktasidir.
            drawDistance={perf.listDrawDistance}
            viewabilityConfigCallbackPairs={viewabilityPairs}
            onEndReachedThreshold={0.6}
            onEndReached={() => {
              if (feed.hasNextPage && !feed.isFetchingNextPage) {
                void feed.fetchNextPage();
              }
            }}
            refreshControl={
              <QuickRefreshControl
                refreshing={feed.isRefetching && !feed.isFetchingNextPage}
                onRefresh={refresh}
                tintColor={theme.colors.primary}
                colors={[theme.colors.primary]}
              />
            }
            ListFooterComponent={
              feed.isFetchingNextPage ? (
                <ActivityIndicator color={theme.colors.primary} style={styles.footerLoader} />
              ) : posts.length > 0 && !feed.hasNextPage ? (
                <AppText
                  variant="caption"
                  color="textTertiary"
                  align="center"
                  style={styles.endText}
                >
                  Akışın sonuna geldin
                </AppText>
              ) : null
            }
          />
          </Profiler>
        )}
      </View>

      <StoryViewer
        key={story ? `${story.group.author_id}-${story.index}` : 'closed'}
        group={story?.group ?? null}
        groups={orderedStoryGroups}
        startIndex={story?.index ?? 0}
        initialShowViewers={story?.viewers}
        measureAvatar={measureStoryAvatar}
        onOpenProfile={openProfileFromStory}
        onViewersProfile={openViewersProfile}
        onClose={closeStory}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1 },
  // Geniş ekranlarda akış tüm pencereye yayılmaz; okunabilir bir sütunda kalır.
  list: { width: '100%', maxWidth: 680, alignSelf: 'center' },
  // Hikayeler basligin hemen altindan baslar; arada bos bir bant yok.
  storiesWrap: { paddingHorizontal: 20, paddingTop: 0, paddingBottom: 10 },
  maintenanceBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 20,
    marginBottom: 10,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  composerWrap: { paddingHorizontal: 20, paddingBottom: 12 },
  composerReopen: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  // Yüzen tab kapsülü içerik üstünde durur; son kartlar altında kalmasın.
  listContent: { paddingBottom: layout.tabBarOverlay + 24 },
  cardWrap: { paddingHorizontal: 20 },
  adSlot: { paddingVertical: 14 },
  divider: { height: StyleSheet.hairlineWidth },
  loading: { paddingHorizontal: 20, gap: 22, paddingTop: 8 },
  skeletonCard: { gap: 10 },
  skeletonHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  skeletonHeadText: { gap: 6 },
  empty: { paddingHorizontal: 40, paddingTop: 40, paddingBottom: 30, alignItems: 'center', gap: 8 },
  emptyIcon: {
    width: 54,
    height: 54,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 999,
    marginTop: 10,
  },
  footerLoader: { paddingVertical: 20 },
  endText: { paddingVertical: 22 },
});
