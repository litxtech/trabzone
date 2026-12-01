import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Avatar, IconButton } from '@/components/ui';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import { useActiveCall, useActiveCallState } from '../active-call-context';
import { callPermissionsGranted } from '../call-permissions';
import { formatCallElapsed, isCallFinished } from '../constants';
import { CallBubble } from './CallBubble';
import { CallPermissionSheet } from './CallPermissionSheet';

/** Küçültülmüş arama baloncuğu; tam ekran kart ise burada çizilir. */
export function ActiveCallOverlay() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { data, media, elapsed, minimized, live, mediaMessage, tokenError, respondPending } =
    useActiveCallState();
  const { close, minimize, hangUp, respond, toggleMic, toggleCamera, retryToken } = useActiveCall();
  const [permSheetOpen, setPermSheetOpen] = useState(false);
  const permCheckedFor = useRef<string | null>(null);

  const finished = isCallFinished(data?.status);
  const incoming = Boolean(data && !data.is_caller && data.status === 'ringing');

  // Gelen aramada mikrofon/kamera izni yoksa onay kartı arama ekranının
  // üstünde açılır; kart kapanınca "aranıyor" ekranı görünür kalır.
  useEffect(() => {
    if (!incoming || !data || permCheckedFor.current === data.id) {
      return;
    }
    permCheckedFor.current = data.id;
    void callPermissionsGranted(data.kind)
      .then((granted) => {
        if (!granted) {
          setPermSheetOpen(true);
        }
      })
      .catch(() => setPermSheetOpen(true));
  }, [incoming, data]);

  const handleAccept = () => {
    haptics.selection();
    const kind = data?.kind ?? 'audio';
    void callPermissionsGranted(kind)
      .then((granted) => {
        if (granted) {
          respond(true);
        } else {
          setPermSheetOpen(true);
        }
      })
      .catch(() => setPermSheetOpen(true));
  };

  // Android donanım geri tuşu aramayı kapatmaz; baloncuğa küçültür.
  // Bitmiş aramada kart zaten kısa süre içinde kendiliğinden kapanır.
  useEffect(() => {
    if (finished || minimized || Platform.OS !== 'android') {
      return;
    }
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      minimize();
      return true;
    });
    return () => subscription.remove();
  }, [finished, minimize, minimized]);

  const peerName = useMemo(() => {
    if (!data) {
      return 'Arama';
    }
    return (
      `${data.peer_first_name ?? ''} ${data.peer_last_name ?? ''}`.trim() || data.peer_username
    );
  }, [data]);

  if (!data) {
    return null;
  }

  if (minimized) {
    return <CallBubble />;
  }

  const video = data.kind === 'video';
  const active = data.status === 'accepted';
  const showRemoteVideo = video && media.remoteCameraEnabled && live;

  const statusLabel = finished
    ? data.status === 'declined'
      ? 'Arama reddedildi'
      : data.status === 'missed'
        ? 'Cevapsız arama'
        : data.status === 'failed'
          ? 'Arama başarısız'
          : 'Arama sona erdi'
    : active
      ? media.connected
        ? formatCallElapsed(elapsed)
        : 'Bağlanıyor…'
      : incoming
        ? `${video ? 'Görüntülü' : 'Sesli'} arama geliyor`
        : data.is_caller
          ? 'Aranıyor…'
          : 'Bağlanıyor…';

  return (
    <View style={[styles.root, showRemoteVideo ? styles.transparent : null]}>
      {showRemoteVideo ? null : (
        <LinearGradient
          colors={['#101B38', '#1B2640', '#0B1020']}
          start={{ x: 0.1, y: 0 }}
          end={{ x: 0.9, y: 1 }}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
      )}

      {showRemoteVideo ? null : (
      <View style={[styles.top, { paddingTop: insets.top + 14 }]}>
        <View style={[styles.kindPill, { backgroundColor: 'rgba(255,255,255,0.12)' }]}>
          <Ionicons name={video ? 'videocam-outline' : 'call-outline'} size={13} color="#E7ECF9" />
          <AppText variant="caption" color="#E7ECF9">
            {video ? 'Görüntülü arama' : 'Sesli arama'}
          </AppText>
        </View>

        <Avatar uri={mediaPublicUrl('avatar', data.peer_avatar_path)} name={peerName} size={128} />

        <AppText variant="h2" color="#FFFFFF" align="center" numberOfLines={1}>
          {peerName}
        </AppText>
        <AppText variant="body" color="#A2AEC7" align="center">
          @{data.peer_username}
        </AppText>

        <View style={styles.statusRow}>
          {data.status === 'ringing' || (active && !media.connected) ? (
            <View style={styles.pulseDot} />
          ) : null}
          <AppText variant="bodyStrong" color={active ? '#7CE0AE' : '#D7DEEF'} align="center">
            {statusLabel}
          </AppText>
        </View>
      </View>
      )}

      {mediaMessage ? (
        <View style={[styles.mediaNotice, { borderColor: 'rgba(255,255,255,0.14)' }]}>
          <Ionicons name="cloud-offline-outline" size={16} color="#F2C97D" />
          <AppText variant="caption" color="#F2C97D" style={styles.flex} align="center">
            {mediaMessage}
          </AppText>
          {tokenError ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Tekrar dene" onPress={retryToken}>
              <AppText variant="caption" color="#FFFFFF">
                Tekrar dene
              </AppText>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <View style={[styles.controls, { paddingBottom: insets.bottom + 28 }]}>
        {incoming ? (
          <View style={styles.incomingRow}>
            <Control
              icon="close"
              label="Reddet"
              background="#E5484D"
              onPress={() => {
                haptics.selection();
                respond(false);
              }}
              busy={respondPending}
            />
            <Control
              icon="call"
              label="Kabul et"
              background="#2FBF71"
              onPress={handleAccept}
              busy={respondPending}
            />
          </View>
        ) : finished ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Kapat"
            onPress={close}
            style={({ pressed }) => [
              styles.closeButton,
              { backgroundColor: theme.colors.primary, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <AppText variant="label" color="onPrimary">
              Kapat
            </AppText>
          </Pressable>
        ) : (
          <>
            <View style={styles.controlRow}>
              <Control
                icon={media.micEnabled ? 'mic-outline' : 'mic-off-outline'}
                label={media.micEnabled ? 'Sessize al' : 'Sesi aç'}
                onPress={() => {
                  haptics.selection();
                  toggleMic();
                }}
                disabled={!live}
              />
              <Control icon="volume-high-outline" label="Hoparlör" disabled />
              {video ? (
                <Control
                  icon={media.cameraEnabled ? 'videocam-outline' : 'videocam-off-outline'}
                  label={media.cameraEnabled ? 'Kamerayı kapat' : 'Kamerayı aç'}
                  onPress={() => {
                    haptics.selection();
                    toggleCamera();
                  }}
                  disabled={!live}
                />
              ) : null}
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Aramayı bitir"
              onPress={() => {
                haptics.press();
                hangUp();
              }}
              style={({ pressed }) => [
                styles.hangup,
                { backgroundColor: '#E5484D', opacity: pressed ? 0.85 : 1 },
              ]}
            >
              <Ionicons name="call" size={26} color="#FFFFFF" style={styles.hangupIcon} />
            </Pressable>
            <AppText variant="caption" color="#A2AEC7" align="center">
              Aramayı bitir
            </AppText>
          </>
        )}
      </View>

      {data ? (
        <CallPermissionSheet
          visible={permSheetOpen}
          kind={data.kind}
          incoming
          onClose={() => setPermSheetOpen(false)}
          onProceed={() => {
            setPermSheetOpen(false);
            respond(true);
          }}
        />
      ) : null}

      {incoming || finished ? null : (
        <View style={[styles.minimize, { top: insets.top + 8 }]}>
          <IconButton
            name="chevron-down"
            accessibilityLabel="Aramayı küçült"
            variant="surface"
            size={18}
            onPress={minimize}
          />
        </View>
      )}
    </View>
  );
}

function Control({
  icon,
  label,
  onPress,
  background = 'rgba(255,255,255,0.14)',
  busy = false,
  disabled = false,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress?: () => void;
  background?: string;
  busy?: boolean;
  disabled?: boolean;
}) {
  return (
    <View style={styles.control}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled, busy }}
        disabled={disabled || busy}
        onPress={onPress}
        style={({ pressed }) => [
          styles.controlButton,
          { backgroundColor: background, opacity: disabled ? 0.45 : pressed ? 0.8 : 1 },
        ]}
      >
        {busy ? (
          <ActivityIndicator color="#FFFFFF" size="small" />
        ) : (
          <Ionicons name={icon} size={22} color="#FFFFFF" />
        )}
      </Pressable>
      <AppText variant="caption" color="#A2AEC7">
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: '#0B1020',
    zIndex: 1000,
    elevation: 1000,
  },
  transparent: { backgroundColor: 'transparent' },
  top: { alignItems: 'center', gap: 6, paddingHorizontal: 30, paddingBottom: 18 },  kindPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    marginBottom: 12,
  },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 12 },
  pulseDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#7CE0AE' },
  mediaNotice: {
    position: 'absolute',
    left: 24,
    right: 24,
    bottom: 220,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    padding: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(11,16,32,0.55)',
  },
  controls: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center', gap: 16 },
  incomingRow: { flexDirection: 'row', gap: 56, alignItems: 'center' },
  controlRow: { flexDirection: 'row', gap: 22 },
  control: { alignItems: 'center', gap: 6 },
  controlButton: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hangup: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  hangupIcon: { transform: [{ rotate: '135deg' }] },
  closeButton: { paddingHorizontal: 30, paddingVertical: 13, borderRadius: 999 },
  minimize: { position: 'absolute', right: 16 },
  flex: { flex: 1 },
});
