import Ionicons from '@expo/vector-icons/Ionicons';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Avatar, Badge } from '@/components/ui';
import { useStartDirectConversation } from '@/features/messaging/hooks/use-chat';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

import type { RideDiscoverRequest } from '../types';
import { SCOPE_LABEL, dayLabel, displayName, formatTime, preferenceLabels } from '../utils/format';
import { VerifiedTick } from './IdentityBadge';
import { RideRouteBlock } from './RideBits';

const LUGGAGE_LABEL: Record<string, string> = {
  none: 'Bagaj yok',
  small: 'Az bagaj',
  medium: 'Orta bagaj',
  large: 'Çok bagaj',
};

/**
 * Keşfet akışındaki yolcu talebi kartı.
 *
 * Yolcunun rotası, kalkış penceresi ve yolcu sayısı tek bakışta görünür.
 * Sürücü doğrudan mesaj başlatabilir; talebin kendisi yalnızca yolcu
 * tarafından kapatılır.
 */
export const RideRequestCard = memo(function RideRequestCard({
  request,
}: {
  request: RideDiscoverRequest;
}) {
  const { theme } = useTheme();
  const router = useRouter();
  const startChat = useStartDirectConversation();

  const name = displayName(request.passenger.first_name, request.passenger.username);
  const sameDay =
    new Date(request.earliest_depart).toDateString() ===
    new Date(request.latest_depart).toDateString();
  const windowLabel = sameDay
    ? `${dayLabel(request.earliest_depart)} ${formatTime(request.earliest_depart)} – ${formatTime(
        request.latest_depart,
      )}`
    : `${dayLabel(request.earliest_depart)} – ${dayLabel(request.latest_depart)}`;
  const preferences = preferenceLabels(request.preferences).slice(0, 4);
  const messaging = startChat.isPending && startChat.variables === request.passenger.id;

  const openProfile = () => {
    if (!request.passenger.username) {
      return;
    }
    haptics.tap();
    router.push(`/profile/${request.passenger.username}` as never);
  };

  const sendMessage = () => {
    if (request.is_mine || messaging) {
      return;
    }
    haptics.tap();
    startChat.mutate(request.passenger.id, {
      onSuccess: ({ id }) => router.push(`/chat/${id}` as never),
    });
  };

  return (
    <View
      style={[styles.card, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name} yolcu talebi`}
        onPress={openProfile}
        style={styles.head}
      >
        <Avatar
          uri={mediaPublicUrl('avatar', request.passenger.avatar_path)}
          name={name}
          size={40}
        />
        <View style={styles.headText}>
          <View style={styles.nameRow}>
            <AppText variant="bodyStrong" numberOfLines={1} style={styles.name}>
              {name}
            </AppText>
            {request.passenger.identity_verified ? <VerifiedTick size={14} /> : null}
            {request.is_mine ? <Badge label="Senin talebin" tone="neutral" /> : null}
          </View>
          <AppText variant="caption" color="textTertiary" numberOfLines={1}>
            {request.passenger.username ? `@${request.passenger.username} · ` : ''}
            {SCOPE_LABEL[request.scope]} · Yolcu arıyor
          </AppText>
        </View>
        <View style={[styles.kindPill, { backgroundColor: theme.colors.accentSoft }]}>
          <Ionicons name="hand-left-outline" size={13} color={theme.colors.accent} />
          <AppText variant="caption" color="accent">
            Yolcu
          </AppText>
        </View>
      </Pressable>

      <RideRouteBlock origin={request.origin_label} dest={request.dest_label} emphasis />

      <View style={styles.metaRow}>
        <View style={styles.meta}>
          <Ionicons name="calendar-outline" size={13} color={theme.colors.textTertiary} />
          <AppText variant="caption" color="textSecondary" numberOfLines={1}>
            {windowLabel}
          </AppText>
        </View>
        <View style={styles.meta}>
          <Ionicons name="people-outline" size={13} color={theme.colors.textTertiary} />
          <AppText variant="caption" color="textSecondary">
            {request.party_size} kişi
          </AppText>
        </View>
        <View style={styles.meta}>
          <Ionicons name="briefcase-outline" size={13} color={theme.colors.textTertiary} />
          <AppText variant="caption" color="textSecondary">
            {LUGGAGE_LABEL[request.luggage] ?? request.luggage}
          </AppText>
        </View>
      </View>

      {preferences.length > 0 ? (
        <View style={styles.chips}>
          {preferences.map((label) => (
            <View
              key={label}
              style={[
                styles.chip,
                { backgroundColor: theme.colors.surfaceMuted, borderColor: theme.colors.border },
              ]}
            >
              <AppText variant="caption" color="textSecondary">
                {label}
              </AppText>
            </View>
          ))}
        </View>
      ) : null}

      {request.notes ? (
        <AppText variant="caption" color="textTertiary" numberOfLines={2}>
          “{request.notes}”
        </AppText>
      ) : null}

      <View style={[styles.foot, { borderTopColor: theme.colors.divider }]}>
        <AppText variant="caption" color="textTertiary">
          {dayLabel(request.created_at)} açıldı
        </AppText>
        <View style={styles.flex} />
        {request.is_mine ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Taleplerim"
            onPress={() => router.navigate('/ride/requests' as never)}
            hitSlop={8}
          >
            <AppText variant="label" color="primaryDeep">
              Taleplerim
            </AppText>
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${name} ile mesajlaş`}
            accessibilityState={{ busy: messaging }}
            onPress={sendMessage}
            disabled={messaging}
            style={({ pressed }) => [
              styles.messageButton,
              {
                backgroundColor: theme.colors.primarySoft,
                borderColor: theme.colors.primarySoft,
                opacity: messaging ? 0.55 : pressed ? 0.75 : 1,
              },
            ]}
          >
            <Ionicons name="chatbubble-ellipses-outline" size={14} color={theme.colors.primaryDeep} />
            <AppText variant="label" color="primaryDeep">
              Mesaj gönder
            </AppText>
          </Pressable>
        )}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 13,
    gap: 9,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headText: { flex: 1, gap: 2 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  name: { flexShrink: 1 },
  kindPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  metaRow: { flexDirection: 'row', gap: 10, flexWrap: 'wrap', alignItems: 'center' },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  foot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 9,
  },
  flex: { flex: 1 },
  messageButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
