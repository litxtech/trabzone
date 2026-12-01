import Ionicons from '@expo/vector-icons/Ionicons';
import { usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Animated, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Avatar } from '@/components/ui';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { leaveAudioRoom } from '@/features/audio-rooms/services/audio-room-service';
import {
  audioRoomMediaHandle,
  useAudioRoomSessionStore,
} from '@/features/audio-rooms/session-store';
import { useRouter } from '@/utils/router';
import { haptics } from '@/utils/haptics';

/** Konuşma göstergesi: herhangi bir katılımcı konuşuyorsa nabız atan nokta. */
function SpeakingDot() {
  const [opacity] = useState(() => new Animated.Value(0.35));
  useEffect(() => {
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 600, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.35, duration: 600, useNativeDriver: true }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [opacity]);
  return <Animated.View style={[styles.speakingDot, { opacity }]} />;
}

/**
 * Ses odası mini player'ı: odadan "geri" dönüldüğünde (veya uygulama
 * arka plandayken ön plana dönüldüğünde) altta beliren küçük kart.
 * Bağlantı kopmaz — dinleme ve (sahnedeysen) konuşma sürer.
 * Oda ekranı açıkken gizlenir; dokununca odaya dönülür, X ile gerçekten
 * ayrılınır.
 */
export function AudioRoomMiniPlayer() {
  const session = useAudioRoomSessionStore((state) => state.session);
  const media = useAudioRoomSessionStore((state) => state.media);
  const deactivate = useAudioRoomSessionStore((state) => state.deactivate);
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const anyoneSpeaking = media.participants.some((participant) => participant.speaking);

  if (!session || pathname.includes('/audio-room/')) {
    return null;
  }

  const openRoom = () => {
    haptics.tap();
    router.push(`/audio-room/${session.roomId}` as never);
  };

  const toggleMic = () => {
    haptics.tap();
    void audioRoomMediaHandle.current?.setMicrophoneEnabled(!media.micEnabled);
  };

  const leave = () => {
    haptics.tap();
    Alert.alert('Odadan ayrıl', 'Ses odasından tamamen ayrılmak istiyor musun?', [
      { text: 'Vazgeç', style: 'cancel' },
      {
        text: 'Ayrıl',
        style: 'destructive',
        onPress: () => {
          void leaveAudioRoom(session.roomId);
          deactivate();
        },
      },
    ]);
  };

  return (
    <View
      style={[
        styles.wrap,
        { bottom: insets.bottom + 84, paddingHorizontal: 16 },
      ]}
      pointerEvents="box-none"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${session.title || 'Ses odası'} odasına dön`}
        onPress={openRoom}
        style={({ pressed }) => [styles.card, { opacity: pressed ? 0.92 : 1 }]}
      >
        <View style={styles.avatarWrap}>
          <Avatar
            uri={mediaPublicUrl('avatar', session.ownerAvatarPath)}
            name={session.ownerName}
            size={40}
            recycleKey={session.roomId}
          />
          {anyoneSpeaking ? <SpeakingDot /> : null}
        </View>
        <View style={styles.textWrap}>
          <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={1}>
            {session.title || 'Ses Odası'}
          </AppText>
          <AppText variant="caption" color="rgba(255,255,255,0.6)" numberOfLines={1}>
            {session.ownerName} · {anyoneSpeaking ? 'Konuşuluyor' : 'Canlı ses odası'}
          </AppText>
        </View>
        {session.canPublish ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={media.micEnabled ? 'Mikrofonu kapat' : 'Mikrofonu aç'}
            onPress={toggleMic}
            hitSlop={8}
            style={({ pressed }) => [
              styles.micButton,
              media.micEnabled && styles.micButtonActive,
              { opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <Ionicons
              name={media.micEnabled ? 'mic' : 'mic-off'}
              size={17}
              color={media.micEnabled ? '#FFFFFF' : 'rgba(255,255,255,0.75)'}
            />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Odadan ayrıl"
          onPress={leave}
          hitSlop={8}
          style={({ pressed }) => [styles.closeButton, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Ionicons name="close" size={16} color="rgba(255,255,255,0.7)" />
        </Pressable>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 18,
    backgroundColor: 'rgba(13,19,38,0.92)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 12,
    paddingVertical: 10,
    // Canlı yayın / oda kartlarıyla aynı cam görünümü.
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 10,
  },
  avatarWrap: { position: 'relative' },
  speakingDot: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#4ADE80',
    borderWidth: 2,
    borderColor: 'rgba(13,19,38,0.92)',
  },
  textWrap: { flex: 1, gap: 1 },
  micButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  micButtonActive: {
    backgroundColor: '#4169F5',
  },
  closeButton: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
});
