import { useQueryClient } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, Avatar } from '@/components/ui';
import {
  prefetchAudioRoomEntry,
  useActiveAudioRooms,
} from '@/features/audio-rooms/hooks/use-audio-rooms';
import type { AudioRoomCard } from '@/features/audio-rooms/types';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useRouter } from '@/utils/router';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

function roomTypeBadge(type: AudioRoomCard['room_type']): string {
  if (type === 'private') {
    return 'Özel';
  }
  if (type === 'followers') {
    return 'Takipçi';
  }
  return 'Açık';
}

function ownerName(room: AudioRoomCard): string {
  const full = `${room.owner_first_name ?? ''} ${room.owner_last_name ?? ''}`.trim();
  return full || room.owner_username || 'Bilinmeyen';
}

/** Sahnedeki ilk birkaç kişinin üst üste binen mini avatarları. */
export function SpeakerAvatarStack({ paths }: { paths: (string | null)[] | undefined }) {
  const items = (paths ?? []).filter(Boolean).slice(0, 4);
  if (items.length === 0) {
    return null;
  }
  return (
    <View style={stackStyles.wrap}>
      {items.map((path, index) => (
        <View
          key={`${path}-${index}`}
          style={[stackStyles.item, index > 0 && stackStyles.itemOverlap]}
        >
          <Avatar uri={mediaPublicUrl('avatar', path)} name="" size={22} />
        </View>
      ))}
    </View>
  );
}

const stackStyles = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center' },
  item: {
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.5)',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  itemOverlap: { marginLeft: -8 },
});

/**
 * Feed üstündeki yatay ses odası rayı. Aktif oda yoksa hiçbir şey çizmez;
 * liste `postgres_changes` ile anlık tazelenir. Özel odalar RPC'de zaten
 * elendiği için burada ekstra filtre gerekmez.
 */
export function AudioRoomsRail() {
  const { theme } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const rooms = useActiveAudioRooms();
  const items = (rooms.data ?? []).slice(0, 10);
  if (items.length === 0) {
    return null;
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <View style={[styles.dot, { backgroundColor: theme.colors.primary }]} />
          <AppText variant="label">Canlı Ses Odaları</AppText>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tüm ses odaları"
          onPress={() => {
            haptics.tap();
            router.push('/audio-rooms' as never);
          }}
          hitSlop={8}
        >
          <AppText variant="label" color="primary">
            Tümü
          </AppText>
        </Pressable>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
      >
        {items.map((room) => (
          <Pressable
            key={room.id}
            accessibilityRole="button"
            accessibilityLabel={`${room.title || 'Ses odası'} odasına katıl`}
            onPress={() => {
              haptics.tap();
              // Katılımı dokunuş anında başlat; ekran ?joined=1 ile açılır.
              prefetchAudioRoomEntry(queryClient, room.id);
              router.push(`/audio-room/${room.id}?joined=1` as never);
            }}
            style={({ pressed }) => [
              styles.card,
              {
                backgroundColor: theme.colors.glass,
                borderColor: theme.colors.glassBorder,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            {/* Üst kenardan sızan ışık: cam yüzeyin modern parlaması. */}
            <LinearGradient
              pointerEvents="none"
              colors={[theme.colors.glassHighlight, 'rgba(255,255,255,0)']}
              locations={[0, 0.6]}
              style={styles.cardSheen}
            />
            <View style={styles.cardTop}>
              <Avatar
                uri={mediaPublicUrl('avatar', room.owner_avatar_path)}
                name={ownerName(room)}
                size={40}
              />
              <View style={styles.cardInfo}>
                <AppText variant="label" numberOfLines={1}>
                  {room.title || 'Ses Odası'}
                </AppText>
                <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                  {ownerName(room)}
                </AppText>
              </View>
              <SpeakerAvatarStack paths={room.speaker_avatars} />
            </View>
            <View style={styles.cardMeta}>
              <View style={[styles.badge, { backgroundColor: theme.colors.primarySoft }]}>
                <AppText variant="caption" color="primaryDeep" numberOfLines={1}>
                  {roomTypeBadge(room.room_type)}
                </AppText>
              </View>
              <AppText variant="caption" color="textSecondary">
                {room.speaker_count} konuşmacı · {room.listener_count} dinleyici
              </AppText>
            </View>
            <View style={styles.joinRow}>
              <View style={styles.liveRow}>
                <View style={[styles.liveDot, { backgroundColor: theme.colors.danger }]} />
                <AppText variant="caption" color="textSecondary">
                  CANLI
                </AppText>
              </View>
              <LinearGradient
                colors={[theme.colors.primary, theme.colors.accent]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.joinButton}
              >
                <AppText variant="caption" color="#FFFFFF">
                  Katıl
                </AppText>
              </LinearGradient>
            </View>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingTop: 4, paddingBottom: 12, gap: 10 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  row: { paddingHorizontal: 16, gap: 10 },
  card: {
    width: 210,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    gap: 10,
    overflow: 'hidden',
  },
  cardSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '60%',
  },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  cardInfo: { flex: 1, gap: 2 },
  cardMeta: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  badge: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  joinRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  liveRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  liveDot: { width: 6, height: 6, borderRadius: 3 },
  joinButton: {
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
