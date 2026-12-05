import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { requireOptionalNativeModule } from 'expo-modules-core';
import type { CameraType } from 'expo-camera';
import { useRouter } from '@/utils/router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Button, IconButton } from '@/components/ui';
import { FeatureDisabled } from '@/features/flags/components/FeatureDisabled';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { requestCallPermissions } from '@/features/calls/call-permissions';
import { useKeyboard } from '@/providers/keyboard';
import { useAuthStore } from '@/stores/auth-store';
import { unwrap } from '@/utils/result';
import { haptics } from '@/utils/haptics';

import { liveQueryKeys } from '@/features/live/hooks/use-live';
import { listActiveLiveStreams, startLiveStream } from '@/features/live/services/live-stream-service';

type CameraModule = typeof import('expo-camera');

/**
 * Canlı yayın başlatma ekranı: mümkün olan en kısa sürede kamera önizlemesi
 * + yayın oluşturma. Medya odası (LiveKit) yayıncı ekranında kurulur; burada
 * yalnızca expo-camera önizlemesi gösterilir — yayın "başladı" sayılmadan
 * önce sunucuda `live_streams` satırı açılır.
 */
export default function LiveStartScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const uid = useAuthStore((state) => state.session?.user?.id);

  const [cameraModule] = useState<CameraModule | null>(() => {
    if (Platform.OS === 'web') {
      return null;
    }
    try {
      if (!requireOptionalNativeModule('ExpoCamera')) {
        return null;
      }
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require('expo-camera') as CameraModule;
    } catch {
      return null;
    }
  });

  const [title, setTitle] = useState('');
  const [starting, setStarting] = useState(false);
  const [permissionError, setPermissionError] = useState<string | null>(null);

  // Başlık input'u + buton klavye açılınca klavyenin üstüne taşınır;
  // önizlemeye dokunmak klavyeyi kapatır.
  const { height: keyboardHeight } = useKeyboard();
  const bottomOffset = insets.bottom + 16;
  const keyboardShift = useAnimatedStyle(() => {
    const kb = keyboardHeight.value + (Platform.OS === 'android' ? insets.bottom : 0);
    return { transform: [{ translateY: Math.min(0, bottomOffset - kb) }] };
  }, [bottomOffset, insets.bottom]);
  const dismissKeyboard = useCallback(() => Keyboard.dismiss(), []);

  const close = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/live' as never);
    }
  }, [router]);

  // İzinler önceden kontrol edilir: "Yayını Başlat" anında bekleme olmasın.
  const ensurePermissions = useCallback(async () => {
    if (Platform.OS === 'web') {
      return true;
    }
    const result = await requestCallPermissions('video');
    if (!result.granted) {
      setPermissionError(
        result.canAskAgain
          ? 'Kamera ve mikrofon izni gerekiyor.'
          : 'Kamera ve mikrofon izni reddedildi. Sistem ayarlarından açabilirsin.',
      );
      return false;
    }
    setPermissionError(null);
    return true;
  }, []);

  const startMutation = useMutation({
    mutationFn: () => unwrap(startLiveStream(title)),
    onSuccess: (stream) => {
      haptics.success();
      void queryClient.invalidateQueries({ queryKey: liveQueryKeys.active });
      router.replace(`/live/broadcast/${stream.id}` as never);
    },
    onError: (error) => {
      // Zaten yayında olan kullanıcı mevcut yayınına yönlendirilir.
      if ((error as { code?: string }).code === 'duplicate' && uid) {
        void (async () => {
          const streams = await unwrap(listActiveLiveStreams());
          const mine = streams.find((stream) => stream.host_id === uid);
          if (mine) {
            router.replace(`/live/broadcast/${mine.id}` as never);
            return;
          }
          Alert.alert('Hata', 'Yayın başlatılamadı. Tekrar dene.');
        })();
        return;
      }
      Alert.alert('Yayın başlatılamadı', error.message || 'Tekrar dene.');
    },
    onSettled: () => setStarting(false),
  });

  const begin = useCallback(async () => {
    if (starting) {
      return;
    }
    haptics.press();
    setStarting(true);
    const granted = await ensurePermissions();
    if (!granted) {
      setStarting(false);
      return;
    }
    startMutation.mutate();
  }, [ensurePermissions, startMutation, starting]);

  // Önizleme `CameraPreview` içindeki expo-camera izin hook'larıyla açılır;
  // izinler eksikse hook'lar kendisi ister. `permissionsChecked` yalnızca
  // "Yayını Başlat" akışındaki `ensurePermissions` sonucunu yansıtır.
  const canUseCamera = Boolean(cameraModule) && !permissionError;
  const liveOn = useFeature('module.live');

  if (!liveOn) {
    return <FeatureDisabled title="Canlı Yayın" />;
  }

  return (
    <View style={styles.root}>
      {cameraModule && canUseCamera ? (
        <Pressable style={StyleSheet.absoluteFill} onPress={dismissKeyboard}>
          <CameraPreview camera={cameraModule} />
        </Pressable>
      ) : (
        <Pressable style={styles.placeholder} onPress={dismissKeyboard}>
          <View style={styles.placeholderIconWrap}>
            <Ionicons name="videocam" size={44} color="rgba(255,255,255,0.85)" />
          </View>
          <AppText variant="body" color="rgba(255,255,255,0.75)" align="center">
            {permissionError ??
              (Platform.OS === 'web'
                ? 'Yayın başlatmak için aşağıdaki bilgiyi gir.'
                : 'Kamera izni bekleniyor…')}
          </AppText>
        </Pressable>
      )}

      {/* Üst ve alt okunabilirlik perdeleri */}
      <LinearGradient
        colors={['rgba(4,8,18,0.72)', 'rgba(4,8,18,0)']}
        style={styles.topScrim}
        pointerEvents="none"
      />
      <LinearGradient
        colors={['rgba(4,8,18,0)', 'rgba(4,8,18,0.78)']}
        style={styles.bottomScrim}
        pointerEvents="none"
      />

      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        <IconButton
          name="close"
          accessibilityLabel="Kapat"
          variant="glass"
          color="#FFFFFF"
          onPress={close}
        />
        <View style={styles.titleWrap}>
          <View style={styles.liveDot} />
          <AppText variant="h3" color="#FFFFFF">
            Canlı Yayın
          </AppText>
        </View>
        <View style={styles.topSpacer} />
      </View>

      <Animated.View style={[styles.bottom, { paddingBottom: insets.bottom + 16 }, keyboardShift]}>
        <View style={styles.panel}>
          <View style={styles.inputRow}>
            <Ionicons name="create-outline" size={18} color="rgba(255,255,255,0.6)" />
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="Yayınına bir başlık ver…"
              placeholderTextColor="rgba(255,255,255,0.5)"
              maxLength={120}
              editable={!starting}
              style={[styles.titleInput, { color: '#FFFFFF' }]}
            />
            {title.length > 0 ? (
              <AppText variant="caption" color="rgba(255,255,255,0.45)">
                {120 - title.length}
              </AppText>
            ) : null}
          </View>
          <View style={styles.hintRow}>
            <Ionicons name="people-outline" size={13} color="rgba(255,255,255,0.55)" />
            <AppText variant="caption" color="rgba(255,255,255,0.55)">
              Yayın herkese açık başlar; izleyiciler katılabilir.
            </AppText>
          </View>
        </View>
        <Button
          label={starting ? 'Yayın başlatılıyor…' : 'Yayını Başlat'}
          size="lg"
          fullWidth
          loading={starting}
          leftIcon={<Ionicons name="radio" size={18} color="#FFFFFF" />}
          onPress={() => void begin()}
        />
        {permissionError ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setPermissionError(null);
              void ensurePermissions();
            }}
            style={styles.retryLink}
          >
            <AppText variant="label" color="#FFFFFF" align="center">
              İzinleri tekrar kontrol et
            </AppText>
          </Pressable>
        ) : null}
      </Animated.View>
    </View>
  );
}

function CameraPreview({ camera }: { camera: CameraModule }) {
  const { CameraView, useCameraPermissions, useMicrophonePermissions } = camera;
  const [permission, requestCameraPermission] = useCameraPermissions();
  const [micPermission, requestMicPermission] = useMicrophonePermissions();
  const [facing, setFacing] = useState<CameraType>('front');

  // expo-camera'nın kendi izin nesneleri eksikse burada da istenir;
  // böylece önizleme `ensurePermissions` ile aynı durumunu paylaşır.
  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) {
      void requestCameraPermission();
    }
    if (micPermission && !micPermission.granted && micPermission.canAskAgain) {
      void requestMicPermission();
    }
  }, [permission, micPermission, requestCameraPermission, requestMicPermission]);

  const granted = Boolean(permission?.granted && micPermission?.granted);
  if (!granted) {
    return <View style={styles.placeholder} />;
  }

  return (
    <>
      <CameraView style={StyleSheet.absoluteFill} facing={facing} mode="video" />
      <View style={styles.flipWrap} pointerEvents="box-none">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Kamerayı çevir"
          onPress={() => setFacing((current) => (current === 'front' ? 'back' : 'front'))}
          style={styles.flipButton}
        >
          <Ionicons name="camera-reverse-outline" size={22} color="#FFFFFF" />
        </Pressable>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0B1020' },
  placeholder: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    paddingHorizontal: 32,
  },
  placeholderIconWrap: {
    width: 88,
    height: 88,
    borderRadius: 44,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  topScrim: { position: 'absolute', top: 0, left: 0, right: 0, height: 150 },
  bottomScrim: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 320 },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    gap: 8,
  },
  topSpacer: { width: 44, height: 44 },
  titleWrap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  liveDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#E5484D' },
  flipWrap: { position: 'absolute', right: 16, top: '42%' },
  flipButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(11,16,32,0.55)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 16,
    gap: 12,
  },
  panel: {
    borderRadius: 18,
    backgroundColor: 'rgba(11,16,32,0.55)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  titleInput: { flex: 1, fontSize: 15, paddingVertical: 6 },
  hintRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  retryLink: { paddingVertical: 6 },
});
