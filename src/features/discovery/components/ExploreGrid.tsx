import Ionicons from '@expo/vector-icons/Ionicons';
import { FlashList, type FlashListRef, type ViewToken } from '@shopify/flash-list';
import { useQueryClient } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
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
   * görünürlük/izlenme sayacı durur — arkada kalan hücreler sayılmaz.
   */
  playbackSuspended?: boolean;
};

function firstVisualMedia(post: FeedPost): PostMedia | undefined {
  return post.media.find(isVisualMedia);
}

function visualMediaCount(post: FeedPost): number {
  return post.media.reduce((count, item) => count + (isVisualMedia(item) ? 1 : 0), 0);
}

const ExploreGridTile = memo(function ExploreGridTile({
  post,
  index,
  onPress,
  onBroken,
}: {
  post: FeedPost;
  index: number;
  onPress: (post: FeedPost, index: number) => void;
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
          // Instagram keşfet formülü: ızgarada video oynatılmaz — kapak
          // karesi + oynatma rozeti durur; video yalnızca görüntüleyicide
          // açılır. Hücre başına oyuncu yaratmak kaydırma sırasında
          // decode/doku değişimi üretip titreme ve ısınma yapıyordu.
          // Kapaksız videoda VideoThumbnail nötr yer tutucu gösterir.
          <VideoThumbnail
            posterUri={thumbUri}
            durationMs={media.duration_ms}
            onError={markBroken}
            style={StyleSheet.absoluteFill}
          />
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

  // Odak + uygulama durumu yalnızca izlenme sayacını gate'ler — ızgarada
  // oyuncu yok (Instagram formülü: statik kapak, video görüntüleyicide).
  const isFocused = useIsFocused();
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) =>
      setAppActive(next === 'active'),
    );
    return () => sub.remove();
  }, []);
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
  const trackingAllowedRef = useRef(false);

  const trackingAllowed = isFocused && appActive && !playbackSuspended;
  useEffect(() => {
    trackingAllowedRef.current = trackingAllowed;
  }, [trackingAllowed]);

  const viewabilityConfig = useMemo(
    () => ({ itemVisiblePercentThreshold: 50, minimumViewTime: 120 }),
    [],
  );
  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: ViewToken<FeedPost>[] }) => {
      const visible = new Set<string>();
      for (const entry of viewableItems) {
        if (entry.isViewable && entry.item) {
          visible.add(entry.item.id);
        }
      }
      viewableIdsRef.current = visible;

      // İzlenme: ekranda eşik süresi kadar kalanlar sayılır; kaydırıp
      // geçilenler sayılmaz. Timer anında ref üzerinden güncel durum okur.
      if (visible.size === 0 || !trackingAllowedRef.current) {
        return;
      }
      const snapshot = new Set(visible);
      setTimeout(() => {
        if (!trackingAllowedRef.current) {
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
        onBroken={markBroken}
      />
    ),
    [markBroken, onOpenPost],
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
