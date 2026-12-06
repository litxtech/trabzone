import Ionicons from '@expo/vector-icons/Ionicons';
import { requireOptionalNativeModule } from 'expo-modules-core';
import type { CameraMode, CameraType, FlashMode } from 'expo-camera';
import { useLocalSearchParams } from 'expo-router';
import { useRouter } from '@/utils/router';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, IconButton } from '@/components/ui';
import { VideoTrimEditor } from '@/features/media/components/VideoTrimEditor';
import { localFileSize } from '@/features/media/local-file';
import { settleCameraCapture } from '@/features/media/camera-capture';
import { pickMedia, type PickedAsset } from '@/features/media/media-picker';
import { haptics } from '@/utils/haptics';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';

const MAX_STORY_VIDEO_SECONDS = 60;
const MIN_STORY_VIDEO_MS = 900;

type RecordProgress = { durationMs: number | null; fileSize: number | null };

function assetParams(asset: PickedAsset) {
  return {
    uri: asset.uri,
    mediaType: asset.mediaType,
    mimeType: asset.mimeType ?? '',
    fileName: asset.fileName ?? '',
    width: asset.width != null ? String(asset.width) : '',
    height: asset.height != null ? String(asset.height) : '',
    durationMs: asset.durationMs != null ? String(asset.durationMs) : '',
    fileSize: asset.fileSize != null ? String(asset.fileSize) : '',
  };
}

type CameraModule = typeof import('expo-camera');

function StoryCameraInner({ camera }: { camera: CameraModule }) {
  const { CameraView, useCameraPermissions, useMicrophonePermissions } = camera;
  type CameraViewInstance = ComponentRef<typeof CameraView>;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  // target=post: akis composer'i icin cekim; cikti hikayeye degil
  // bekleyen captureWithCamera promise'ine yazilir.
  const params = useLocalSearchParams<{ target?: string }>();
  const forPost = params.target === 'post';
  const [permission, requestPermission] = useCameraPermissions();
  const [micPermission, requestMicPermission] = useMicrophonePermissions();

  const cameraRef = useRef<CameraViewInstance>(null);
  const closedRef = useRef(false);
  const recordingRef = useRef(false);
  // Çekim async: süren çekimde ikinci komut (salla/dokun) yoksayılır.
  const capturingRef = useRef(false);
  const recordStartedAt = useRef(0);
  const recordPromise = useRef<Promise<{ uri: string } | undefined> | null>(null);
  const recordTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastProgress = useRef<RecordProgress>({ durationMs: null, fileSize: null });

  const [facing, setFacing] = useState<CameraType>('back');
  const [mode, setMode] = useState<CameraMode>('picture');
  const [flash, setFlash] = useState<FlashMode>('off');
  const [ready, setReady] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [muted, setMuted] = useState(false);
  // Post akışında çekilen video önce kırpma ekranına düşer.
  const [trimAsset, setTrimAsset] = useState<PickedAsset | null>(null);
  // Kırpma önizlemesi expo-video ister; modül yoksa kayıt doğrudan eklenir.
  const [videoPreviewAvailable] = useState(() => requireOptionalNativeModule('ExpoVideo') != null);

  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) {
      void requestPermission();
    }
  }, [permission, requestPermission]);

  useEffect(
    () => () => {
      closedRef.current = true;
      if (recordTimer.current) {
        clearInterval(recordTimer.current);
      }
      if (recordingRef.current) {
        try {
          cameraRef.current?.stopRecording();
        } catch {
          // Ekran kapanırken oynatıcı zaten serbest kalmış olabilir.
        }
      }
    },
    [],
  );

  const finishWithAsset = useCallback(
    (asset: PickedAsset) => {
      if (closedRef.current) {
        return;
      }
      haptics.success();
      if (forPost) {
        closedRef.current = true;
        settleCameraCapture(asset);
        if (router.canGoBack()) {
          router.back();
        } else {
          router.replace('/feed' as never);
        }
        return;
      }
      router.replace({ pathname: '/compose/story', params: assetParams(asset) } as never);
    },
    [forPost, router],
  );

  const close = useCallback(() => {
    closedRef.current = true;
    if (forPost) {
      settleCameraCapture(null);
    }
    if (recordingRef.current) {
      try {
        cameraRef.current?.stopRecording();
      } catch {
        // Kapatma sırasında kayıt durdurulamazsa sessizce çık.
      }
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/feed' as never);
    }
  }, [forPost, router]);

  // Donanim geri tusu close()'u atlayabilir; ekran kapandiginda bekleyen
  // istek null ile kapatilir (basarili capture'da zaten cozulmustur).
  useEffect(() => () => settleCameraCapture(null), []);

  const pickFromGallery = useCallback(async () => {
    const picked = await pickMedia({ source: 'library', kind: 'all' });
    const first = picked?.[0];
    if (!first) {
      return;
    }
    // Galeriden gelen video da kaydedilenle aynı kırpma ekranına düşer;
    // önizleme modülü yoksa doğrudan hedef akışa gider.
    if (first.mediaType === 'video' && videoPreviewAvailable) {
      setTrimAsset(first);
      return;
    }
    finishWithAsset(first);
  }, [finishWithAsset, videoPreviewAvailable]);

  const takePhoto = useCallback(async () => {
    if (!ready || recordingRef.current || capturingRef.current || !cameraRef.current) {
      return;
    }
    capturingRef.current = true;
    haptics.tap();
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.9 });
      if (!photo?.uri || closedRef.current) {
        return;
      }
      const fileSize = await localFileSize(photo.uri);
      finishWithAsset({
        uri: photo.uri,
        mediaType: 'image',
        mimeType: 'image/jpeg',
        fileName: null,
        width: photo.width,
        height: photo.height,
        durationMs: null,
        fileSize,
      });
    } catch {
      Alert.alert('Kamera', 'Fotoğraf çekilemedi. Tekrar dene.');
    } finally {
      capturingRef.current = false;
    }
  }, [finishWithAsset, ready]);

  const startRecording = useCallback(async () => {
    if (!ready || recordingRef.current || !cameraRef.current || mode !== 'video') {
      return;
    }
    haptics.tap();
    recordingRef.current = true;
    recordStartedAt.current = Date.now();
    lastProgress.current = { durationMs: null, fileSize: null };
    setRecording(true);
    setRecordSeconds(0);
    // Native progress 0.5 sn'de bir gelir; ekrandaki sure 100 ms'de bir
    // tazelenir ki sayac takilmadan aksin.
    recordTimer.current = setInterval(() => {
      setRecordSeconds((Date.now() - recordStartedAt.current) / 1000);
    }, 100);
    recordPromise.current = cameraRef.current
      .recordAsync({
        maxDuration: MAX_STORY_VIDEO_SECONDS,
        progressUpdateInterval: 0.5,
      })
      .catch(() => undefined);
  }, [mode, ready]);

  const stopRecording = useCallback(async () => {
    if (!recordingRef.current) {
      return;
    }
    recordingRef.current = false;
    setRecording(false);
    if (recordTimer.current) {
      clearInterval(recordTimer.current);
      recordTimer.current = null;
    }
    try {
      cameraRef.current?.stopRecording();
    } catch {
      // Kayıt zaten bitmiş olabilir.
    }
    const result = await recordPromise.current;
    recordPromise.current = null;
    if (!result?.uri || closedRef.current) {
      return;
    }
    const elapsed = lastProgress.current.durationMs ?? Date.now() - recordStartedAt.current;
    if (elapsed < MIN_STORY_VIDEO_MS) {
      return;
    }
    haptics.success();
    const fileSize = lastProgress.current.fileSize ?? (await localFileSize(result.uri));
    const asset: PickedAsset = {
      uri: result.uri,
      mediaType: 'video',
      mimeType: 'video/mp4',
      fileName: null,
      width: null,
      height: null,
      durationMs: lastProgress.current.durationMs,
      fileSize,
    };
    // Çekilen video (hikâye veya gönderi) kırpma ekranına düşer;
    // çıkış asset'i hedef akışa göre yönlendirilir.
    if (videoPreviewAvailable) {
      setTrimAsset(asset);
      return;
    }
    finishWithAsset(asset);
  }, [finishWithAsset, videoPreviewAvailable]);

  const cameraGranted = permission?.granted === true;
  const micGranted = micPermission?.granted === true;
  const shutterDisabled = !ready || !cameraGranted || (recording && mode === 'picture');

  // Post akışında video kaydı kırpma ekranına düşer.
  if (trimAsset) {
    return (
      <VideoTrimEditor
        asset={trimAsset}
        onDone={(asset) => {
          setTrimAsset(null);
          finishWithAsset(asset);
        }}
        onCancel={() => setTrimAsset(null)}
      />
    );
  }

  return (
    <View style={styles.root}>
      {cameraGranted ? (
        <CameraView
          ref={cameraRef}
          style={StyleSheet.absoluteFill}
          facing={facing}
          mode={mode}
          flash={flash}
          // Ayna yok: onizleme ve kayit birebir ayni gorunur; paylasilan
          // video izleyicide de ters cevrilmis olmaz.
          mirror={false}
          videoQuality="1080p"
          videoStabilizationMode="auto"
          mute={!micGranted || muted}
          onCameraReady={() => setReady(true)}
          onMountError={() => Alert.alert('Kamera', 'Kamera başlatılamadı.')}
          onRecordingProgress={(event) => {
            const duration = event.duration;
            const fileSize = event.fileSize;
            // Sure ekranda ayri bir 100 ms'lik sayacla akiyor; burada
            // yalnizca sure/boyut metadata'si saklanir.
            lastProgress.current = {
              durationMs: Number.isFinite(duration) ? Math.round(duration * 1000) : null,
              fileSize: Number.isFinite(fileSize) ? fileSize : null,
            };
          }}
        />
      ) : (
        <View style={styles.permission}>
          {permission === null ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <>
              <View style={styles.permissionIcon}>
                <Ionicons name="camera-outline" size={28} color="#FFFFFF" />
              </View>
              <AppText variant="bodyStrong" color="#FFFFFF" align="center">
                Kamera izni gerekiyor
              </AppText>
              <AppText variant="caption" color="rgba(255,255,255,0.72)" align="center">
                Fotoğraf veya video çekmek için kamera iznini aç ya da galeriden medya seç.
              </AppText>
              <View style={styles.permissionActions}>
                {permission.canAskAgain ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Kamera iznini tekrar iste"
                    onPress={() => void requestPermission()}
                    style={({ pressed }) => [
                      styles.permissionButton,
                      { backgroundColor: '#FFFFFF', opacity: pressed ? 0.85 : 1 },
                    ]}
                  >
                    <AppText variant="label" color="#0B1220">
                      İzin ver
                    </AppText>
                  </Pressable>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Kamera ayarlarını aç"
                    onPress={() => void Linking.openSettings()}
                    style={({ pressed }) => [
                      styles.permissionButton,
                      { backgroundColor: '#FFFFFF', opacity: pressed ? 0.85 : 1 },
                    ]}
                  >
                    <AppText variant="label" color="#0B1220">
                      Ayarları aç
                    </AppText>
                  </Pressable>
                )}
              </View>
            </>
          )}
        </View>
      )}

      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        <IconButton
          name="chevron-down"
          accessibilityLabel="Kapat"
          variant="glass"
          color="#FFFFFF"
          onPress={close}
        />
        <View style={styles.topCenter}>
          {recording ? (
            <View style={styles.recordingPill}>
              <View style={styles.recordDot} />
              <AppText variant="caption" color="#FFFFFF">
                {recordSeconds.toFixed(1)} sn
              </AppText>
            </View>
          ) : (
            <AppText variant="label" color="rgba(255,255,255,0.86)">
              {mode === 'picture' ? 'Fotoğraf' : 'Video'}
            </AppText>
          )}
        </View>
        <View style={styles.topActions}>
          <IconButton
            name={muted ? 'volume-mute' : 'volume-high'}
            accessibilityLabel={muted ? 'Sesi aç' : 'Sesi kapat'}
            variant="glass"
            color="#FFFFFF"
            disabled={recording}
            onPress={() => setMuted((current) => !current)}
          />
          <IconButton
            name={flash === 'off' ? 'flash-off' : flash === 'on' ? 'flash' : 'flash-outline'}
            accessibilityLabel="Flaş"
            variant="glass"
            color="#FFFFFF"
            onPress={() =>
              setFlash((current) => (current === 'off' ? 'on' : current === 'on' ? 'auto' : 'off'))
            }
          />
          <IconButton
            name={facing === 'back' ? 'camera-reverse-outline' : 'camera-outline'}
            accessibilityLabel="Kamerayı çevir"
            variant="glass"
            color="#FFFFFF"
            disabled={recording}
            onPress={() => setFacing((current) => (current === 'back' ? 'front' : 'back'))}
          />
        </View>
      </View>

      <View style={[styles.bottom, { paddingBottom: insets.bottom + 18 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={mode === 'picture' ? 'Video moduna geç' : 'Fotoğraf moduna geç'}
          disabled={recording}
          onPress={() => {
            const next = mode === 'picture' ? 'video' : 'picture';
            if (next === 'video' && !micGranted) {
              void requestMicPermission();
            }
            setMode(next);
          }}
          style={({ pressed }) => [styles.modePill, { opacity: pressed || recording ? 0.65 : 1 }]}
        >
          <Ionicons
            name={mode === 'picture' ? 'videocam-outline' : 'camera-outline'}
            size={15}
            color="#FFFFFF"
          />
          <AppText variant="label" color="#FFFFFF">
            {mode === 'picture' ? 'Video' : 'Fotoğraf'}
          </AppText>
        </Pressable>

        <View style={styles.controlsRow}>
          <IconButton
            name="images-outline"
            accessibilityLabel="Galeriden seç"
            variant="glass"
            color="#FFFFFF"
            onPress={() => void pickFromGallery()}
            style={styles.sideButton}
          />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={mode === 'picture' ? 'Fotoğraf çek' : 'Videoyu kaydet'}
            accessibilityState={{ disabled: shutterDisabled }}
            disabled={shutterDisabled}
            onPress={mode === 'picture' ? () => void takePhoto() : undefined}
            onPressIn={mode === 'video' ? () => void startRecording() : undefined}
            onPressOut={mode === 'video' ? () => void stopRecording() : undefined}
            style={({ pressed }) => [
              styles.shutter,
              { opacity: shutterDisabled ? 0.45 : pressed ? 0.85 : 1 },
            ]}
          >
            <View
              style={[
                styles.shutterInner,
                mode === 'video' && recording ? styles.shutterRecording : null,
                { borderColor: mode === 'video' && recording ? '#FF3B30' : '#FFFFFF' },
              ]}
            />
          </Pressable>

          <View style={styles.sideButton} />
        </View>
      </View>
    </View>
  );
}

/**
 * expo-camera native modülü içermeyen build'lerde (eski dev client, web)
 * uygulamanın açılışta çökmesini engeller: modül tembel yüklenir, yoksa
 * kamera ekranı yerine galeriye yönlendiren sade bir durum gösterilir.
 */
export default function StoryCameraScreen() {
  return (
    <FeatureGate feature="social.story_upload" title="Hikâye">
      <StoryCameraScreenInner />
    </FeatureGate>
  );
}

function StoryCameraScreenInner() {
  const router = useRouter();
  const params = useLocalSearchParams<{ target?: string }>();
  const forPost = params.target === 'post';
  const [cameraModule] = useState<CameraModule | null>(() => {
    try {
      // Native modül yoksa expo-camera'nın JS tarafı require anında patlar;
      // önce opsiyonel kontrolle modülün varlığını doğrula.
      if (!requireOptionalNativeModule('ExpoCamera')) {
        return null;
      }
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require('expo-camera') as CameraModule;
    } catch {
      return null;
    }
  });

  const pickFromGallery = useCallback(async () => {
    const picked = await pickMedia({ source: 'library', kind: 'all' });
    const first = picked?.[0];
    if (!first) {
      return;
    }
    haptics.success();
    if (forPost) {
      settleCameraCapture(first);
      if (router.canGoBack()) {
        router.back();
      } else {
        router.replace('/feed' as never);
      }
      return;
    }
    router.replace({ pathname: '/compose/story', params: assetParams(first) } as never);
  }, [forPost, router]);

  const close = useCallback(() => {
    if (forPost) {
      settleCameraCapture(null);
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/feed' as never);
    }
  }, [forPost, router]);

  // Donanim geri tusunda da bekleyen istek null ile kapansin.
  useEffect(() => () => settleCameraCapture(null), []);

  if (cameraModule === null) {
    return (
      <View style={styles.root}>
        <View style={[styles.topBar, { paddingTop: 60 }]}>
          <IconButton
            name="chevron-down"
            accessibilityLabel="Kapat"
            variant="glass"
            color="#FFFFFF"
            onPress={close}
          />
        </View>
        <View style={styles.permission}>
          <View style={styles.permissionIcon}>
            <Ionicons name="camera-outline" size={28} color="#FFFFFF" />
          </View>
          <AppText variant="bodyStrong" color="#FFFFFF" align="center">
            Kamera kullanılamıyor
          </AppText>
          <AppText variant="caption" color="rgba(255,255,255,0.72)" align="center">
            Bu sürümde kamera modülü yok. Fotoğraf veya video için galeriden medya seçebilirsin.
          </AppText>
          <View style={styles.permissionActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Galeriden seç"
              onPress={() => void pickFromGallery()}
              style={({ pressed }) => [
                styles.permissionButton,
                { backgroundColor: '#FFFFFF', opacity: pressed ? 0.85 : 1 },
              ]}
            >
              <AppText variant="label" color="#0B1220">
                Galeriden seç
              </AppText>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  return <StoryCameraInner camera={cameraModule} />;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000000' },
  permission: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 34,
    backgroundColor: '#05070D',
  },
  permissionIcon: {
    width: 58,
    height: 58,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.1)',
    marginBottom: 4,
  },
  permissionActions: { flexDirection: 'row', gap: 10, marginTop: 8 },
  permissionButton: {
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: 999,
    minHeight: 42,
    justifyContent: 'center',
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingBottom: 8,
  },
  topCenter: { flex: 1, alignItems: 'center' },
  topActions: { flexDirection: 'row', gap: 8 },
  recordingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  recordDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#FF3B30' },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    gap: 18,
    paddingTop: 16,
    paddingHorizontal: 22,
    backgroundColor: 'rgba(4,6,12,0.18)',
  },
  modePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.16)',
    minHeight: 34,
  },
  controlsRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sideButton: { width: 52, height: 52 },
  shutter: {
    width: 74,
    height: 74,
    borderRadius: 37,
    borderWidth: 4,
    borderColor: 'rgba(255,255,255,0.9)',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  shutterInner: {
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 3,
    borderColor: '#FFFFFF',
    backgroundColor: '#FFFFFF',
  },
  shutterRecording: { width: 44, height: 44, borderRadius: 10 },
});
