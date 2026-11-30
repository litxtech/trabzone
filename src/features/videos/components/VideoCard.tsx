import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from '@/utils/router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { AppImage, AppText, Avatar } from '@/components/ui';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import { VIDEO_CATEGORY_LABEL } from '../constants';
import { videoCoverUrl, videoFileUrl } from '../services/video-service';
import type { VideoCard as VideoCardType } from '../types';

function formatDuration(ms: number | null): string {
  if (!ms || ms <= 0) {
    return '';
  }
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatCount(n: number): string {
  if (n >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(1).replace('.0', '')}M`;
  }
  if (n >= 1_000) {
    return `${(n / 1_000).toFixed(1).replace('.0', '')}B`;
  }
  return `${n}`;
}

/**
 * Web hover önizlemesi: imleç gelince sessiz oynar, ayrılınca bileşen
 * kaldırılır — oynatma ve ağ isteği tamamen durur. Yalnızca ilk hover'da
 * oynatıcı örneği oluşturulur (kart başına kalıcı player maliyeti yok).
 */
function HoverPreviewPlayer({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.muted = true;
    instance.loop = false;
    instance.play();
  });
  return (
    <VideoView
      player={player}
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      nativeControls={false}
      allowsPictureInPicture={false}
    />
  );
}

/**
 * Uzun video kartı: 16:9 kapak, cam rozetler, hover'da kalkık kart ve
 * sessiz önizleme. Ana sayfa rayı ve keşfet listesi aynı kartı kullanır.
 */
export function VideoCard({
  video,
  width,
  compact = false,
}: {
  video: VideoCardType;
  width?: number;
  compact?: boolean;
}) {
  const { theme } = useTheme();
  const router = useRouter();
  const [hovered, setHovered] = useState(false);
  const cardWidth = width ?? (compact ? 272 : '100%');

  const coverUri = videoCoverUrl(video);
  const fileUri = useMemo(() => videoFileUrl(video), [video]);
  const authorName =
    [video.profile?.first_name, video.profile?.last_name].filter(Boolean).join(' ').trim() ||
    video.profile?.username ||
    'Kullanıcı';
  const duration = formatDuration(video.duration_ms);
  const isLandscape = !!video.width && !!video.height && video.width > video.height;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={video.title}
      onPress={() => {
        haptics.tap();
        router.push(`/video/${video.id}` as never);
      }}
      onHoverIn={Platform.OS === 'web' ? () => setHovered(true) : undefined}
      onHoverOut={Platform.OS === 'web' ? () => setHovered(false) : undefined}
      style={({ pressed }) => [
        styles.card,
        {
          width: cardWidth as number,
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
          borderRadius: theme.radius.xl,
          opacity: pressed ? 0.94 : 1,
        },
        theme.shadows.card,
        // Web'de imleç altında kart hafifçe kalkar.
        Platform.OS === 'web' && hovered
          ? ({ transform: [{ translateY: -3 }], ...theme.shadows.floating } as const)
          : null,
      ]}
    >
      <View
        style={[
          styles.thumb,
          {
            backgroundColor: theme.colors.surfaceMuted,
            aspectRatio: isLandscape ? 16 / 9 : 4 / 5,
          },
        ]}
      >
        {coverUri ? (
          <AppImage source={{ uri: coverUri }} style={StyleSheet.absoluteFill} contentFit="cover" />
        ) : (
          <View style={styles.thumbFallback}>
            <Ionicons name="videocam-outline" size={30} color={theme.colors.textTertiary} />
          </View>
        )}
        {hovered && fileUri ? (
          <View style={StyleSheet.absoluteFill} pointerEvents="none">
            <HoverPreviewPlayer uri={fileUri} />
          </View>
        ) : null}

        {/* Alt geçiş: süre ve oynat simgesi her kapakta okunur kalır. */}
        <View style={styles.bottomShade} pointerEvents="none" />

        {!hovered ? (
          <View style={styles.playCircle}>
            <Ionicons name="play" size={20} color="#fff" />
          </View>
        ) : null}

        <View style={[styles.typeBadge, { backgroundColor: theme.colors.primary }]}>
          <Ionicons name="film-outline" size={10} color="#fff" />
          <AppText variant="caption" style={styles.badgeText}>
            UZUN VİDEO
          </AppText>
        </View>

        {duration ? (
          <View style={styles.durationBadge}>
            <AppText variant="caption" style={styles.badgeText}>
              {duration}
            </AppText>
          </View>
        ) : null}
      </View>

      <View style={styles.meta}>
        <Avatar
          uri={mediaPublicUrl('avatar', video.profile?.avatar_path)}
          name={authorName}
          size={compact ? 32 : 38}
        />
        <View style={styles.metaText}>
          <AppText variant="bodyStrong" numberOfLines={compact ? 1 : 2}>
            {video.title}
          </AppText>
          <AppText variant="caption" color="textSecondary" numberOfLines={1}>
            {authorName} · {formatCount(video.view_count)} görüntülenme
          </AppText>
          {!compact ? (
            <View style={styles.metaRow}>
              <View style={styles.metaChip}>
                <Ionicons name="heart" size={12} color={theme.colors.textTertiary} />
                <AppText variant="caption" color="textTertiary">
                  {formatCount(video.like_count)}
                </AppText>
              </View>
              <View style={styles.metaChip}>
                <Ionicons name="chatbubble" size={11} color={theme.colors.textTertiary} />
                <AppText variant="caption" color="textTertiary">
                  {formatCount(video.comment_count)}
                </AppText>
              </View>
              {VIDEO_CATEGORY_LABEL[video.category] ? (
                <View
                  style={[
                    styles.categoryPill,
                    { backgroundColor: theme.colors.primarySoft },
                  ]}
                >
                  <AppText variant="caption" color="primaryDeep">
                    {VIDEO_CATEGORY_LABEL[video.category]}
                  </AppText>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, overflow: 'hidden' },
  thumb: {
    overflow: 'hidden',
    position: 'relative',
  },
  thumbFallback: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  bottomShade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '42%',
    backgroundColor: 'rgba(8, 14, 30, 0.28)',
  },
  playCircle: {
    position: 'absolute',
    alignSelf: 'center',
    top: '40%',
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(10, 16, 34, 0.5)',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.55)',
  },
  typeBadge: {
    position: 'absolute',
    left: 10,
    top: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  durationBadge: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(8, 12, 24, 0.78)',
  },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: '700', letterSpacing: 0.4 },
  meta: { flexDirection: 'row', gap: 10, padding: 12, alignItems: 'flex-start' },
  metaText: { flex: 1, gap: 3 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 },
  metaChip: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  categoryPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
});
