import Ionicons from '@expo/vector-icons/Ionicons';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Avatar, Badge, Button } from '@/components/ui';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import type { HelpOffer } from '../types';

const OFFER_STATUS: Record<string, { label: string; tone: 'primary' | 'success' | 'warning' | 'danger' | 'neutral' | 'accent' }> = {
  pending: { label: 'Bekliyor', tone: 'warning' },
  accepted: { label: 'Kabul edildi', tone: 'success' },
  declined: { label: 'Reddedildi', tone: 'neutral' },
  withdrawn: { label: 'Geri çekildi', tone: 'neutral' },
  completed: { label: 'Tamamlandı', tone: 'success' },
};

function memberSince(iso?: string | null): string | null {
  if (!iso) return null;
  const year = new Date(iso).getFullYear();
  return Number.isFinite(year) ? `${year}'den beri üye` : null;
}

export const HelpOfferCard = memo(function HelpOfferCard({
  offer,
  isOwner,
  onAccept,
  onDecline,
  busy = false,
}: {
  offer: HelpOffer;
  /** Çağrı sahibi görünümü: kabul/red butonları. */
  isOwner: boolean;
  onAccept?: () => void;
  onDecline?: () => void;
  busy?: boolean;
}) {
  const { theme } = useTheme();
  const helper = offer.helper;
  const name = helper?.first_name?.trim() || helper?.username || 'Üye';
  const status = OFFER_STATUS[offer.status] ?? { label: offer.status, tone: 'neutral' as const };
  const since = memberSince(helper?.member_since);
  const actionable = isOwner && offer.status === 'pending';

  return (
    <View style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
      <View style={styles.head}>
        <Avatar size={38} uri={mediaPublicUrl('avatar', helper?.avatar_path)} name={name} />
        <View style={styles.flex}>
          <View style={styles.nameRow}>
            <AppText variant="bodyStrong" numberOfLines={1}>
              {name}
            </AppText>
            {helper?.is_verified ? (
              <Ionicons name="checkmark-circle" size={14} color={theme.colors.primary} />
            ) : null}
          </View>
          <AppText variant="caption" color="textTertiary" numberOfLines={1}>
            {[
              helper?.username ? `@${helper.username}` : null,
              since,
              helper?.followers_count ? `${helper.followers_count} bağlantı` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </AppText>
        </View>
        <Badge label={status.label} tone={status.tone} />
      </View>

      {offer.message ? (
        <AppText variant="body" color="textSecondary">
          {offer.message}
        </AppText>
      ) : null}

      <View style={styles.metaRow}>
        <Badge label={offer.kind} tone="accent" />
        {offer.eta_minutes != null ? (
          <View style={styles.eta}>
            <Ionicons name="time-outline" size={12} color={theme.colors.textTertiary} />
            <AppText variant="caption" color="textTertiary">
              ~{offer.eta_minutes} dk içinde
            </AppText>
          </View>
        ) : null}
      </View>

      {actionable ? (
        <View style={styles.actions}>
          <Button
            label="Kabul Et"
            variant="primary"
            loading={busy}
            onPress={() => {
              haptics.tap();
              onAccept?.();
            }}
            style={styles.actionBtn}
          />
          <Button
            label="Reddet"
            variant="outline"
            disabled={busy}
            onPress={() => {
              haptics.tap();
              onDecline?.();
            }}
            style={styles.actionBtn}
          />
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  card: { gap: 10, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  eta: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  actions: { flexDirection: 'row', gap: 8 },
  actionBtn: { flex: 1, paddingVertical: 9, minHeight: 0 },
});
