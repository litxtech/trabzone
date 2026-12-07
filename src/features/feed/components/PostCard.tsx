import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { VideoView, useVideoPlayer } from 'expo-video';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from '@/utils/router';
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ComponentType,
} from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';

import { ActionSheet, AppImage, AppText, Avatar, StaffBadge } from '@/components/ui';
import { openUrl } from '@/features/in-app-browser';
import { VideoThumbnail } from '@/features/media/components/VideoThumbnail';
import { publicMediaUrl, removeMedia } from '@/features/media/media-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { MediaTagDots } from '@/features/tags/components/MediaTagDots';
import { MediaTagEditor } from '@/features/tags/components/MediaTagEditor';
import { ChildProtectedBadge } from '@/features/safety/components/ChildProtectedBadge';
import { FounderBadge } from '@/features/founder/FounderBadge';
import { SupporterBadge } from '@/features/subscription/SupporterBadge';

import { useReportSheet } from '@/features/safety/components/ReportSheetProvider';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { useBlockedUserIds } from '@/features/profile/hooks/use-relations';
import { useIsAdmin } from '@/features/profile/hooks/use-my-profile';
import { useCanModerate } from '@/features/moderation/hooks/use-moderation';
import { ModerationSheet } from '@/features/moderation/components/ModerationSheet';
import type { ModerationTarget } from '@/features/moderation/types';
import { prefetchProfileView } from '@/features/profile/hooks/use-profile-view';
import { ViewCount } from '@/features/views/components/ViewCount';
import { prefetchComments } from '@/features/comments/prefetch';
import { ContentStatsSheet } from '@/features/views/components/ContentStatsSheet';
import { trackRender } from '@/perf/render-tracker';
import { usePauseOnBlur } from '@/hooks/use-pause-on-blur';
import {
  togglePostBodyExpanded,
  usePostBodyExpanded,
} from '@/features/feed/post-body-expansion';
import { liveNewsShareLink, postShareLink, shareSnippet } from '@/features/share/links';
import { didShare, shareContent } from '@/features/share/share-action';
import { openInAppShare } from '@/features/share/in-app/share-store';
import { newsCategoryPalette, newsFormatLabel } from '@/features/news/category-theme';
import { NewsImageFrame } from '@/features/news/components/NewsImageFrame';
import { prefetchNews } from '@/features/news/prefetch';
import { prefetchShareCardRpc } from '@/features/share-card/hooks/use-share-card';
import { shareCardRpcKind } from '@/features/share-card/services/share-card-service';
import { useDeleteLiveNews } from '@/features/live-news/hooks/use-live-news';
import {
  categoryLabel,
  LIVE_NEWS_VERIFICATION_LABELS,
} from '@/features/live-news/services/live-news-service';
import type { LiveNewsMeta } from '@/features/live-news/types';
import {
  useDeletePost,
  usePinFeedPost,
  useSetCommentsLocked,
  useSharePost,
  useTogglePostLike,
  useTogglePostSave,
  useUnpinFeedPost,
} from '../hooks/use-feed';
import type { FeedPost, PostMedia } from '../services/feed-service';
import { FeedVideoOverlay } from '../video/FeedVideoOverlay';
import { FeedVideoSurface, type FeedVideoExpandPayload } from '../video/FeedVideoSurface';
import { useFeedVideoSuspended } from '../video/feed-video-store';
import { PostLikersSheet } from './PostLikersSheet';
import { VoicePostCard } from '@/features/voice-post/VoicePostCard';
import { TaggedText } from '@/features/tags/components/TaggedText';

import { previewText, resolveNewsMeta } from '../utils/post-news-meta';
import { prefetchPostDetail } from '../utils/prefetch-post';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { formatRelativeTr } from '@/utils/date';
import { afterSheetDismiss } from '@/utils/sheet';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';

/** Gönderi kartı alt bilgisinde görünen yerel platform etiketi. */
const PLATFORM_LABEL = Platform.OS === 'ios' ? 'iOS' : Platform.OS === 'android' ? 'Android' : null;

/**
 * Yorum kartı ve tam ekran medya görüntüleyici yalnızca kullanıcı dokunduğunda
 * yüklenir. Önceden ikisi de kartla birlikte değerlendiriliyordu; akışta onlarca
 * kart ve detay ilk açılışı bu modüllerin (FlashList + jest/marketplace viewer)
 * yüklenmesini bekliyordu.
 */
const LazyCommentsSheet = lazy(() =>
  import('./CommentsSheet').then((module) => ({ default: module.CommentsSheet })),
);
/** Dokunma anında modülleri ısıtır: açılışta ek değerlendirme gecikmesi olmaz. */
function preloadCommentsSheet() {
  void import('./CommentsSheet').catch(() => {});
}

function preloadMediaViewer() {
  void import('./MediaViewer').catch(() => {});
}

// Görsel kart stüdyosu chunk'ı tüm kartlar arasında paylaşılır: import()
// zaten global önbelleklidir ama her PostCard kendi state'ini tuttuğu için
// modül seviyesinde tek promise tutulur. Hata durumunda promise sıfırlanır;
// aksi halde reddedilen import sonsuza dek cache'lenip kart hiç açılmazdı
// (lazy()'nin bilinen tuzağı).
let cardStudioLoader: Promise<ComponentType<Record<string, unknown>>> | null = null;
function loadCardStudio() {
  cardStudioLoader ??= import('@/features/share-card/components/ShareCardStudio')
    .then((module) => module.ShareCardStudio as ComponentType<Record<string, unknown>>)
    .catch((error) => {
      cardStudioLoader = null;
      throw error;
    });
  return cardStudioLoader;
}

function VideoSurface({ uri, compact }: { uri: string; compact?: boolean }) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = compact ?? false;
    instance.muted = compact ?? false;
  });
  // Üstüne başka ekran itilince elle başlatılan oynatım arkadan sesli
  // devam etmesin; geri dönünce kaldığı yerden sürdürür.
  usePauseOnBlur(player);
  // Arama/canlı yayın gibi dış ses oturumu açıkken kart videosu (elle
  // başlatılmış nativeControls oynatımı dahil) arka planda çalmaz.
  const suspended = useFeedVideoSuspended();
  useEffect(() => {
    if (!suspended) {
      return;
    }
    try {
      player.pause();
    } catch {
      // Oynatıcı serbest bırakılmış olabilir.
    }
  }, [suspended, player]);

  return (
    <VideoView
      player={player}
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      nativeControls={!compact}
      // SurfaceView, donusum uygulanan ust kapsayicilarda (drawer/animasyon)
      // siyah kalabiliyor; texture gorunumu her cihazda cizilir.
      surfaceType="textureView"
    />
  );
}

function aspectFor(media: PostMedia) {
  if (media.width && media.height) {
    return Math.min(Math.max(media.width / media.height, 0.66), 1.6);
  }
  return 1;
}

/** Bu uzunluktan uzun gövdeler akışta "Tümünü göster" ile katlanır. */
const BODY_COLLAPSE_AT = 2000;

const SOURCE_LINE_RE = /^(?:🔗\s*)?(?:haber\s+)?kayna[ğg][ıi]\s*:/i;

/** Gövdeden kaynak/atıf satırlarını çıkarır; kart şeridi bunları üstlenir. */
function stripSourceLines(body: string | null): string | null {
  if (!body) return body;
  const kept = body
    .split('\n')
    .filter((line) => !SOURCE_LINE_RE.test(line.trim()) && !line.trim().startsWith('🔗'))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return kept.length > 0 ? kept : body;
}

/** Görselin doğal oranını koruyan haber medyası; metin görselleri kırpılmaz. */
function NewsMediaBlock({
  media,
  postId,
  preferContain = false,
  onOpen,
}: {
  media: PostMedia[];
  postId: string;
  /** Kaynak haber görselleri sıklıkla başlık metni içerir; kırpmadan göster. */
  preferContain?: boolean;
  onOpen: (index: number) => void;
}) {
  const { theme } = useTheme();
  const { height: viewportHeight } = useWindowDimensions();
  const item = media[0];
  if (!item) return null;

  const uri = publicMediaUrl('posts', item.storage_path);
  const posterUri = publicMediaUrl('posts', item.thumbnail_path);
  if (!uri) return null;

  const naturalRatio =
    item.width && item.height
      ? item.width / item.height
      : item.media_type === 'video'
        ? 16 / 9
        : 4 / 3;
  const fit =
    item.display_fit && item.display_fit !== 'auto'
      ? item.display_fit
      : preferContain || naturalRatio < 0.9
        ? 'contain'
        : 'cover';
  // Dikey görseller akışı aşırı uzatmasın; tamamı galeride görülebilir.
  const ratio = Math.min(Math.max(naturalRatio, 0.62), 1.78);
  const maxHeight = Math.round(Math.min(viewportHeight * 0.58, 520));

  // X'teki gibi: görsel ayrı bir gri kutu içinde değil, kendi oranında durur;
  // köşeler yuvarlatılır ve arkasındaki alan tamamen saydam kalır.
  const radius = theme.radius.md;

  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel="Haber görselini tam ekran aç"
      onPress={() => onOpen(0)}
      onPressIn={preloadMediaViewer}
      style={({ pressed }) => [styles.newsMediaWrap, { opacity: pressed ? 0.94 : 1 }]}
    >
      {item.media_type === 'video' ? (
        <View
          style={[
            styles.newsVideo,
            {
              aspectRatio: ratio,
              maxHeight,
              borderRadius: radius,
              backgroundColor: theme.colors.surfaceMuted,
            },
          ]}
        >
          {posterUri ? (
            <VideoThumbnail
              posterUri={posterUri}
              durationMs={item.duration_ms}
              style={StyleSheet.absoluteFill}
            />
          ) : (
            <VideoSurface uri={uri} />
          )}
          <View style={styles.videoBadge}>
            <Ionicons name="play" size={13} color="#FFFFFF" />
            <AppText variant="caption" color="#FFFFFF">
              Video
            </AppText>
          </View>
          {media.length > 1 ? (
            <View style={styles.mediaCountBadge}>
              <Ionicons name="images-outline" size={12} color="#FFFFFF" />
              <AppText variant="caption" color="#FFFFFF">
                {media.length}
              </AppText>
            </View>
          ) : null}
        </View>
      ) : (
        <NewsImageFrame
          uri={uri}
          width={item.width}
          height={item.height}
          fit={fit}
          maxHeight={maxHeight}
          radius={radius}
          recycleKey={`news-${postId}-${item.id}`}
        >
          {fit === 'contain' ? (
            <View style={[styles.containBadge, { backgroundColor: 'rgba(9,14,28,0.55)' }]}>
              <Ionicons name="expand-outline" size={12} color="#FFFFFF" />
              <AppText variant="caption" color="#FFFFFF">
                Tam görünüm
              </AppText>
            </View>
          ) : null}
          {media.length > 1 ? (
            <View style={styles.mediaCountBadge}>
              <Ionicons name="images-outline" size={12} color="#FFFFFF" />
              <AppText variant="caption" color="#FFFFFF">
                {media.length}
              </AppText>
            </View>
          ) : null}
        </NewsImageFrame>
      )}
    </Pressable>
  );
}

function PostMediaBlock({
  media,
  postId,
  onOpen,
  onExpandVideo,
  presentedPostId,
  forceActiveVideo = false,
}: {
  media: PostMedia[];
  postId: string;
  onOpen: (index: number) => void;
  /** Tek videolu gönderilerde akıllı oynatıcının tam ekran isteği. */
  onExpandVideo?: (payload: FeedVideoExpandPayload) => void;
  /** Tam ekran katmanı açık olan gönderi kimliği (VideoView çakışmasını önler). */
  presentedPostId?: string | null;
  /** Detay ekranı: feed görünürlük kaydı yok, video doğrudan oynatılır. */
  forceActiveVideo?: boolean;
}) {
  const { theme } = useTheme();
  const { width: windowWidth, height: viewportHeight } = useWindowDimensions();
  // Tek dokunuş tam ekran görüntüleyiciyi açar (Instagram davranışı).
  const handleMediaTap = useCallback(
    (index: number) => {
      onOpen(index);
    },
    [onOpen],
  );
  // Izgara hücresinin yüksekliği ölçülen genişlikten hesaplanır. Yüzde genişlik
  // (`width: '49%'`) ile `aspectRatio` birlikte kullanıldığında Yoga yüksekliği
  // 0'a indirebiliyor; bu da çoklu fotoğraflı gönderilerde görsellerin hiç
  // görünmemesine yol açıyordu. İlk karede pencere genişliğinden tahmin edilir.
  const [gridWidth, setGridWidth] = useState(0);
  const estimatedWidth = Math.max(1, Math.min(windowWidth - 40, 720));
  const gridCellHeight = Math.max(96, Math.round((gridWidth || estimatedWidth) * 0.49));
  // Tek görselli gönderilerde dikey fotoğraf, sütun genişliği kadar
  // yükseliyordu; geniş ekranlarda ekranın tamamını kaplamasın diye üst sınır.
  const singleMediaMaxHeight = Math.round(Math.min(viewportHeight * 0.72, 620));

  if (media.length === 0) {
    return null;
  }

  if (media.length === 1) {
    const item = media[0]!;
    const uri = publicMediaUrl('posts', item.storage_path);
    const posterUri = publicMediaUrl('posts', item.thumbnail_path);
    if (!uri) {
      return null;
    }

    // Tek videolu gönderi: akıllı oynatıcı (otomatik oynatma + tam ekran
    // geçişi). Görüntü ~%62 ekran yüksekliğinde, oranı korunarak gösterilir.
    if (item.media_type === 'video' && onExpandVideo) {
      const videoRatio =
        item.width && item.height && item.height > 0 ? item.width / item.height : 16 / 9;
      return (
        <FeedVideoSurface
          postId={postId}
          uri={uri}
          posterUri={posterUri}
          durationMs={item.duration_ms}
          ratio={videoRatio}
          presented={presentedPostId === postId}
          onExpand={onExpandVideo}
          alwaysActive={forceActiveVideo}
          style={[
            styles.singleMedia,
            {
              aspectRatio: Math.min(Math.max(videoRatio, 0.5), 2.2),
              maxHeight: Math.round(viewportHeight * 0.62),
              borderRadius: theme.radius.lg,
              backgroundColor: theme.colors.surfaceMuted,
            },
          ]}
        />
      );
    }

    return (
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel="Medyayı tam ekran aç"
        onPress={() => handleMediaTap(0)}
        onPressIn={preloadMediaViewer}
        style={({ pressed }) => [
          styles.singleMedia,
          {
            aspectRatio: aspectFor(item),
            maxHeight: singleMediaMaxHeight,
            borderRadius: theme.radius.lg,
            backgroundColor: theme.colors.surfaceMuted,
            opacity: pressed ? 0.94 : 1,
          },
        ]}
      >
        {item.media_type === 'video' ? (
          <>
            {posterUri ? (
              <VideoThumbnail
                posterUri={posterUri}
                durationMs={item.duration_ms}
                style={StyleSheet.absoluteFill}
              />
            ) : (
              <VideoSurface uri={uri} />
            )}
            {!posterUri ? (
              <View style={styles.videoBadge}>
                <Ionicons name="videocam" size={13} color="#FFFFFF" />
                <AppText variant="caption" color="#FFFFFF">
                  Video
                </AppText>
              </View>
            ) : null}
          </>
        ) : (
          <>
            <AppImage
              source={{ uri }}
              style={StyleSheet.absoluteFill}
              recycleKey={`${postId}-${item.id}`}
            />
            <MediaTagDots mediaId={item.id} />
          </>
        )}
      </Pressable>
    );
  }

  const visible = media.slice(0, 4);
  const extra = media.length - visible.length;

  return (
    <View
      style={styles.grid}
      onLayout={(event) => {
        const next = Math.round(event.nativeEvent.layout.width);
        if (next > 0 && next !== gridWidth) {
          setGridWidth(next);
        }
      }}
    >
      {visible.map((item, index) => {
        const uri = publicMediaUrl('posts', item.storage_path);
        const posterUri = publicMediaUrl('posts', item.thumbnail_path);
        if (!uri) {
          return null;
        }
        return (
          <Pressable
            key={item.id}
            accessibilityRole="imagebutton"
            accessibilityLabel={`Medya ${index + 1}, tam ekran aç`}
            onPress={() => handleMediaTap(index)}
            onPressIn={preloadMediaViewer}
            style={({ pressed }) => [
              styles.gridCell,
              {
                height: gridCellHeight,
                backgroundColor: theme.colors.surfaceMuted,
                borderRadius: theme.radius.md,
                opacity: pressed ? 0.92 : 1,
              },
            ]}
          >
            {item.media_type === 'video' ? (
              posterUri ? (
                <VideoThumbnail
                  posterUri={posterUri}
                  durationMs={item.duration_ms}
                  style={StyleSheet.absoluteFill}
                />
              ) : (
                <>
                  <VideoSurface uri={uri} compact />
                  <View style={styles.gridVideoIcon}>
                    <Ionicons name="play" size={14} color="#FFFFFF" />
                  </View>
                </>
              )
            ) : (
              <>
                <AppImage
                  source={{ uri }}
                  style={StyleSheet.absoluteFill}
                  recycleKey={`${postId}-${item.id}`}
                />
                <MediaTagDots mediaId={item.id} />
              </>
            )}
            {extra > 0 && index === visible.length - 1 ? (
              <View style={styles.moreOverlay}>
                <AppText variant="h3" color="#FFFFFF">
                  +{extra}
                </AppText>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

function liveMediaRatio(media: PostMedia): number {
  if (media.width && media.height) {
    return Math.min(Math.max(media.width / media.height, 0.56), 1.78);
  }
  return media.media_type === 'video' ? 16 / 9 : 1;
}

/**
 * Anlık gelişme medyası. Yatay video kırpılmaz (contain), dikey görüntü akışı
 * gereksiz uzatmadan kapsanır.
 */
function LiveNewsMediaBlock({
  media,
  postId,
  onOpen,
}: {
  media: PostMedia[];
  postId: string;
  onOpen: (index: number) => void;
}) {
  const { theme } = useTheme();
  const { height: viewportHeight } = useWindowDimensions();
  if (media.length === 0) return null;

  if (media.length > 1) {
    return <PostMediaBlock media={media} postId={postId} onOpen={onOpen} />;
  }

  const item = media[0]!;
  const uri = publicMediaUrl('posts', item.storage_path);
  const posterUri = publicMediaUrl('posts', item.thumbnail_path);
  if (!uri) return null;

  const naturalRatio = liveMediaRatio(item);
  const isWideVideo = item.media_type === 'video' && naturalRatio > 1.15;
  const ratio = Math.min(Math.max(naturalRatio, 0.66), 1.6);
  const maxHeight = Math.round(Math.min(viewportHeight * 0.66, 580));

  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel="Anlık gelişme medyasını tam ekran aç"
      onPress={() => onOpen(0)}
      onPressIn={preloadMediaViewer}
      style={({ pressed }) => [
        styles.newsMedia,
        {
          aspectRatio: ratio,
          maxHeight,
          borderRadius: theme.radius.lg,
          backgroundColor: theme.colors.surfaceMuted,
          opacity: pressed ? 0.94 : 1,
        },
      ]}
    >
      {item.media_type === 'video' ? (
        <>
          {posterUri ? (
            <VideoThumbnail
              posterUri={posterUri}
              durationMs={item.duration_ms}
              style={StyleSheet.absoluteFill}
            />
          ) : (
            <VideoSurface uri={uri} />
          )}
          <View style={styles.videoBadge}>
            <Ionicons name="play" size={13} color="#FFFFFF" />
            <AppText variant="caption" color="#FFFFFF">
              Video
            </AppText>
          </View>
        </>
      ) : (
        <AppImage
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          recycleKey={`live-${postId}-${item.id}`}
        />
      )}
      {isWideVideo ? (
        <View style={styles.mediaCountBadge}>
          <Ionicons name="expand-outline" size={12} color="#FFFFFF" />
          <AppText variant="caption" color="#FFFFFF">
            Tam görünüm
          </AppText>
        </View>
      ) : null}
    </Pressable>
  );
}

/** Doğrulama rozeti: yalnızca gerçek editoryal durumu gösterir. */
function LiveNewsVerificationPill({ meta }: { meta: LiveNewsMeta }) {
  const { theme } = useTheme();
  const status = meta.verification_status;
  const tone =
    status === 'verified'
      ? {
          bg: theme.colors.successSoft,
          fg: theme.colors.success,
          icon: 'checkmark-circle' as const,
        }
      : status === 'corrected'
        ? { bg: theme.colors.info + '22', fg: theme.colors.info, icon: 'create-outline' as const }
        : status === 'unverified'
          ? {
              bg: theme.colors.dangerSoft,
              fg: theme.colors.danger,
              icon: 'help-circle-outline' as const,
            }
          : status === 'reviewing'
            ? {
                bg: theme.colors.warningSoft,
                fg: theme.colors.warning,
                icon: 'time-outline' as const,
              }
            : status === 'removed'
              ? {
                  bg: theme.colors.dangerSoft,
                  fg: theme.colors.danger,
                  icon: 'close-circle-outline' as const,
                }
              : {
                  bg: theme.colors.primarySoft,
                  fg: theme.colors.primaryDeep,
                  icon: 'person-outline' as const,
                };

  return (
    <View style={[styles.verificationPill, { backgroundColor: tone.bg }]}>
      <Ionicons name={tone.icon} size={11} color={tone.fg} />
      <AppText variant="caption" color={tone.fg}>
        {LIVE_NEWS_VERIFICATION_LABELS[status]}
      </AppText>
    </View>
  );
}

function ActionButton({
  icon,
  activeIcon,
  label,
  active,
  tone = 'default',
  onPress,
  onPressIn,
  onLongPress,
  accessibilityLabel,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  activeIcon?: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  active?: boolean;
  tone?: 'default' | 'primary' | 'danger';
  onPress: () => void;
  /** Dokunuş başlarken ağır modülü ısıtmak için (yorum kartı, medya görüntüleyici). */
  onPressIn?: () => void;
  /** Basılı tutma — beğenenler listesi gibi ikincil aksiyonlar. */
  onLongPress?: () => void;
  /** Simge-only düğmelerde ekran okuyucu etiketi (görünür yazı yoksa). */
  accessibilityLabel?: string;
}) {
  const { theme } = useTheme();
  const color =
    tone === 'danger'
      ? theme.colors.danger
      : active
        ? theme.colors.primary
        : theme.colors.textSecondary;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: Boolean(active) }}
      onPress={onPress}
      onPressIn={onPressIn}
      onLongPress={onLongPress}
      hitSlop={6}
      style={({ pressed }) => [styles.action, { opacity: pressed ? 0.6 : 1 }]}
    >
      <Ionicons name={active && activeIcon ? activeIcon : icon} size={21} color={color} />
      {label ? (
        <AppText variant="caption" color={color} numberOfLines={1}>
          {label}
        </AppText>
      ) : null}
    </Pressable>
  );
}

export const PostCard = memo(function PostCard({
  post,
  onChange,
  onDeleted,
  detail = false,
}: {
  post: FeedPost;
  onChange?: (next: FeedPost) => void;
  onDeleted?: (postId: string) => void;
  /**
   * Detay ekranında kart "önizleme" değil içeriğin kendisidir: haber/gelişme
   * bloklarındaki "Devamını Oku" çağrısı gizlenir ve blok kendi detayına
   * yönlendirmez. Aksi hâlde detaydan detaya sonsuz yığılma oluşuyordu.
   */
  detail?: boolean;
}) {
  // Dev-yalnız: odak geçişlerindeki render sayısını ölçmek için.
  // Üretimde no-op; `src/perf/render-tracker.ts` 10 sn'de bir özet basar.
  trackRender(`PostCard:${post.id}`);
  const { theme } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { openReport } = useReportSheet();
  const { data: blockedIds } = useBlockedUserIds();
  const isAdmin = useIsAdmin();
  const canModerate = useCanModerate();
  // Yönetici bayrakları: konu/konum çipleri `module.tags`, görsel kişi
  // etiketi "Kişileri etiketle" aksiyonu `social.mentions` ile canlı kapanır.
  const tagsOn = useFeature('module.tags');
  const mentionsOn = useFeature('social.mentions');

  const toggleLike = useTogglePostLike();
  const toggleSave = useTogglePostSave();
  const share = useSharePost();
  const remove = useDeletePost();
  const removeLiveNews = useDeleteLiveNews();
  const pinFeedPost = usePinFeedPost();
  const unpinFeedPost = useUnpinFeedPost();
  const setCommentsLocked = useSetCommentsLocked();
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [likersOpen, setLikersOpen] = useState(false);
  // Ağır katmanlar ilk açılıştan sonra bağlı kalır: kapanış animasyonu kesilmez.
  const [commentsReady, setCommentsReady] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [modTarget, setModTarget] = useState<ModerationTarget | null>(null);
  const [statsOpen, setStatsOpen] = useState(false);
  const [tagEditorOpen, setTagEditorOpen] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [cardOpen, setCardOpen] = useState(false);
  const [cardReady, setCardReady] = useState(false);
  // lazy() reddedilen import'u önbelleğe alır (ölü tunnel/ağ = kalıcı çökme).
  // Elle import(): hata kullanıcıya uyarı olarak düşer, sonraki dokunuş yeniden dener.
  const [ViewerCmp, setViewerCmp] = useState<ComponentType<Record<string, unknown>> | null>(null);
  const [CardStudioCmp, setCardStudioCmp] = useState<ComponentType<Record<string, unknown>> | null>(
    null,
  );
  // Akıllı feed videosu tam ekran katmanı: aynı player örneği payload ile
  // taşınır; kapandığında feed'deki yüzey oynatmaya kaldığı yerden devam eder.
  const [expandedVideo, setExpandedVideo] = useState<FeedVideoExpandPayload | null>(null);
  const handleExpandVideo = useCallback((payload: FeedVideoExpandPayload) => {
    setExpandedVideo(payload);
  }, []);

  // Yorum kartı modülünü kart görünür olur olmaz ısıt: import() global
  // önbellekli olduğundan ilk kart sonrası tüm dokunuşlar anında açılır.
  // Eskiden yalnızca onPressIn'de başlıyordu; büyük chunk'ın parse'ı
  // parmak kalkmadan bitmediği için sheet geç açılıyordu.
  useEffect(() => {
    preloadCommentsSheet();
  }, []);

  const openViewer = useCallback(
    (index: number) => {
      setViewerIndex(index);
      setViewerOpen(true);
      if (!ViewerCmp) {
        void import('./MediaViewer')
          .then((module) =>
            setViewerCmp(() => module.MediaViewer as ComponentType<Record<string, unknown>>),
          )
          .catch(() => {
            setViewerOpen(false);
            Alert.alert('Yüklenemedi', 'Bağlantı kurulamadı. Tekrar dene.');
          });
      }
    },
    [ViewerCmp],
  );

  const openComments = useCallback(() => {
    preloadCommentsSheet();
    prefetchComments(queryClient, 'post', post.id);
    setCommentsReady(true);
    setCommentsOpen(true);
  }, [post.id, queryClient]);

  // Kart açılabilir gönderi mi: koşul hem menü öğesinde hem de chunk
  // ısıtmasında ortak kullanılır.
  const canShareCard = Boolean(
    post.visibility === 'public' &&
    post.moderation_status === 'visible' &&
    !post.author_is_child_protected &&
    !post.media?.some((item) => item.media_type === 'video' || item.media_type === 'audio'),
  );

  const ensureCardStudio = useCallback(() => {
    if (CardStudioCmp) return;
    void loadCardStudio()
      .then((component) => setCardStudioCmp(() => component))
      .catch(() => {});
  }, [CardStudioCmp]);

  // Uygun kart görünür olur olmaz stüdyo chunk'ı ısıtılır; ⋯ menüsü
  // açıldığında import çoğu zaman çoktan bitmiştir. İlk import() global
  // bundle cache'ten okunduğu için sonraki kartlar anında çözülür.
  useEffect(() => {
    if (canShareCard) {
      ensureCardStudio();
    }
  }, [canShareCard, ensureCardStudio]);

  // Menü açılır açılmaz kart chunk'ı ve RPC verisi ısıtılır; "Görsel kart"
  // seçeneğine basıldığında editör verisi hazır olur.
  const preloadShareCard = useCallback(() => {
    if (!canShareCard) {
      return;
    }
    ensureCardStudio();
    prefetchShareCardRpc(queryClient, post.id, shareCardRpcKind(post));
  }, [canShareCard, ensureCardStudio, post, queryClient]);

  const openShareCard = useCallback(() => {
    setCardReady(true);
    ensureCardStudio();
    setCardOpen(true);
  }, [ensureCardStudio]);

  // Parmağın düğmeye değdiği an yorum verisi istenir; sheet açıldığında
  // istek çoğu zaman çoktan dönmüş olur.
  const handleCommentsPressIn = useCallback(() => {
    preloadCommentsSheet();
    prefetchComments(queryClient, 'post', post.id);
  }, [post.id, queryClient]);

  const fullName = `${post.author_first_name ?? ''} ${post.author_last_name ?? ''}`.trim();
  const authorName = fullName || post.author_username;
  // Avatarlar `avatars` kovasinda tutulur; once `posts` kovasindan denenmesi
  // gecersiz bir URL uretiyordu ve akista profil resmi bos gorunuyordu.
  const avatarUrl = mediaPublicUrl('avatar', post.author_avatar_path);
  const blocked = blockedIds?.includes(post.author_id) ?? false;

  const media = post.media
    .map((item) => ({
      id: item.id,
      uri: publicMediaUrl('posts', item.storage_path) ?? '',
      thumbnailUri: publicMediaUrl('posts', item.thumbnail_path),
      media_type: item.media_type,
      duration_ms: item.duration_ms,
      width: item.width,
      height: item.height,
    }))
    .filter((item) => item.uri);

  const openProfile = useCallback(() => {
    router.push(`/profile/${post.author_username}` as never);
  }, [post.author_username, router]);
  // Parmak avatar/isme değdiği anda profil başlığı istenir; ekran
  // açıldığında skeleton yerine hazır veri boyanır.
  const prefetchAuthorProfile = useCallback(() => {
    prefetchProfileView(queryClient, post.author_username);
  }, [post.author_username, queryClient]);

  const source = post.source ?? null;
  const liveNews = post.live_news ?? null;
  const isLiveNews = liveNews !== null;
  const newsMeta = useMemo(() => resolveNewsMeta(post), [post]);
  const newsPreview = newsMeta ? previewText(newsMeta) : null;
  const isNews = !isLiveNews && newsMeta !== null;
  // Sesli gönderi: medya listesinde 'audio' taşıyan normal gönderi.
  const voiceMedia =
    !isNews && !isLiveNews
      ? (post.media.find((item) => item.media_type === 'audio') ?? null)
      : null;
  const palette = newsCategoryPalette(newsMeta?.category_slug);
  const headlineColor = theme.scheme === 'light' ? '#000000' : theme.colors.text;
  const openReader = useCallback(() => {
    haptics.tap();
    router.push(`/post/${post.id}` as never);
  }, [post.id, router]);
  // Parmak karta değdiği anda haber gövdesi ve gönderi detayı istenir: yığın
  // geçişi ve detay modülünün yüklenmesi ağ turuyla örtüşür, okuyucu dolu açılır.
  const prefetchReader = useCallback(() => {
    prefetchPostDetail(queryClient, post.id);
    if (isNews) {
      prefetchNews(post.id, queryClient);
    }
  }, [isNews, post.id, queryClient]);
  const copyNewsLink = useCallback(async () => {
    await Clipboard.setStringAsync(
      isLiveNews ? liveNewsShareLink(post.id) : postShareLink(post.id),
    );
    haptics.success();
    Alert.alert('Bağlantı kopyalandı', 'Haber bağlantısı panoya kopyalandı.');
  }, [isLiveNews, post.id]);
  const openSource = useCallback(() => {
    if (!source?.url) return;
    haptics.tap();
    void openUrl(source.url);
  }, [source]);

  // Kaynak bilgisi ayrı şeritte gösterildiği için gövdedeki atıf satırları
  // kartta tekrarlanmaz (paylaşım metni yine tam gövdeyi kullanır).
  const bodyText = useMemo(
    () => (source?.url ? stripSourceLines(post.body) : post.body),
    [post.body, source?.url],
  );

  // Uzun gövdeler akışta katlanır; "Tümünü göster" durumu kart kimliğiyle
  // dış depoda tutulur (`post-body-expansion`). Eskiden her kart
  // `useIsFocused` abonesiydi: odak değişiminde context `memo`'yu delip
  // tüm kartları aynı anda render ediyordu. Şimdi blur'da ekran tek
  // seferde `clearPostBodyExpansions()` çağırır; yalnızca açık kartlar
  // snapshot değişimiyle render olur.
  const bodyExpanded = usePostBodyExpanded(post.id);
  const bodyCollapsible = !detail && (bodyText?.length ?? 0) > BODY_COLLAPSE_AT;
  const displayBody = useMemo(() => {
    if (!bodyText || detail || bodyExpanded || !bodyCollapsible) {
      return bodyText;
    }
    return `${bodyText.slice(0, BODY_COLLAPSE_AT).trimEnd()}…`;
  }, [bodyCollapsible, bodyExpanded, bodyText, detail]);

  const onLike = useCallback(() => {
    haptics.tap();
    onChange?.({
      ...post,
      liked: !post.liked,
      like_count: Math.max(0, post.like_count + (post.liked ? -1 : 1)),
    });
    toggleLike.mutate(post.id, {
      onError: () => onChange?.(post),
    });
  }, [onChange, post, toggleLike]);

  const onSave = useCallback(() => {
    haptics.tap();
    onChange?.({ ...post, saved: !post.saved });
    toggleSave.mutate(post.id, { onError: () => onChange?.(post) });
  }, [onChange, post, toggleSave]);

  const onShare = useCallback(async () => {
    haptics.tap();
    // Paylaşılan metin tek başına kaybolmasın: https bağlantısı her zaman
    // sonda durur, uygulama yüklüyse doğrudan gönderiye götürür.
    const link = isLiveNews ? liveNewsShareLink(post.id) : postShareLink(post.id);
    const snippet = shareSnippet(post.body);
    const outcome = await shareContent({
      title: `${authorName} · Trabzone`,
      message: `${authorName} (@${post.author_username}) Trabzone'da bir gönderi paylaştı.${
        snippet ? `\n\n${snippet}` : ''
      }\n\n${link}`,
      url: link,
    });
    // Sayaç yalnızca paylaşım gerçekten tamamlandığında artar. Önceden
    // paylaşım penceresi açılmadan (web'de hiç açılmıyordu) artırılıyordu.
    if (didShare(outcome)) {
      share.mutate(post.id);
    }
  }, [authorName, isLiveNews, post.author_username, post.body, post.id, share]);

  const confirmDelete = useCallback(() => {
    Alert.alert(
      isLiveNews ? 'Anlık haberi sil' : post.is_repost ? 'Alıntılamayı kaldır' : 'Gönderiyi sil',
      isLiveNews
        ? 'Bu gelişme akıştan, Reels’ten ve web sayfasından kaldırılacak. Emin misin?'
        : post.is_repost
          ? 'Alıntı paylaşımın silinecek; alıntılanan orijinal gönderi etkilenmez. Emin misin?'
          : 'Bu gönderi kalıcı olarak silinecek. Emin misin?',
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Sil',
          style: 'destructive',
          onPress: () => {
            if (isLiveNews) {
              removeLiveNews.mutate(post.id, {
                onSuccess: (result) => {
                  const paths = result.media.flatMap((item) =>
                    [item.storage_path, item.thumbnail_path].filter((path): path is string =>
                      Boolean(path),
                    ),
                  );
                  // Reels aynı fiziksel dosyayı paylaşır; ayrıca silinmez.
                  if (paths.length > 0) {
                    void removeMedia('posts', paths);
                  }
                  haptics.success();
                  onDeleted?.(post.id);
                },
                onError: (error) => Alert.alert('Silinemedi', error.message),
              });
              return;
            }
            remove.mutate(post.id, {
              onSuccess: () => onDeleted?.(post.id),
              onError: (error) => Alert.alert('Silinemedi', error.message),
            });
          },
        },
      ],
    );
  }, [isLiveNews, onDeleted, post.id, post.is_repost, remove, removeLiveNews]);

  const confirmBlock = useCallback(() => {
    Alert.alert(
      'Kullanıcıyı engelle',
      `@${post.author_username} kişisini engellediğinde gönderileri akışında görünmez.`,
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Engelle',
          style: 'destructive',
          onPress: () => router.push(`/profile/${post.author_username}` as never),
        },
      ],
    );
  }, [post.author_username, router]);

  if (blocked || (post.repost_of && (blockedIds?.includes(post.repost_of.author_id) ?? false))) {
    return null;
  }

  // Alıntı/yeniden paylaşım: kart alıntılayan kişinin gönderisi olarak
  // çizilir — avatarı, adı ve zamanı üstte; notu gövdede. Alıntılanan
  // gönderi çerçeveli gömülü kart olarak durur; başlığındaki yazar satırı
  // tıklanınca alıntılanan kişinin profiline gider. Beğeni/yorum gibi
  // etkileşimler kök gönderiye işlenir.
  if (post.is_repost) {
    const quoted = post.repost_of ?? null;
    if (!quoted) {
      return <RepostEmbed repost={post} />;
    }
    return (
      <View style={styles.card}>
        {post.pinned ? (
          <View style={styles.pinnedTagRow}>
            <Ionicons name="pin" size={12} color={theme.colors.textTertiary} />
            <AppText variant="caption" color="textTertiary">
              Sabitlendi
            </AppText>
          </View>
        ) : null}
        <View style={styles.head}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${authorName} profilini aç`}
            onPress={openProfile}
            onPressIn={prefetchAuthorProfile}
            style={styles.headPerson}
          >
            <Avatar uri={avatarUrl} name={authorName} size={42} recycleKey={post.author_id} />
            <View style={styles.headText}>
              <View style={styles.nameRow}>
                <AppText variant="bodyStrong" numberOfLines={1} style={styles.name}>
                  {authorName}
                </AppText>
                {post.author_is_verified ? (
                  <VerifiedBadge
                    name="checkmark-circle"
                    size={14}
                    color={theme.colors.primary}
                  />
                ) : null}
                {post.author_is_staff ? <StaffBadge size={14} /> : null}
                {post.author_is_founder ? (
                  <FounderBadge
                    size={14}
                    username={post.author_username}
                    displayName={authorName}
                  />
                ) : null}
                {post.author_is_supporter ? <SupporterBadge size={14} /> : null}
                {post.author_is_child_protected ? <ChildProtectedBadge /> : null}
              </View>
              <View style={styles.metaRow}>
                <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                  @{post.author_username}
                </AppText>
                <AppText variant="caption" color="textTertiary">
                  ·
                </AppText>
                <AppText variant="caption" color="textTertiary">
                  {formatRelativeTr(post.created_at)}
                </AppText>
                <AppText variant="caption" color="textTertiary">
                  ·
                </AppText>
                <Ionicons name="repeat-outline" size={12} color={theme.colors.textTertiary} />
                <AppText variant="caption" color="textTertiary">
                  alıntıladı
                </AppText>
              </View>
            </View>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Gönderi seçenekleri"
            hitSlop={8}
            onPress={() => setMenuOpen(true)}
            style={({ pressed }) => [styles.moreButton, { opacity: pressed ? 0.5 : 1 }]}
          >
            <Ionicons name="ellipsis-horizontal" size={18} color={theme.colors.textSecondary} />
          </Pressable>
        </View>
        {post.body?.trim() ? (
          <TaggedText variant="body" color={headlineColor} body={post.body} />
        ) : null}
        <View
          style={[
            styles.quoteEmbed,
            { borderColor: theme.colors.border, backgroundColor: theme.colors.surface },
          ]}
        >
          <PostCard
            post={quoted}
            detail={detail}
            onChange={(next) => onChange?.({ ...post, repost_of: next })}
            onDeleted={() => onDeleted?.(post.id)}
          />
        </View>

        {/* Alıntı menüsü: silme yalnızca bu repost satırına işler;
            `feed_delete_post` author_id kontrolü yapar — alıntılanan
            orijinal gönderiye asla dokunmaz. */}
        <ActionSheet
          visible={menuOpen}
          title="Alıntı"
          items={[
            ...(post.is_mine
              ? [
                  {
                    key: 'delete',
                    label: 'Alıntılamayı kaldır',
                    icon: 'trash-outline' as const,
                    destructive: true,
                  },
                ]
              : [
                  {
                    key: 'profile',
                    label: 'Profili görüntüle',
                    icon: 'person-outline' as const,
                  },
                  {
                    key: 'report',
                    label: 'Gönderiyi şikâyet et',
                    icon: 'flag-outline' as const,
                  },
                ]),
            ...(isAdmin
              ? post.pinned
                ? [
                    {
                      key: 'unpin',
                      label: 'Sabitlemeyi kaldır',
                      icon: 'pin-outline' as const,
                      description: 'Gönderiyi akışın başından kaldır',
                    },
                  ]
                : [
                    {
                      key: 'pin-1h',
                      label: 'Akışa sabitle · 1 saat',
                      icon: 'time-outline' as const,
                      description: 'Süre dolunca kendiliğinden düşer',
                    },
                    {
                      key: 'pin-24h',
                      label: 'Akışa sabitle · 1 gün',
                      icon: 'time-outline' as const,
                    },
                    {
                      key: 'pin-forever',
                      label: 'Akışa sabitle · süresiz',
                      icon: 'pin-outline' as const,
                    },
                  ]
              : []),
            { key: 'share', label: 'Bağlantıyı paylaş', icon: 'share-social-outline' as const },
          ]}
          onClose={() => setMenuOpen(false)}
          onSelect={(key) => {
            setMenuOpen(false);
            if (key === 'delete') {
              confirmDelete();
            } else if (key === 'pin-1h' || key === 'pin-24h' || key === 'pin-forever') {
              pinFeedPost.mutate(
                {
                  postId: post.id,
                  hours: key === 'pin-1h' ? 1 : key === 'pin-24h' ? 24 : null,
                },
                { onSuccess: () => haptics.success() },
              );
            } else if (key === 'unpin') {
              unpinFeedPost.mutate(post.id, { onSuccess: () => haptics.success() });
            } else if (key === 'profile') {
              openProfile();
            } else if (key === 'report') {
              afterSheetDismiss(() => {
                openReport({
                  targetType: 'post',
                  targetId: post.id,
                  targetLabel: post.body?.slice(0, 60) || 'Alıntı',
                });
              });
            } else if (key === 'share') {
              afterSheetDismiss(() => void onShare());
            }
          }}
        />
      </View>
    );
  }

  return (
    <View style={styles.card}>
      {post.pinned ? (
        <View style={styles.pinnedTagRow}>
          <Ionicons name="pin" size={12} color={theme.colors.textTertiary} />
          <AppText variant="caption" color="textTertiary">
            Sabitlendi
          </AppText>
        </View>
      ) : null}
      <View style={styles.head}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${authorName} profilini aç`}
          onPress={openProfile}
          onPressIn={prefetchAuthorProfile}
          style={styles.headPerson}
        >
          <Avatar uri={avatarUrl} name={authorName} size={42} recycleKey={post.author_id} />
          <View style={styles.headText}>
            <View style={styles.nameRow}>
              <AppText variant="bodyStrong" numberOfLines={1} style={styles.name}>
                {authorName}
              </AppText>
              {post.author_is_verified ? (
                <VerifiedBadge name="checkmark-circle" size={14} color={theme.colors.primary} />
              ) : null}
              {post.author_is_staff ? <StaffBadge size={14} /> : null}
              {post.author_is_founder ? (
                <FounderBadge size={14} username={post.author_username} displayName={authorName} />
              ) : null}
              {post.author_is_supporter ? <SupporterBadge size={14} /> : null}
              {post.author_is_child_protected ? <ChildProtectedBadge /> : null}
            </View>
            <View style={styles.metaRow}>
              <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                @{post.author_username}
              </AppText>
              <AppText variant="caption" color="textTertiary">
                ·
              </AppText>
              <AppText variant="caption" color="textTertiary">
                {formatRelativeTr(post.created_at)}
              </AppText>
              {isLiveNews && liveNews?.district ? (
                <>
                  <AppText variant="caption" color="textTertiary">
                    ·
                  </AppText>
                  <Ionicons name="location-outline" size={12} color={theme.colors.textTertiary} />
                  <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                    {liveNews.district}
                  </AppText>
                </>
              ) : post.city ? (
                <>
                  <AppText variant="caption" color="textTertiary">
                    ·
                  </AppText>
                  <Ionicons name="location-outline" size={12} color={theme.colors.textTertiary} />
                  <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                    {post.city}
                  </AppText>
                </>
              ) : null}
              {post.visibility === 'followers' ? (
                <Ionicons name="people-outline" size={13} color={theme.colors.textTertiary} />
              ) : null}
              {PLATFORM_LABEL ? (
                <>
                  <AppText variant="caption" color="textTertiary">
                    ·
                  </AppText>
                  <AppText variant="caption" color="textTertiary">
                    {PLATFORM_LABEL}
                  </AppText>
                </>
              ) : null}
            </View>
          </View>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Gönderi seçenekleri"
          hitSlop={8}
          onPressIn={preloadShareCard}
          onPress={() => {
            preloadShareCard();
            setMenuOpen(true);
          }}
          style={({ pressed }) => [styles.moreButton, { opacity: pressed ? 0.5 : 1 }]}
        >
          <Ionicons name="ellipsis-horizontal" size={18} color={theme.colors.textSecondary} />
        </Pressable>
      </View>

      {post.is_repost ? <RepostEmbed repost={post} /> : null}

      {isLiveNews && liveNews ? (
        <Pressable
          accessibilityRole={detail ? undefined : 'button'}
          accessibilityLabel={detail ? undefined : `${liveNews.title} — anlık gelişmeyi aç`}
          disabled={detail}
          onPressIn={detail ? undefined : prefetchReader}
          onPress={detail ? undefined : openReader}
          style={styles.newsText}
        >
          <View style={styles.chipRow}>
            <View style={[styles.chip, { backgroundColor: theme.colors.primarySoft }]}>
              <Ionicons name="radio-outline" size={11} color={theme.colors.primaryDeep} />
              <AppText variant="caption" color="primaryDeep">
                Vatandaş Paylaşımı
              </AppText>
            </View>
            <View style={[styles.chip, styles.chipNeutral, { borderColor: theme.colors.border }]}>
              <AppText variant="caption" color="textSecondary">
                {categoryLabel(liveNews.category)}
              </AppText>
            </View>
            {liveNews.district ? (
              <View style={[styles.chip, styles.chipNeutral, { borderColor: theme.colors.border }]}>
                <Ionicons name="location-outline" size={11} color={theme.colors.textSecondary} />
                <AppText variant="caption" color="textSecondary">
                  {liveNews.district}
                </AppText>
              </View>
            ) : null}
            <LiveNewsVerificationPill meta={liveNews} />
          </View>

          <AppText
            variant="h2"
            color={headlineColor}
            style={styles.newsTitle}
            numberOfLines={detail ? undefined : 4}
          >
            {liveNews.title}
          </AppText>

          {liveNews.summary ? (
            <AppText
              variant="h2"
              color={headlineColor}
              style={styles.newsSummary}
              numberOfLines={detail ? undefined : 4}
            >
              {liveNews.summary}
            </AppText>
          ) : null}

          {liveNews.moderation_status === 'pending' ? (
            <View style={[styles.liveNotice, { backgroundColor: theme.colors.warningSoft }]}>
              <Ionicons name="time-outline" size={13} color={theme.colors.warning} />
              <AppText variant="caption" color="textSecondary" style={styles.liveNoticeText}>
                Güvenlik kontrolü sürüyor. Editör onayından sonra akışta herkese görünür.
              </AppText>
            </View>
          ) : liveNews.verification_note &&
            (liveNews.verification_status === 'corrected' ||
              liveNews.verification_status === 'unverified') ? (
            <View style={[styles.liveNotice, { backgroundColor: theme.colors.surfaceMuted }]}>
              <Ionicons
                name="information-circle-outline"
                size={13}
                color={theme.colors.textSecondary}
              />
              <AppText variant="caption" color="textSecondary" style={styles.liveNoticeText}>
                Editör notu: {liveNews.verification_note}
              </AppText>
            </View>
          ) : null}

          {detail ? null : (
            <View style={styles.readMoreRow}>
              <AppText variant="label" color="primary">
                Gelişmeyi aç
              </AppText>
              <Ionicons name="arrow-forward" size={15} color={theme.colors.primary} />
            </View>
          )}
        </Pressable>
      ) : isNews && newsMeta ? (
        <Pressable
          accessibilityRole={detail ? undefined : 'button'}
          accessibilityLabel={detail ? undefined : `${newsMeta.title} — haberi oku`}
          disabled={detail}
          onPressIn={detail ? undefined : prefetchReader}
          onPress={detail ? undefined : openReader}
          style={styles.newsText}
        >
          <View style={styles.chipRow}>
            {newsMeta.category_name ? (
              <View style={[styles.chip, { backgroundColor: palette.soft }]}>
                <AppText variant="caption" color={palette.accent}>
                  {newsMeta.category_name}
                </AppText>
              </View>
            ) : null}
            {newsMeta.district ? (
              <View style={[styles.chip, styles.chipNeutral, { borderColor: theme.colors.border }]}>
                <Ionicons name="location-outline" size={11} color={theme.colors.textSecondary} />
                <AppText variant="caption" color="textSecondary">
                  {newsMeta.district}
                </AppText>
              </View>
            ) : null}
            {newsFormatLabel(newsMeta.body_format) ? (
              <AppText variant="caption" color="textTertiary">
                {newsFormatLabel(newsMeta.body_format)}
              </AppText>
            ) : null}
          </View>

          <AppText
            variant="h2"
            color={headlineColor}
            style={styles.newsTitle}
            numberOfLines={detail ? undefined : 4}
          >
            {newsMeta.title}
          </AppText>

          {newsMeta.spot ? (
            <AppText
              variant="h2"
              color={headlineColor}
              style={styles.newsSummary}
              numberOfLines={detail ? undefined : 3}
            >
              {newsMeta.spot}
            </AppText>
          ) : null}

          {newsPreview && newsPreview !== newsMeta.spot ? (
            <AppText
              variant="h2"
              color={headlineColor}
              style={styles.newsSummary}
              numberOfLines={
                detail ? undefined : Math.min(Math.max(newsMeta.preview_lines ?? 4, 2), 6)
              }
            >
              {newsPreview}
            </AppText>
          ) : null}

          {detail ? null : (
            <View style={styles.readMoreRow}>
              <AppText variant="label" color="primary">
                Devamını Oku
              </AppText>
              <Ionicons name="arrow-forward" size={15} color={theme.colors.primary} />
            </View>
          )}

          {newsMeta.source_count && newsMeta.source_count > 1 ? (
            <View style={styles.aiRow}>
              <Ionicons name="link-outline" size={12} color={theme.colors.textTertiary} />
              <AppText variant="caption" color="textTertiary">
                {newsMeta.source_count} kaynak
              </AppText>
            </View>
          ) : null}
        </Pressable>
      ) : isLiveNews ? null : bodyText ? (
        <View>
          <TaggedText variant="body" color={headlineColor} body={displayBody ?? ''}>
            {post.is_edited ? (
              <AppText variant="caption" color="textTertiary">
                {'  '}(düzenlendi)
              </AppText>
            ) : null}
          </TaggedText>
          {bodyCollapsible ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={bodyExpanded ? 'Metni daralt' : 'Metnin tamamını göster'}
              onPress={() => {
                haptics.tap();
                togglePostBodyExpanded(post.id);
              }}
              style={({ pressed }) => [
                styles.readMoreRow,
                { opacity: pressed ? 0.6 : 1 },
              ]}
            >
              <AppText variant="label" color="primary">
                {bodyExpanded ? 'Daha az' : 'Tümünü göster'}
              </AppText>
              <Ionicons
                name={bodyExpanded ? 'chevron-up' : 'chevron-down'}
                size={15}
                color={theme.colors.primary}
              />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {tagsOn && ((post.topics?.length ?? 0) > 0 || post.location) ? (
        <View style={styles.postTagsRow}>
          {(post.topics ?? []).map((topic) => (
            <Pressable
              key={topic.id}
              accessibilityRole="button"
              accessibilityLabel={`${topic.name} konusunu aç`}
              onPress={() => {
                haptics.tap();
                router.push(`/category/${topic.slug}` as never);
              }}
              style={({ pressed }) => [
                styles.postTagChip,
                {
                  backgroundColor: theme.colors.primarySoft,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}
            >
              <Ionicons
                name={(topic.icon ?? 'pricetag-outline') as never}
                size={12}
                color={theme.colors.primaryDeep}
              />
              <AppText variant="caption" color="primaryDeep" numberOfLines={1}>
                {topic.name}
              </AppText>
            </Pressable>
          ))}
          {post.location?.name ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${post.location.name} konumunu aç`}
              onPress={() => {
                haptics.tap();
                router.push(
                  `/location/${post.location!.kind}/${post.location!.id}` as never,
                );
              }}
              style={({ pressed }) => [
                styles.postTagChip,
                {
                  backgroundColor: theme.colors.surfaceMuted,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}
            >
              <Ionicons name="location-outline" size={12} color={theme.colors.textSecondary} />
              <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                {post.location.name}
              </AppText>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {isLiveNews ? (
        <LiveNewsMediaBlock media={post.media} postId={post.id} onOpen={openViewer} />
      ) : isNews ? (
        <NewsMediaBlock
          media={post.media}
          postId={post.id}
          preferContain={Boolean(source?.url)}
          onOpen={openViewer}
        />
      ) : voiceMedia ? (
        <View>
          <View style={[styles.voiceBadge, { backgroundColor: theme.colors.primarySoft }]}>
            <Ionicons name="mic" size={11} color={theme.colors.primaryDeep} />
            <AppText variant="caption" color="primaryDeep">
              Sesli gönderi
            </AppText>
          </View>
          <VoicePostCard
            mediaId={voiceMedia.id}
            uri={publicMediaUrl('posts', voiceMedia.storage_path) ?? ''}
            waveform={voiceMedia.waveform}
            durationMs={voiceMedia.duration_ms}
          />
        </View>
      ) : (
        <PostMediaBlock
          media={post.media}
          postId={post.id}
          onOpen={openViewer}
          onExpandVideo={handleExpandVideo}
          presentedPostId={expandedVideo?.postId ?? null}
          forceActiveVideo={detail}
        />
      )}

      {source?.url ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`${source.name} — orijinal haberi tarayıcıda aç`}
          onPress={openSource}
          style={({ pressed }) => [
            styles.sourceCard,
            {
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surfaceMuted,
              opacity: pressed ? 0.72 : 1,
            },
          ]}
        >
          {source.logo_url ? (
            <AppImage
              source={{ uri: source.logo_url }}
              style={styles.sourceLogo}
              contentFit="contain"
              recycleKey={`src-${post.id}`}
            />
          ) : (
            <View
              style={[
                styles.sourceLogo,
                styles.sourceLogoFallback,
                { borderColor: theme.colors.border },
              ]}
            >
              <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                {(source.name || '?').trim().charAt(0).toUpperCase()}
              </AppText>
            </View>
          )}
          <View style={styles.sourceText}>
            <View style={styles.sourceNameRow}>
              <AppText variant="bodyStrong" numberOfLines={1} style={styles.sourceName}>
                {source.name}
              </AppText>
              {source.verified ? (
                <VerifiedBadge name="checkmark-circle" size={13} color={theme.colors.primary} />
              ) : null}
            </View>
            <AppText variant="caption" color="textTertiary" numberOfLines={1}>
              {source.author
                ? `Haber: ${source.author}`
                : source.domain
                  ? `${source.domain} · orijinal habere git`
                  : 'Orijinal habere git'}
            </AppText>
          </View>
          <Ionicons name="open-outline" size={16} color={theme.colors.textTertiary} />
        </Pressable>
      ) : null}

      <View style={styles.actions}>
        <ActionButton
          icon="heart-outline"
          activeIcon="heart"
          label={post.like_count > 0 ? String(post.like_count) : 'Beğen'}
          active={post.liked}
          tone={post.liked ? 'danger' : 'default'}
          onPress={onLike}
          onLongPress={() => setLikersOpen(true)}
        />
        <ActionButton
          icon={post.comments_locked ? 'lock-closed-outline' : 'chatbubble-outline'}
          label={post.comment_count > 0 ? String(post.comment_count) : 'Yorum'}
          accessibilityLabel={post.comments_locked ? 'Yorumlar kapalı' : 'Yorumlar'}
          onPressIn={handleCommentsPressIn}
          onPress={openComments}
        />
        {/* Uygulama içi paylaşım: akış/hikâye/mesaj paneli.
            Dış paylaşıım (bağlantı) 3 nokta menüsündeki "Bağlantıyı paylaş"
            ile aynı işi yaptığı için aksiyon satırında tekrar edilmez. */}
        <ActionButton
          icon="paper-plane-outline"
          label={post.share_count > 0 ? String(post.share_count) : ''}
          accessibilityLabel="Gönder"
          onPress={() => {
            haptics.tap();
            openInAppShare({ kind: 'post', post });
          }}
        />
        {/* Pasif metrik: yeni buton eklemez, beğeni/yorum/paylaşım ile aynı satırda. */}
        <ViewCount type="post" id={post.id} initial={post.view_count} />
        <View style={styles.actionSpacer} />
        <ActionButton
          icon="bookmark-outline"
          activeIcon="bookmark"
          label=""
          active={post.saved}
          onPress={onSave}
        />
      </View>

      {/* Ağır katmanlar yalnızca açıldığında değerlendirilir; akış ilk karede
          FlashList/medya görüntüleyici kodunu yüklemek zorunda kalmaz. İlk
          açılıştan sonra bağlı kalırlar ki kapanış animasyonu kesilmesin. */}
      {viewerOpen && ViewerCmp ? (
        <ViewerCmp
          visible={viewerOpen}
          media={media}
          startIndex={viewerIndex}
          onClose={() => setViewerOpen(false)}
          // Instagram davranışı: fotoğrafın dışındaki boşluğa dokunmak görüntüleyiciyi kapatır.
          closeOnBackdropPress
        />
      ) : null}

      {expandedVideo ? (
        <FeedVideoOverlay payload={expandedVideo} onClosed={() => setExpandedVideo(null)} />
      ) : null}

      {commentsReady ? (
        <Suspense fallback={null}>
          <LazyCommentsSheet
            visible={commentsOpen}
            postId={post.id}
            commentCount={post.comment_count}
            commentsLocked={Boolean(post.comments_locked) && !post.is_mine}
            onClose={() => setCommentsOpen(false)}
          />
        </Suspense>
      ) : null}

      <PostLikersSheet postId={post.id} visible={likersOpen} onClose={() => setLikersOpen(false)} />

      <ActionSheet
        visible={menuOpen}
        title="Gönderi"
        items={[
          ...(post.is_mine
            ? [
                {
                  key: 'edit',
                  label: isLiveNews ? 'Anlık haberi düzenle' : 'Gönderiyi düzenle',
                  icon: 'create-outline' as const,
                },
                ...(mentionsOn && post.media.some((item) => item.media_type === 'image')
                  ? [
                      {
                        key: 'tag-people',
                        label: 'Kişileri etiketle',
                        icon: 'person-add-outline' as const,
                        description: 'Görsel üzerine dokunup kişi seç',
                      },
                    ]
                  : []),
                {
                  key: 'stats',
                  label: 'İçerik istatistikleri',
                  icon: 'eye-outline' as const,
                  description: 'Tekil görüntüleme, beğeni ve yorum özeti',
                },
                {
                  key: 'comments-lock',
                  label: post.comments_locked ? 'Yorumları aç' : 'Yorumları kapat',
                  icon: post.comments_locked
                    ? ('chatbubble-outline' as const)
                    : ('lock-closed-outline' as const),
                  description: post.comments_locked
                    ? 'Herkes yeniden yorum yazabilir'
                    : 'Senin dışında kimse yorum yazamaz',
                },
                {
                  key: 'delete',
                  label: 'Gönderiyi sil',
                  icon: 'trash-outline' as const,
                  destructive: true,
                },
              ]
            : [
                ...(isAdmin
                  ? [
                      {
                        key: 'stats',
                        label: 'İçerik istatistikleri',
                        icon: 'eye-outline' as const,
                        description: 'Tekil görüntüleme ve görüntüleyenler',
                      },
                    ]
                  : []),
                { key: 'profile', label: 'Profili görüntüle', icon: 'person-outline' as const },
                { key: 'report', label: 'Gönderiyi şikâyet et', icon: 'flag-outline' as const },
                ...(canModerate
                  ? [
                      {
                        key: 'moderate',
                        label: 'Moderasyon',
                        icon: 'shield-half-outline' as const,
                        description: 'İçerik kaldırma ve hesap yaptırımı',
                      },
                    ]
                  : []),
                {
                  key: 'block',
                  label: 'Kullanıcıyı engelle',
                  icon: 'ban-outline' as const,
                  destructive: true,
                },
              ]),
          ...(isAdmin
            ? post.pinned
              ? [
                  {
                    key: 'unpin',
                    label: 'Sabitlemeyi kaldır',
                    icon: 'pin-outline' as const,
                    description: 'Gönderiyi akışın başından kaldır',
                  },
                ]
              : [
                  {
                    key: 'pin-1h',
                    label: 'Akışa sabitle · 1 saat',
                    icon: 'time-outline' as const,
                    description: 'Süre dolunca kendiliğinden düşer',
                  },
                  {
                    key: 'pin-24h',
                    label: 'Akışa sabitle · 1 gün',
                    icon: 'time-outline' as const,
                  },
                  {
                    key: 'pin-forever',
                    label: 'Akışa sabitle · süresiz',
                    icon: 'pin-outline' as const,
                  },
                ]
            : []),
          { key: 'share', label: 'Bağlantıyı paylaş', icon: 'share-social-outline' as const },
          ...(canShareCard
            ? [{ key: 'card', label: 'Görsel kart olarak paylaş', icon: 'image-outline' as const }]
            : []),
          ...(isNews
            ? [
                {
                  key: 'save',
                  label: post.saved ? 'Kaydı kaldır' : 'Haberi kaydet',
                  icon: 'bookmark-outline' as const,
                },
                {
                  key: 'copy',
                  label: 'Bağlantıyı kopyala',
                  icon: 'link-outline' as const,
                },
                ...(source?.url
                  ? [
                      {
                        key: 'source',
                        label: 'Kaynağı görüntüle',
                        icon: 'open-outline' as const,
                      },
                    ]
                  : []),
              ]
            : []),
        ]}
        onClose={() => setMenuOpen(false)}
        onSelect={(key) => {
          setMenuOpen(false);
          if (key === 'delete') {
            confirmDelete();
          } else if (key === 'edit') {
            router.push(
              (isLiveNews
                ? `/compose/live-news?postId=${post.id}`
                : `/compose/post?postId=${post.id}`) as never,
            );
          } else if (key === 'stats') {
            afterSheetDismiss(() => setStatsOpen(true));
          } else if (key === 'tag-people') {
            afterSheetDismiss(() => setTagEditorOpen(true));
          } else if (key === 'profile') {
            openProfile();
          } else if (key === 'report') {
            afterSheetDismiss(() => {
              openReport({
                targetType: 'post',
                targetId: post.id,
                targetLabel: post.body?.slice(0, 60) || 'Gönderi',
              });
            });
          } else if (key === 'moderate') {
            afterSheetDismiss(() =>
              setModTarget({
                kind: 'post',
                id: post.id,
                label: post.body?.slice(0, 60) || 'Gönderi',
                ownerId: post.author_id,
                ownerName: `@${post.author_username}`,
              }),
            );
          } else if (key === 'block') {
            confirmBlock();
          } else if (key === 'pin-1h' || key === 'pin-24h' || key === 'pin-forever') {
            pinFeedPost.mutate(
              {
                postId: post.id,
                hours: key === 'pin-1h' ? 1 : key === 'pin-24h' ? 24 : null,
              },
              { onSuccess: () => haptics.success() },
            );
          } else if (key === 'unpin') {
            unpinFeedPost.mutate(post.id, { onSuccess: () => haptics.success() });
          } else if (key === 'comments-lock') {
            setCommentsLocked.mutate(
              { postId: post.id, locked: !post.comments_locked },
              { onSuccess: () => haptics.success() },
            );
          } else if (key === 'share') {
            // Paylaşım sayfası ActionSheet kapanırken açılamaz; diğer
            // sunumlar gibi kapanış animasyonu bitene kadar beklenir.
            afterSheetDismiss(() => void onShare());
          } else if (key === 'card') {
            afterSheetDismiss(openShareCard);
          } else if (key === 'save') {
            onSave();
          } else if (key === 'copy') {
            void copyNewsLink();
          } else if (key === 'source') {
            // Menü kapanırken aynı karede tarayıcı kartını açmak kartın açılıp
            // anında kapanmasına ("sönmesine") yol açıyordu.
            afterSheetDismiss(openSource);
          }
        }}
      />

      {post.is_mine || isAdmin ? (
        <ContentStatsSheet
          visible={statsOpen}
          onClose={() => setStatsOpen(false)}
          type="post"
          id={post.id}
          title={post.body?.slice(0, 80) || 'Gönderi'}
        />
      ) : null}

      <ModerationSheet target={modTarget} onClose={() => setModTarget(null)} />

      {tagEditorOpen && mentionsOn ? (
        <MediaTagEditor
          visible={tagEditorOpen}
          media={post.media}
          onClose={() => setTagEditorOpen(false)}
        />
      ) : null}

      {cardReady && CardStudioCmp ? (
        <CardStudioCmp
          key={cardOpen ? 'open' : 'closed'}
          visible={cardOpen}
          postId={post.id}
          post={post}
          onClose={() => setCardOpen(false)}
        />
      ) : null}

      {/* Stüdyo chunk'ı hâlâ yüklenirken boş ekran yerine bekleme katmanı:
          aksi halde dokunuş "hiçbir şey olmuyor" gibi görünüyordu. */}
      {cardOpen && !CardStudioCmp ? (
        <Modal visible transparent animationType="fade" onRequestClose={() => setCardOpen(false)}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Kapat"
            onPress={() => setCardOpen(false)}
            style={styles.cardLoading}
          >
            <ActivityIndicator color={theme.colors.primary} />
            <AppText variant="caption" color="textSecondary">
              Kart hazırlanıyor…
            </AppText>
          </Pressable>
        </Modal>
      ) : null}
    </View>
  );
});

/** Yeniden paylaşımın kaynak gönderi kartı; kaynak silindiyse bilgilendirme gösterir. */
function RepostEmbed({ repost }: { repost: FeedPost }) {
  const { theme } = useTheme();
  const router = useRouter();
  const source = repost.repost_of ?? null;

  if (!source) {
    return (
      <View
        style={[
          styles.repostCard,
          { backgroundColor: theme.colors.surfaceMuted, borderColor: theme.colors.border },
        ]}
      >
        <Ionicons name="repeat-outline" size={14} color={theme.colors.textTertiary} />
        <AppText variant="caption" color="textTertiary">
          Paylaşılan gönderi artık mevcut değil
        </AppText>
      </View>
    );
  }

  const sourceName =
    `${source.author_first_name ?? ''} ${source.author_last_name ?? ''}`.trim() ||
    `@${source.author_username}`;
  const thumb = source.media?.[0];
  const thumbPath = thumb
    ? thumb.media_type === 'video'
      ? (thumb.thumbnail_path ?? thumb.storage_path)
      : thumb.storage_path
    : null;
  const thumbUrl = publicMediaUrl('posts', thumbPath);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Orijinal gönderiyi aç"
      onPress={() => router.push(`/post/${source.id}` as never)}
      style={({ pressed }) => [
        styles.repostCard,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
          opacity: pressed ? 0.75 : 1,
        },
      ]}
    >
      <View style={styles.repostTagRow}>
        <Ionicons name="repeat-outline" size={13} color={theme.colors.textSecondary} />
        <AppText variant="caption" color="textSecondary">
          Yeniden paylaşıldı
        </AppText>
      </View>
      <View style={styles.repostInner}>
        <View style={styles.repostHead}>
          <Avatar
            uri={mediaPublicUrl('avatar', source.author_avatar_path)}
            name={sourceName}
            size={26}
          />
          <View style={styles.repostHeadText}>
            <AppText variant="caption" color="text" numberOfLines={1}>
              {sourceName}
            </AppText>
            <AppText variant="caption" color="textTertiary" numberOfLines={1}>
              @{source.author_username}
            </AppText>
          </View>
          <Ionicons name="open-outline" size={14} color={theme.colors.textTertiary} />
        </View>
        {source.body ? (
          <AppText variant="caption" color="textSecondary" numberOfLines={3}>
            {source.body}
          </AppText>
        ) : null}
        {thumbUrl ? (
          <AppImage
            source={{ uri: thumbUrl }}
            style={styles.repostThumb}
            contentFit="cover"
            transition={120}
            recycleKey={`repost-${source.id}`}
          />
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { paddingVertical: 14, gap: 10 },
  repostCard: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    gap: 8,
  },
  repostTagRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  pinnedTagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 2,
  },
  repostTagRowTop: { paddingTop: 10, paddingBottom: 2 },
  repostQuoteBody: { paddingBottom: 4 },
  quoteEmbed: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    paddingHorizontal: 10,
    overflow: 'hidden',
  },
  repostInner: { gap: 8 },
  repostHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  repostHeadText: { flex: 1, gap: 0 },
  repostThumb: {
    width: '100%',
    height: 140,
    borderRadius: 10,
    backgroundColor: 'rgba(127,127,127,0.12)',
  },
  postTagsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  postTagChip: {
    alignItems: 'center',
    borderRadius: 12,
    flexDirection: 'row',
    gap: 4,
    maxWidth: '70%',
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headPerson: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  headText: { flex: 1, gap: 2 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  name: { flexShrink: 1 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 4, flexWrap: 'wrap' },
  moreButton: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
  cardLoading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  singleMedia: { width: '100%', overflow: 'hidden' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  gridCell: { width: '49%', overflow: 'hidden' },
  gridVideoIcon: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(9,14,28,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoBadge: {
    position: 'absolute',
    left: 10,
    bottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(9,14,28,0.55)',
  },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 18, paddingTop: 2 },
  sourceCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  sourceLogo: { width: 30, height: 30, borderRadius: 8, backgroundColor: '#FFFFFF' },
  sourceLogoFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  sourceText: { flex: 1, gap: 1 },
  sourceNameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  sourceName: { flexShrink: 1 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 32 },
  actionSpacer: { flex: 1 },
  newsText: { gap: 8 },
  chipRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  chipNeutral: { borderWidth: StyleSheet.hairlineWidth, backgroundColor: 'transparent' },
  voiceBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    marginBottom: 8,
  },
  verificationPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  liveNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
  },
  liveNoticeText: { flex: 1, lineHeight: 16 },
  newsTitle: { letterSpacing: -0.3 },
  newsSummary: { lineHeight: 26 },
  readMoreRow: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingTop: 2 },
  aiRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  newsMedia: { width: '100%', overflow: 'hidden' },
  // Haber görseli kutusuz durur: kenarlar saydam, yalnızca yuvarlatılmış
  // görselin kendisi görünür (X'teki medya yerleşimi gibi).
  newsMediaWrap: { width: '100%' },
  newsVideo: { width: '100%', overflow: 'hidden' },
  containBadge: {
    position: 'absolute',
    right: 10,
    top: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  mediaCountBadge: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(9,14,28,0.55)',
  },
});
