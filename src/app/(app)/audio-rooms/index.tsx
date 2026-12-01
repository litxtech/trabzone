import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';

import { useQueryClient } from '@tanstack/react-query';

import { AppText, Avatar, Button, Screen, ScreenHeader, Skeleton } from '@/components/ui';
import { SpeakerAvatarStack } from '@/features/audio-rooms/components/AudioRoomsRail';
import {
  prefetchAudioRoomEntry,
  useActiveAudioRooms,
} from '@/features/audio-rooms/hooks/use-audio-rooms';
import type { AudioRoomCard } from '@/features/audio-rooms/types';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useRouter } from '@/utils/router';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

function ownerName(room: AudioRoomCard): string {
  const full = `${room.owner_first_name ?? ''} ${room.owner_last_name ?? ''}`.trim();
  return full || room.owner_username || 'Bilinmeyen';
}

/**
 * Cam (glass) görünüm: tema cam renkleri üzerinde üstten hafif ışık geçişi,
 * ince cam kenarlığı. Üstte CANLI rozeti, ortada sahip avatarı, altta
 * başlık ve sayaçlar. İki sütunlu ızgarada dizilir.
 */
function RoomTile({ room, onPress }: { room: AudioRoomCard; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${room.title || 'Ses odası'} odasına katıl`}
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.tile,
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
        locations={[0, 0.55]}
        style={styles.tileSheen}
      />

      <View style={styles.tileTopRow} pointerEvents="none">
        <View style={styles.liveBadge}>
          <View style={styles.liveDot} />
          <AppText variant="caption" color="#FFFFFF" style={styles.liveBadgeText}>
            CANLI
          </AppText>
        </View>
        <SpeakerAvatarStack paths={room.speaker_avatars} />
      </View>

      <View style={styles.tileCenter} pointerEvents="none">
        <Avatar
          uri={mediaPublicUrl('avatar', room.owner_avatar_path)}
          name={ownerName(room)}
          size={62}
          borderColor={theme.colors.glassHighlight}
          ring
          recycleKey={room.id}
        />
        <LinearGradient
          colors={[theme.colors.primary, theme.colors.accent]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.micBadge}
        >
          <Ionicons name="mic" size={11} color="#FFFFFF" />
        </LinearGradient>
      </View>

      <View style={styles.tileBottom} pointerEvents="none">
        <AppText variant="label" color={theme.colors.text} numberOfLines={1}>
          {room.title || 'Ses Odası'}
        </AppText>
        <AppText variant="caption" color="textSecondary" numberOfLines={1}>
          {ownerName(room)}
          {room.room_type !== 'public' ? ` · ${roomTypeShort(room.room_type)}` : ''}
        </AppText>
        <View style={styles.countRow}>
          <View style={styles.countItem}>
            <Ionicons name="mic-outline" size={11} color={theme.colors.primary} />
            <AppText variant="caption" color="primary">
              {room.speaker_count}
            </AppText>
          </View>
          <View style={styles.countItem}>
            <Ionicons name="headset-outline" size={11} color={theme.colors.textTertiary} />
            <AppText variant="caption" color="textTertiary">
              {room.listener_count}
            </AppText>
          </View>
        </View>
      </View>
    </Pressable>
  );
}

function roomTypeShort(type: AudioRoomCard['room_type']): string {
  if (type === 'private') {
    return 'Özel';
  }
  if (type === 'followers') {
    return 'Takipçilere açık';
  }
  return 'Herkese açık';
}

/** Ses odaları keşif ekranı — canlı kart ızgarası. */
export default function AudioRoomsScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const rooms = useActiveAudioRooms();

  return (
    <Screen>
      <ScreenHeader title="Ses Odaları" />
      <FlatList
        data={rooms.data ?? []}
        keyExtractor={(item) => item.id}
        numColumns={2}
        columnWrapperStyle={styles.gridRow}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <View style={styles.headerActions}>
            <Button
              label="Oda başlat"
              leftIcon={<Ionicons name="mic-outline" size={16} color="#FFFFFF" />}
              onPress={() => router.push('/audio-rooms/create' as never)}
            />
          </View>
        }
        renderItem={({ item }) => (
          <RoomTile
            room={item}
            onPress={() => {
              // Katılımı dokunuş anında başlat; ekran ?joined=1 ile açılır.
              prefetchAudioRoomEntry(queryClient, item.id);
              router.push(`/audio-room/${item.id}?joined=1` as never);
            }}
          />
        )}
        ListEmptyComponent={
          rooms.isLoading ? (
            <View style={styles.skeletonGrid}>
              {[0, 1, 2, 3].map((index) => (
                <Skeleton key={index} height={230} radius={18} style={styles.skeletonTile} />
              ))}
            </View>
          ) : (
            <View style={styles.empty}>
              <Ionicons name="chatbubbles-outline" size={34} color={theme.colors.textSecondary} />
              <AppText variant="bodyStrong" align="center">
                Şu an aktif oda yok
              </AppText>
              <AppText variant="caption" color="textSecondary" align="center">
                İlk ses odasını sen başlat.
              </AppText>
              <Button
                label="Oda oluştur"
                onPress={() => router.push('/audio-rooms/create' as never)}
                style={styles.emptyButton}
              />
            </View>
          )
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: 16, paddingBottom: 32 },
  gridRow: { gap: 10 },
  headerActions: { paddingVertical: 8 },
  tile: {
    flex: 1,
    aspectRatio: 0.8,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    marginBottom: 10,
  },
  tileSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '55%',
  },
  tileTopRow: {
    position: 'absolute',
    top: 10,
    left: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(229,72,77,0.92)',
  },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#FFFFFF' },
  liveBadgeText: { fontWeight: '700', letterSpacing: 0.6, fontSize: 9 },
  tileCenter: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micBadge: {
    position: 'absolute',
    bottom: -2,
    right: '38%',
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: 'rgba(11,16,32,0.35)',
  },
  tileBottom: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 10,
    gap: 2,
  },
  countRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 2 },
  countItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  skeletonGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingTop: 8 },
  skeletonTile: { width: '48.5%' },
  empty: { alignItems: 'center', gap: 8, paddingTop: 48 },
  emptyButton: { marginTop: 12 },
});
