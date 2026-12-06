import Ionicons from '@expo/vector-icons/Ionicons';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Avatar } from '@/components/ui';
import { LiveElapsedText } from '@/features/live/components/LiveElapsedText';
import type { LiveStreamCard } from '@/features/live/types';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

const TILE_WIDTH = 148;
const TILE_HEIGHT = 208;

/**
 * Feed'deki canlı yayın penceresi: yayına bağlanmadan buzlu cam üstünde
 * yayıncı avatarını ve yayın başlığını gösterir. Ses ve video önizlemesi
 * yoktur — LiveKit odasına hiç bağlanmaz. Dokununca tam ekran yayın açılır.
 */
export function LivePreviewTile({
  stream,
  onPress,
}: {
  stream: LiveStreamCard;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  const blurTint = theme.scheme === 'dark' ? 'dark' : 'light';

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
          borderColor: 'rgba(255,255,255,0.16)',
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      {/* Buzlu pencere zemini: Tanış kartlarıyla aynı cam katmanı. */}
      <BlurView intensity={48} tint={blurTint} style={StyleSheet.absoluteFill} />
      <LinearGradient
        colors={['rgba(229,72,77,0.22)', `${theme.colors.surfaceMuted}99`]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <Ionicons
        name="radio"
        size={92}
        color="rgba(255,255,255,0.10)"
        style={styles.watermark}
      />

      {/* Üst rozetler: CANLI + geçen süre */}
      <View style={styles.topRow} pointerEvents="none">
        <View style={styles.liveBadgeRow}>
          <View style={styles.liveBadge}>
            <AppText variant="caption" color="#FFFFFF" style={styles.liveBadgeText}>
              CANLI
            </AppText>
          </View>
          <LiveElapsedText startedAt={stream.started_at} />
        </View>
        {viewers > 0 ? (
          <View style={styles.viewerChip}>
            <Ionicons name="eye" size={10} color="rgba(255,255,255,0.9)" />
            <AppText variant="caption" color="rgba(255,255,255,0.9)" style={styles.badgeText}>
              {viewers}
            </AppText>
          </View>
        ) : null}
      </View>

      {/* Ortada büyük avatar: buzlu zeminden halka ile ayrışır. */}
      <View style={styles.avatarWrap} pointerEvents="none">
        <View style={styles.avatarRing}>
          <Avatar uri={avatarUrl} name={hostName} size={60} />
        </View>
      </View>

      {/* Alt karartı + yayın başlığı + yayıncı */}
      <LinearGradient
        colors={['rgba(4,8,18,0)', 'rgba(4,8,18,0.55)', 'rgba(4,8,18,0.92)']}
        locations={[0.35, 0.7, 1]}
        style={styles.scrim}
        pointerEvents="none"
      />
      <View style={styles.bottom} pointerEvents="none">
        <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={2}>
          {stream.title || 'Canlı yayın'}
        </AppText>
        <AppText variant="caption" color="rgba(255,255,255,0.75)" numberOfLines={1}>
          {hostName}
        </AppText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: {
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: 'rgba(11,16,32,0.4)',
    borderWidth: StyleSheet.hairlineWidth,
  },
  watermark: { position: 'absolute', right: -14, top: '30%' },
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
  viewerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.35)',
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  badgeText: { fontWeight: '600' },
  avatarWrap: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarRing: {
    borderRadius: 40,
    borderWidth: 2.5,
    borderColor: 'rgba(255,255,255,0.85)',
    padding: 3,
  },
  scrim: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '58%' },
  bottom: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 10,
    gap: 2,
  },
});
