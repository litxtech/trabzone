import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppImage, AppText, Avatar } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

/**
 * Akış raylarının ortak pencere kiremiti: canlı yayın önizlemesiyle aynı
 * ölçü (148×208) ve aynı görsel dil — tam-bleed zemin, üst-sol rozet,
 * üst-sağ çip, altta koyu scrim + avatar/isim/başlık/meta.
 *
 * Yeni bir akış rayı bu bileşenle kurulur; böylece katalogdan eklenen
 * her ray otomatik olarak aynı pencere tasarımına sahip olur.
 */

export const WINDOW_TILE_WIDTH = 148;
export const WINDOW_TILE_HEIGHT = 208;

export type FeedWindowTileProps = {
  /** Özel zemin katmanı (örn. PlaceCoverImage — Google foto + atıf
      dahil). Verilirse `imageUri`/`gradient` yerine bu çizilir. */
  background?: ReactNode;
  /** Tam-bleed kapak görseli; yoksa `gradient` çizilir. */
  imageUri?: string | null;
  /** Kapak yokken kullanılan degrade + filigran ikon. */
  gradient: readonly [string, string];
  watermarkIcon?: keyof typeof Ionicons.glyphMap;
  /** Üst-sol rozet (CANLI/NÖBETÇİ/BURADA gibi). */
  badge: { icon: keyof typeof Ionicons.glyphMap; text: string; color?: string };
  /** Üst-sağ yarı-saydam çip metni (süre, mesafe gibi). */
  rightChip?: string | null;
  /** Alt blok: küçük avatar + isim satırı (isteğe bağlı). */
  avatarUri?: string | null;
  name?: string | null;
  /** Ana başlık — 2 satıra kadar beyaz. */
  title: string;
  /** En alttaki ikonlu meta satırı (örn. "3 kişi burada"). */
  meta?: { icon: keyof typeof Ionicons.glyphMap; text: string } | null;
  onPress: () => void;
  accessibilityLabel?: string;
};

export function FeedWindowTile({
  background,
  imageUri,
  gradient,
  watermarkIcon,
  badge,
  rightChip,
  avatarUri,
  name,
  title,
  meta,
  onPress,
  accessibilityLabel,
}: FeedWindowTileProps) {
  const { theme } = useTheme();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      style={({ pressed }) => [styles.tile, theme.shadows.sm, { opacity: pressed ? 0.9 : 1 }]}
    >
      {background ? (
        background
      ) : imageUri ? (
        <AppImage source={{ uri: imageUri }} style={StyleSheet.absoluteFill} contentFit="cover" />
      ) : (
        <LinearGradient
          colors={gradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        >
          {watermarkIcon ? (
            <Ionicons
              name={watermarkIcon}
              size={70}
              color="rgba(255,255,255,0.16)"
              style={styles.watermark}
            />
          ) : null}
        </LinearGradient>
      )}

      <View style={styles.topRow} pointerEvents="none">
        <View style={[styles.badge, badge.color ? { backgroundColor: badge.color } : null]}>
          <Ionicons name={badge.icon} size={9} color="#FFFFFF" />
          <AppText variant="caption" color="#FFFFFF" style={styles.badgeText}>
            {badge.text}
          </AppText>
        </View>
        {rightChip ? (
          <View style={styles.timeChip}>
            <AppText variant="caption" color="rgba(255,255,255,0.9)" style={styles.badgeText}>
              {rightChip}
            </AppText>
          </View>
        ) : null}
      </View>

      <LinearGradient
        colors={['rgba(4,8,18,0)', 'rgba(4,8,18,0.55)', 'rgba(4,8,18,0.92)']}
        locations={[0.3, 0.65, 1]}
        style={styles.scrim}
        pointerEvents="none"
      />

      <View style={styles.bottom} pointerEvents="none">
        {name ? (
          <View style={styles.nameRow}>
            {avatarUri !== undefined ? <Avatar size={18} uri={avatarUri} name={name} /> : null}
            <AppText variant="caption" color="#FFFFFF" numberOfLines={1} style={styles.flex}>
              {name}
            </AppText>
          </View>
        ) : null}
        <AppText variant="label" color="#FFFFFF" numberOfLines={2} style={styles.title}>
          {title}
        </AppText>
        {meta ? (
          <View style={styles.metaRow}>
            <Ionicons name={meta.icon} size={10} color="rgba(255,255,255,0.85)" />
            <AppText variant="caption" color="rgba(255,255,255,0.85)" numberOfLines={1}>
              {meta.text}
            </AppText>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: {
    width: WINDOW_TILE_WIDTH,
    height: WINDOW_TILE_HEIGHT,
    borderRadius: 18,
    overflow: 'hidden',
    marginRight: 10,
    backgroundColor: '#0B1220',
  },
  watermark: { position: 'absolute', right: -10, bottom: -6 },
  topRow: {
    position: 'absolute',
    top: 8,
    left: 8,
    right: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 6,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: '#166953',
  },
  timeChip: {
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: 'rgba(4,8,18,0.55)',
  },
  badgeText: { fontSize: 9, fontWeight: '700', letterSpacing: 0.3 },
  scrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '40%',
    bottom: 0,
  },
  bottom: { position: 'absolute', left: 10, right: 10, bottom: 10, gap: 4 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  flex: { flex: 1 },
  title: { fontSize: 13, lineHeight: 16 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
