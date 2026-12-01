import Ionicons from '@expo/vector-icons/Ionicons';
import { useEvent } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useRef, useState } from 'react';
import {
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppImage, AppText, Avatar, TextField } from '@/components/ui';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useIsAdmin } from '@/features/profile/hooks/use-my-profile';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import {
  useAddVideoComment,
  useDeleteVideoComment,
  useEditVideoComment,
  useShareVideo,
  useToggleVideoLike,
  useToggleVideoSave,
  useVideo,
  useVideoComments,
  useVideos,
} from '../hooks/use-videos';
import { VideoViewersSheet } from './VideoViewersSheet';
import type { VideoCard, VideoComment } from '../types';
import { videoCoverUrl, videoFileUrl } from '../services/video-service';

function formatDuration(ms: number | null): string {
  if (!ms) {
    return '';
  }
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}

function authorName(video: VideoCard): string {
  const profile = video.profile;
  return (
    [profile?.first_name, profile?.last_name].filter(Boolean).join(' ').trim() ||
    profile?.username ||
    'Kullanıcı'
  );
}

/**
 * Akış üstündeki "şeffaf pencere": önerilen ilk uzun videoyu 16:9 kart
 * içinde sessiz önizleme olarak oynatır. Dokununca native tam ekran
 * oynatıcı açılır — yatay videolar çevrilince yatay, dikeyler dikey
 * izlenir (orientation: 'default'). Oynatıcı kart mount olur olmaz
 * arabelleğe almaya başlar; tam ekrana geçiş beklemeden başlar.
 */
export function FeaturedVideoWindow() {
  const { theme } = useTheme();
  const videos = useVideos({ sort: 'recommended', limit: 1 });
  const video = videos.data?.pages[0]?.items[0] ?? null;

  if (!video) {
    return null;
  }

  return <FeaturedVideoCard video={video} theme={theme} />;
}

function FeaturedVideoCard({
  video,
  theme,
}: {
  video: VideoCard;
  theme: ReturnType<typeof useTheme>['theme'];
}) {
  const [expanded, setExpanded] = useState(false);
  const [fsReady, setFsReady] = useState(false);
  const [muted, setMuted] = useState(true);
  const uri = videoFileUrl(video);

  const player = useVideoPlayer(uri ?? '', (instance) => {
    instance.muted = true;
    instance.loop = true;
    instance.play();
  });
  const { status } = useEvent(player, 'statusChange', { status: player.status });
  const ready = status === 'readyToPlay';
  const cover = videoCoverUrl(video);
  const duration = formatDuration(video.duration_ms);

  const openFullscreen = () => {
    haptics.tap();
    // Önizleme sessiz + döngüsel; tam ekran kendi sesli player'ıyla açılır.
    // Önizleme player'ı duraklatılır ki iki akış aynı anda oynamasın.
     
    player.pause();
    setExpanded(true);
  };

  const closeFullscreen = () => {
    haptics.tap();
    setFsReady(false);
    setExpanded(false);
    // Önizleme sessiz döngüye geri döner.
     
    player.play();
  };

  const toggleMute = () => {
    haptics.selection();
    const next = !muted;
    setMuted(next);
    // eslint-disable-next-line react-hooks/immutability -- expo-video imperative player API
    player.muted = next;
    if (!player.playing) {
      player.play();
    }
  };

  return (
    <View style={styles.section}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${video.title} — tam ekran izle`}
        onPress={openFullscreen}
        style={({ pressed }) => [
          styles.card,
          {
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface,
            opacity: pressed ? 0.92 : 1,
          },
        ]}
      >
        <View style={styles.stage}>
          {!ready && cover ? (
            <AppImage source={{ uri: cover }} style={StyleSheet.absoluteFill} contentFit="cover" />
          ) : null}
          {uri ? (
            <VideoView
              player={player}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              nativeControls={false}
              allowsPictureInPicture={false}
            />
          ) : null}

          {/* Büyük oynat işareti: video hazır olana dek görünür */}
          {!ready ? (
            <View style={styles.centerOverlay} pointerEvents="none">
              <View style={styles.playBadge}>
                <Ionicons name="play" size={26} color="#fff" />
              </View>
            </View>
          ) : null}

          {/* Ses aç/kapat */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={muted ? 'Sesi aç' : 'Sesi kapat'}
            onPress={toggleMute}
            hitSlop={8}
            style={({ pressed }) => [
              styles.muteButton,
              {
                backgroundColor: 'rgba(0,0,0,0.55)',
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Ionicons
              name={muted ? 'volume-mute-outline' : 'volume-high-outline'}
              size={16}
              color="#fff"
            />
          </Pressable>

          {/* Alt bilgi şeridi */}
          <View style={styles.infoBar} pointerEvents="none">
            <View style={styles.infoText}>
              <AppText variant="bodyStrong" numberOfLines={1} style={{ color: '#fff' }}>
                {video.title}
              </AppText>
              <AppText variant="caption" numberOfLines={1} style={{ color: 'rgba(255,255,255,0.75)' }}>
                {authorName(video)}
                {duration ? ` · ${duration}` : ''}
              </AppText>
            </View>
            <View style={styles.fullscreenHint}>
              <Ionicons name="expand-outline" size={15} color="#fff" />
            </View>
          </View>
        </View>
      </Pressable>

      <Modal
        visible={expanded}
        animationType="none"
        statusBarTranslucent
        onShow={() => setFsReady(true)}
        onRequestClose={closeFullscreen}
      >
        {fsReady && expanded && uri ? (
          <FeaturedFullscreenPlayer
            video={video}
            uri={uri}
            title={video.title}
            portrait={(video.height ?? 1) > (video.width ?? 0)}
            onClose={closeFullscreen}
          />
        ) : null}
      </Modal>
    </View>
  );
}

/**
 * Tam ekran oynatıcı: kendi kapat ve döndürme düğmeleri var; native
 * kontroller (seek, ses, hız) VideoView içinden gelir. `landscape` açıkken
 * sahne 90° döner — kullanıcı telefonu fiziksel çevirince video ve
 * kontroller birlikte doğru durur.
 */
function formatCount(n: number): string {
  if (n >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(1).replace('.0', '')}M`;
  }
  if (n >= 1_000) {
    return `${(n / 1_000).toFixed(1).replace('.0', '')}B`;
  }
  return `${n}`;
}

function FeaturedFullscreenPlayer({
  video,
  uri,
  title,
  portrait,
  onClose,
}: {
  video: VideoCard;
  uri: string;
  title: string;
  portrait: boolean;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  // Yön algılama telefonun hareketine bağlı: ivmeölçer fiziksel yatay/dikey
  // durumu bildirir; kullanıcı döndürme düğmesiyle geçici olarak
  // değiştirebilir, telefon çevrilince algılama yeniden devralır.
  const [landscape, setLandscape] = useState(false);
  const [uiHidden, setUiHidden] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [viewersOpen, setViewersOpen] = useState(false);
  const isAdmin = useIsAdmin();
  const [uiNonce, setUiNonce] = useState(0);

  // Beğeni/kaydetme durumu için detay kaydı; liste kartında `liked` yok.
  const detail = useVideo(video.id);
  const toggleLike = useToggleVideoLike();
  const toggleSave = useToggleVideoSave();
  const shareVideo = useShareVideo();
  const d = detail.data;

  // Tam ekranın kendi player'ı: aynı URL'den ayrı örnek — önizleme
  // player'ıyla VideoView paylaşımı siyah ekran üretiyordu. Dosya
  // önbellekte olduğu için açılış anında olur.
  const player = useVideoPlayer(uri, (instance) => {
    instance.muted = false;
    instance.play();
  });
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });

  // Arayüz oynatma sırasında birkaç saniye sonra kendini gizler. Duraklayınca
  // veya yorum kartı açıkken her zaman görünür; kontrol kullanımı veya
  // "göster" düğmesi gizlemeyi sıfırlar.
  useEffect(() => {
    if (!isPlaying || commentsOpen) {
      return;
    }
    const timer = setTimeout(() => setUiHidden(true), 4500);
    return () => clearTimeout(timer);
  }, [isPlaying, commentsOpen, uiNonce]);

  const showUi = !uiHidden || !isPlaying || commentsOpen;

  // Yukarı kaydırma jesti (hikâye ile aynı): yalnızca kendi videosunda
  // "İzleyenler" kartını açar.
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const swipeUp = useRef(false);
  const onTouchStart = (event: { nativeEvent: { pageX: number; pageY: number } }) => {
    touchStart.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY };
    swipeUp.current = false;
  };
  const onTouchMove = (event: { nativeEvent: { pageX: number; pageY: number } }) => {
    const start = touchStart.current;
    if (start && start.y - event.nativeEvent.pageY > 50) {
      swipeUp.current = true;
    }
  };
  const onTouchEnd = (event: { nativeEvent: { pageX: number; pageY: number } }) => {
    const start = touchStart.current;
    touchStart.current = null;
    const wasSwipe = swipeUp.current;
    if (!start || !wasSwipe || !(d?.is_mine || isAdmin)) {
      return;
    }
    const dx = event.nativeEvent.pageX - start.x;
    const dy = event.nativeEvent.pageY - start.y;
    if (dy <= -80 && Math.abs(dx) <= 90) {
      haptics.tap();
      poke();
      setViewersOpen(true);
    }
  };

  const poke = () => {
    setUiHidden(false);
    setUiNonce((value) => value + 1);
  };

  const openComments = () => {
    haptics.tap();
    poke();
    setCommentsOpen(true);
  };

  useEffect(() => {
    return () => {
      player.release();
    };
  }, [player]);

  // Dikey modda sahne ekranın tamamını kaplar. `flex: 1` tek başına
  // yetmez: ebeveyn `alignItems: 'center'` olduğu için genişlik içerik kadar
  // daralıp siyah ekrana yol açıyordu — absoluteFill ile iki eksende de dolar.
  const stage = landscape
    ? {
        width: screenHeight,
        height: screenWidth,
        transform: [{ rotate: '90deg' as const }],
      }
    : { position: 'absolute' as const, top: 0, left: 0, right: 0, bottom: 0 };

  return (
    <View
      style={styles.fullscreen}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
    >
      <View style={styles.fullscreenCenter}>
        <View style={stage}>
          <VideoView
            player={player}
            style={StyleSheet.absoluteFill}
            // Dikey videolar contain'de bazı cihazlarda boş/siyah
            // kalıyor; cover ile tam ekran dolar (kenarlar kırpılır,
            // TikTok tarzı). Yataylar contain ile tam görünür.
            contentFit={portrait ? 'cover' : 'contain'}
            nativeControls
            allowsPictureInPicture={false}
          />
        </View>
      </View>

      {showUi ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Kapat"
            onPress={onClose}
            style={({ pressed }) => [
              styles.fsButton,
              { top: insets.top + 10, left: 14, opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <Ionicons name="chevron-down" size={22} color="#fff" />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={landscape ? 'Dikey görünüm' : 'Yatay görünüm'}
            onPress={() => {
              haptics.selection();
              setLandscape((value) => !value);
            }}
            style={({ pressed }) => [
              styles.fsButton,
              { top: insets.top + 10, right: 14, opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <Ionicons
              name={landscape ? 'phone-portrait-outline' : 'phone-landscape-outline'}
              size={20}
              color="#fff"
            />
          </Pressable>

          {/* Arayüzü gizle: oynatma sürerken düğmeler kaybolur.
              Yatay modda rayın üstünde ortalanır, dikeyde üst barda kalır. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Düğmeleri gizle"
            onPress={() => {
              haptics.selection();
              setUiHidden(true);
            }}
            style={({ pressed }) => [
              styles.fsButton,
              landscape
                ? {
                    bottom: insets.bottom + 122,
                    left: '50%',
                    marginLeft: -19,
                    opacity: pressed ? 0.7 : 1,
                  }
                : {
                    top: insets.top + 10,
                    right: 60,
                    opacity: pressed ? 0.7 : 1,
                  },
            ]}
          >
            <Ionicons name="eye-off-outline" size={19} color="#fff" />
          </Pressable>

          {/* Aksiyon rayı: dikeyde sağ kenar, yatayda altta yatay sıra. */}
          <View
            style={[
              styles.actionRail,
              landscape
                ? {
                    left: 0,
                    right: 0,
                    bottom: insets.bottom + 48,
                    flexDirection: 'row',
                    justifyContent: 'center',
                    gap: 22,
                  }
                : { right: 12, top: '50%', marginTop: -88 },
            ]}
            pointerEvents="box-none"
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={d?.liked ? 'Beğenmekten vazgeç' : 'Beğen'}
              onPress={() => {
                haptics.tap();
                poke();
                void toggleLike.mutateAsync(video.id);
              }}
              style={styles.railButton}
            >
              <View style={styles.railCircle}>
                <Ionicons
                  name={d?.liked ? 'heart' : 'heart-outline'}
                  size={20}
                  color={d?.liked ? '#ff4d6d' : '#fff'}
                />
              </View>
              <AppText variant="caption" style={styles.railCount}>
                {formatCount(d?.like_count ?? video.like_count)}
              </AppText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Yorumlar"
              onPress={openComments}
              style={styles.railButton}
            >
              <View style={styles.railCircle}>
                <Ionicons name="chatbubble-outline" size={19} color="#fff" />
              </View>
              <AppText variant="caption" style={styles.railCount}>
                {formatCount(d?.comment_count ?? video.comment_count)}
              </AppText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={d?.saved ? 'Kaydı kaldır' : 'Kaydet'}
              onPress={() => {
                haptics.tap();
                poke();
                void toggleSave.mutateAsync(video.id);
              }}
              style={styles.railButton}
            >
              <View style={styles.railCircle}>
                <Ionicons
                  name={d?.saved ? 'bookmark' : 'bookmark-outline'}
                  size={19}
                  color={d?.saved ? '#ffd166' : '#fff'}
                />
              </View>
              <AppText variant="caption" style={styles.railCount}>
                {formatCount(d?.save_count ?? video.save_count)}
              </AppText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Paylaş"
              onPress={() => {
                haptics.tap();
                poke();
                void shareVideo.mutateAsync(video.id).catch(() => undefined);
                void Share.share({
                  message: `${video.title}\nhttps://trabzoneapp.com/video/${video.id}`,
                }).catch(() => undefined);
              }}
              style={styles.railButton}
            >
              <View style={styles.railCircle}>
                <Ionicons name="share-social-outline" size={19} color="#fff" />
              </View>
              <AppText variant="caption" style={styles.railCount}>
                {formatCount(d?.share_count ?? video.share_count)}
              </AppText>
            </Pressable>
          </View>

          <View
            style={[
              styles.fsTitleWrap,
              { bottom: insets.bottom + (landscape ? 176 : 12) },
            ]}
            pointerEvents="none"
          >
            <AppText variant="caption" numberOfLines={1} style={{ color: 'rgba(255,255,255,0.8)' }}>
              {title} · {formatCount(video.view_count)} görüntülenme
            </AppText>
          </View>
        </>
      ) : (
        /* Arayüz gizliyken tek dokunuşluk geri getirme düğmesi. */
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Düğmeleri göster"
          onPress={() => {
            haptics.selection();
            poke();
          }}
          style={({ pressed }) => [
            styles.fsButton,
            {
              bottom: insets.bottom + 14,
              right: 14,
              opacity: pressed ? 0.7 : 1,
            },
          ]}
        >
          <Ionicons name="eye-outline" size={19} color="#fff" />
        </Pressable>
      )}

      <FsCommentsPanel
        videoId={commentsOpen ? video.id : null}
        locked={d?.comments_locked}
        onClose={() => setCommentsOpen(false)}
      />
      {d?.is_mine || isAdmin ? (
        <VideoViewersSheet
          videoId={viewersOpen ? video.id : null}
          visible={viewersOpen}
          onClose={() => setViewersOpen(false)}
        />
      ) : null}
    </View>
  );
}

/**
 * Tam ekran oynatıcı üstünde açılan yorum kartı: video oynamaya devam
 * ederken yorumlar okunur/yazılır; yanıt, düzenleme ve silme gönderi
 * yorumlarıyla aynı davranışı verir. Klavye panelin üstüne binmez.
 */
function FsCommentsPanel({
  videoId,
  locked,
  onClose,
}: {
  videoId: string | null;
  locked?: boolean;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const comments = useVideoComments(videoId, !!videoId);
  const addComment = useAddVideoComment();
  const editComment = useEditVideoComment();
  const deleteComment = useDeleteVideoComment();
  const [body, setBody] = useState('');
  const [replyTo, setReplyTo] = useState<VideoComment | null>(null);
  const [editing, setEditing] = useState<VideoComment | null>(null);
  const { height: windowHeight } = useWindowDimensions();
  const [kbHeight, setKbHeight] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      (event) => setKbHeight(event.endCoordinates.height),
    );
    const hide = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setKbHeight(0),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const send = async () => {
    const text = body.trim();
    if (!text || !videoId) {
      return;
    }
    haptics.tap();
    try {
      if (editing) {
        await editComment.mutateAsync({ commentId: editing.id, videoId, body: text });
        setEditing(null);
      } else {
        await addComment.mutateAsync({ videoId, body: text, parentId: replyTo?.id ?? null });
        setReplyTo(null);
      }
      setBody('');
    } catch {
      // Alan korunur; hata üst katmanda bildirilir.
    }
  };

  const name = (comment: VideoComment) =>
    [comment.profile?.first_name, comment.profile?.last_name].filter(Boolean).join(' ').trim() ||
    comment.profile?.username ||
    'Kullanıcı';

  const items = comments.data?.items ?? [];

  return (
    <View
      style={[
        styles.commentsPanel,
        {
          bottom: kbHeight,
          maxHeight: Math.max(200, Math.min(windowHeight * 0.62, windowHeight - kbHeight - 24)),
        },
      ]}
    >
      <View style={styles.commentsHead}>
        <AppText variant="bodyStrong" style={{ color: '#fff' }}>
          Yorumlar{comments.data ? ` · ${items.length}` : ''}
        </AppText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Yorumları kapat"
          onPress={() => {
            haptics.tap();
            onClose();
          }}
          style={styles.commentsClose}
        >
          <Ionicons name="close" size={16} color="#fff" />
        </Pressable>
      </View>
      <ScrollView style={styles.commentsList} keyboardShouldPersistTaps="handled">
        {items.length === 0 ? (
          <AppText variant="caption" color="textSecondary" align="center" style={styles.commentsEmpty}>
            {comments.isLoading ? 'Yükleniyor…' : 'İlk yorumu sen yaz.'}
          </AppText>
        ) : (
          items.map((comment) => (
            <View
              key={comment.id}
              style={[styles.commentRow, comment.parent_id ? styles.commentReply : null]}
            >
              <Avatar
                uri={mediaPublicUrl('avatar', comment.profile?.avatar_path)}
                name={name(comment)}
                size={28}
              />
              <View style={styles.commentText}>
                <AppText variant="caption" style={{ color: 'rgba(255,255,255,0.65)' }}>
                  {name(comment)}
                  {comment.is_edited ? ' · düzenlendi' : ''}
                </AppText>
                <AppText variant="body" style={{ color: '#fff' }}>
                  {comment.body}
                </AppText>
                <View style={styles.commentActions}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      haptics.tap();
                      setReplyTo(comment);
                      setEditing(null);
                    }}
                  >
                    <AppText variant="caption" style={{ color: 'rgba(255,255,255,0.75)' }}>
                      Yanıtla
                    </AppText>
                  </Pressable>
                  {comment.is_mine ? (
                    <>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => {
                          haptics.tap();
                          setEditing(comment);
                          setReplyTo(null);
                          setBody(comment.body);
                        }}
                      >
                        <AppText variant="caption" style={{ color: 'rgba(255,255,255,0.75)' }}>
                          Düzenle
                        </AppText>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Yorumu sil"
                        onPress={() => {
                          haptics.tap();
                          void deleteComment.mutateAsync({
                            commentId: comment.id,
                            videoId: comment.video_id,
                          });
                        }}
                      >
                        <AppText variant="caption" style={{ color: '#ff8a8a' }}>
                          Sil
                        </AppText>
                      </Pressable>
                    </>
                  ) : null}
                </View>
              </View>
            </View>
          ))
        )}
      </ScrollView>
      {locked ? (
        <AppText variant="caption" color="textSecondary" align="center" style={styles.commentsEmpty}>
          Bu videoda yorumlar kapalı.
        </AppText>
      ) : (
        <View style={[styles.commentComposer, { borderColor: 'rgba(255,255,255,0.16)' }]}>
          {editing ? (
            <View style={styles.commentBanner}>
              <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                Yorumu düzenleniyor
              </AppText>
              <Pressable
                onPress={() => {
                  setEditing(null);
                  setBody('');
                }}
                accessibilityRole="button"
              >
                <Ionicons name="close" size={14} color="rgba(255,255,255,0.7)" />
              </Pressable>
            </View>
          ) : replyTo ? (
            <View style={styles.commentBanner}>
              <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                {name(replyTo)} kullanıcısına yanıt
              </AppText>
              <Pressable
                onPress={() => setReplyTo(null)}
                accessibilityRole="button"
              >
                <Ionicons name="close" size={14} color="rgba(255,255,255,0.7)" />
              </Pressable>
            </View>
          ) : null}
          <View style={styles.commentInputRow}>
            <TextField
              value={body}
              onChangeText={setBody}
              placeholder="Yorum yaz…"
              multiline
              style={styles.commentInput}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Yorumu gönder"
              disabled={
                !body.trim() || addComment.isPending || editComment.isPending
              }
              onPress={() => void send()}
              style={({ pressed }) => [
                styles.commentSend,
                { backgroundColor: theme.colors.primary, opacity: pressed ? 0.8 : 1 },
              ]}
            >
              <Ionicons name="send" size={15} color={theme.colors.onPrimary} />
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { paddingHorizontal: 20, paddingBottom: 12 },
  card: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  stage: { width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000' },
  centerOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBadge: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 4,
  },
  muteButton: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  infoText: { flex: 1, gap: 1 },
  fullscreenHint: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fullscreen: { flex: 1, backgroundColor: '#000' },
  fullscreenCenter: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fsButton: {
    position: 'absolute',
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  fsTitleWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
  },
  actionRail: { position: 'absolute', alignItems: 'center', gap: 14 },
  railButton: { alignItems: 'center', gap: 3 },
  railCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(8,12,24,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.25)',
  },
  railCount: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '700',
    textShadowColor: 'rgba(0,0,0,0.7)',
    textShadowRadius: 4,
  },
  commentsPanel: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
    backgroundColor: 'rgba(9, 13, 24, 0.97)',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.14)',
    paddingTop: 10,
    paddingHorizontal: 14,
    paddingBottom: 12,
    gap: 8,
  },
  commentsHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  commentsClose: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  commentsList: { flexGrow: 0, flexShrink: 1 },
  commentsEmpty: { paddingVertical: 18 },
  commentRow: { flexDirection: 'row', gap: 9, paddingVertical: 7 },
  commentReply: { marginLeft: 30 },
  commentText: { flex: 1, gap: 1 },
  commentActions: { flexDirection: 'row', gap: 14, marginTop: 4 },
  commentComposer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 8,
    gap: 6,
  },
  commentBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  commentInputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  commentInput: { flex: 1, maxHeight: 90 },
  commentSend: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
