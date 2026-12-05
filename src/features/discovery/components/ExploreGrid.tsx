import Ionicons from '@expo/vector-icons/Ionicons';
import { FlashList, type FlashListRef, type ViewToken } from '@shopify/flash-list';
import { useQueryClient } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { AppImage, AppText, QuickRefreshControl, Skeleton } from '@/components/ui';
import type { FeedPost, PostMedia } from '@/features/feed/services/feed-service';
import { prefetchPostDetail } from '@/features/feed/utils/prefetch-post';
import { VideoThumbnail } from '@/features/media/components/VideoThumbnail';
import { trackContentViews, useViewSettings } from '@/features/views/use-content-views';
import { perf } from '@/perf';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import { exploreMediaUrls, gridAspect, isVisualMedia } from '../utils/explore-media';

const GRID_COLUMNS = 3;
/** Her 8. gönderi iki sütun kaplar: ızgaraya büyük/küçük ritmi katar. */
const BIG_TILE_EVERY = 8;
const BIG_TILE_AT = 3;
/** Komşu hücrelerin arasında kalan görsel boşluk (px). */
const GRID_GAP = 4;
/**
 * Aynı anda oynayan ızgara videosu üst sınırı: görünür her video hücresi
 * sessiz oynasa da oyuncu başına decode+bellek maliyeti var; ekranda tipik
 * olarak görünen hücre sayısına yakın, düşük bir tavan yeterlidir.
 */
const MAX_AUTOPLAY_TILES = 6;
/** Izgara önizlemesi bitince iki tur daha oynatılmaz: 2 tekrar sonra son karede durur. */
const MAX_PREVIEW_LOOPS = 2;

const EMPTY_SET: ReadonlySet<string> = new Set();

export type ExploreGridProps = {
  posts: FeedPost[];
  loading?: boolean;
  error?: boolean;
  hasNextPage?: boolean;
  fetchingNextPage?: boolean;
  refreshing?: boolean;
  onEndReached?: () => void;
  onRetry?: () => void;
  onRefresh?: () => void;
  onOpenPost: (post: FeedPost, index: number) => void;
  /** Izgaranın üstünde duran içerik (ör. yeni üyeler rayı). */
  header?: React.ReactNode;
  /** Liste içeriğine ek alt boşluk (ör. yüzen alt çubuk payı). */
  contentContainerStyle?: StyleProp<ViewStyle>;
  /** Alt menüden "başa sar" köprüsü için liste referansı. */
  listRef?: React.Ref<FlashListRef<FeedPost>>;
  /**
   * Üstte bir katman varken (tam ekran görüntüleyici, kişi overlay'i)
   * ızgara videoları duraklatılır — görünmeyen oynatma masrafı yazılmaz.
   */
  playbackSuspended?: boolean;
};

function firstVisualMedia(post: FeedPost): PostMedia | undefined {
  return post.media.find(isVisualMedia);
}

function visualMediaCount(post: FeedPost): number {
  return post.media.reduce((count, item) => count + (isVisualMedia(item) ? 1 : 0), 0);
}

/**
 * Izgara video yüzeyi — `active` iken sessiz oynar ve MAX_PREVIEW_LOOPS
 * tur sonunda son karede durur (Instagram keşfetindeki önizleme davranışı);
 * değilken duraklatılmış ilk kare gibi bekler. Kapaksız videolarda ilk
 * kareyi göstermek için de kullanılır. Yüzey ilk kare dekode edilene dek
 * görünmez tutulur: ExoPlayer'ın siyah shutter'ı yükleme boyunca komşu
 * hücreler arasında siyah çizgi/blok gibi görünürdü; posteri olan hücrede
 * posterin üstüne yumuşak geçiş sağlar.
 */
function GridVideoFrame({
  uri,
  active,
  onError,
}: {
  uri: string;
  active: boolean;
  onError?: () => void;
}) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.muted = true;
    instance.bufferOptions = perf.reelBuffer;
  });
  const loopsDone = useRef(0);
  const [frameReady, setFrameReady] = useState(() => player.status === 'readyToPlay');
  useEffect(() => {
    const sub = player.addListener('statusChange', ({ status }) => {
      if (status === 'readyToPlay') {
        setFrameReady(true);
      } else if (status === 'error') {
        onError?.();
      }
    });
    return () => sub.remove();
  }, [player, onError]);
  useEffect(() => {
    // Tur sayacı: bitişte kalan tur varsa başa sarar, yoksa son karede
    // duraklatılmış kalır — oyuncu sonsuz döngü yerine kontrollü biter.
    const sub = player.addListener('playToEnd', () => {
      loopsDone.current += 1;
      if (loopsDone.current < MAX_PREVIEW_LOOPS) {
        player.replay();
      }
    });
    return () => sub.remove();
  }, [player]);
  useEffect(() => {
    if (active) {
      // Sayaç dolmuşken yeniden görünürlük kazanırsa (kaydırıp dönme)
      // önizleme temiz baştan başlar.
      if (loopsDone.current >= MAX_PREVIEW_LOOPS) {
        loopsDone.current = 0;
        player.replay();
      } else {
        player.play();
      }
    } else {
      player.pause();
    }
  }, [active, player]);
  return (
    <VideoView
      player={player}
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: 'transparent', opacity: frameReady ? 1 : 0 },
      ]}
      contentFit="cover"
      nativeControls={false}
      surfaceType="textureView"
    />
  );
}

const ExploreGridTile = memo(function ExploreGridTile({
  post,
  index,
  onPress,
  autoplay = false,
  onBroken,
}: {
  post: FeedPost;
  index: number;
  onPress: (post: FeedPost, index: number) => void;
  autoplay?: boolean;
  onBroken?: (postId: string) => void;
}) {
  const { theme } = useTheme();
  const queryClient = useQueryClient();
  const media = firstVisualMedia(post);
  // Yüklenemeyen/bozuk medya hücresi ızgaradan düşürülür.
  const markBroken = useCallback(() => onBroken?.(post.id), [onBroken, post.id]);
  const { uri, thumbUri } = media ? exploreMediaUrls(media) : { uri: null, thumbUri: null };

  if (!media || !uri) {
    return null;
  }

  const extraCount = visualMediaCount(post) - 1;
  // Çift sütunluk büyük kareler geniş oranlara izin verir; tek sütunluk
  // hücreler ızgarayı bozmayacak şekilde kareye yakın tutulur.
  const wideTile = index % BIG_TILE_EVERY === BIG_TILE_AT;

  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel="Keşfet gönderisini aç"
      onPress={() => onPress(post, index)}
      // Parmak hücreye değer değmez detay ve medya görüntüleyici ısıtılır;
      // dokunma ile açılış arasındaki boşluk kısalır.
      onPressIn={() => {
        haptics.tap();
        prefetchPostDetail(queryClient, post.id);
      }}
      style={({ pressed }) => [
        styles.tile,
        { aspectRatio: gridAspect(media, wideTile), opacity: pressed ? 0.82 : 1 },
      ]}
    >
      <View style={[styles.tileInner, { backgroundColor: theme.colors.surfaceMuted }]}>
        {media.media_type === 'video' ? (
          <>
            {thumbUri ? (
              <VideoThumbnail
                posterUri={thumbUri}
                durationMs={media.duration_ms}
                onError={markBroken}
                style={StyleSheet.absoluteFill}
              />
            ) : null}
            {/* Görünürde sessiz oynat; kapaksız videoda duraklatılmış ilk
                kare her durumda arka plan yerine geçer. */}
            {autoplay || !thumbUri ? (
              <GridVideoFrame uri={uri} active={autoplay} onError={markBroken} />
            ) : null}
            {!autoplay && !thumbUri ? (
              <View style={styles.videoBadge} pointerEvents="none">
                <Ionicons name="play" size={13} color="#FFFFFF" />
              </View>
            ) : null}
          </>
        ) : (
          <AppImage
            source={{ uri }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            recycleKey={`${post.id}-${media.id}`}
            onError={markBroken}
          />
        )}
        {extraCount > 0 ? (
          <View style={styles.countBadge} pointerEvents="none">
            <Ionicons name="images-outline" size={11} color="#FFFFFF" />
            <AppText variant="caption" color="#FFFFFF">
              {extraCount + 1}
            </AppText>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
});

/** İlk yüklemede ızgara şeklinde iskelet: boş ekran yerine içerik hissi. */
function ExploreGridSkeleton() {
  const { theme } = useTheme();
  const heights = [150, 190, 130, 170, 145, 185];
  return (
    <View style={styles.skeletonWrap}>
      {heights.map((height, index) => (
        <View
          key={index}
          style={[
            styles.skeletonCell,
            {
              width: `${100 / GRID_COLUMNS}%`,
              height,
              backgroundColor: theme.colors.surface,
              borderRadius: theme.radius.xs,
            },
          ]}
        >
          <Skeleton height={height} width="100%" radius={theme.radius.xs} />
        </View>
      ))}
    </View>
  );
}

export function ExploreGrid({
  posts,
  loading = false,
  error = false,
  hasNextPage = false,
  fetchingNextPage = false,
  refreshing = false,
  onEndReached,
  onRetry,
  onRefresh,
  onOpenPost,
  header,
  contentContainerStyle,
  listRef,
  playbackSuspended = false,
}: ExploreGridProps) {
  const { theme } = useTheme();

  // Instagram tarzı sessiz otomatik oynatma: en az yarısı görünen video
  // hücreleri oynar. Eşzamanlı oyuncu sayısı MAX_AUTOPLAY_TILES ile sınırlı;
  // sekme odağı, uygulama durumu ve üst katmanlar (görüntüleyici, kişi
  // overlay'i) oynatmayı durdurur — görünmeyen decode maliyeti yazılmaz.
  const isFocused = useIsFocused();
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) =>
      setAppActive(next === 'active'),
    );
    return () => sub.remove();
  }, []);

  const [autoplayIds, setAutoplayIds] = useState<ReadonlySet<string>>(EMPTY_SET);
  // Yüklenemeyen/bozuk medya taşıyan gönderiler ızgaradan düşürülür —
  // boş veya kırık hücre keşfette yer almaz.
  const [brokenIds, setBrokenIds] = useState<ReadonlySet<string>>(EMPTY_SET);
  const markBroken = useCallback((postId: string) => {
    setBrokenIds((prev) => (prev.has(postId) ? prev : new Set(prev).add(postId)));
  }, []);
  const data = useMemo(
    () => (brokenIds.size === 0 ? posts : posts.filter((post) => !brokenIds.has(post.id))),
    [posts, brokenIds],
  );

  // Görüntüleme kaydı: feed'deki gibi, eşik süresi boyunca görünürde kalan
  // gönderiler tekil izlenme olarak sayılır (yüzey 'explore'). Üst katman
  // açıkken veya odak dışındayken sayaç işlenmez.
  const viewSettings = useViewSettings();
  const viewableIdsRef = useRef<ReadonlySet<string>>(EMPTY_SET);
  const autoplayAllowedRef = useRef(false);

  const autoplayAllowed = isFocused && appActive && !playbackSuspended;
  useEffect(() => {
    autoplayAllowedRef.current = autoplayAllowed;
  }, [autoplayAllowed]);

  const viewabilityConfig = useMemo(
    () => ({ itemVisiblePercentThreshold: 50, minimumViewTime: 120 }),
    [],
  );
  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: ViewToken<FeedPost>[] }) => {
      const visible = new Set<string>();
      const next = new Set<string>();
      for (const entry of viewableItems) {
        if (!entry.isViewable || !entry.item) {
          continue;
        }
        visible.add(entry.item.id);
        if (firstVisualMedia(entry.item)?.media_type !== 'video') {
          continue;
        }
        if (next.size < MAX_AUTOPLAY_TILES) {
          next.add(entry.item.id);
        }
      }
      viewableIdsRef.current = visible;
      setAutoplayIds((prev) =>
        prev.size === next.size && [...next].every((id) => prev.has(id)) ? prev : next,
      );

      // İzlenme: ekranda eşik süresi kadar kalanlar sayılır; kaydırıp
      // geçilenler sayılmaz. Timer anında ref üzerinden güncel durum okur.
      if (visible.size === 0 || !autoplayAllowedRef.current) {
        return;
      }
      const snapshot = new Set(visible);
      setTimeout(() => {
        if (!autoplayAllowedRef.current) {
          return;
        }
        const still = [...snapshot].filter((id) => viewableIdsRef.current.has(id));
        if (still.length > 0) {
          void trackContentViews(
            still.map((id) => ({ type: 'post' as const, id, surface: 'explore' })),
          );
        }
      }, Math.max(0, viewSettings.min_visible_ms));
    },
    [viewSettings.min_visible_ms],
  );

  const renderItem = useCallback(
    ({ item, index }: { item: FeedPost; index: number }) => (
      <ExploreGridTile
        post={item}
        index={index}
        onPress={onOpenPost}
        autoplay={autoplayAllowed && autoplayIds.has(item.id)}
        onBroken={markBroken}
      />
    ),
    [autoplayAllowed, autoplayIds, markBroken, onOpenPost],
  );

  const keyExtractor = useCallback((item: FeedPost) => item.id, []);

  // Büyük kutular: her BIG_TILE_EVERY. gönderi BIG_TILE_AT sütununda iki
  // sütunluk yer kaplar; masonry yerleşimi kalan hücreleri dengeler.
  const overrideItemLayout = useCallback(
    (
      layout: { span?: number },
      _item: FeedPost,
      index: number,
      maxColumns: number,
    ) => {
      if (index % BIG_TILE_EVERY === BIG_TILE_AT && maxColumns > 1) {
        layout.span = Math.min(2, maxColumns);
      }
    },
    [],
  );

  const handleEndReached = useCallback(() => {
    if (hasNextPage && !fetchingNextPage) {
      onEndReached?.();
    }
  }, [fetchingNextPage, hasNextPage, onEndReached]);

  const emptyState = useMemo(() => {
    if (loading) {
      return <ExploreGridSkeleton />;
    }
    return (
      <View style={styles.state}>
        <Ionicons
          name={error ? 'cloud-offline-outline' : 'images-outline'}
          size={30}
          color={theme.colors.textSecondary}
        />
        <AppText variant="body" color="textSecondary" align="center">
          {error
            ? 'Keşfet akışı yüklenemedi. Tekrar denemek için dokun.'
            : 'Henüz keşfedilecek gönderi yok. Topluluğa ilk paylaşımı sen yap.'}
        </AppText>
        {error && onRetry ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Tekrar dene"
            onPress={onRetry}
            style={({ pressed }) => [
              styles.retry,
              { backgroundColor: theme.colors.primarySoft, opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <AppText variant="label" color="primaryDeep">
              Tekrar dene
            </AppText>
          </Pressable>
        ) : null}
      </View>
    );
  }, [error, loading, onRetry, theme.colors.primarySoft, theme.colors.textSecondary]);

  const footer = fetchingNextPage ? (
    <ActivityIndicator color={theme.colors.primary} style={styles.footerSpinner} />
  ) : null;

  return (
    <FlashList
      ref={listRef}
      style={styles.list}
      data={data}
      renderItem={renderItem}
      keyExtractor={keyExtractor}
      masonry
      numColumns={GRID_COLUMNS}
      optimizeItemArrangement={false}
      overrideItemLayout={overrideItemLayout}
      drawDistance={Math.max(perf.listDrawDistance, 500)}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={contentContainerStyle}
      onViewableItemsChanged={onViewableItemsChanged}
      viewabilityConfig={viewabilityConfig}
      onEndReached={handleEndReached}
      onEndReachedThreshold={0.6}
      ListHeaderComponent={header ? <>{header}</> : null}
      ListEmptyComponent={emptyState}
      ListFooterComponent={footer}
      refreshControl={
        onRefresh ? (
          <QuickRefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={theme.colors.primary}
            colors={[theme.colors.primary]}
          />
        ) : undefined
      }
    />
  );
}

const styles = StyleSheet.create({
  list: { flex: 1 },
  tile: {
    // Izgara genişliği masonry tarafından sütun genişliği olarak verilir;
    // aspectRatio yüksekliği doğal orandan türetir.
    width: '100%',
  },
  tileInner: {
    flex: 1,
    margin: GRID_GAP / 2,
    borderRadius: 6,
    overflow: 'hidden',
  },
  videoBadge: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(8,12,22,0.6)',
  },
  countBadge: {
    position: 'absolute',
    top: 5,
    right: 5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: 'rgba(8,12,22,0.6)',
  },
  skeletonWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: GRID_GAP / 2,
  },
  skeletonCell: {
    padding: GRID_GAP / 2,
  },
  state: { alignItems: 'center', gap: 10, paddingVertical: 48, paddingHorizontal: 28 },
  retry: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
    marginTop: 4,
  },
  footerSpinner: { paddingVertical: 18 },
});
