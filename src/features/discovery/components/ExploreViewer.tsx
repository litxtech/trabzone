import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { Image as ExpoImage } from 'expo-image';
import { useEvent } from 'expo';
import { useIsFocused } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useVideoPlayer, VideoView } from 'expo-video';
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  AppState,
  BackHandler,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  makeMutable,
  runOnJS,
  useAnimatedStyle,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppImage, AppText, Avatar, IconButton } from '@/components/ui';
import { prefetchComments } from '@/features/comments/prefetch';
import type { FeedPost, PostMedia } from '@/features/feed/services/feed-service';
import {
  useTogglePostLike,
  useTogglePostSave,
} from '@/features/feed/hooks/use-feed';
import { formatVideoDuration } from '@/features/media/video-service';
import {
  getFeedVideoMuted,
  setFeedVideoMuted,
  useFeedVideoMuted,
} from '@/features/feed/video/feed-video-store';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useFollowingIds, useToggleFollow } from '@/features/profile/hooks/use-follow';
import { SupporterBadge } from '@/features/subscription/SupporterBadge';
import { prefetchProfileView } from '@/features/profile/hooks/use-profile-view';
import { openInAppShare } from '@/features/share/in-app/share-store';
import { tabBarHidden } from '@/features/navigation/tab-bar-anim';
import { useBlockTabSwipe } from '@/features/navigation/tab-swipe';
import { useContentViewRegistration } from '@/features/views/use-content-views';
import { perf } from '@/perf';
import { useTheme } from '@/theme/ThemeProvider';
import { formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

import { exploreMediaUrls, isVisualMedia } from '../utils/explore-media';

/**
 * Sağa kaydırarak kapatma: jest yalnızca sol kenar bölgesinden başlayan
 * sürüklemede etkinleşir — galeri içi geri kaydırma ve dikey akış aynı
 * yönde olduğu için manuel aktivasyonla ayrıştırılır.
 */
const EDGE_ZONE = 72;
const DISMISS_DISTANCE_RATIO = 0.24;
const DISMISS_VELOCITY = 650;
const DRAG_SPRING = { damping: 22, stiffness: 220 };

/**
 * Sürükleme durumu modül seviyesinde yaşar (`tab-bar-anim` kalıbı): jest
 * worklet'leri UI thread'de doğrudan yazar, `dragStyle` okur — React
 * render'a düşmez. Görüntüleyici tekil olduğu için paylaşım sakıncasız;
 * yeni açılış `useEffect` içinde sıfırlanır.
 */
const dragX = makeMutable(0);
const dragScale = makeMutable(1);
const dragOpacity = makeMutable(1);
const dismissClosing = makeMutable(false);
const dismissPanActive = makeMutable(false);
const touchStartX = makeMutable(99999);
const touchStartY = makeMutable(0);

/** Sürükleme state'ini ilk değerlerine döndürür (worklet/JS ortak). */
function resetDismissDrag() {
  'worklet';
  dragX.value = 0;
  dragScale.value = 1;
  dragOpacity.value = 1;
  dismissClosing.value = false;
  dismissPanActive.value = false;
  touchStartX.value = 99999;
  touchStartY.value = 0;
}

function clamp(value: number, min: number, max: number) {
  'worklet';
  return Math.min(Math.max(value, min), max);
}

/** Yorum kartı açıldığında değerlendirilir; görüntüleyici açılışını ağırlaştırmaz. */
const LazyCommentsSheet = lazy(() =>
  import('@/features/feed/components/CommentsSheet').then((module) => ({
    default: module.CommentsSheet,
  })),
);
function preloadCommentsSheet() {
  void import('@/features/feed/components/CommentsSheet').catch(() => {});
}

type VideoState = 'hidden' | 'warm' | 'active';

export type ExploreViewerProps = {
  posts: FeedPost[];
  initialIndex: number;
  onClose: () => void;
  /** Aktif gönderi sona yaklaşınca üst akıştan yeni sayfa ister. */
  onLoadMore?: () => void;
};

function visualMedia(post: FeedPost): PostMedia[] {
  return post.media.filter(isVisualMedia);
}

/* ------------------------------------------------------------------ */
/* Video yüzeyi: `hidden` yalnızca poster, `warm` tamponlu duraklatılmış, */
/* `active` oynayan tek videodur. Ses tercihi akışla ortak depodan gelir. */
/* ------------------------------------------------------------------ */

const ExploreVideoSurface = memo(function ExploreVideoSurface({
  uri,
  posterUri,
  durationMs,
  state,
  muted,
}: {
  uri: string;
  posterUri: string | null;
  durationMs: number | null;
  state: VideoState;
  muted: boolean;
}) {
  // Bir kez kuruldukten sonra oynatıcı monte kalır; `hidden`/`warm` durumunda
  // duraklatılır ama tampon korunur, böylece geri dönüşte ilk kare gecikmez.
  // "Önceki prop ile karşılaştırıp durum türetme" deseni: render sırasında
  // koşullu setState React'in önerdiği adjusted-state akışıdır.
  const [live, setLive] = useState(state !== 'hidden');
  const [prevState, setPrevState] = useState(state);
  if (state !== prevState) {
    setPrevState(state);
    if (state !== 'hidden') {
      setLive(true);
    }
  }
  if (!live) {
    return <ExploreVideoPoster posterUri={posterUri} durationMs={durationMs} />;
  }
  return (
    <ExploreVideoLive
      uri={uri}
      posterUri={posterUri}
      durationMs={durationMs}
      state={state}
      muted={muted}
    />
  );
});

function ExploreVideoPoster({
  posterUri,
  durationMs,
}: {
  posterUri: string | null;
  durationMs: number | null;
}) {
  const { theme } = useTheme();
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.surfaceMuted }]}>
      {posterUri ? (
        <AppImage
          source={{ uri: posterUri }}
          style={StyleSheet.absoluteFill}
          contentFit="contain"
          recycleKey={posterUri}
        />
      ) : (
        <View style={styles.posterCenter}>
          <Ionicons name="videocam" size={26} color={theme.colors.textTertiary} />
        </View>
      )}
      {durationMs && formatVideoDuration(durationMs) ? (
        <View style={styles.durationBadge} pointerEvents="none">
          <AppText variant="caption" color="#FFFFFF">
            {formatVideoDuration(durationMs)}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

function ExploreVideoLive({
  uri,
  posterUri,
  durationMs,
  state,
  muted,
}: {
  uri: string;
  posterUri: string | null;
  durationMs: number | null;
  state: VideoState;
  muted: boolean;
}) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.muted = muted;
    instance.loop = true;
    instance.bufferOptions = perf.reelBuffer;
    instance.timeUpdateEventInterval = 0.5;
  });
  const status = useEvent(player, 'statusChange', { status: player.status }).status;
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const screenFocused = useIsFocused();

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) =>
      setAppActive(next === 'active'),
    );
    return () => sub.remove();
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/immutability
    player.muted = muted;
  }, [muted, player]);

  // Yalnızca görünür sayfadaki video oynar; `warm` komşular tamponlu kalır.
  // Hızlı kaydırmada birden fazla sesli oynatma oluşmaz; ekran odağını
  // kaybederse (ör. yorum kartı yerine tam ekran push) ses kesilir.
  const shouldPlay = state === 'active' && appActive && screenFocused;
  useEffect(() => {
    try {
      if (shouldPlay) {
        player.play();
      } else {
        player.pause();
      }
    } catch {
      // Oynatıcı henüz hazır değilse bir sonraki durum değişiminde denenir.
    }
  }, [shouldPlay, player]);

  useEffect(
    () => () => {
      try {
        player.pause();
      } catch {
        // Oynatıcı serbest bırakılmış olabilir.
      }
    },
    [player],
  );

  const togglePlay = useCallback(() => {
    haptics.tap();
    try {
      if (player.playing) {
        player.pause();
      } else {
        player.play();
      }
    } catch {
      // Oynatıcı hazır değil.
    }
  }, [player]);

  const ready = status === 'readyToPlay';
  return (
    <View style={StyleSheet.absoluteFill}>
      <ExploreVideoPoster posterUri={posterUri} durationMs={durationMs} />
      {ready ? (
        <VideoView
          player={player}
          style={StyleSheet.absoluteFill}
          contentFit="contain"
          nativeControls={false}
          allowsPictureInPicture={false}
          surfaceType="textureView"
        />
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isPlaying ? 'Videoyu duraklat' : 'Videoyu oynat'}
        onPress={togglePlay}
        style={StyleSheet.absoluteFill}
      />
      {!isPlaying && ready && state === 'active' ? (
        <View style={styles.pausedBadge} pointerEvents="none">
          <Ionicons name="play" size={30} color="rgba(255,255,255,0.92)" />
        </View>
      ) : null}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Tek medya veya yatay fotoğraf galerisi. */
/* ------------------------------------------------------------------ */

function ExploreMediaStage({
  post,
  active,
  warm,
  muted,
  width,
}: {
  post: FeedPost;
  active: boolean;
  warm: boolean;
  muted: boolean;
  width: number;
}) {
  const items = useMemo(() => visualMedia(post), [post]);
  const [galleryIndex, setGalleryIndex] = useState(0);

  const onGalleryEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (width <= 0) {
        return;
      }
      setGalleryIndex(Math.round(event.nativeEvent.contentOffset.x / width));
    },
    [width],
  );

  const renderGalleryItem = useCallback(
    ({ item, index }: { item: PostMedia; index: number }) => {
      const { uri, thumbUri } = exploreMediaUrls(item);
      if (!uri) {
        return null;
      }
      // Yatay liste hücresine açık genişlik verilmezse absoluteFill içerik
      // sıfıra çöker: galeri gönderileri boş/siyah açılıyordu.
      let content: ReactNode;
      if (item.media_type === 'video') {
        const state: VideoState = active
          ? index === galleryIndex
            ? 'active'
            : Math.abs(index - galleryIndex) === 1
              ? 'warm'
              : 'hidden'
          : warm && index === 0
            ? 'warm'
            : 'hidden';
        content = (
          <ExploreVideoSurface
            uri={uri}
            posterUri={thumbUri}
            durationMs={item.duration_ms}
            state={state}
            muted={muted}
          />
        );
      } else {
        content = (
          <AppImage
            source={{ uri }}
            placeholder={thumbUri ? { uri: thumbUri } : undefined}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            transition={perf.imageTransition}
            recyclingKey={`${post.id}-${item.id}`}
          />
        );
      }
      return <View style={{ width, height: '100%' }}>{content}</View>;
    },
    [active, galleryIndex, muted, post.id, warm, width],
  );

  if (items.length === 0) {
    return null;
  }

  if (items.length === 1) {
    const item = items[0]!;
    const { uri, thumbUri } = exploreMediaUrls(item);
    if (!uri) {
      return null;
    }
    if (item.media_type === 'video') {
      return (
        <ExploreVideoSurface
          uri={uri}
          posterUri={thumbUri}
          durationMs={item.duration_ms}
          state={active ? 'active' : warm ? 'warm' : 'hidden'}
          muted={muted}
        />
      );
    }
    return (
      <AppImage
        source={{ uri }}
        placeholder={thumbUri ? { uri: thumbUri } : undefined}
        style={StyleSheet.absoluteFill}
        contentFit="contain"
        transition={perf.imageTransition}
        recyclingKey={`${post.id}-${item.id}`}
      />
    );
  }

  return (
    <>
      <FlatList
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        data={items}
        keyExtractor={(item) => item.id}
        renderItem={renderGalleryItem}
        getItemLayout={(_, index) => ({
          length: width,
          offset: width * index,
          index,
        })}
        onMomentumScrollEnd={onGalleryEnd}
        initialNumToRender={1}
        maxToRenderPerBatch={2}
        windowSize={3}
        removeClippedSubviews={false}
        style={StyleSheet.absoluteFill}
      />
      <View style={styles.dots} pointerEvents="none">
        {items.map((item, index) => (
          <View
            key={item.id}
            style={[
              styles.dot,
              {
                backgroundColor:
                  index === galleryIndex ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.35)',
                width: index === galleryIndex ? 16 : 5,
              },
            ]}
          />
        ))}
      </View>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Aksiyon rayı: beğeni, yorum, paylaşım, kaydetme + takip. */
/* ------------------------------------------------------------------ */

function ActionRailButton({
  icon,
  activeIcon,
  active,
  activeColor,
  count,
  label,
  onPress,
  onPressIn,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  activeIcon?: React.ComponentProps<typeof Ionicons>['name'];
  active?: boolean;
  activeColor?: string;
  count?: number;
  label: string;
  onPress: () => void;
  onPressIn?: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      onPressIn={onPressIn}
      hitSlop={10}
      style={({ pressed }) => [styles.railButton, { opacity: pressed ? 0.6 : 1 }]}
    >
      <Ionicons
        name={active && activeIcon ? activeIcon : icon}
        size={27}
        color={active && activeColor ? activeColor : '#FFFFFF'}
      />
      {typeof count === 'number' && count > 0 ? (
        <AppText variant="caption" color="#FFFFFF" style={styles.railCount}>
          {count > 999 ? `${Math.round(count / 100) / 10}B` : String(count)}
        </AppText>
      ) : null}
    </Pressable>
  );
}

/* ------------------------------------------------------------------ */
/* Sayfa: tam ekran medya + alt bilgi paneli. */
/* ------------------------------------------------------------------ */

const ExploreViewerPage = memo(function ExploreViewerPage({
  post,
  active,
  warm,
  muted,
  width,
  height,
  insets,
  following,
  followPending,
  onLike,
  onSave,
  onShare,
  onComment,
  onProfile,
  onFollow,
}: {
  post: FeedPost;
  active: boolean;
  warm: boolean;
  muted: boolean;
  width: number;
  // Dikey liste hücresinde flex:1 içeriğe göre 0'a çöker; sayfa yüksekliği
  // açıkça verilmelidir (ReelItem ile aynı desen).
  height: number;
  insets: { top: number; bottom: number };
  following: boolean;
  followPending: boolean;
  onLike: (post: FeedPost) => void;
  onSave: (post: FeedPost) => void;
  onShare: (post: FeedPost) => void;
  onComment: (post: FeedPost) => void;
  onProfile: (username: string) => void;
  onFollow: (post: FeedPost) => void;
}) {
  const { theme } = useTheme();
  const authorName =
    `${post.author_first_name ?? ''} ${post.author_last_name ?? ''}`.trim() ||
    post.author_username;
  const avatarUrl = mediaPublicUrl('avatar', post.author_avatar_path);
  // Instagram reels açıklaması: varsayılan 2 satır + "… devamı"; isim
  // bloğu açıklama uzunsa yukarı kaymaz, ancak kullanıcı genişletince
  // panel büyür. Kırpılma gerçek satır ölçümüyle tespit edilir.
  const [bodyExpanded, setBodyExpanded] = useState(false);
  const [bodyTruncated, setBodyTruncated] = useState(false);

  return (
    <View style={[styles.page, { height }]}>
      {/* Medya alanı: tüm sayfa; alt panel üstüne biner. */}
      <View style={StyleSheet.absoluteFill}>
        <ExploreMediaStage post={post} active={active} warm={warm} muted={muted} width={width} />
      </View>

      {/* Alt bilgi: yazar + gövde solda, aksiyon rayı sağda. Karartı
          yalnızca panel bölgesine yoğunlaşır; medyanın üst ~%60'ı
          karartılmaz (ReelItem scrim deseni). */}
      <LinearGradient
        colors={[
          'rgba(0,0,0,0)',
          'rgba(0,0,0,0.05)',
          'rgba(0,0,0,0.18)',
          'rgba(0,0,0,0.9)',
        ]}
        locations={[0, 0.5, 0.72, 1]}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <View
        style={[
          styles.panel,
          { paddingBottom: Math.max(insets.bottom, 10) + 12, paddingTop: 56 },
        ]}
      >
        <View style={styles.panelRow}>
          <View style={styles.panelMain}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${authorName} profilini aç`}
              onPress={() => onProfile(post.author_username)}
              style={styles.authorRow}
            >
              <Avatar uri={avatarUrl} name={authorName} size={34} />
              <View style={styles.authorText}>
                <View style={styles.authorNameRow}>
                  <AppText
                    variant="bodyStrong"
                    color="#FFFFFF"
                    numberOfLines={1}
                    style={styles.authorName}
                  >
                    {authorName}
                  </AppText>
                  {post.author_is_verified ? (
                    <Ionicons name="checkmark-circle" size={14} color="#FFFFFF" />
                  ) : null}
                  {post.author_is_supporter ? <SupporterBadge size={14} /> : null}
                  {!post.is_mine ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={following ? 'Bağlantıyı kaldır' : 'Bağlantı kur'}
                      accessibilityState={{ selected: following, busy: followPending }}
                      disabled={followPending}
                      onPress={() => onFollow(post)}
                      style={({ pressed }) => [
                        styles.followButton,
                        post.author_is_verified ? styles.followButtonSpaced : null,
                        { opacity: pressed ? 0.6 : 1 },
                      ]}
                    >
                      <AppText
                        variant="caption"
                        color={following ? 'rgba(255,255,255,0.7)' : theme.colors.primary}
                      >
                        {following ? 'Bağlantılı' : 'Bağlantı kur'}
                      </AppText>
                    </Pressable>
                  ) : null}
                </View>
                <AppText variant="caption" color="rgba(255,255,255,0.65)" numberOfLines={1}>
                  @{post.author_username} · {formatRelativeTr(post.created_at)}
                </AppText>
              </View>
            </Pressable>

            {post.body ? (
              <>
                {/* Kırpılmayı ölçen görünmez kopya: panelMain genişliğinde
                    gerçek satır sayısını verir; resimlenmez. */}
                {!bodyExpanded ? (
                  <AppText
                    variant="body"
                    style={styles.bodyMeasure}
                    pointerEvents="none"
                    onTextLayout={(event) =>
                      setBodyTruncated(event.nativeEvent.lines.length > 2)
                    }
                  >
                    {post.body}
                  </AppText>
                ) : null}
                {bodyExpanded ? (
                  <ScrollView
                    style={{ maxHeight: Math.min(height * 0.45, 340) }}
                    nestedScrollEnabled
                    showsVerticalScrollIndicator={false}
                  >
                    <AppText variant="body" color="rgba(255,255,255,0.92)" style={styles.body}>
                      {post.body}
                    </AppText>
                  </ScrollView>
                ) : (
                  <AppText
                    variant="body"
                    color="rgba(255,255,255,0.92)"
                    numberOfLines={2}
                    style={styles.body}
                  >
                    {post.body}
                  </AppText>
                )}
                {!bodyExpanded && bodyTruncated ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Açıklamanın devamını göster"
                    onPress={() => setBodyExpanded(true)}
                    style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                  >
                    <AppText variant="caption" color="rgba(255,255,255,0.75)" style={styles.bodyMore}>
                      … devamı
                    </AppText>
                  </Pressable>
                ) : null}
              </>
            ) : null}
          </View>

          <View style={styles.rail}>
            <ActionRailButton
              icon="heart-outline"
              activeIcon="heart"
              active={post.liked}
              activeColor="#FF4D6D"
              count={post.like_count}
              label={post.liked ? 'Beğenmekten vazgeç' : 'Beğen'}
              onPress={() => onLike(post)}
            />
            <ActionRailButton
              icon="chatbubble-outline"
              count={post.comment_count}
              label="Yorumlar"
              onPressIn={preloadCommentsSheet}
              onPress={() => onComment(post)}
            />
            <ActionRailButton
              icon="paper-plane-outline"
              count={post.share_count}
              label="Paylaş"
              onPress={() => onShare(post)}
            />
            <ActionRailButton
              icon="bookmark-outline"
              activeIcon="bookmark"
              active={post.saved}
              activeColor="#FFD34D"
              count={post.save_count}
              label={post.saved ? 'Kayıtlardan çıkar' : 'Kaydet'}
              onPress={() => onSave(post)}
            />
          </View>
        </View>
      </View>
    </View>
  );
});

/* ------------------------------------------------------------------ */
/* Görüntüleyici: Keşfet ızgarasının üstünde anında açılan tam ekran    */
/* dikey akış. Izgara yerinde kaldığı için kapanışta konum korunur.    */
/* ------------------------------------------------------------------ */

export function ExploreViewer({ posts, initialIndex, onClose, onLoadMore }: ExploreViewerProps) {
  const { width, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const queryClient = useQueryClient();
  const listRef = useRef<FlatList<FeedPost>>(null);

  // Sayfa yüksekliği kapsayıcı yerine pencereden türetilir: yorum kartının
  // klavyesi Screen'in klavye payını açınca kapsayıcı küçülür; yükseklik
  // sabit kalırsa liste yeniden hizalanmaz ve medya yukarı kaymaz.
  const height = Math.max(0, Math.round(windowHeight - insets.top));
  const [activeId, setActiveId] = useState<string | null>(
    () => posts[initialIndex]?.id ?? posts[0]?.id ?? null,
  );
  const [commentsPostId, setCommentsPostId] = useState<string | null>(null);
  const [commentsReady, setCommentsReady] = useState(false);
  // Kaydırma boyunca aktif sayfa baskılanır: parmağın değdiği anda akan
  // video durur, sesi kesilir (momentum bitişini beklemez).
  const [dragging, setDragging] = useState(false);

  const muted = useFeedVideoMuted();
  const toggleMuted = useCallback(() => {
    haptics.selection();
    setFeedVideoMuted(!getFeedVideoMuted());
  }, []);

  // Tam ekran açılışta ses otomatik açılır: kullanıcı videoyu bilerek
  // büyüttü, sessiz izlemesi beklenmez (FeedVideoOverlay ile aynı kural).
  // Bayrak paylaşıldığı için akış yüzeyleri de sesli devam eder; tercih
  // kalıcı güncellenir, kullanıcı hoparlör düğmesiyle geri alabilir.
  useEffect(() => {
    setFeedVideoMuted(false);
  }, []);

  // Görüntüleyici sekme içinde açılan tam ekran katmandır: yüzen alt çubuk
  // üstte kalmasın diye gizlenir; yatay galeri kaydırması yanlışlıkla sekme
  // değiştirmesin diye sekme swipe'ı da kapalı tutulur. js-tabs odak dışı
  // sekmeyi sökmediğinden bayraklar ekran odağına bağlıdır — kullanıcı
  // görüntüleyici açıkken menüden başka sekmeye geçerse kilit/gizlilik
  // takılı kalmaz; kapanışta da kendiliğinden eski haline döner.
  const viewerFocused = useIsFocused();
  useBlockTabSwipe(viewerFocused);
  useEffect(() => {
    tabBarHidden.value = viewerFocused ? 1 : 0;
    return () => {
      tabBarHidden.value = 0;
    };
  }, [viewerFocused]);

  /**
   * Sağa kaydırarak kapatma — FeedVideoOverlay ile aynı etkileşim: katman
   * parmağı takip eder (hafif küçülme + solma), eşik aşılırsa ekran
   * dışına kayıp kapanır, aşılmazsa yaylanıp yerine döner. Manuel
   * aktivasyonla jest yalnızca sol kenar bölgesinden başlayan sürüklemede
   * açılır; galeri içi geri kaydırma ve dikey akış bundan etkilenmez.
   */
  useEffect(() => {
    resetDismissDrag();
  }, []);

  /* eslint-disable react-hooks/immutability -- RNGH jest callback'leri
     UI thread'de çalışan worklet'ler; makeMutable değerlerin yazılması
     React render'ına düşmez (tab-bar-anim ile aynı desen). */
  const dismissPan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(viewerFocused)
        .maxPointers(1)
        .manualActivation(true)
        .onTouchesDown((event) => {
          'worklet';
          const touch = event.allTouches[0];
          touchStartX.value = touch?.x ?? 99999;
          touchStartY.value = touch?.y ?? 0;
        })
        .onTouchesMove((event, stateManager) => {
          'worklet';
          if (dismissPanActive.value) {
            return;
          }
          const touch = event.allTouches[0];
          if (!touch) {
            return;
          }
          const dx = touch.x - touchStartX.value;
          const dy = touch.y - touchStartY.value;
          if (Math.abs(dy) > 18 && Math.abs(dy) > Math.abs(dx)) {
            stateManager.fail();
            return;
          }
          if (touchStartX.value <= EDGE_ZONE && dx > 14) {
            dismissPanActive.value = true;
            stateManager.activate();
          }
        })
        .onUpdate((event) => {
          'worklet';
          if (dismissClosing.value) {
            return;
          }
          const dx = Math.max(0, event.translationX);
          dragX.value = dx;
          const progress = clamp(dx / Math.max(width, 1), 0, 1);
          dragScale.value = 1 - progress * 0.1;
          dragOpacity.value = 1 - progress * 0.3;
        })
        .onEnd((event) => {
          'worklet';
          if (dismissClosing.value) {
            return;
          }
          const dismissed =
            dragX.value > width * DISMISS_DISTANCE_RATIO ||
            event.velocityX > DISMISS_VELOCITY;
          if (dismissed) {
            dismissClosing.value = true;
            dragX.value = withTiming(width + 80, {
              duration: 190,
              easing: Easing.out(Easing.cubic),
            });
            dragOpacity.value = withTiming(0, { duration: 190 }, (finished) => {
              if (finished) {
                runOnJS(onClose)();
              }
            });
            return;
          }
          // Yetersiz kaydırma: eski yerine akıcı yaylanma.
          dragX.value = withSpring(0, DRAG_SPRING);
          dragScale.value = withSpring(1, DRAG_SPRING);
          dragOpacity.value = withSpring(1, DRAG_SPRING);
        })
        .onFinalize(() => {
          'worklet';
          dismissPanActive.value = false;
          if (dismissClosing.value || dragX.value === 0) {
            return;
          }
          dragX.value = withSpring(0, DRAG_SPRING);
          dragScale.value = withSpring(1, DRAG_SPRING);
          dragOpacity.value = withSpring(1, DRAG_SPRING);
        }),
    [onClose, viewerFocused, width],
  );
  /* eslint-enable react-hooks/immutability */

  const dragStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: dragX.value }, { scale: dragScale.value }],
    opacity: dragOpacity.value,
  }));

  // Sayfa bileşenleri memo'dur; her render'da yeni nesne üretmemek için
  // inset paketi sabitlenir.
  const pageInsets = useMemo(
    () => ({ top: insets.top, bottom: insets.bottom }),
    [insets.bottom, insets.top],
  );

  // Android geri tuşu önce görüntüleyiciyi kapatır, ekranı değil.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose]);

  const activeIndex = useMemo(
    () => posts.findIndex((post) => post.id === activeId),
    [activeId, posts],
  );
  const activePost = activeIndex >= 0 ? posts[activeIndex] : null;

  // Görüntüleme kaydı: mevcut tekil görüntüleme sistemi; yüzey 'explore'
  // olarak işaretlenir, eşik süresi admin ayarından gelir.
  useContentViewRegistration({
    type: 'post',
    id: activePost?.id ?? null,
    surface: 'explore',
    enabled: Boolean(activePost),
  });

  // Sıradaki sayfalar için görsel ön-ısınma: dokunulan medyanın ağ karşılığı
  // expo-image memory-disk önbelleğinden anında boyanır.
  useEffect(() => {
    if (activeIndex < 0) {
      return;
    }
    const urls: string[] = [];
    for (let offset = 1; offset <= 2; offset += 1) {
      const post = posts[activeIndex + offset];
      const media = post ? visualMedia(post)[0] : undefined;
      if (media) {
        const { uri, thumbUri } = exploreMediaUrls(media);
        if (thumbUri) urls.push(thumbUri);
        if (uri) urls.push(uri);
      }
    }
    if (urls.length > 0) {
      void ExpoImage.prefetch(urls).catch(() => {});
    }
  }, [activeIndex, posts]);

  useEffect(() => {
    if (activeIndex >= 0 && posts.length - activeIndex <= 3) {
      onLoadMore?.();
    }
  }, [activeIndex, onLoadMore, posts.length]);

  const onMomentumScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (height <= 0) {
        return;
      }
      if (dragReset.current) {
        clearTimeout(dragReset.current);
        dragReset.current = null;
      }
      const index = Math.round(event.nativeEvent.contentOffset.y / height);
      const post = posts[index];
      if (post) {
        setActiveId(post.id);
      }
      setDragging(false);
    },
    [height, posts],
  );

  // Reels deseni: kaydırma ortasında gelen sayfa %55 görünürlüğü aşınca
  // aktif sayılır; giden video momentum bitişini beklemeden duraklar ve
  // sesi kesilir. Görünürlük geri dönerse (iptal edilen kaydırma) eski
  // video kaldığı yerden devam eder.
  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: { isViewable: boolean; item: FeedPost }[] }) => {
      const first = viewableItems.find((entry) => entry.isViewable && entry.item);
      if (first?.item?.id) {
        setActiveId(first.item.id);
        setDragging(false);
      }
    },
    [],
  );

  /* eslint-disable react-hooks/immutability -- zamanlayıcı ref'i olay
     handler'larında bilinçli mutate edilir; UI iş parçacığı yazımı yok. */
  const dragReset = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onScrollBeginDrag = useCallback(() => setDragging(true), []);
  const onMomentumScrollBegin = useCallback(() => {
    if (dragReset.current) {
      clearTimeout(dragReset.current);
      dragReset.current = null;
    }
  }, []);
  const onScrollEndDrag = useCallback(() => {
    // Momentum'suz bırakma (yarıda kesilen kaydırma): snap animasyonu
    // momentum olayı üretmezse ses kilitli kalmasın diye baskı kısa
    // gecikmeyle kaldırılır; gerçek fling'de momentum başlangıcı iptal eder.
    if (dragReset.current) {
      clearTimeout(dragReset.current);
    }
    dragReset.current = setTimeout(() => {
      dragReset.current = null;
      setDragging(false);
    }, 320);
  }, []);
  /* eslint-enable react-hooks/immutability */

  const viewabilityConfig = useMemo(
    () => ({ viewAreaCoveragePercentThreshold: 55, minimumViewTime: 80 }),
    [],
  );

  /* ------------------------------ Aksiyonlar ------------------------------ */

  const toggleLike = useTogglePostLike();
  const toggleSave = useTogglePostSave();
  const { data: followingIds } = useFollowingIds();
  const toggleFollow = useToggleFollow();

  const followingSet = useMemo(() => new Set(followingIds ?? []), [followingIds]);

  const handleLike = useCallback(
    (post: FeedPost) => {
      haptics.tap();
      toggleLike.mutate(post.id);
    },
    [toggleLike],
  );

  const handleSave = useCallback(
    (post: FeedPost) => {
      haptics.tap();
      toggleSave.mutate(post.id);
    },
    [toggleSave],
  );

  // PostCard ile aynı paylaşım yüzeyi: uygulama içi paylaşım paneli açılır;
  // sayaç artışı panel içindeki gerçek paylaşım tamamlandığında yapılır.
  const handleShare = useCallback(
    (post: FeedPost) => {
      haptics.tap();
      openInAppShare({ kind: 'post', post });
    },
    [],
  );

  const handleComment = useCallback(
    (post: FeedPost) => {
      haptics.tap();
      preloadCommentsSheet();
      prefetchComments(queryClient, 'post', post.id);
      setCommentsReady(true);
      setCommentsPostId(post.id);
    },
    [queryClient],
  );

  const handleProfile = useCallback(
    (username: string) => {
      haptics.tap();
      prefetchProfileView(queryClient, username);
      onClose();
      router.push(`/profile/${username}` as never);
    },
    [onClose, queryClient, router],
  );

  const handleFollow = useCallback(
    (post: FeedPost) => {
      haptics.tap();
      const following = followingSet.has(post.author_id);
      toggleFollow.mutate({ userId: post.author_id, follow: !following });
    },
    [followingSet, toggleFollow],
  );

  const commentsPost = commentsPostId
    ? (posts.find((post) => post.id === commentsPostId) ?? null)
    : null;

  const renderItem = useCallback(
    ({ item, index }: { item: FeedPost; index: number }) => (
      <ExploreViewerPage
        post={item}
        active={item.id === activeId && !dragging}
        warm={activeIndex >= 0 && Math.abs(index - activeIndex) === 1}
        muted={muted}
        width={width}
        height={height}
        insets={pageInsets}
        following={followingSet.has(item.author_id)}
        followPending={
          toggleFollow.isPending && toggleFollow.variables?.userId === item.author_id
        }
        onLike={handleLike}
        onSave={handleSave}
        onShare={handleShare}
        onComment={handleComment}
        onProfile={handleProfile}
        onFollow={handleFollow}
      />
    ),
    [
      activeId,
      activeIndex,
      dragging,
      followingSet,
      handleComment,
      handleFollow,
      handleLike,
      handleProfile,
      handleSave,
      handleShare,
      muted,
      toggleFollow.isPending,
      toggleFollow.variables?.userId,
      width,
      height,
      pageInsets,
    ],
  );

  const keyExtractor = useCallback((item: FeedPost) => item.id, []);

  const getItemLayout = useCallback(
    (_: unknown, index: number) => ({
      length: height,
      offset: height * index,
      index,
    }),
    [height],
  );

  return (
    <GestureDetector gesture={dismissPan}>
      <Animated.View style={[StyleSheet.absoluteFill, dragStyle]}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: '#000000' }]} />
      {height > 0 ? (
        <FlatList
          ref={listRef}
          data={posts}
          renderItem={renderItem}
          keyExtractor={keyExtractor}
          getItemLayout={getItemLayout}
          initialScrollIndex={Math.min(initialIndex, Math.max(posts.length - 1, 0))}
          snapToInterval={height}
          snapToAlignment="start"
          decelerationRate="fast"
          disableIntervalMomentum
          showsVerticalScrollIndicator={false}
          initialNumToRender={1}
          maxToRenderPerBatch={2}
          windowSize={3}
          removeClippedSubviews={false}
          onMomentumScrollBegin={onMomentumScrollBegin}
          onMomentumScrollEnd={onMomentumScrollEnd}
          onScrollBeginDrag={onScrollBeginDrag}
          onScrollEndDrag={onScrollEndDrag}
          onViewableItemsChanged={onViewableItemsChanged}
          viewabilityConfig={viewabilityConfig}
          onEndReachedThreshold={0.6}
          onEndReached={() => {
            if (activeIndex >= 0 && posts.length - activeIndex <= 3) {
              onLoadMore?.();
            }
          }}
        />
      ) : null}

      {/* Üst kontroller: kapat + ses. Ekran SafeArea'sı üst çentiği zaten
          tükettiği için buraya ayrıca inset eklenmez. */}
      <View style={[styles.topBar, { paddingTop: 10 }]} pointerEvents="box-none">
        <IconButton
          name="close"
          accessibilityLabel="Keşfeti kapat"
          variant="glass"
          size={20}
          color="#FFFFFF"
          onPress={onClose}
        />
        <View style={styles.topSpacer} />
        <IconButton
          name={muted ? 'volume-mute' : 'volume-high'}
          accessibilityLabel={muted ? 'Sesi aç' : 'Sesi kapat'}
          variant="glass"
          size={19}
          color="#FFFFFF"
          onPress={toggleMuted}
        />
      </View>

      {commentsReady && commentsPost ? (
        <Suspense fallback={null}>
          <LazyCommentsSheet
            visible={commentsPostId === commentsPost.id}
            postId={commentsPost.id}
            commentCount={commentsPost.comment_count}
            commentsLocked={Boolean(commentsPost.comments_locked) && !commentsPost.is_mine}
            onClose={() => setCommentsPostId(null)}
          />
        </Suspense>
      ) : null}
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: '#000000' },
  posterCenter: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  durationBadge: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 7,
    backgroundColor: 'rgba(8,12,22,0.65)',
  },
  pausedBadge: {
    position: 'absolute',
    alignSelf: 'center',
    top: '38%',
  },
  dots: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 12,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 5,
  },
  dot: { height: 5, borderRadius: 3 },
  panel: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  panelRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 10, paddingHorizontal: 14 },
  panelMain: { flex: 1, gap: 8 },
  authorRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  authorText: { flex: 1, gap: 1 },
  authorNameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  authorName: { flexShrink: 1 },
  // Kartsız sade metin buton (Instagram "Takip et" görünümü); dokunma
  // alanı için azami yatay ped korunur.
  followButton: {
    paddingHorizontal: 4,
    paddingVertical: 6,
  },
  // Mavi tik varken buton isimden biraz daha ayrı durur.
  followButtonSpaced: { marginLeft: 6 },
  body: { marginTop: 4 },
  // Kırpılma ölçümü: aynı tipografi ve panel genişliğiyle gizli çizilir.
  bodyMeasure: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    opacity: 0,
  },
  bodyMore: { marginTop: 2 },
  rail: { alignItems: 'center', gap: 16, paddingBottom: 160 },
  railButton: { alignItems: 'center', gap: 3, minWidth: 44 },
  railCount: { fontSize: 11 },
  topBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingBottom: 10,
  },
  topSpacer: { flex: 1 },
});
