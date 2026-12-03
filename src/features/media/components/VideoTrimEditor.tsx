import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useEvent } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  PanResponder,
  Pressable,
  StyleSheet,
  View,
  type GestureResponderEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, IconButton } from '@/components/ui';
import { localFileSize } from '@/features/media/local-file';
import type { PickedAsset } from '@/features/media/media-picker';
import {
  formatVideoDuration,
  generateVideoFrames,
  trimVideo,
} from '@/features/media/video-service';
import { haptics } from '@/utils/haptics';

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
 * başarısızsa orijinal dosya kullanılır. Hikâye, gönderi ve video
 * composer akışları bu ekranı paylaşır.
 */
export function VideoTrimEditor({
  asset,
  onDone,
  onCancel,
  durationFallbackMs = 60_000,
}: {
  asset: PickedAsset;
  onDone: (asset: PickedAsset) => void;
  onCancel: () => void;
  /** Asset ve oynatıcı süre veremediğinde kullanılan yedek süre. */
  durationFallbackMs?: number;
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
  const durationMs = knownDurationMs ?? durationFallbackMs;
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
    void generateVideoFrames(asset.uri, knownDurationMs, TRIM_STRIP_FRAMES).then((result) => {
      if (active) {
        setFrames(result);
      }
    });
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
    ? Math.min(100, Math.max(0, (((currentTime || 0) * 1000) / knownDurationMs) * 100))
    : 0;

  return (
    <View style={styles.root}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isPlaying ? 'Videoyu duraklat' : 'Videoyu oynat'}
        onPress={togglePlay}
        style={StyleSheet.absoluteFill}
      >
        <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" />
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
          accessibilityLabel="Geri"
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
              {formatVideoDuration(durationMs)} · {Math.round((currentTime || 0) * 10) / 10} sn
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
                <View pointerEvents="none" style={[styles.trimHandle, { left: `${startPct}%` }]} />
                <View pointerEvents="none" style={[styles.trimHandle, { left: `${endPct}%` }]} />
                <View pointerEvents="none" style={[styles.trimPlayhead, { left: `${playPct}%` }]} />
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
            accessibilityLabel={trimmedFully ? 'Kullan' : 'Kırp'}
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
                {trimmedFully ? 'Kullan' : 'Kırp'}
              </AppText>
            )}
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000000' },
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
  sideButton: { width: 52, height: 52 },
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
