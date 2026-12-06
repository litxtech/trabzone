import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppImage, AppText, Avatar, Button } from '@/components/ui';
import { publicMediaUrl } from '@/features/media/media-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import { HELP_CATEGORY_MAP, URGENCY_META } from '../constants';
import type { HelpCategory, HelpRequest } from '../types';

/** Kategori başına canlı renk kimliği — pencerenin zemin tonu. */
const CATEGORY_TONE: Record<
  HelpCategory,
  'primary' | 'accent' | 'success' | 'warning' | 'danger' | 'neutral'
> = {
  vehicle: 'primary',
  shelter: 'accent',
  transport: 'success',
  essentials: 'warning',
  health: 'danger',
  safety: 'neutral',
  other: 'neutral',
};

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const minutes = Math.max(0, Math.floor(diff / 60000));
  if (minutes < 1) return 'şimdi';
  if (minutes < 60) return `${minutes} dk`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} sa`;
  return `${Math.floor(hours / 24)} g`;
}

function isFresh(iso: string): boolean {
  return Date.now() - new Date(iso).getTime() < 60 * 60 * 1000;
}

function locationLabel(request: HelpRequest): string {
  const base = [request.district, request.city].filter(Boolean).join(' · ');
  if (request.share_mode === 'district' || !request.approx_lat) {
    return base || 'Konum gizli';
  }
  return base ? `${base} (yaklaşık)` : 'Yaklaşık konum';
}

/** CANLI rozeti dilinde aciliyet rozeti: kırmızı nokta + dolu renk hap. */
function UrgencyLiveBadge({ urgency }: { urgency: HelpRequest['urgency'] }) {
  const live = urgency === 'critical' || urgency === 'high';
  const backgroundColor = urgency === 'critical' ? '#E5484D' : '#F59E0B';
  return (
    <View style={[styles.urgencyBadge, { backgroundColor }]}>
      {live ? <View style={styles.urgencyDot} /> : null}
      <AppText variant="caption" color="#FFFFFF" style={styles.urgencyText}>
        {(URGENCY_META[urgency]?.label ?? urgency).toLocaleUpperCase('tr')}
      </AppText>
    </View>
  );
}

export const HelpRequestCard = memo(function HelpRequestCard({
  request,
  onPress,
  onHelp,
  helping = false,
  grid = false,
}: {
  request: HelpRequest;
  onPress: () => void;
  onHelp?: () => void;
  helping?: boolean;
  /** 2 sütunlu ızgara hücresi: dikey canlı-pencere oranı. */
  grid?: boolean;
}) {
  const { theme } = useTheme();
  const meta = HELP_CATEGORY_MAP[request.category];
  const canHelp = onHelp && !request.is_mine && request.status === 'open';
  const requesterName =
    request.requester?.first_name?.trim() || request.requester?.username || 'Üye';

  const tone = CATEGORY_TONE[request.category] ?? 'primary';
  const soft =
    tone === 'accent'
      ? theme.colors.accentSoft
      : tone === 'success'
        ? theme.colors.successSoft
        : tone === 'warning'
          ? theme.colors.warningSoft
          : tone === 'danger'
            ? theme.colors.dangerSoft
            : theme.colors.primarySoft;
  const strong =
    tone === 'accent'
      ? theme.colors.accent
      : tone === 'success'
        ? theme.colors.success
        : tone === 'warning'
          ? theme.colors.warning
          : tone === 'danger'
            ? theme.colors.danger
            : theme.colors.primaryDeep;

  const isCritical = request.urgency === 'critical';
  const fresh = isFresh(request.created_at);
  const photoUri = publicMediaUrl('posts', request.photo_paths[0]);

  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.card,
        grid ? styles.cardGrid : styles.cardTile,
        theme.shadows.card,
        {
          borderColor: isCritical ? theme.colors.danger : 'rgba(255,255,255,0.12)',
          opacity: pressed ? 0.92 : 1,
        },
      ]}
    >
      {/* Zemin: fotoğraf yoksa kategori tonunda degrade + filigran ikon */}
      {photoUri ? (
        <AppImage source={{ uri: photoUri }} style={StyleSheet.absoluteFill} contentFit="cover" />
      ) : (
        <LinearGradient
          colors={[strong, soft]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        >
          <Ionicons
            name={meta?.icon ?? 'help-buoy-outline'}
            size={110}
            color="rgba(255,255,255,0.14)"
            style={styles.watermark}
          />
        </LinearGradient>
      )}

      {/* Üst rozetler: canlı pencere dili */}
      <View style={styles.topRow} pointerEvents="none">
        <View style={styles.badgeRow}>
          <UrgencyLiveBadge urgency={request.urgency} />
          {fresh ? (
            <View style={styles.freshBadge}>
              <AppText variant="caption" color="#FFFFFF" style={styles.badgeText}>
                YENİ
              </AppText>
            </View>
          ) : null}
        </View>
        {request.is_mine ? (
          <View style={styles.roleBadge}>
            <AppText variant="caption" color="#FFFFFF" style={styles.badgeText}>
              Senin
            </AppText>
          </View>
        ) : (
          <View style={styles.timeChip}>
            <AppText variant="caption" color="rgba(255,255,255,0.9)" style={styles.badgeText}>
              {timeAgo(request.created_at)}
            </AppText>
          </View>
        )}
      </View>

      {/* Alt karartı + içerik */}
      <LinearGradient
        colors={['rgba(4,8,18,0)', 'rgba(4,8,18,0.55)', 'rgba(4,8,18,0.92)']}
        locations={[0.3, 0.65, 1]}
        style={styles.scrim}
        pointerEvents="none"
      />

      <View
        style={[
          styles.bottom,
          grid ? styles.bottomGrid : null,
          canHelp ? (grid ? { right: 58 } : { right: 118 }) : null,
        ]}
        pointerEvents="none"
      >
        <View style={styles.nameRow}>
          <Avatar
            size={20}
            uri={mediaPublicUrl('avatar', request.requester?.avatar_path)}
            name={requesterName}
          />
          <AppText variant="label" color="#FFFFFF" numberOfLines={1} style={styles.flex}>
            {requesterName}
          </AppText>
          {request.requester?.is_verified ? (
            <Ionicons name="checkmark-circle" size={13} color="#7FB2FF" />
          ) : null}
        </View>
        <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={2}>
          {request.title}
        </AppText>
        <View style={styles.metaRow}>
          <Ionicons name="location-outline" size={12} color="rgba(255,255,255,0.85)" />
          <AppText
            variant="caption"
            color="rgba(255,255,255,0.85)"
            numberOfLines={1}
            style={styles.flex}
          >
            {locationLabel(request)}
          </AppText>
          {request.offer_count > 0 ? (
            <View style={styles.offerChip}>
              <Ionicons name="hand-left" size={10} color="#FFFFFF" />
              <AppText variant="caption" color="#FFFFFF" style={styles.badgeText}>
                {request.offer_count}
              </AppText>
            </View>
          ) : null}
        </View>
      </View>

      {canHelp ? (
        grid ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Yardım Et"
            onPress={() => {
              haptics.tap();
              onHelp();
            }}
            style={({ pressed }) => [
              styles.helpFab,
              { backgroundColor: theme.colors.primary, opacity: pressed ? 0.8 : 1 },
            ]}
          >
            <Ionicons name="hand-left" size={16} color={theme.colors.onPrimary} />
          </Pressable>
        ) : (
          <Button
            label="Yardım Et"
            variant="primary"
            loading={helping}
            leftIcon={<Ionicons name="hand-left" size={13} color={theme.colors.onPrimary} />}
            onPress={() => {
              haptics.tap();
              onHelp();
            }}
            style={styles.helpButton}
          />
        )
      ) : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  card: {
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    backgroundColor: 'rgba(11,16,32,0.4)',
  },
  cardTile: { height: 210 },
  // Dikey canlı-pencere oranı (live kartlarıyla aynı).
  cardGrid: { flex: 1, aspectRatio: 0.66 },
  watermark: {
    position: 'absolute',
    right: -18,
    top: '30%',
  },
  topRow: {
    position: 'absolute',
    top: 10,
    left: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  badgeText: { fontWeight: '700', letterSpacing: 0.5, fontSize: 10 },
  urgencyBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  urgencyDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: '#FFFFFF' },
  urgencyText: { fontWeight: '700', letterSpacing: 0.6, fontSize: 10 },
  freshBadge: {
    borderRadius: 6,
    backgroundColor: '#22A06B',
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  roleBadge: {
    borderRadius: 999,
    backgroundColor: '#4169F5',
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  timeChip: {
    borderRadius: 999,
    backgroundColor: 'rgba(4,8,18,0.45)',
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  scrim: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '62%' },
  bottom: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 12,
    gap: 3,
  },
  bottomGrid: { left: 10, right: 10, bottom: 10, gap: 2 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  offerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.22)',
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  helpButton: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    paddingHorizontal: 14,
    paddingVertical: 7,
    minHeight: 0,
  },
  helpFab: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
