import Ionicons from '@expo/vector-icons/Ionicons';
import { useEvent } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppImage, AppText } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import { useVideos } from '../hooks/use-videos';
import { videoCoverUrl, videoFileUrl } from '../services/video-service';
import type { VideoCard } from '../types';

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
    // eslint-disable-next-line react-hooks/immutability -- expo-video imperative player API
    player.pause();
    setExpanded(true);
  };

  const closeFullscreen = () => {
    haptics.tap();
    setFsReady(false);
    setExpanded(false);
    // Önizleme sessiz döngüye geri döner.
    // eslint-disable-next-line react-hooks/immutability -- expo-video imperative player API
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
function FeaturedFullscreenPlayer({
  uri,
  title,
  portrait,
  onClose,
}: {
  uri: string;
  title: string;
  portrait: boolean;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const [landscape, setLandscape] = useState(false);

  // Tam ekranın kendi player'ı: aynı URL'den ayrı örnek — önizleme
  // player'ıyla VideoView paylaşımı siyah ekran üretiyordu. Dosya
  // önbellekte olduğu için açılış anında olur.
  const player = useVideoPlayer(uri, (instance) => {
    instance.muted = false;
    instance.play();
  });

  useEffect(() => {
    return () => {
      // eslint-disable-next-line react-hooks/immutability -- expo-video imperative player API
      player.release();
    };
  }, [player]);

  const stage = landscape
    ? {
        width: screenHeight,
        height: screenWidth,
        transform: [{ rotate: '90deg' as const }],
      }
    : { flex: 1 };

  return (
    <View style={styles.fullscreen}>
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

      <View style={[styles.fsTitleWrap, { bottom: insets.bottom + 12 }]} pointerEvents="none">
        <AppText variant="caption" numberOfLines={1} style={{ color: 'rgba(255,255,255,0.8)' }}>
          {title}
        </AppText>
      </View>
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
});
