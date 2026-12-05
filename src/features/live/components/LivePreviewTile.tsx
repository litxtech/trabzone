import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Avatar } from '@/components/ui';
import { LiveElapsedText } from '@/features/live/components/LiveElapsedText';
import { LiveRoomMedia } from '@/features/live/components/LiveRoomMedia';
import { INITIAL_LIVE_MEDIA_STATE, type LiveMediaState } from '@/features/live/components/live-media-types';
import { useLiveStreamToken } from '@/features/live/hooks/use-live';
import type { LiveStreamCard } from '@/features/live/types';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useState } from 'react';

const TILE_WIDTH = 148;
const TILE_HEIGHT = 208;

/**
 * Feed'deki sessiz canlı yayın kartı: LiveKit odasına yalnızca abone olur,
 * ses izi kapalıdır (muted). Dokununca tam ekran yayın açılır.
 * Medya katmanı `pointerEvents="none"` olduğu için dokunuşlar kartın
 * kendisine düşer.
 */
export function LivePreviewTile({
  stream,
  onPress,
  enabled = true,
}: {
  stream: LiveStreamCard;
  onPress: () => void;
  /**
   * Ekran odakta değilken false verilir: LiveKit odası ve video kod
   * çözümü tamamen kapanır (arka planda çalışan WebRTC en büyük ısınma
   * kaynağıydı); avatar geri düşüşü görünür kalır, odakta yeniden bağlanır.
   */
  enabled?: boolean;
}) {
  const { theme } = useTheme();
  const token = useLiveStreamToken(stream.id, enabled);
  const [, setMedia] = useState<LiveMediaState>(INITIAL_LIVE_MEDIA_STATE);

  const hostName =
    `${stream.host_first_name} ${stream.host_last_name}`.trim() || stream.host_username;
  const avatarUrl = mediaPublicUrl('avatar', stream.host_avatar_path);
  const viewers = Math.max(stream.viewer_count, stream.peak_viewer_count);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${hostName} canlı yayını`}
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.tile,
        {
          width: TILE_WIDTH,
          height: TILE_HEIGHT,
          borderColor: theme.colors.border,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      {/* Avatar, video karesi gelene kadar arkada kalır; LiveRoomMedia
          sahnesi kare yoksa hiçbir şey çizmez. */}
      <View style={[StyleSheet.absoluteFill, styles.fallback]} pointerEvents="none">
        <Avatar uri={avatarUrl} name={hostName} size={56} />
      </View>
      {enabled && token.data ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <LiveRoomMedia
            serverUrl={token.data.url}
            token={token.data.token}
            role="viewer"
            muted
            onStateChange={setMedia}
          />
        </View>
      ) : null}

      <View style={styles.topRow} pointerEvents="none">
        <View style={styles.liveBadgeRow}>
          <View style={styles.liveBadge}>
            <AppText variant="caption" color="#FFFFFF" style={styles.liveBadgeText}>
              CANLI
            </AppText>
          </View>
          <LiveElapsedText startedAt={stream.started_at} />
        </View>
      </View>

      <View style={styles.bottom} pointerEvents="none">
        <AppText variant="label" color="#FFFFFF" numberOfLines={1}>
          {hostName}
        </AppText>
        <View style={styles.metaRow}>
          <AppText variant="caption" color="rgba(255,255,255,0.75)">
            {stream.title || 'Canlı yayın'}
          </AppText>
          {viewers > 0 ? (
            <AppText variant="caption" color="rgba(255,255,255,0.75)">
              · {viewers} izleyici
            </AppText>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: {
    borderRadius: 18,
    overflow: 'hidden',
    // Tam şeffaf koyu cam: yayın karesi/video arkasından görünür.
    backgroundColor: 'rgba(11,16,32,0.4)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  fallback: { alignItems: 'center', justifyContent: 'center' },
  topRow: {
    position: 'absolute',
    top: 10,
    left: 10,
    right: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  liveBadgeRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveBadge: {
    borderRadius: 6,
    backgroundColor: '#E5484D',
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  liveBadgeText: { fontWeight: '700', letterSpacing: 0.8 },
  bottom: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 10,
    gap: 2,
  },
  metaRow: { flexDirection: 'row', gap: 4 },
});
