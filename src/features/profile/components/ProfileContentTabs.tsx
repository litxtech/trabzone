import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from '@/utils/router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';

import { AppImage, AppText, Avatar, ActionSheet } from '@/components/ui';
import { CheckinTile } from '@/features/activity/components/CheckinsRail';
import { useUserCheckinHistory } from '@/features/activity/hooks/use-activities';
import type { ActivityEntry } from '@/features/activity/types';
import { useCapsFeed } from '@/features/caps/hooks/use-caps';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { MediaViewer, type ViewerMedia } from '@/features/feed/components/MediaViewer';
import {
  useDeletePost,
  useProfilePosts,
  useSavedPosts,
  useSetPostArchived,
} from '@/features/feed/hooks/use-feed';
import type { FeedPost } from '@/features/feed/services/feed-service';
import { prefetchPostDetail } from '@/features/feed/utils/prefetch-post';
import { ListingCard } from '@/features/marketplace/components/ListingCard';
import { useSellerListings, useToggleFavorite } from '@/features/marketplace/hooks/use-marketplace';
import { VideoGridPreview } from '@/features/media/components/VideoGridPreview';
import { VideoThumbnail } from '@/features/media/components/VideoThumbnail';
import { publicMediaUrl } from '@/features/media/media-service';
import { formatAudioDuration } from '@/features/messaging/voice/voice-utils';
import { newsCategoryPalette } from '@/features/news/category-theme';
import { prefetchNewsDetail } from '@/features/news/prefetch';
import { useUserReels } from '@/features/reels/hooks/use-reels';
import { useMyTrips } from '@/features/ride/hooks/use-ride';
import type { RideReservation } from '@/features/ride/types';
import { formatDateTime, formatMoney } from '@/features/ride/utils/format';
import { reelUrl, type Reel } from '@/features/reels/services/reels-service';
import { formatCount } from '@/features/reels/utils/format';
import { useMeasuredWidth } from '@/hooks/use-measured-width';
import { AdPlacementSlot, interleaveRows, useAdPlacement } from '@/features/ads';
import { useRemoveFriend } from '../hooks/use-friend-requests';
import { useFriends } from '../hooks/use-profile-view';
import { mediaPublicUrl } from '../services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';

export type TabKey =
  'posts' | 'media' | 'news' | 'reels' | 'friends' | 'saved' | 'listings' | 'trips' | 'archive' | 'caps' | 'checkins';

export type ProfileContentTabsProps = {
  username: string;
  userId: string;
  isOwner: boolean;
  /** Dışarıdan sekme atlama isteği — nonce her istekte artar. */
  focusTab?: { key: TabKey; nonce: number } | null;
  /**
   * Modal katmanında (ör. profil önizleme kartı) rota push Modal'ın arkasında
   * kalacağı için medya dokunuşları bu geri çağrıya düşer; ebeveyn
   * görüntüleyiciyi aynı modal içinde katman olarak açar.
   */
  onOpenViewer?: (items: ViewerMedia[], index: number) => void;
  /**
   * Profil sayfası dikey olarak tek ScrollView'da akar; sekmelerin kendi
   * kaydırması yok. Sayfa sonuna her yaklaşıldığında ekran bu sayacı
   * artırır — Check-in sekmesi açıkken bir sonraki 6'lı grup istenir.
   */
  bottomSignal?: number;
};

/**
 * Profil içerik sekmeleri. Gönderiler ve medya `feed_profile_posts`, ilanlar
 * `market_seller_listings` RPC'sinden gelir; gizlilik kuralları sunucudadır.
 */
export function ProfileContentTabs({
  username,
  userId,
  isOwner,
  focusTab,
  onOpenViewer,
  bottomSignal = 0,
}: ProfileContentTabsProps) {
  const { theme } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { width: windowWidth } = useWindowDimensions();

  /** Hücreye dokunulduğu anda detay istenir; ekran açılırken veri hazır olur. */
  const openPost = (post: FeedPost) => {
    haptics.tap();
    prefetchPostDetail(queryClient, post.id);
    if (post.news || post.source) {
      prefetchNewsDetail(queryClient, post.id);
    }
    router.push(`/post/${post.id}` as never);
  };

  /**
   * Vitrin hücreleri yüzde genişlikle üç sütuna bölünür. Yüzde genişlik ile
   * `aspectRatio` aynı düğümde verildiğinde Yoga yüksekliği 0'a düşürebiliyor
   * (nativede görseller hiç görünmüyordu). Bu yüzden yükseklik, ızgaranın
   * `onLayout` ile ölçülen genişliğinden sayısal olarak hesaplanır.
   */
  const grid = useMeasuredWidth(Math.max(1, Math.min(windowWidth - 32, 720)));
  // Instagram profil ızgarası: üç sütun, dikey (≈5:4) hücreler, yalnızca
  // ince boşluklar. Genişlik `gap: 6` düşülerek sayısal hesaplanır — yüzde
  // genişlik + aspectRatio Yoga'da yüksekliği 0'a düşürebiliyordu.
  const GRID_GAP = 6;
  const postCellWidth = Math.max(48, Math.floor((grid.width - GRID_GAP * 2) / 3));
  const postCellHeight = Math.round(postCellWidth * 1.25);
  // Medya sekmesi iki sütunlu daha büyük kareler kullanır.
  const mediaCellWidth = Math.max(64, Math.floor((grid.width - GRID_GAP) / 2));
  const mediaCellHeight = mediaCellWidth;
  // Video hücreleri dikey (≈5:4) — kapak `cover` ile doluyor.
  const videoCellHeight = postCellHeight;
  const videoCellHeightLarge = Math.round(mediaCellWidth * 1.25);
  const newsCellHeight = Math.round(postCellWidth / 0.72);
  const reelCellHeight = Math.round(postCellWidth / (9 / 14));
  // Haber hesabında profil, doğrudan tüm yayınlanmış haberleri gösterir.
  const isNewsPublisher = username.trim().toLocaleLowerCase('tr-TR') === 'trabzonehaber';
  const [tab, setTab] = useState<TabKey>(isNewsPublisher ? 'news' : 'posts');
  const [lastFocusNonce, setLastFocusNonce] = useState(0);
  if (focusTab && focusTab.nonce !== lastFocusNonce) {
    setLastFocusNonce(focusTab.nonce);
    setTab(focusTab.key);
  }

  // "Haberler" sekmesinin görünüp görünmeyeceği haber sayısına bağlı
  // olduğu için haber sorgusu her zaman açık kalır; diğer sekmeler
  // yalnızca aktifken istek atar — profil açılışındaki istek
  // patlaması (3×feed_profile_posts + kayıtlar) büyük ölçüde azalır.
  const news = useProfilePosts(username, 'news', 40);
  // Başka bir profile geçildiğinde haber sekmesi boş kalmasın.
  const activeTab: TabKey =
    tab === 'news' && !isNewsPublisher && !news.isLoading && (news.data?.length ?? 0) === 0
      ? 'posts'
      : tab;
  const posts = useProfilePosts(username, 'posts', 40, activeTab === 'posts');
  const media = useProfilePosts(username, 'media', 40, activeTab === 'media');
  const archive = useProfilePosts(username, 'archive', 40, isOwner && activeTab === 'archive');
  const deletePost = useDeletePost();
  const setPostArchived = useSetPostArchived();
  // Basılı tut menüsü: yalnızca kendi gönderilerinde (Sil / Arşiv).
  const [postMenu, setPostMenu] = useState<FeedPost | null>(null);
  // Medya sekmesinde hücre dokunuşu gönderi detayı yerine tam ekran
  // görüntüleyiciyi açar; yatay kaydırmayla sekmedeki tüm medya gezilir,
  // videolar aynı görüntüleyicide oynatılır.
  const [mediaViewer, setMediaViewer] = useState<{
    items: ViewerMedia[];
    index: number;
  } | null>(null);

  /**
   * Dokunulan gönderinin görsel medyasını `list` içindeki tüm medyayla birlikte
   * görüntüleyicide açar; yatay kaydırma komşu gönderilerin medyasına geçer.
   * `onOpenViewer` verildiyse (Modal içi akış) katman ebeveynde açılır.
   */
  const openPostViewer = (post: FeedPost, list: FeedPost[]) => {
    haptics.tap();
    const items: ViewerMedia[] = [];
    let index = -1;
    for (const entry of list) {
      const postStart = items.length;
      for (const item of entry.media) {
        if (item.media_type === 'audio') continue;
        const uri = publicMediaUrl('posts', item.storage_path);
        if (!uri) continue;
        items.push({
          id: item.id,
          uri,
          media_type: item.media_type,
          thumbnailUri: publicMediaUrl('posts', item.thumbnail_path),
          width: item.width,
          height: item.height,
        });
      }
      if (entry.id === post.id && index < 0 && items.length > postStart) {
        index = postStart;
      }
    }
    if (index >= 0 && items[index]) {
      if (onOpenViewer) {
        onOpenViewer(items, index);
      } else {
        setMediaViewer({ items, index });
      }
      return;
    }
    // Görsel medyasız gönderi: normal profilde detaya gidilir; önizleme
    // katmanında rota push Modal arkasında kalacağı için sessizce geçilir.
    if (!onOpenViewer) {
      openPost(post);
    }
  };

  const openReelViewer = (reel: Reel) => {
    haptics.tap();
    if (!onOpenViewer) {
      router.push(`/reel/${reel.id}` as never);
      return;
    }
    const items: ViewerMedia[] = [];
    let index = -1;
    for (const entry of reels.data ?? []) {
      const uri = reelUrl(entry.video_path, entry.storage_bucket ?? 'reels');
      if (!uri) continue;
      if (entry.id === reel.id) {
        index = items.length;
      }
      items.push({
        id: entry.id,
        uri,
        media_type: 'video',
        thumbnailUri: reelUrl(entry.cover_path, entry.storage_bucket ?? 'reels'),
      });
    }
    if (index >= 0) {
      onOpenViewer(items, index);
    }
  };
  const saved = useSavedPosts(isOwner && activeTab === 'saved');
  const listings = useSellerListings(userId || null, activeTab === 'listings');
  const reels = useUserReels(username, activeTab === 'reels');
  const capsEnabled = useFeature('module.caps');
  const capsFeed = useCapsFeed(
    'new',
    null,
    '',
    userId || undefined,
    capsEnabled && activeTab === 'caps' && Boolean(userId),
  );
  const capsItems = useMemo(
    () => capsFeed.data?.pages.flatMap((page) => page.items) ?? [],
    [capsFeed.data],
  );
  const friends = useFriends(userId, activeTab === 'friends' && !isNewsPublisher);
  const checkins = useUserCheckinHistory(username, activeTab === 'checkins');
  const checkinItems = useMemo(() => {
    // Offset sayfalama: istekler arasında yeni check-in eklenirse aynı
    // kayıt iki sayfada dönebilir — post.id ile tekilleştirilir.
    const seen = new Set<string>();
    const out: ActivityEntry[] = [];
    for (const page of checkins.data?.pages ?? []) {
      for (const entry of page.items) {
        if (seen.has(entry.post.id)) {
          continue;
        }
        seen.add(entry.post.id);
        out.push(entry);
      }
    }
    return out;
  }, [checkins.data]);
  // Sayfa sonuna her yaklaşıldığında bir sonraki 6'lı check-in grubu
  // istenir. Sinyal yalnızca bir kez tüketilir — aksi halde sayfa
  // tamamlanınca effect yeniden koşup tüm sayfaları zincirleme çeker.
  const lastBottomSignal = useRef(0);
  const { hasNextPage: moreCheckins, isFetchingNextPage: fetchingCheckins, fetchNextPage } =
    checkins;
  useEffect(() => {
    if (bottomSignal <= lastBottomSignal.current) {
      return;
    }
    lastBottomSignal.current = bottomSignal;
    if (activeTab === 'checkins' && moreCheckins && !fetchingCheckins) {
      void fetchNextPage();
    }
  }, [bottomSignal, activeTab, moreCheckins, fetchingCheckins, fetchNextPage]);
  // Check-in pencereleri: raydaki dikey pencere dilinin kısaltılmış
  // oranı (0.8), iki sütunlu ızgara — satır başına iki küçük pencere.
  // checkinGrid'in 16'ar px yatay padding'i ve 10 px gap'i düşülür;
  // aksi halde ikinci hücre taşar ve alt satıra düşer (tek sütun görünür).
  const checkinCellWidth = Math.max(96, Math.floor((grid.width - 32 - 10) / 2));
  const checkinCellHeight = Math.round(checkinCellWidth / 0.8);
  const removeFriend = useRemoveFriend();
  const favorite = useToggleFavorite();
  const trips = useMyTrips(null, isOwner && activeTab === 'trips');
  const profileAds = useAdPlacement('profile_posts', posts.data?.length ?? 0, {
    columns: 3,
    enabled: activeTab === 'posts',
  });

  const tabs: {
    key: TabKey;
    label: string;
    icon: React.ComponentProps<typeof Ionicons>['name'];
  }[] = [
    { key: 'posts', label: 'Gönderiler', icon: 'grid-outline' },
    ...(isNewsPublisher || (news.data?.length ?? 0) > 0
      ? ([{ key: 'news', label: 'Haberler', icon: 'newspaper-outline' }] as const)
      : []),
    { key: 'media', label: 'Medya', icon: 'images-outline' },
    ...(isNewsPublisher
      ? []
      : ([{ key: 'checkins', label: 'Check-in', icon: 'location-outline' }] as const)),
    { key: 'reels', label: 'Reels', icon: 'play-circle-outline' },
    ...(isNewsPublisher
      ? []
      : ([{ key: 'friends', label: 'Bağlantılar', icon: 'people-outline' }] as const)),
    ...(isOwner
      ? ([
          { key: 'saved', label: 'Kaydedilenler', icon: 'bookmark-outline' },
          { key: 'trips', label: 'Yolculuklar', icon: 'car-outline' },
          { key: 'archive', label: 'Arşiv', icon: 'archive-outline' },
        ] as const)
      : []),
    { key: 'listings', label: 'İlanlar', icon: 'pricetags-outline' },
    ...(capsEnabled ? ([{ key: 'caps', label: 'Caps', icon: 'happy-outline' }] as const) : []),
  ];

  const renderPostGrid = (
    data: FeedPost[] | undefined,
    loading: boolean,
    error: boolean,
    emptyTitle: string,
    emptyBody: string,
    onRetry: () => void,
    opts: {
      withAds?: boolean;
      large?: boolean;
      onPressPost?: (post: FeedPost) => void;
      onLongPressPost?: (post: FeedPost) => void;
    } = {},
  ) => {
    const { withAds = false, large = false, onPressPost, onLongPressPost } = opts;
    if (loading) {
      return (
        <View style={styles.loading}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      );
    }
    if (error) {
      return (
        <View style={styles.state}>
          <Ionicons name="cloud-offline-outline" size={24} color={theme.colors.textSecondary} />
          <AppText variant="body" color="textSecondary" align="center">
            İçerik yüklenemedi.
          </AppText>
          <Pressable accessibilityRole="button" accessibilityLabel="Tekrar dene" onPress={onRetry}>
            <AppText variant="label" color="primaryDeep">
              Tekrar dene
            </AppText>
          </Pressable>
        </View>
      );
    }
    if (!data || data.length === 0) {
      return (
        <View style={styles.state}>
          <View style={[styles.stateIcon, { backgroundColor: theme.colors.primarySoft }]}>
            <Ionicons name="images-outline" size={22} color={theme.colors.primaryDeep} />
          </View>
          <AppText variant="bodyStrong" align="center">
            {emptyTitle}
          </AppText>
          <AppText variant="body" color="textSecondary" align="center">
            {emptyBody}
          </AppText>
        </View>
      );
    }

    return (
      <View style={styles.grid} onLayout={grid.onLayout}>
        {interleaveRows(data, withAds ? profileAds.positions : [], (post) => post.id).map((row) => {
          if (row.type === 'ad') {
            return (
              <AdPlacementSlot
                key={row.key}
                slot={profileAds.slotAt(row.after)}
                placement="profile_posts"
                onHide={profileAds.hide}
                style={styles.gridAd}
              />
            );
          }
          const post = row.item;
          const first = post.media[0];
          const isVideo = first?.media_type === 'video';
          const isAudio = first?.media_type === 'audio';
          const isTextOnly = !first;
          const poster =
            first && !isAudio
              ? publicMediaUrl('posts', isVideo ? first.thumbnail_path : first.storage_path)
              : null;

          return (
            <Pressable
              key={post.id}
              accessibilityRole="button"
              accessibilityLabel={`Gönderiyi aç: ${post.body ?? 'medya gönderisi'}`}
              onPressIn={() => prefetchPostDetail(queryClient, post.id)}
              onPress={() => (onPressPost ?? openPost)(post)}
              onLongPress={onLongPressPost ? () => onLongPressPost(post) : undefined}
              delayLongPress={350}
              style={({ pressed }) => [
                styles.cell,
                {
                  width: large ? mediaCellWidth : postCellWidth,
                  // Metin gönderileri de video kadar dikey (≈5:4) — cam
                  // pencerede daha çok satır görünür.
                  height:
                    isVideo || isAudio || isTextOnly
                      ? large
                        ? videoCellHeightLarge
                        : videoCellHeight
                      : large
                        ? mediaCellHeight
                        : postCellHeight,
                  // Metin gönderileri şeffaf "cam pencere" görünümü alır.
                  backgroundColor: isTextOnly ? theme.colors.glass : theme.colors.surfaceMuted,
                  borderColor: isTextOnly ? theme.colors.glassBorder : theme.colors.border,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              {isVideo ? (
                <VideoGridPreview
                  videoUri={publicMediaUrl('posts', first.storage_path)}
                  style={StyleSheet.absoluteFill}
                >
                  <VideoThumbnail posterUri={poster} hidePlay style={StyleSheet.absoluteFill} />
                </VideoGridPreview>
              ) : isAudio ? (
                <View style={styles.audioCell}>
                  <View style={[styles.audioIconWrap, { backgroundColor: theme.colors.primarySoft }]}>
                    <Ionicons name="mic" size={22} color={theme.colors.primaryDeep} />
                  </View>
                  <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                    Sesli gönderi
                  </AppText>
                  {first.duration_ms ? (
                    <AppText variant="caption" color="textTertiary">
                      {formatAudioDuration(first.duration_ms / 1000)}
                    </AppText>
                  ) : null}
                </View>
              ) : poster ? (
                <AppImage
                  source={{ uri: poster }}
                  style={StyleSheet.absoluteFill}
                  recycleKey={post.id}
                />
              ) : (
                <>
                  <LinearGradient
                    colors={[theme.colors.glassHighlight, 'rgba(0,0,0,0)']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 0.7, y: 1 }}
                    style={StyleSheet.absoluteFill}
                  />
                  <View style={styles.textCell}>
                    <AppText
                      variant="label"
                      color="text"
                      numberOfLines={8}
                      align="center"
                      style={styles.textCellBody}
                    >
                      {post.body ?? 'Metin gönderisi'}
                    </AppText>
                  </View>
                </>
              )}

              {post.media.length > 1 ? (
                <View style={styles.multi}>
                  <Ionicons name="copy-outline" size={11} color="#FFFFFF" />
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    );
  };

  const renderNewsGrid = () => {
    if (news.isLoading) {
      return (
        <View style={styles.loading}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      );
    }
    if (news.isError) {
      return (
        <View style={styles.state}>
          <Ionicons name="cloud-offline-outline" size={24} color={theme.colors.textSecondary} />
          <AppText variant="body" color="textSecondary" align="center">
            Haberler yüklenemedi.
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Tekrar dene"
            onPress={() => void news.refetch()}
          >
            <AppText variant="label" color="primaryDeep">
              Tekrar dene
            </AppText>
          </Pressable>
        </View>
      );
    }
    if (!news.data || news.data.length === 0) {
      return (
        <View style={styles.state}>
          <View style={[styles.stateIcon, { backgroundColor: theme.colors.primarySoft }]}>
            <Ionicons name="newspaper-outline" size={22} color={theme.colors.primaryDeep} />
          </View>
          <AppText variant="bodyStrong" align="center">
            Henüz haber yok
          </AppText>
          <AppText variant="body" color="textSecondary" align="center">
            Yayımlanan yerel haberler bu vitrinde listelenir.
          </AppText>
        </View>
      );
    }

    return (
      <View style={styles.newsGrid} onLayout={grid.onLayout}>
        {news.data.map((post) => {
          const meta = post.news ?? null;
          const title = (meta?.title ?? post.body ?? 'Haber').split('\n')[0] ?? 'Haber';
          const palette = newsCategoryPalette(meta?.category_slug);
          const first = post.media[0] ?? null;
          const imageUri = first ? publicMediaUrl('posts', first.storage_path) : null;
          const category = meta?.category_name ?? 'Trabzon Gündem';

          return (
            <Pressable
              key={post.id}
              accessibilityRole="button"
              accessibilityLabel={`Haberi aç: ${title}`}
              onPress={() =>
                onOpenViewer ? openPostViewer(post, news.data ?? []) : openPost(post)
              }
              style={({ pressed }) => [
                styles.newsCell,
                {
                  height: newsCellHeight,
                  borderColor: theme.colors.border,
                  backgroundColor: palette.soft,
                  opacity: pressed ? 0.86 : 1,
                },
              ]}
            >
              {imageUri ? (
                <AppImage
                  source={{ uri: imageUri }}
                  style={StyleSheet.absoluteFill}
                  contentFit={
                    first?.display_fit === 'contain' || post.source?.url ? 'contain' : 'cover'
                  }
                  recycleKey={`profile-news-${post.id}`}
                />
              ) : (
                <LinearGradient
                  colors={palette.gradient}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={StyleSheet.absoluteFill}
                >
                  <View style={styles.newsFallback}>
                    <View style={styles.newsFallbackTop}>
                      <Ionicons name="newspaper-outline" size={13} color="rgba(255,255,255,0.9)" />
                      <AppText variant="overline" color="rgba(255,255,255,0.85)">
                        TRABZONE HABER
                      </AppText>
                    </View>
                    <AppText
                      variant="caption"
                      color={palette.onGradient}
                      numberOfLines={5}
                      style={styles.newsFallbackTitle}
                    >
                      {title}
                    </AppText>
                    <AppText variant="caption" color="rgba(255,255,255,0.8)" numberOfLines={1}>
                      {category}
                    </AppText>
                  </View>
                </LinearGradient>
              )}

              {imageUri ? (
                <LinearGradient
                  colors={['rgba(6,12,26,0)', 'rgba(6,12,26,0.55)', 'rgba(6,12,26,0.92)']}
                  style={styles.newsShade}
                >
                  <AppText variant="caption" color="rgba(255,255,255,0.8)" numberOfLines={1}>
                    {category}
                  </AppText>
                  <AppText
                    variant="caption"
                    color="#FFFFFF"
                    numberOfLines={3}
                    style={styles.newsCellTitle}
                  >
                    {title}
                  </AppText>
                </LinearGradient>
              ) : null}

              {!imageUri ? (
                <View style={styles.newsCorner}>
                  <Ionicons name="arrow-forward" size={11} color="#FFFFFF" />
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    );
  };

  const renderReels = () => {
    if (reels.isLoading) {
      return (
        <View style={styles.loading}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      );
    }
    if (reels.isError) {
      return (
        <View style={styles.state}>
          <Ionicons name="cloud-offline-outline" size={24} color={theme.colors.textSecondary} />
          <AppText variant="body" color="textSecondary" align="center">
            Reels yüklenemedi.
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Tekrar dene"
            onPress={() => void reels.refetch()}
          >
            <AppText variant="label" color="primaryDeep">
              Tekrar dene
            </AppText>
          </Pressable>
        </View>
      );
    }
    if (!reels.data || reels.data.length === 0) {
      return (
        <View style={styles.state}>
          <View style={[styles.stateIcon, { backgroundColor: theme.colors.primarySoft }]}>
            <Ionicons name="play-circle-outline" size={22} color={theme.colors.primaryDeep} />
          </View>
          <AppText variant="bodyStrong" align="center">
            Henüz Reels yok
          </AppText>
          <AppText variant="body" color="textSecondary" align="center">
            {isOwner
              ? 'İlk dikey videonu paylaşarak bu sekmeyi doldur.'
              : 'Bu hesap henüz Reels videosu paylaşmadı.'}
          </AppText>
        </View>
      );
    }

    return (
      <View style={styles.reelsGrid} onLayout={grid.onLayout}>
        {reels.data.map((reel) => {
          const cover = reelUrl(reel.cover_path, reel.storage_bucket ?? 'reels');
          const previewUri = reelUrl(reel.video_path, reel.storage_bucket ?? 'reels');
          return (
            <Pressable
              key={reel.id}
              accessibilityRole="button"
              accessibilityLabel={reel.caption ? `Reels: ${reel.caption}` : 'Reels videosunu aç'}
              onPress={() => openReelViewer(reel)}
              style={({ pressed }) => [
                styles.reelCell,
                { height: reelCellHeight, opacity: pressed ? 0.82 : 1 },
              ]}
            >
              <VideoGridPreview videoUri={previewUri} style={StyleSheet.absoluteFill}>
                {cover ? (
                  <AppImage
                    source={{ uri: cover }}
                    style={StyleSheet.absoluteFill}
                    recycleKey={reel.id}
                  />
                ) : (
                  <View style={styles.reelFallback}>
                    <Ionicons name="videocam-outline" size={22} color="#7F8CA6" />
                  </View>
                )}
              </VideoGridPreview>
              <View style={styles.reelShade} />
              <View style={styles.reelPlay}>
                <Ionicons name="play" size={12} color="#FFFFFF" />
              </View>
              <View style={styles.reelMeta}>
                <Ionicons name="play" size={9} color="rgba(255,255,255,0.85)" />
                <AppText
                  variant="caption"
                  color="rgba(255,255,255,0.9)"
                  style={styles.reelMetaText}
                >
                  {formatCount(reel.view_count)}
                </AppText>
              </View>
            </Pressable>
          );
        })}
      </View>
    );
  };

  const renderCaps = () => {
    if (capsFeed.isLoading) {
      return (
        <View style={styles.loading}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      );
    }
    if (capsFeed.isError) {
      return (
        <View style={styles.state}>
          <Ionicons name="cloud-offline-outline" size={24} color={theme.colors.textSecondary} />
          <AppText variant="body" color="textSecondary" align="center">
            Caps’ler yüklenemedi.
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Tekrar dene"
            onPress={() => void capsFeed.refetch()}
          >
            <AppText variant="label" color="primaryDeep">
              Tekrar dene
            </AppText>
          </Pressable>
        </View>
      );
    }
    if (capsItems.length === 0) {
      return (
        <View style={styles.state}>
          <View style={[styles.stateIcon, { backgroundColor: theme.colors.primarySoft }]}>
            <Ionicons name="happy-outline" size={22} color={theme.colors.primaryDeep} />
          </View>
          <AppText variant="bodyStrong" align="center">
            Henüz caps yok
          </AppText>
          <AppText variant="body" color="textSecondary" align="center">
            {isOwner
              ? 'Hazır şablonlarla ilk caps’ini oluştur.'
              : 'Bu hesap henüz caps paylaşmadı.'}
          </AppText>
          {isOwner ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Caps oluştur"
              onPress={() => router.push('/caps/create' as never)}
            >
              <AppText variant="label" color="primaryDeep">
                Caps oluştur
              </AppText>
            </Pressable>
          ) : null}
        </View>
      );
    }

    return (
      <View style={styles.reelsGrid} onLayout={grid.onLayout}>
        {capsItems.map((caps) => {
          const uri = publicMediaUrl('caps', caps.thumb_path || caps.image_path);
          return (
            <Pressable
              key={caps.id}
              accessibilityRole="button"
              accessibilityLabel="Caps detayı"
              onPress={() => {
                haptics.tap();
                router.push(`/caps/${caps.id}` as never);
              }}
              style={({ pressed }) => [
                styles.reelCell,
                { height: reelCellHeight, opacity: pressed ? 0.82 : 1 },
              ]}
            >
              {uri ? (
                <AppImage
                  source={{ uri }}
                  style={StyleSheet.absoluteFill}
                  recycleKey={caps.id}
                />
              ) : (
                <View style={styles.reelFallback}>
                  <Ionicons name="happy-outline" size={22} color="#7F8CA6" />
                </View>
              )}
              <View style={styles.reelShade} />
              <View style={styles.reelMeta}>
                <Ionicons name="heart" size={9} color="rgba(255,255,255,0.85)" />
                <AppText
                  variant="caption"
                  color="rgba(255,255,255,0.9)"
                  style={styles.reelMetaText}
                >
                  {formatCount(caps.like_count)}
                </AppText>
              </View>
            </Pressable>
          );
        })}
      </View>
    );
  };

  return (
    <View style={styles.wrapper}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.tabs}
        style={styles.tabsScroll}
      >
        {tabs.map((item) => {
          const active = activeTab === item.key;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="tab"
              accessibilityLabel={item.label}
              accessibilityState={{ selected: active }}
              onPress={() => {
                haptics.selection();
                setTab(item.key);
              }}
              style={[
                styles.tab,
                {
                  backgroundColor: active ? theme.colors.primarySoft : theme.colors.surface,
                  borderColor: active ? theme.colors.primary : theme.colors.border,
                },
              ]}
            >
              <Ionicons
                name={item.icon}
                size={13}
                color={active ? theme.colors.primaryDeep : theme.colors.textTertiary}
              />
              <AppText
                variant="caption"
                color={active ? 'primaryDeep' : 'textSecondary'}
                numberOfLines={1}
              >
                {item.label}
              </AppText>
            </Pressable>
          );
        })}
      </ScrollView>

      {activeTab === 'posts'
        ? renderPostGrid(
            posts.data,
            posts.isLoading,
            posts.isError,
            'Henüz gönderi yok',
            isOwner ? 'İlk gönderini paylaşarak başla.' : 'Bu hesap henüz paylaşım yapmadı.',
            () => void posts.refetch(),
            {
              ...(onOpenViewer
                ? { onPressPost: (post: FeedPost) => openPostViewer(post, posts.data ?? []) }
                : {}),
              ...(isOwner ? { onLongPressPost: (post: FeedPost) => setPostMenu(post) } : {}),
            },
          )
        : null}

      {activeTab === 'news' ? renderNewsGrid() : null}

      {activeTab === 'media'
        ? renderPostGrid(
            media.data,
            media.isLoading,
            media.isError,
            'Henüz medya yok',
            'Fotoğraf ve videolar burada toplanır.',
            () => void media.refetch(),
            {
              large: true,
              onPressPost: (post) => openPostViewer(post, media.data ?? []),
              ...(isOwner ? { onLongPressPost: (post: FeedPost) => setPostMenu(post) } : {}),
            },
          )
        : null}

      {activeTab === 'archive'
        ? renderPostGrid(
            archive.data,
            archive.isLoading,
            archive.isError,
            'Arşivde gönderi yok',
            'Arşivlediğin gönderiler burada listelenir; basılı tutarak geri alabilirsin.',
            () => void archive.refetch(),
            {
              ...(onOpenViewer
                ? { onPressPost: (post: FeedPost) => openPostViewer(post, archive.data ?? []) }
                : {}),
              onLongPressPost: (post: FeedPost) => setPostMenu(post),
            },
          )
        : null}

      {activeTab === 'checkins' ? (
        checkins.isLoading ? (
          <View style={styles.loading}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        ) : checkins.isError ? (
          <View style={styles.state}>
            <Ionicons name="cloud-offline-outline" size={24} color={theme.colors.textSecondary} />
            <AppText variant="body" color="textSecondary" align="center">
              Check-in&apos;ler yüklenemedi.
            </AppText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tekrar dene"
              onPress={() => void checkins.refetch()}
            >
              <AppText variant="label" color="primary">
                Tekrar dene
              </AppText>
            </Pressable>
          </View>
        ) : checkinItems.length === 0 ? (
          <View style={styles.state}>
            <Ionicons name="location-outline" size={26} color={theme.colors.textTertiary} />
            <AppText variant="bodyStrong">
              {isOwner ? 'Henüz check-in yapmadın' : 'Henüz check-in yok'}
            </AppText>
            <AppText variant="caption" color="textSecondary" align="center">
              {isOwner
                ? 'Bir mekânda "Ben Buradayım" paylaştığında burada listelenir.'
                : 'Bu hesabın görünür check-in kaydı yok.'}
            </AppText>
          </View>
        ) : (
          <View>
            <View style={styles.checkinGrid} onLayout={grid.onLayout}>
              {checkinItems.map((entry) => (
                <View
                  key={entry.post.id}
                  style={{ width: checkinCellWidth, height: checkinCellHeight }}
                >
                  <CheckinTile
                    entry={entry}
                    fill
                    onPress={() => {
                      haptics.tap();
                      prefetchPostDetail(queryClient, entry.post.id);
                      router.push(`/post/${entry.post.id}` as never);
                    }}
                  />
                </View>
              ))}
            </View>
            {checkins.isFetchingNextPage ? (
              <View style={styles.moreLoading}>
                <ActivityIndicator size="small" color={theme.colors.textTertiary} />
              </View>
            ) : null}
          </View>
        )
      ) : null}

      {activeTab === 'reels' ? renderReels() : null}

      {activeTab === 'caps' ? renderCaps() : null}

      {activeTab === 'saved'
        ? renderPostGrid(
            saved.data,
            saved.isLoading,
            saved.isError,
            'Kaydedilen gönderi yok',
            'Beğendiğin gönderileri kaydederek burada topla.',
            () => void saved.refetch(),
            onOpenViewer
              ? { onPressPost: (post: FeedPost) => openPostViewer(post, saved.data ?? []) }
              : {},
          )
        : null}

      {activeTab === 'friends' ? (
        friends.isLoading ? (
          <View style={styles.loading}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        ) : friends.isError ? (
          <View style={styles.state}>
            <Ionicons name="cloud-offline-outline" size={24} color={theme.colors.textSecondary} />
            <AppText variant="body" color="textSecondary" align="center">
              Bağlantı listesi yüklenemedi.
            </AppText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tekrar dene"
              onPress={() => void friends.refetch()}
            >
              <AppText variant="label" color="primary">
                Tekrar dene
              </AppText>
            </Pressable>
          </View>
        ) : (friends.data?.items.length ?? 0) === 0 ? (
          <View style={styles.state}>
            <Ionicons name="people-outline" size={26} color={theme.colors.textTertiary} />
            <AppText variant="bodyStrong">
              {isOwner ? 'Henüz bağlantın yok' : 'Henüz bağlantı yok'}
            </AppText>
            <AppText variant="caption" color="textSecondary" align="center">
              {isOwner
                ? 'Profillerden bağlantı isteği gönder; kabul edenler burada listelenir.'
                : 'Bu hesabın henüz kabul edilmiş arkadaşlığı yok.'}
            </AppText>
          </View>
        ) : (
          <View style={styles.friendList}>
            {(friends.data?.items ?? []).map((friend, index, all) => {
              const displayName =
                [friend.first_name, friend.last_name].filter(Boolean).join(' ').trim() ||
                (friend.username ? `@${friend.username}` : 'Kullanıcı');
              return (
                <Pressable
                  key={friend.user_id}
                  accessibilityRole="button"
                  accessibilityLabel={`${displayName} profilini aç`}
                  onPress={() => {
                    haptics.tap();
                    if (friend.username) {
                      router.push(`/profile/${friend.username}` as never);
                    }
                  }}
                  style={({ pressed }) => [
                    styles.friendRow,
                    {
                      backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent',
                      borderBottomWidth:
                        index === all.length - 1 ? 0 : StyleSheet.hairlineWidth,
                      borderBottomColor: theme.colors.divider,
                    },
                  ]}
                >
                  <Avatar
                    uri={mediaPublicUrl('avatar', friend.avatar_path)}
                    name={displayName}
                    size={44}
                    recycleKey={friend.user_id}
                  />
                  <View style={styles.friendText}>
                    <View style={styles.friendNameRow}>
                      <AppText variant="bodyStrong" numberOfLines={1} style={styles.flex}>
                        {displayName}
                      </AppText>
                      {friend.is_verified ? (
                        <VerifiedBadge name="checkmark-circle" size={14} color={theme.colors.primary} />
                      ) : null}
                    </View>
                    <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                      {friend.username ? `@${friend.username}` : ''}
                      {friend.city ? `${friend.username ? ' · ' : ''}${friend.city}` : ''}
                    </AppText>
                  </View>
                  {isOwner && friend.relation_to_me === 'friend' ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${displayName} bağlantıdan çıkar`}
                      disabled={removeFriend.isPending}
                      onPress={() =>
                        Alert.alert(
                          'Bağlantıyı kaldır',
                          `${displayName} ile olan bağlantı kaldırılsın mı?`,
                          [
                            { text: 'Vazgeç', style: 'cancel' },
                            {
                              text: 'Kaldır',
                              style: 'destructive',
                              onPress: () => {
                                haptics.tap();
                                removeFriend.mutate(friend.user_id, {
                                  onError: () => haptics.error(),
                                });
                              },
                            },
                          ],
                        )
                      }
                      style={({ pressed }) => [
                        styles.friendRemove,
                        {
                          backgroundColor: theme.colors.dangerSoft,
                          opacity: pressed || removeFriend.isPending ? 0.7 : 1,
                        },
                      ]}
                    >
                      <AppText variant="caption" color="danger">
                        Kaldır
                      </AppText>
                    </Pressable>
                  ) : friend.relation_to_me === 'friend' && !isOwner ? (
                    <View style={[styles.friendTag, { backgroundColor: theme.colors.surfaceMuted }]}>
                      <AppText variant="caption" color="success">
                        Bağlantı
                      </AppText>
                    </View>
                  ) : friend.relation_to_me === 'out' ? (
                    <AppText variant="caption" color="textTertiary">
                      İstek gönderildi
                    </AppText>
                  ) : friend.relation_to_me === 'in' ? (
                    <AppText variant="caption" color="primary">
                      İstek var
                    </AppText>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        )
      ) : null}

      {activeTab === 'listings' ? (
        listings.isLoading ? (
          <View style={styles.loading}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        ) : listings.isError ? (
          <View style={styles.state}>
            <Ionicons name="cloud-offline-outline" size={24} color={theme.colors.textSecondary} />
            <AppText variant="body" color="textSecondary" align="center">
              İlanlar yüklenemedi.
            </AppText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tekrar dene"
              onPress={() => void listings.refetch()}
            >
              <AppText variant="label" color="primaryDeep">
                Tekrar dene
              </AppText>
            </Pressable>
          </View>
        ) : (listings.data ?? []).length === 0 ? (
          <View style={styles.state}>
            <View style={[styles.stateIcon, { backgroundColor: theme.colors.primarySoft }]}>
              <Ionicons name="pricetags-outline" size={22} color={theme.colors.primaryDeep} />
            </View>
            <AppText variant="bodyStrong" align="center">
              Henüz ilan yok
            </AppText>
            <AppText variant="body" color="textSecondary" align="center">
              Marketplace ilanları burada listelenir.
            </AppText>
          </View>
        ) : (
          <View style={styles.listingsGrid}>
            {(listings.data ?? []).map((listing) => (
              <View key={listing.id} style={styles.listingCell}>
                <ListingCard
                  listing={listing}
                  onPress={() => router.push(`/marketplace/${listing.id}` as never)}
                  onToggleFavorite={() => favorite.mutate(listing.id)}
                  favoritePending={favorite.isPending && favorite.variables === listing.id}
                />
              </View>
            ))}
          </View>
        )
      ) : null}

      {activeTab === 'trips' ? (
        trips.isLoading ? (
          <View style={styles.loading}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        ) : trips.isError ? (
          <View style={styles.state}>
            <Ionicons name="cloud-offline-outline" size={24} color={theme.colors.textSecondary} />
            <AppText variant="body" color="textSecondary" align="center">
              Yolculuklar yüklenemedi.
            </AppText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tekrar dene"
              onPress={() => void trips.refetch()}
            >
              <AppText variant="label" color="primaryDeep">
                Tekrar dene
              </AppText>
            </Pressable>
          </View>
        ) : (trips.data ?? []).length === 0 ? (
          <View style={styles.state}>
            <View style={[styles.stateIcon, { backgroundColor: theme.colors.primarySoft }]}>
              <Ionicons name="car-outline" size={22} color={theme.colors.primaryDeep} />
            </View>
            <AppText variant="bodyStrong" align="center">
              Henüz yolculuk yok
            </AppText>
            <AppText variant="body" color="textSecondary" align="center">
              İlk yolculuğunu planlayarak bu sekmeyi doldur.
            </AppText>
          </View>
        ) : (
          <View style={styles.tripList}>
            {trips.data?.slice(0, 6).map((trip: RideReservation) => (
              <Pressable
                key={trip.id}
                accessibilityRole="button"
                accessibilityLabel={`${trip.origin_label} - ${trip.dest_label} yolculuğunu aç`}
                onPress={() => router.push(`/ride/trips/${trip.id}` as never)}
                style={({ pressed }) => [
                  styles.tripRow,
                  { borderColor: theme.colors.border, opacity: pressed ? 0.8 : 1 },
                ]}
              >
                <Ionicons name="car-outline" size={16} color={theme.colors.primaryDeep} />
                <View style={styles.flex}>
                  <AppText variant="caption" numberOfLines={1}>
                    {trip.origin_label} → {trip.dest_label}
                  </AppText>
                  <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                    {formatDateTime(trip.depart_at)} ·{' '}
                    {formatMoney(trip.total_cents, trip.currency)}
                  </AppText>
                </View>
                <AppText variant="caption" color="primaryDeep">
                  {trip.status === 'completed' ? 'Tamamlandı' : 'Aç'}
                </AppText>
              </Pressable>
            ))}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tüm yolculukları aç"
              onPress={() => router.push('/ride/trips' as never)}
              style={[styles.tripAll, { backgroundColor: theme.colors.primarySoft }]}
            >
              <AppText variant="caption" color="primaryDeep">
                Tüm yolculuklar ve arşiv →
              </AppText>
            </Pressable>
          </View>
        )
      ) : null}

      {mediaViewer ? (
        <MediaViewer
          visible
          media={mediaViewer.items}
          startIndex={mediaViewer.index}
          onClose={() => setMediaViewer(null)}
        />
      ) : null}

      <ActionSheet
        visible={postMenu !== null}
        title={postMenu ? (postMenu.body?.split('\n')[0] ?? 'Gönderi') : undefined}
        message={activeTab === 'archive' ? 'Bu gönderi arşivde.' : undefined}
        items={[
          ...(activeTab === 'archive'
            ? [
                {
                  key: 'unarchive',
                  label: 'Arşivden çıkar',
                  icon: 'archive-outline' as const,
                },
              ]
            : [
                {
                  key: 'archive',
                  label: 'Arşivle',
                  icon: 'archive-outline' as const,
                  description: 'Profilinden ve akıştan kaldırılır',
                },
              ]),
          {
            key: 'delete',
            label: 'Sil',
            icon: 'trash-outline' as const,
            destructive: true,
          },
        ]}
        onClose={() => setPostMenu(null)}
        onSelect={(key) => {
          const post = postMenu;
          setPostMenu(null);
          if (!post) {
            return;
          }
          if (key === 'archive' || key === 'unarchive') {
            haptics.tap();
            setPostArchived.mutate(
              { postId: post.id, archived: key === 'archive' },
              { onError: () => haptics.error() },
            );
          } else if (key === 'delete') {
            Alert.alert('Gönderiyi sil', 'Bu gönderi kalıcı olarak silinsin mi?', [
              { text: 'Vazgeç', style: 'cancel' },
              {
                text: 'Sil',
                style: 'destructive',
                onPress: () => {
                  haptics.tap();
                  deletePost.mutate(post.id, { onError: () => haptics.error() });
                },
              },
            ]);
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { marginTop: 20 },
  friendList: { marginTop: 12 },
  checkinGrid: {
    marginTop: 12,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    paddingHorizontal: 16,
  },
  moreLoading: { alignItems: 'center', paddingVertical: 14 },
  friendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingVertical: 10,
  },
  friendText: { flex: 1, gap: 1 },
  friendNameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  friendRemove: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    minHeight: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  friendTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  tabsScroll: { marginHorizontal: -2 },
  tabs: { flexDirection: 'row', gap: 8, paddingRight: 6, paddingBottom: 2 },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 34,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 },
  gridAd: { width: '100%', paddingVertical: 4 },
  newsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 },
  newsCell: {
    width: '32%',
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  newsFallback: { flex: 1, padding: 8, justifyContent: 'space-between' },
  newsFallbackTop: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  newsFallbackTitle: { fontFamily: 'Manrope_700Bold', lineHeight: 15 },
  newsShade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 8,
    paddingTop: 18,
    paddingBottom: 8,
    gap: 2,
  },
  newsCellTitle: { fontFamily: 'Manrope_700Bold', lineHeight: 15 },
  newsCorner: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  cell: {
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  audioCell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 8,
  },
  audioIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textCell: {
    flex: 1,
    paddingHorizontal: 10,
    paddingVertical: 9,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  textCellBody: { lineHeight: 18, fontSize: 13 },
  multi: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoBadge: {
    position: 'absolute',
    bottom: 6,
    left: 6,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  listingsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 },
  listingCell: { width: '48%' },
  reelsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 },
  reelCell: {
    width: '32%',
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#0B1020',
  },
  reelFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#121B2E',
  },
  reelShade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 42,
    backgroundColor: 'rgba(4,8,16,0.52)',
  },
  reelPlay: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    marginTop: -14,
    marginLeft: -14,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(8,12,22,0.42)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.35)',
  },
  reelMeta: {
    position: 'absolute',
    left: 7,
    bottom: 7,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  reelMetaText: { fontSize: 10, lineHeight: 13, fontWeight: '700' },
  loading: { paddingVertical: 32, alignItems: 'center' },
  state: { alignItems: 'center', gap: 8, paddingVertical: 28, paddingHorizontal: 20 },
  stateIcon: {
    width: 50,
    height: 50,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flex: { flex: 1 },
  tripList: { gap: 7, marginTop: 12 },
  tripRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 11,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tripAll: { alignItems: 'center', paddingVertical: 10, borderRadius: 12 },
});
