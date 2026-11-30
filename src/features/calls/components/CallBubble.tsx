import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Avatar } from '@/components/ui';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { haptics } from '@/utils/haptics';

import { useActiveCall, useActiveCallState } from '../active-call-context';
import { formatCallElapsed, isCallFinished } from '../constants';

/**
 * Küçültülmüş aramanın yüzen baloncuğu.
 *
 * Üzerine dokununca tam ekran karta döner; kırmızı düğme aramayı bitirir.
 * Arama iki tarafta da bitince sağlayıcı baloncuğu kendiliğinden kaldırır.
 */
export function CallBubble() {
  const { data, media, elapsed } = useActiveCallState();
  const { expand, hangUp } = useActiveCall();

  if (!data) {
    return null;
  }

  const video = data.kind === 'video';
  const finished = isCallFinished(data.status);
  const incoming = !data.is_caller && data.status === 'ringing';
  const peerName =
    `${data.peer_first_name ?? ''} ${data.peer_last_name ?? ''}`.trim() || data.peer_username;

  const statusLabel = finished
    ? data.status === 'declined'
      ? 'Reddedildi'
      : data.status === 'missed'
        ? 'Cevapsız'
        : data.status === 'failed'
          ? 'Başarısız'
          : 'Arama sona erdi'
    : data.status === 'accepted'
      ? media.connected
        ? formatCallElapsed(elapsed)
        : 'Bağlanıyor…'
      : incoming
        ? 'Gelen arama'
        : data.is_caller
          ? 'Aranıyor…'
          : 'Bağlanıyor…';

  return (
    <View pointerEvents="box-none" style={styles.overlay}>
      <View style={styles.anchor}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${peerName} aramasını aç`}
          onPress={() => {
            haptics.selection();
            expand();
          }}
          style={({ pressed }) => [styles.bubble, { opacity: pressed ? 0.92 : 1 }]}
        >
          <Avatar uri={mediaPublicUrl('avatar', data.peer_avatar_path)} name={peerName} size={40} />
          <View style={styles.textWrap}>
            <View style={styles.nameRow}>
              <Ionicons
                name={video ? 'videocam' : 'call'}
                size={11}
                color={finished ? '#A2AEC7' : '#7CE0AE'}
              />
              <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={1} style={styles.name}>
                {peerName}
              </AppText>
            </View>
            <AppText variant="caption" color={finished ? '#A2AEC7' : '#7CE0AE'} numberOfLines={1}>
              {statusLabel}
            </AppText>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Aramayı bitir"
            onPress={() => {
              haptics.press();
              hangUp();
            }}
            style={({ pressed }) => [styles.hangup, { opacity: pressed ? 0.75 : 1 }]}
          >
            <Ionicons name="call" size={17} color="#FFFFFF" style={styles.hangupIcon} />
          </Pressable>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 1001,
    elevation: 1001,
  },
  anchor: {
    position: 'absolute',
    right: 14,
    bottom: 96,
  },
  bubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingLeft: 8,
    paddingRight: 7,
    paddingVertical: 7,
    borderRadius: 999,
    maxWidth: 268,
    backgroundColor: 'rgba(13, 20, 38, 0.94)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.18)',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 12,
  },
  textWrap: { flexShrink: 1, gap: 1, minWidth: 0 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  name: { flexShrink: 1 },
  hangup: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#E5484D',
  },
  hangupIcon: { transform: [{ rotate: '135deg' }] },
});
