import Ionicons from '@expo/vector-icons/Ionicons';
import { useEvent } from 'expo';
import { VideoView } from 'expo-video';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, IconButton } from '@/components/ui';
import { haptics } from '@/utils/haptics';

import type { FeedVideoExpandPayload } from './FeedVideoSurface';
import { setFeedVideoMuted, useFeedVideoMuted } from './feed-video-store';

const ENTER_MS = 260;
const EXIT_MS = 210;
const DISMISS_DISTANCE_RATIO = 0.24;
const DISMISS_VELOCITY = -650;
const CONTROLS_HIDE_MS = 2800;

function clamp(value: number, min: number, max: number) {
  'worklet';
  return Math.min(Math.max(value, min), max);
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '0:00';
  }
  const total = Math.floor(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/**
 * Feed videosu için Instagram tarzı tam ekran katmanı.
 *
 * - Açılışta kartın ölçülen dikdörtgeninden büyüyerek yerine oturur.
 * - Kapatma: X düğmesi, Android geri tuşu veya sola kaydırma. Yetersiz
 *   kaydırmada video eski yerine yaylanarak döner; oynatma kesintisiz sürer.
 * - Aynı `player` örneği kullanılır: ses ve konum korunur, yeniden indirme
 *   ve siyah ekran olmaz. Feed'deki yüzey `presented` ile VideoView'ini
 *   gizler ama oynatmaya devam eder.
 */
export const FeedVideoOverlay = memo(function FeedVideoOverlay({
  payload,
  onClosed,
}: {
  payload: FeedVideoExpandPayload;
  onClosed: () => void;
}) {
  const { player } = payload;
  const { width: W, height: H } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const muted = useFeedVideoMuted();

  const { videoTrack } = useEvent(player, 'videoTrackChange', {
    videoTrack: player.videoTrack,
  });
  const status = useEvent(player, 'statusChange', { status: player.status }).status;
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  const { currentTime } = useEvent(player, 'timeUpdate', {
    currentTime: player.currentTime,
    currentLiveTimestamp: player.currentLiveTimestamp,
    currentOffsetFromLive: player.currentOffsetFromLive,
    bufferedPosition: player.bufferedPosition,
  });

  const trackRatio = videoTrack ? videoTrack.size.width / videoTrack.size.height : 0;
  const ratio =
    Number.isFinite(trackRatio) && trackRatio > 0
      ? trackRatio
      : Number.isFinite(payload.ratio) && payload.ratio > 0
        ? payload.ratio
        : 16 / 9;

  // Videoyu tüm ekran içinde 'contain' yerleştir.
  const target = useMemo(() => {
    let w = W;
    let h = W / ratio;
    if (h > H) {
      h = H;
      w = H * ratio;
    }
    return { x: (W - w) / 2, y: (H - h) / 2, w, h };
  }, [H, W, ratio]);

  /* ---- Geçiş animasyonu shared value'ları ---- */
  const boxX = useSharedValue(payload.rect.x);
  const boxY = useSharedValue(payload.rect.y);
  const boxW = useSharedValue(payload.rect.width);
  const boxH = useSharedValue(payload.rect.height);
  const boxR = useSharedValue(14);
  const rootOpacity = useSharedValue(0);
  const dragX = useSharedValue(0);
  const dragScale = useSharedValue(1);
  const dragOpacity = useSharedValue(1);
  const closing = useSharedValue(false);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [hideTick, setHideTick] = useState(0);
  const [barWidth, setBarWidth] = useState(0);
  const entered = useRef(false);

  const duration =
    player.duration && Number.isFinite(player.duration) && player.duration > 0
      ? player.duration
      : payload.durationMs
        ? payload.durationMs / 1000
        : 0;
  const progress = duration > 0 ? clamp(currentTime / duration, 0, 1) : 0;

  /* ---- Açılış: kart dikdörtgeninden hedef kutuya büyü ---- */
  useEffect(() => {
    if (entered.current) {
      return;
    }
    entered.current = true;
    const cfg = { duration: ENTER_MS, easing: Easing.out(Easing.cubic) };
    boxX.value = withTiming(target.x, cfg);
    boxY.value = withTiming(target.y, cfg);
    boxW.value = withTiming(target.w, cfg);
    boxH.value = withTiming(target.h, cfg);
    boxR.value = withTiming(0, cfg);
    rootOpacity.value = withTiming(1, { duration: 180 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---- Kapanış: hedeften kart dikdörtgenine küçül + soldan kayma ---- */
  const finishClose = useCallback(() => {
    onClosed();
  }, [onClosed]);

  const requestClose = useCallback(() => {
    if (closing.value) {
      return;
    }
    closing.value = true;
    const cfg = { duration: EXIT_MS, easing: Easing.in(Easing.cubic) };
    boxX.value = withTiming(payload.rect.x, cfg);
    boxY.value = withTiming(payload.rect.y, cfg);
    boxW.value = withTiming(payload.rect.width, cfg);
    boxH.value = withTiming(payload.rect.height, cfg);
    boxR.value = withTiming(14, cfg);
    rootOpacity.value = withTiming(0, { duration: EXIT_MS }, (finished) => {
      if (finished) {
        runOnJS(finishClose)();
      }
    });
  }, [boxH, boxR, boxW, boxX, boxY, closing, finishClose, payload.rect, rootOpacity]);

  /* ---- Sola kaydırarak kapatma (Instagram tarzı) ---- */
  const pan = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(8)
        .maxPointers(1)
        .onBegin(() => {
          'worklet';
          dragScale.value = 1;
          dragOpacity.value = 1;
        })
        .onUpdate((event) => {
          'worklet';
          if (closing.value) {
            return;
          }
          const dx = Math.min(0, event.translationX);
          dragX.value = dx;
          const progress = clamp(-dx / Math.max(W, 1), 0, 1);
          dragScale.value = 1 - progress * 0.12;
          dragOpacity.value = 1 - progress * 0.35;
        })
        .onEnd((event) => {
          'worklet';
          if (closing.value) {
            return;
          }
          const dismissed =
            -dragX.value > W * DISMISS_DISTANCE_RATIO || event.velocityX < DISMISS_VELOCITY;
          if (dismissed) {
            closing.value = true;
            dragX.value = withTiming(-W - 80, {
              duration: 190,
              easing: Easing.out(Easing.cubic),
            });
            dragOpacity.value = withTiming(
              0,
              { duration: 190 },
              (finished) => {
                if (finished) {
                  runOnJS(finishClose)();
                }
              },
            );
            return;
          }
          // Yetersiz kaydırma: eski yerine akıcı yaylanma.
          dragX.value = withSpring(0, { damping: 22, stiffness: 220 });
          dragScale.value = withSpring(1, { damping: 22, stiffness: 220 });
          dragOpacity.value = withSpring(1, { damping: 22, stiffness: 220 });
        }),
    [closing, dragOpacity, dragScale, dragX, finishClose, W],
  );

  /* ---- Kontroller: dokununca görünür, süre dolunca gizlenir ---- */
  const pokeControls = useCallback(() => {
    setControlsVisible(true);
    setHideTick((tick) => tick + 1);
  }, []);

  useEffect(() => {
    if (!controlsVisible) {
      return;
    }
    const timer = setTimeout(() => setControlsVisible(false), CONTROLS_HIDE_MS);
    return () => clearTimeout(timer);
  }, [controlsVisible, hideTick]);

  const togglePlay = useCallback(() => {
    haptics.tap();
    pokeControls();
    try {
      if (player.playing) {
        player.pause();
      } else {
        player.play();
      }
    } catch {
      // Oynatıcı henüz hazır değil.
    }
  }, [player, pokeControls]);

  const toggleMuted = useCallback(() => {
    haptics.selection();
    pokeControls();
    setFeedVideoMuted(!muted);
  }, [muted, pokeControls]);

  const seek = useCallback(
    (ratio: number) => {
      if (duration <= 0) {
        return;
      }
      try {
        player.currentTime = clamp(ratio, 0, 1) * duration;
      } catch {
        // Canlı/stream kaynağında seek desteklenmeyebilir.
      }
    },
    [duration, player],
  );

  const boxStyle = useAnimatedStyle(() => ({
    position: 'absolute',
    left: boxX.value,
    top: boxY.value,
    width: boxW.value,
    height: boxH.value,
    borderRadius: boxR.value,
    overflow: 'hidden',
  }));

  const rootStyle = useAnimatedStyle(() => ({
    flex: 1,
    opacity: rootOpacity.value * dragOpacity.value,
    transform: [{ translateX: dragX.value }, { scale: dragScale.value }],
  }));

  const buffering = status === 'loading' || status === 'idle';

  return (
    <Modal
      visible
      transparent={false}
      animationType="none"
      onRequestClose={requestClose}
      statusBarTranslucent
      presentationStyle="fullScreen"
    >
      <GestureHandlerRootView style={styles.flex}>
        <Animated.View style={[styles.root, rootStyle]}>
          {/* Sola kaydırma jesti tüm ekranı kapsar: letterbox boşluklarından
              da kapatma çalışır; kontroller dokunma jestini engellemez. */}
          <GestureDetector gesture={pan}>
            <View style={styles.flex}>
              {/* Video alanı: büyüyen kutu. */}
              <Animated.View style={boxStyle}>
                <VideoView
                  player={player}
                  style={StyleSheet.absoluteFill}
                  contentFit="contain"
                  nativeControls={false}
                  allowsPictureInPicture={false}
                  surfaceType="textureView"
                />
                {payload.posterUri && status !== 'readyToPlay' ? (
                  <Animated.Image
                    source={{ uri: payload.posterUri }}
                    style={StyleSheet.absoluteFill}
                    resizeMode="contain"
                    pointerEvents="none"
                  />
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    controlsVisible ? 'Kontrolleri gizle' : 'Kontrolleri göster'
                  }
                  onPress={() => {
                    setControlsVisible((current) => !current);
                    setHideTick((tick) => tick + 1);
                  }}
                  style={StyleSheet.absoluteFill}
                />
              </Animated.View>

              {buffering ? (
                <View style={styles.buffering} pointerEvents="none">
                  <ActivityIndicator color="rgba(255,255,255,0.85)" />
                </View>
              ) : null}

              {/* Üst bar: kapat */}
              {controlsVisible ? (
                <View
                  pointerEvents="box-none"
                  style={[styles.topBar, { paddingTop: insets.top + 6 }]}
                >
                  <IconButton
                    name="close"
                    accessibilityLabel="Kapat"
                    variant="glass"
                    size={19}
                    color="#FFFFFF"
                    onPress={requestClose}
                  />
                </View>
              ) : null}

              {/* Alt bar: oynat/duraklat, ilerleme, ses, küçült */}
              <View
                pointerEvents="box-none"
                style={[styles.bottomBar, { paddingBottom: insets.bottom + 10 }]}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={isPlaying ? 'Duraklat' : 'Oynat'}
                  onPress={togglePlay}
                  hitSlop={8}
                  style={({ pressed }) => [styles.controlButton, { opacity: pressed ? 0.7 : 1 }]}
                >
                  <Ionicons name={isPlaying ? 'pause' : 'play'} size={22} color="#FFFFFF" />
                </Pressable>

                <AppText variant="caption" color="rgba(255,255,255,0.85)" style={styles.timeLabel}>
                  {formatTime(currentTime)}
                </AppText>

                <Pressable
                  accessibilityRole="adjustable"
                  accessibilityLabel="İlerleme çubuğu"
                  onLayout={(event) => setBarWidth(event.nativeEvent.layout.width)}
                  onPress={(event) => {
                    if (barWidth > 0) {
                      seek(event.nativeEvent.locationX / barWidth);
                    }
                  }}
                  style={styles.seekWrap}
                >
                  <View style={styles.seekTrack}>
                    <View style={[styles.seekFill, { width: `${progress * 100}%` }]} />
                  </View>
                </Pressable>

                <AppText variant="caption" color="rgba(255,255,255,0.85)" style={styles.timeLabel}>
                  {formatTime(duration)}
                </AppText>

                {/* Ses düğmesi kontroller gizliyken de erişilebilir kalır. */}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={muted ? 'Sesi aç' : 'Sesi kapat'}
                  onPress={toggleMuted}
                  hitSlop={8}
                  style={({ pressed }) => [styles.controlButton, { opacity: pressed ? 0.7 : 1 }]}
                >
                  <Ionicons name={muted ? 'volume-mute' : 'volume-high'} size={20} color="#FFFFFF" />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Küçült"
                  onPress={requestClose}
                  hitSlop={8}
                  style={({ pressed }) => [styles.controlButton, { opacity: pressed ? 0.7 : 1 }]}
                >
                  <Ionicons name="contract-outline" size={20} color="#FFFFFF" />
                </Pressable>
              </View>
            </View>
          </GestureDetector>
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  );
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  root: { flex: 1, backgroundColor: '#000000' },
  buffering: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingBottom: 8,
    backgroundColor: 'rgba(0,0,0,0.25)',
  },
  bottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 10,
    backgroundColor: 'rgba(0,0,0,0.3)',
  },
  controlButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  timeLabel: { minWidth: 34, textAlign: 'center' },
  seekWrap: { flex: 1, height: 30, justifyContent: 'center' },
  seekTrack: {
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.28)',
    overflow: 'hidden',
  },
  seekFill: { height: '100%', borderRadius: 2, backgroundColor: '#FFFFFF' },
});
