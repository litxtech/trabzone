import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { useEvent } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import type { CameraMode, CameraType, FlashMode } from 'expo-camera';
import { useLocalSearchParams } from 'expo-router';
import { useRouter } from '@/utils/router';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  PanResponder,
  Pressable,
  StyleSheet,
  View,
  type GestureResponderEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, IconButton } from '@/components/ui';
import { localFileSize } from '@/features/media/local-file';
import { settleCameraCapture } from '@/features/media/camera-capture';
import { pickMedia, type PickedAsset } from '@/features/media/media-picker';
import {
  formatVideoDuration,
  generateVideoFrames,
  trimVideo,
} from '@/features/media/video-service';
import { haptics } from '@/utils/haptics';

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
  const [videoPreviewAvailable] = useState(
    () => requireOptionalNativeModule('ExpoVideo') != null,
  );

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
    if (!ready || recordingRef.current || !cameraRef.current) {
      return;
    }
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
    const fileSize =
      lastProgress.current.fileSize ?? (await localFileSize(result.uri));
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
      <TrimEditor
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
          style={({ pressed }) => [
            styles.modePill,
            { opacity: pressed || recording ? 0.65 : 1 },
          ]}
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

/** Kırpma şeridindeki kare sayısı; zaman çizelgesi bu kadar örnek gösterir. */
const TRIM_STRIP_FRAMES = 8;
/** Seçilebilecek en kısa aralık. */
const TRIM_MIN_MS = 500;
/** Parmağın tutamaç yerine sayılması için piksel toleransı. */
const TRIM_HANDLE_HIT_PX = 36;

type TrimGestureMode = 'start' | 'end' | 'seek';

/**
 * Video kırpma ekranı (Instagram tarzı).
 *
 * Tam ekran oynatıcı seçili aralıkta döngüye girer; alttaki film şeridi
 * üzerinde iki tutamaç sürüklenerek başlangıç/bitiş ayarlanır, şeride
 * dokunmak oynatma kafasını o noktaya taşır. "Kırp" ffmpeg ile gerçek
 * kırpmayı yapar, "Olduğu gibi" işaretsiz dosyayla devam eder. Kırpma
 * başarısızsa orijinal dosya kullanılır. Hem hikâye hem gönderi akışı
 * bu ekranı paylaşır.
 */
function TrimEditor({
  asset,
  onDone,
  onCancel,
}: {
  asset: PickedAsset;
  onDone: (asset: PickedAsset) => void;
  onCancel: () => void;
}) {
  const insets = useSafeAreaInsets();
  const player = useVideoPlayer(asset.uri, (instance) => {
    instance.loop = false;
    instance.muted = true;
    instance.timeUpdateEventInterval = 0.1;
    instance.play();
  });
  const { currentTime } = useEvent(player, 'timeUpdate', {
    currentTime: player.currentTime,
    currentLiveTimestamp: player.currentLiveTimestamp,
    currentOffsetFromLive: player.currentOffsetFromLive,
    bufferedPosition: player.bufferedPosition,
  });
  const { isPlaying } = useEvent(player, 'playingChange', {
    isPlaying: player.playing,
  });
  const [startMs, setStartMs] = useState(0);
  const [endMs, setEndMs] = useState<number | null>(null);
  const [working, setWorking] = useState(false);
  const [muted, setMuted] = useState(true);
  const [stripWidth, setStripWidth] = useState(0);
  /** `null`: kareler üretiliyor; `[]`: üretilemedi (düz şerit gösterilir). */
  const [frames, setFrames] = useState<(string | null)[] | null>(null);

  // Süre önce kayıttan/asset'ten gelir; gelmezse oynatıcının metadata'sı
  // yüklenince devreye girer. Film şeridi yalnızca gerçek süreyle üretilir.
  const knownDurationMs =
    asset.durationMs && asset.durationMs > 0
      ? asset.durationMs
      : player.duration > 0
        ? Math.round(player.duration * 1000)
        : null;
  const durationMs = knownDurationMs ?? MAX_STORY_VIDEO_SECONDS * 1000;
  const effectiveEnd = Math.min(endMs ?? durationMs, durationMs);
  const rangeMs = Math.max(0, effectiveEnd - startMs);
  const trimmedFully = startMs <= 250 && effectiveEnd >= durationMs - 250;

  // Jestler her karede yeniden kurulmaması için durum ref'te tutulur;
  // güncelleme effect'te yapılır (render'da ref yazmak yasak).
  const trimState = useRef({
    startMs,
    endMs,
    knownDurationMs,
    stripWidth,
    currentTimeMs: 0,
  });
  useEffect(() => {
    trimState.current = {
      startMs,
      endMs,
      knownDurationMs,
      stripWidth,
      currentTimeMs: Math.round((currentTime || 0) * 1000),
    };
  });
  const gestureMode = useRef<TrimGestureMode>('seek');
  /** Tutamaç tutuş Ofseti: dokunma noktası ile tutamaç merkezi farkı. */
  const gestureOffset = useRef(0);
  const lastSeekAt = useRef(0);

  /* eslint-disable react-hooks/immutability, react-hooks/purity, react-hooks/refs --
     PanResponder jest geri çağrıları ve expo-video player mutasyonları render
     sırasında değil, jest anında çalışır; kural bu bağlamı tanıyamıyor. */
  // Aşağıdaki geri çağrılar kasıtlı olarak düz fonksiyon: jest anında
  // çalışırlar, her karede yeniden kurulmaları sorun değil.
  const msToX = (ms: number) => {
    const state = trimState.current;
    return state.knownDurationMs && state.stripWidth > 0
      ? (ms / state.knownDurationMs) * state.stripWidth
      : 0;
  };

  const seekPlayerToMs = (ms: number) => {
    const state = trimState.current;
    if (!state.knownDurationMs) {
      return;
    }
    try {
      player.currentTime = Math.max(0, Math.min(ms, state.knownDurationMs)) / 1000;
    } catch {
      // Oynatıcı henüz hazır değilse sonraki timeUpdate telafi eder.
    }
  };

  const handleTrimGrant = (event: GestureResponderEvent) => {
    const state = trimState.current;
    haptics.selection();
    if (!state.knownDurationMs || state.stripWidth <= 0) {
      gestureMode.current = 'seek';
      gestureOffset.current = 0;
      return;
    }
    const x = event.nativeEvent.locationX;
    const duration = state.knownDurationMs;
    const startX = msToX(state.startMs);
    const endX = msToX(Math.min(state.endMs ?? duration, duration));
    const dStart = Math.abs(x - startX);
    const dEnd = Math.abs(x - endX);
    if (dStart <= dEnd && dStart <= TRIM_HANDLE_HIT_PX) {
      gestureMode.current = 'start';
      gestureOffset.current = x - startX;
    } else if (dEnd <= TRIM_HANDLE_HIT_PX) {
      gestureMode.current = 'end';
      gestureOffset.current = x - endX;
    } else {
      gestureMode.current = 'seek';
      gestureOffset.current = 0;
    }
  };

  const handleTrimMove = (event: GestureResponderEvent) => {
    const state = trimState.current;
    if (!state.knownDurationMs || state.stripWidth <= 0) {
      return;
    }
    const x = Math.max(
      0,
      Math.min(event.nativeEvent.locationX - gestureOffset.current, state.stripWidth),
    );
    const ms = Math.round((x / state.stripWidth) * state.knownDurationMs);
    const duration = state.knownDurationMs;
    const effectiveEndMs = Math.min(state.endMs ?? duration, duration);
    if (gestureMode.current === 'start') {
      setStartMs(Math.max(0, Math.min(ms, effectiveEndMs - TRIM_MIN_MS)));
    } else if (gestureMode.current === 'end') {
      setEndMs(Math.max(state.startMs + TRIM_MIN_MS, Math.min(ms, duration)));
    } else {
      // Kaydırma: oynatma kafasını parmağı takip eder (kısa aralıklarla).
      const now = Date.now();
      if (now - lastSeekAt.current > 90) {
        lastSeekAt.current = now;
        seekPlayerToMs(ms);
      }
    }
  };

  const handleTrimRelease = (event: GestureResponderEvent) => {
    const state = trimState.current;
    const mode = gestureMode.current;
    gestureMode.current = 'seek';
    gestureOffset.current = 0;
    if (!state.knownDurationMs || state.stripWidth <= 0) {
      return;
    }
    if (mode === 'seek') {
      // Dokun-ve-bırak: kafayı o ana sar.
      const x = Math.max(0, Math.min(event.nativeEvent.locationX, state.stripWidth));
      seekPlayerToMs(Math.round((x / state.stripWidth) * state.knownDurationMs));
      return;
    }
    // Tutamaç bırakılınca oynatma seçili aralığa geri döner.
    const duration = state.knownDurationMs;
    const effectiveEndMs = Math.min(state.endMs ?? duration, duration);
    if (state.currentTimeMs < state.startMs || state.currentTimeMs > effectiveEndMs) {
      seekPlayerToMs(state.startMs);
    }
  };

  const handleTrimTerminate = () => {
    gestureMode.current = 'seek';
    gestureOffset.current = 0;
  };

  const panResponder = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: handleTrimGrant,
    onPanResponderMove: handleTrimMove,
    onPanResponderRelease: handleTrimRelease,
    onPanResponderTerminate: handleTrimTerminate,
  });

  // Seçili aralık döngüsü: video bitişe gelince başlangıca sarar.
  useEffect(() => {
    if (!isPlaying || !knownDurationMs) {
      return;
    }
    const at = (currentTime || 0) * 1000;
    const end = Math.min(endMs ?? knownDurationMs, knownDurationMs);
    if (at > 0 && at >= end - 80) {
      seekPlayerToMs(startMs);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seekPlayerToMs her karede yenilenir; currentTime zaten sürekli tetikler
  }, [currentTime, endMs, isPlaying, knownDurationMs, startMs]);

  // Film şeridi kareleri: süre netleşince bir kez üretilir.
  useEffect(() => {
    if (frames !== null || !knownDurationMs) {
      return;
    }
    let active = true;
    void generateVideoFrames(asset.uri, knownDurationMs, TRIM_STRIP_FRAMES).then(
      (result) => {
        if (active) {
          setFrames(result);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [asset.uri, frames, knownDurationMs]);

  const togglePlay = () => {
    try {
      if (player.playing) {
        player.pause();
      } else {
        player.play();
      }
    } catch {
      // Oynatıcı henüz hazır değil.
    }
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    try {
      player.muted = next;
    } catch {
      // Oynatıcı henüz hazır değil.
    }
  };

  const resetRange = () => {
    haptics.selection();
    setStartMs(0);
    setEndMs(null);
    seekPlayerToMs(0);
  };
  /* eslint-enable react-hooks/immutability, react-hooks/purity, react-hooks/refs */

  const apply = useCallback(
    async (doTrim: boolean) => {
      if (working) {
        return;
      }
      if (!doTrim || trimmedFully) {
        onDone(asset);
        return;
      }
      if (rangeMs < TRIM_MIN_MS) {
        Alert.alert('Kırpma', 'Kırpma aralığı çok kısa. Daha geniş bir aralık seç.');
        return;
      }
      setWorking(true);
      haptics.tap();
      const result = await trimVideo(asset.uri, startMs, effectiveEnd);
      setWorking(false);
      if (!result) {
        Alert.alert('Kırpma', 'Video işlenemedi; olduğu gibi eklenecek.');
        onDone(asset);
        return;
      }
      const fileSize = await localFileSize(result.uri);
      onDone({
        ...asset,
        uri: result.uri,
        durationMs: result.durationMs,
        fileSize: fileSize ?? asset.fileSize,
      });
    },
    [asset, effectiveEnd, onDone, rangeMs, startMs, trimmedFully, working],
  );

  const startPct = knownDurationMs ? (startMs / knownDurationMs) * 100 : 0;
  const endPct = knownDurationMs
    ? (Math.min(endMs ?? knownDurationMs, knownDurationMs) / knownDurationMs) * 100
    : 100;
  const playPct = knownDurationMs
    ? Math.min(100, Math.max(0, ((currentTime || 0) * 1000 / knownDurationMs) * 100))
    : 0;

  return (
    <View style={styles.root}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isPlaying ? 'Videoyu duraklat' : 'Videoyu oynat'}
        onPress={togglePlay}
        style={StyleSheet.absoluteFill}
      >
        <VideoView
          player={player}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
        />
      </Pressable>

      {/* Duraklatıldığında ortada oynat işareti. */}
      {isPlaying ? null : (
        <View pointerEvents="none" style={styles.trimPlayButton}>
          <Ionicons name="play" size={30} color="#FFFFFF" />
        </View>
      )}

      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        <IconButton
          name="chevron-down"
          accessibilityLabel="Kameraya dön"
          variant="glass"
          color="#FFFFFF"
          onPress={onCancel}
        />
        <View style={styles.topCenter}>
          <AppText variant="label" color="rgba(255,255,255,0.86)">
            Videoyu kırp
          </AppText>
        </View>
        <View style={styles.sideButton} />
      </View>

      {/* Alt panel: süre özeti + film şeridi + eylemler */}
      <View style={[styles.trimPanel, { paddingBottom: insets.bottom + 16 }]}>
        <View style={styles.trimTimesRow}>
          <AppText variant="caption" color="rgba(255,255,255,0.9)">
            {formatVideoDuration(startMs)} → {formatVideoDuration(effectiveEnd)}
          </AppText>
          <View style={styles.trimTools}>
            <IconButton
              name={muted ? 'volume-mute' : 'volume-high'}
              accessibilityLabel={muted ? 'Sesi aç' : 'Sesi kapat'}
              variant="glass"
              color="#FFFFFF"
              size={15}
              onPress={toggleMute}
            />
            <IconButton
              name="refresh"
              accessibilityLabel="Aralığı sıfırla"
              variant="glass"
              color="#FFFFFF"
              size={15}
              onPress={resetRange}
            />
            <AppText variant="caption" color="rgba(255,255,255,0.55)">
              {formatVideoDuration(durationMs)} ·{' '}
              {Math.round((currentTime || 0) * 10) / 10} sn
            </AppText>
          </View>
        </View>

        {/* Film şeridi: kareler + seçili aralık + tutamaçlar + oynatma kafası */}
        <View
          style={styles.trimStripOuter}
          onLayout={(event) => setStripWidth(event.nativeEvent.layout.width)}
        >
          <View style={styles.trimStrip} {...panResponder.panHandlers}>
            {frames === null ? (
              <View style={styles.trimStripLoading}>
                <ActivityIndicator size="small" color="rgba(255,255,255,0.8)" />
              </View>
            ) : frames.length > 0 ? (
              <View style={styles.trimFramesRow} pointerEvents="none">
                {frames.map((uri, index) =>
                  uri ? (
                    <Image
                      key={index}
                      source={{ uri }}
                      style={styles.trimFrame}
                      contentFit="cover"
                      recyclingKey={uri}
                    />
                  ) : (
                    <View
                      key={index}
                      style={[styles.trimFrame, { backgroundColor: 'rgba(255,255,255,0.07)' }]}
                    />
                  ),
                )}
              </View>
            ) : (
              <View style={styles.trimStripFallback} />
            )}

            {knownDurationMs && stripWidth > 0 ? (
              <>
                <View
                  pointerEvents="none"
                  style={[styles.trimDim, { left: 0, width: `${startPct}%` }]}
                />
                <View
                  pointerEvents="none"
                  style={[styles.trimDim, { right: 0, width: `${100 - endPct}%` }]}
                />
                <View
                  pointerEvents="none"
                  style={[
                    styles.trimSelection,
                    { left: `${startPct}%`, right: `${100 - endPct}%` },
                  ]}
                />
                <View
                  pointerEvents="none"
                  style={[styles.trimHandle, { left: `${startPct}%` }]}
                />
                <View
                  pointerEvents="none"
                  style={[styles.trimHandle, { left: `${endPct}%` }]}
                />
                <View
                  pointerEvents="none"
                  style={[styles.trimPlayhead, { left: `${playPct}%` }]}
                />
              </>
            ) : null}
          </View>
        </View>

        <View style={styles.trimActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Kırpmadan kullan"
            disabled={working}
            onPress={() => void apply(false)}
            style={({ pressed }) => [
              styles.trimGhostButton,
              { opacity: pressed || working ? 0.6 : 1 },
            ]}
          >
            {working ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <AppText variant="label" color="#FFFFFF">
                Olduğu gibi
              </AppText>
            )}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={trimmedFully ? 'Paylaş' : 'Kırp ve paylaş'}
            disabled={working}
            onPress={() => void apply(true)}
            style={({ pressed }) => [
              styles.trimPrimaryButton,
              { opacity: pressed || working ? 0.75 : 1 },
            ]}
          >
            {working ? (
              <ActivityIndicator size="small" color="#0B1220" />
            ) : (
              <AppText variant="label" color="#0B1220">
                {trimmedFully ? 'Paylaş' : 'Kırp'}
              </AppText>
            )}
          </Pressable>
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
  trimPanel: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    gap: 12,
    paddingTop: 18,
    paddingHorizontal: 22,
    backgroundColor: 'rgba(4,6,12,0.55)',
  },
  trimTimesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  trimTools: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  trimStripOuter: { borderRadius: 14, overflow: 'hidden' },
  trimStrip: {
    height: 64,
    backgroundColor: 'rgba(255,255,255,0.08)',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  trimStripLoading: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  trimFramesRow: { flexDirection: 'row', height: '100%' },
  trimFrame: { flex: 1, height: '100%' },
  trimStripFallback: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  trimDim: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  trimSelection: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    borderRadius: 4,
  },
  trimHandle: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 10,
    marginLeft: -5,
    backgroundColor: '#FFFFFF',
    borderRadius: 5,
    shadowColor: '#000000',
    shadowOpacity: 0.35,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 3,
  },
  trimPlayhead: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 2,
    marginLeft: -1,
    backgroundColor: '#FFFFFF',
  },
  trimPlayButton: {
    position: 'absolute',
    top: '38%',
    alignSelf: 'center',
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  trimActions: { flexDirection: 'row', gap: 10 },
  trimGhostButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
    minHeight: 48,
  },
  trimPrimaryButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    minHeight: 48,
  },
});
