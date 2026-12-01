import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { Animated, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, Avatar } from '@/components/ui';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import type { AudioRoomPerson, AudioRoomSeat, AudioRoomSeatMode } from '@/features/audio-rooms/types';
import { haptics } from '@/utils/haptics';

const NAME_COLOR = 'rgba(255,255,255,0.85)';
const SUBTLE = 'rgba(255,255,255,0.55)';

export type StageSpeaking = Record<string, boolean>;

function displayName(person: { first_name?: string | null; last_name?: string | null; username?: string }) {
  const full = `${person.first_name ?? ''} ${person.last_name ?? ''}`.trim();
  return full || person.username || 'Kullanıcı';
}

function roleLabel(seat: AudioRoomSeat): string | null {
  if (seat === 'owner') {
    return 'Oda Sahibi';
  }
  if (seat === 'cohost') {
    return 'Yardımcı Lider';
  }
  return null;
}

/** Konuşan avatarın etrafında genişleyip sönen koltuk halkası. */
function SpeakingPing({ size }: { size: number }) {
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(progress, {
          toValue: 1,
          duration: 1100,
          useNativeDriver: true,
        }),
        Animated.timing(progress, {
          toValue: 0,
          duration: 0,
          useNativeDriver: true,
        }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [progress]);

  const diameter = size + 18;
  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [1, 1.45] });
  const opacity = progress.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0.75, 0.35, 0] });
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.speakingPing,
        {
          width: diameter,
          height: diameter,
          borderRadius: diameter / 2,
          // avatarRing: border 2 + padding 2 → avatar merkezi (size+8)/2;
          // halka merkezini avatarın ortasına denk getirmek için -5 ofset.
          top: -5,
          left: -5,
          transform: [{ scale }],
          opacity,
        },
      ]}
    />
  );
}

function StageCell({
  person,
  seat,
  speaking,
  micMuted,
  size,
  onPress,
}: {
  person: AudioRoomPerson;
  seat: AudioRoomSeat;
  speaking?: boolean;
  micMuted?: boolean;
  size: number;
  onPress?: () => void;
}) {
  const name = displayName(person);
  const avatarUrl = mediaPublicUrl('avatar', person.avatar_path);
  const role = roleLabel(seat);
  const isManagement = seat === 'owner' || seat === 'cohost';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}${role ? `, ${role}` : ''}`}
      onPress={() => {
        haptics.tap();
        onPress?.();
      }}
      style={({ pressed }) => [styles.cell, { opacity: pressed ? 0.8 : 1 }]}
    >
      <View
        style={[
          styles.avatarRing,
          speaking && styles.avatarRingSpeaking,
          isManagement && styles.avatarRingManagement,
        ]}
      >
        {speaking ? <SpeakingPing size={size} /> : null}
        <Avatar uri={avatarUrl} name={name} size={size} recycleKey={person.user_id} />
        {micMuted ? (
          <View style={styles.micBadge}>
            <Ionicons name="mic-off" size={10} color="#FFFFFF" />
          </View>
        ) : null}
      </View>
      <AppText variant="caption" color={NAME_COLOR} numberOfLines={1} style={styles.name}>
        {name}
      </AppText>
      {role ? (
        <View style={[styles.roleBadge, seat === 'owner' && styles.roleBadgeOwner]}>
          <AppText variant="caption" color="#FFFFFF" style={styles.roleText}>
            {role}
          </AppText>
        </View>
      ) : null}
    </Pressable>
  );
}

function EmptySeatCell({
  index,
  canTake,
  seatMode,
  onPress,
}: {
  index: number;
  canTake?: boolean;
  seatMode?: AudioRoomSeatMode;
  onPress?: () => void;
}) {
  const label = canTake ? (seatMode === 'approval' ? 'İzin iste' : 'Otura') : '—';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={canTake ? `${index + 1}. koltuğa ${label.toLocaleLowerCase('tr-TR')} için dokun` : `Boş koltuk ${index + 1}`}
      disabled={!canTake}
      onPress={() => {
        if (!canTake) {
          return;
        }
        haptics.tap();
        onPress?.();
      }}
      style={({ pressed }) => [
        styles.cell,
        { opacity: pressed && canTake ? 0.7 : 1 },
      ]}
    >
      <View style={[styles.avatarRing, styles.emptyRing, canTake && styles.emptyRingActive]}>
        <View style={[styles.emptyAvatar, canTake && styles.emptyAvatarActive]}>
          <Ionicons
            name={canTake ? 'mic-outline' : 'lock-closed-outline'}
            size={18}
            color={canTake ? '#8FB8FF' : 'rgba(255,255,255,0.3)'}
          />
        </View>
      </View>
      <AppText variant="caption" color={SUBTLE} numberOfLines={1} style={styles.name}>
        {label}
      </AppText>
    </Pressable>
  );
}

/**
 * Ses odası sahnesi: yönetim alanı (sahip + yardımcı liderler) üstte,
 * 20 konuşmacı koltuğu altında grid halinde. `speaking` haritası
 * LiveKit ActiveSpeakersChanged'den gelir. Boş koltuklar `canTakeSeat`
 * ile dinleyiciye "oturma" (konuşmacı talebi) olarak sunulur.
 */
export function AudioRoomStage({
  owner,
  cohosts,
  speakers,
  speaking,
  micMutedById,
  seatCount = 20,
  canTakeSeat,
  seatMode,
  onPressEmptySeat,
  onPressPerson,
}: {
  owner: AudioRoomPerson | null;
  cohosts: AudioRoomPerson[];
  speakers: AudioRoomPerson[];
  speaking?: StageSpeaking;
  micMutedById?: Record<string, boolean>;
  /** Toplam konuşmacı koltuğu (varsayılan 20). */
  seatCount?: number;
  /** Boş koltuğa basınca konuşmacı talebi/oturma davranışı aktif mi? */
  canTakeSeat?: boolean;
  /** 'approval' modda boş koltuk etiketi "İzin iste" olur. */
  seatMode?: AudioRoomSeatMode;
  onPressEmptySeat?: () => void;
  onPressPerson?: (person: AudioRoomPerson, seat: AudioRoomSeat) => void;
}) {
  const management: { person: AudioRoomPerson; seat: AudioRoomSeat }[] = [];
  if (owner) {
    management.push({ person: owner, seat: 'owner' });
  }
  for (const cohost of cohosts) {
    management.push({ person: cohost, seat: 'cohost' });
  }

  const stagePeople = speakers.filter(
    (speaker) => !management.some((item) => item.person.user_id === speaker.user_id),
  );

  return (
    <View style={styles.wrap}>
      {management.length > 0 ? (
        <View style={styles.managementRow}>
          {management.map(({ person, seat }) => (
            <StageCell
              key={`${seat}-${person.user_id}`}
              person={person}
              seat={seat}
              speaking={speaking?.[person.user_id]}
              micMuted={micMutedById?.[person.user_id]}
              size={64}
              onPress={() => onPressPerson?.(person, seat)}
            />
          ))}
        </View>
      ) : null}

      <ScrollView
        style={styles.speakersScroll}
        contentContainerStyle={styles.speakersGrid}
        showsVerticalScrollIndicator={false}
      >
        {stagePeople.map((person, index) => (
          <StageCell
            key={person.user_id}
            person={person}
            seat="speaker"
            speaking={speaking?.[person.user_id]}
            micMuted={micMutedById?.[person.user_id]}
            size={56}
            onPress={() => onPressPerson?.(person, 'speaker')}
          />
        ))}
        {Array.from({ length: Math.max(0, seatCount - stagePeople.length) }, (_, i) => (
          <EmptySeatCell
            key={`empty-${i}`}
            index={stagePeople.length + i}
            canTake={canTakeSeat}
            seatMode={seatMode}
            onPress={onPressEmptySeat}
          />
        ))}
        {seatCount === 0 ? (
          <AppText variant="caption" color={SUBTLE} style={styles.emptyStage}>
            Tüm koltuklar dolu.
          </AppText>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, gap: 8 },
  managementRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 18,
    paddingTop: 4,
  },
  speakersScroll: { flex: 1 },
  speakersGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 14,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  cell: { alignItems: 'center', width: 76, gap: 4 },
  avatarRing: {
    borderRadius: 999,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.18)',
    padding: 2,
  },
  avatarRingSpeaking: {
    borderColor: '#58A6FF',
    // Konuşma halkası: canlı yayınlardaki gibi mavi parlama.
    shadowColor: '#58A6FF',
    shadowOpacity: 0.8,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 0 },
    elevation: 6,
  },
  avatarRingManagement: {
    borderColor: 'rgba(88,166,255,0.55)',
  },
  speakingPing: {
    position: 'absolute',
    borderWidth: 2,
    borderColor: '#58A6FF',
  },
  micBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: 'rgba(20,26,46,0.9)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { textAlign: 'center' },
  roleBadge: {
    borderRadius: 999,
    backgroundColor: 'rgba(88,166,255,0.22)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(88,166,255,0.45)',
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  roleBadgeOwner: {
    backgroundColor: 'rgba(229,72,77,0.22)',
    borderColor: 'rgba(229,72,77,0.5)',
  },
  roleText: { fontSize: 9, fontWeight: '700', letterSpacing: 0.4 },
  emptyRing: {
    borderStyle: 'dashed',
    borderColor: 'rgba(255,255,255,0.22)',
  },
  emptyRingActive: {
    borderColor: 'rgba(88,166,255,0.6)',
    borderStyle: 'solid',
  },
  emptyAvatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(255,255,255,0.05)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyAvatarActive: {
    backgroundColor: 'rgba(88,166,255,0.15)',
  },
  emptyStage: { textAlign: 'center', paddingVertical: 24, paddingHorizontal: 32 },
});
