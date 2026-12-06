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
const FAST_FORWARD_RATE = 3;
/** Tam ekranda otomatik tekrar hakkı: video bu tur sayısından sonra ilk
    karede duraklı kalır (reels'le aynı kural). Manuel oynatma sayacı tazeler. */
const MAX_OVERLAY_LOOPS = 3;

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
 * - Kapatma: X düğmesi, Android geri tuşu veya sağa kaydırma. Yetersiz
 *   kaydırmada video eski yerine yaylanarak döner; oynatma kesintisiz sürer.
 *   Kaydırırken arka plan solar, arkadaki akış boşluklardan görünür.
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
  // Scrub: -1 = sürükleme yok; 0..1 = parmağın çubuk üzerindeki oranı.
  const scrubRatio = useSharedValue(-1);
  const scrubbing = useSharedValue(false);
  const barW = useSharedValue(0);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [hideTick, setHideTick] = useState(0);
  const entered = useRef(false);

  // Tam ekran açılışta ses otomatik açılır: kullanıcı videoyu bilerek
  // büyüttü, sessiz izlemesi beklenmez. Aynı player örneği paylaşıldığı için
  // feed'deki yüzey de anında sesli devam eder; tercih kalıcı güncellenir.
  useEffect(() => {
    setFeedVideoMuted(false);
  }, []);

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

  /* ---- Video bitişi: overlay'de reels gibi sayımlı tekrar. Sonda kalmış
     bir oynatıcıyla açılırsa (önceki izleme sonuna gelmişse) sıfırlanır;
     yoksa play() sonda takılı kalır ve video görüntülenmez.
     MAX_OVERLAY_LOOPS tur sonra son karede duraklar — sonsuz döngüdeki
     trafik/decode israfını önler; dokunma veya yeniden açma baştan oynatır. ---- */
  const overlayLoops = useRef(0);
  useEffect(() => {
    const restartIfEnded = () => {
      try {
        if (duration > 0 && player.currentTime >= duration - 0.2) {
          player.currentTime = 0;
        }
      } catch {
        // Süre henüz hazır değilse ilk timeUpdate'te yeniden denenir.
      }
    };
    restartIfEnded();
    // Karttaki tekrar hakkı dolmuş (park edilmiş) bir video bile büyütüldüğünde
    // kendiliğinden başlar: play() zaten oynuyorsa idempotent.
    try {
      player.play();
    } catch {
      // Oynatıcı henüz hazır değilse status dinleyicisi başlatır.
    }
    const endSub = player.addListener('playToEnd', () => {
      overlayLoops.current += 1;
      try {
        player.currentTime = 0;
        if (overlayLoops.current < MAX_OVERLAY_LOOPS) {
          player.play();
        }
      } catch {
        // Oynatıcı serbest bırakılmış olabilir.
      }
    });
    return () => endSub.remove();
  }, [duration, player]);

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

  /* ---- Sağa kaydırarak kapatma (Instagram tarzı) ---- */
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
          if (closing.value || scrubbing.value) {
            return;
          }
          const dx = Math.max(0, event.translationX);
          dragX.value = dx;
          const progress = clamp(dx / Math.max(W, 1), 0, 1);
          dragScale.value = 1 - progress * 0.12;
          dragOpacity.value = 1 - progress * 0.35;
        })
        .onEnd((event) => {
          'worklet';
          if (closing.value || scrubbing.value) {
            return;
          }
          const dismissed =
            dragX.value > W * DISMISS_DISTANCE_RATIO || event.velocityX > -DISMISS_VELOCITY;
          if (dismissed) {
            closing.value = true;
            dragX.value = withTiming(W + 80, {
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
    [closing, dragOpacity, dragScale, dragX, finishClose, scrubbing, W],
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
        // Tekrar hakkı dolup son karede bekliyorsa dokunma yeni hak verir.
        overlayLoops.current = 0;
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

  /* ---- Basılı tut = hızlı ileri sarma; tek dokunuş = oynat/duraklat ---- */
  const [fastForwarding, setFastForwarding] = useState(false);
  const ffActive = useRef(false);
  const suppressTap = useRef(false);
  const baseRate = useRef(1);

  const startFastForward = useCallback(() => {
    ffActive.current = true;
    suppressTap.current = true;
    setFastForwarding(true);
    pokeControls();
    haptics.selection();
    try {
      baseRate.current = player.playbackRate > 0 ? player.playbackRate : 1;
      player.playbackRate = FAST_FORWARD_RATE;
    } catch {
      // Hız desteklenmiyorsa sessizce geç.
    }
  }, [player, pokeControls]);

  const stopFastForward = useCallback(() => {
    if (!ffActive.current) {
      return;
    }
    ffActive.current = false;
    setFastForwarding(false);
    try {
      player.playbackRate = baseRate.current;
    } catch {
      // Oynatıcı serbest bırakılmış olabilir.
    }
  }, [player]);

  // Katman kapanırken basılı tutma sürüyorsa hızı eski haline döndür.
  useEffect(() => stopFastForward, [stopFastForward]);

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

  const commitSeek = useCallback(
    (ratio: number) => {
      haptics.selection();
      seek(ratio);
    },
    [seek],
  );

  /* Sürükleme sırasında canlı önizleme: video parmağın altındaki ana sarar,
     baloncukta o anın süresi görünür (Instagram davranışı). */
  const [scrubTime, setScrubTime] = useState(0);
  const lastPreviewSeek = useRef(0);
  const previewSeek = useCallback(
    (ratio: number) => {
      if (duration <= 0) {
        return;
      }
      // ~100ms'de bir güncelle: baloncuk ve canlı sarma akıcı ama aşırı
      // seek çağrısı olmaz.
      const now = Date.now();
      if (now - lastPreviewSeek.current < 100) {
        return;
      }
      lastPreviewSeek.current = now;
      const r = clamp(ratio, 0, 1);
      setScrubTime(r * duration);
      try {
        player.currentTime = r * duration;
      } catch {
        // Canlı/stream kaynağında seek desteklenmeyebilir.
      }
    },
    [duration, player],
  );

  /* ---- İlerleme çubuğu: dokun veya sürükle; bırakınca sarar ---- */
  const seekPan = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(0)
        .maxPointers(1)
        // Çubuk sürüklenirken ekranın sağa-kaydır-kapat jesti devreye
        // girmesin.
        .blocksExternalGesture(pan)
        .onBegin((event) => {
          'worklet';
          scrubbing.value = true;
          scrubRatio.value = clamp(event.x / Math.max(barW.value, 1), 0, 1);
          runOnJS(previewSeek)(scrubRatio.value);
        })
        .onUpdate((event) => {
          'worklet';
          const ratio = clamp(event.x / Math.max(barW.value, 1), 0, 1);
          scrubRatio.value = ratio;
          runOnJS(previewSeek)(ratio);
        })
        .onEnd((event) => {
          'worklet';
          const ratio = clamp(event.x / Math.max(barW.value, 1), 0, 1);
          scrubbing.value = false;
          scrubRatio.value = -1;
          runOnJS(commitSeek)(ratio);
        })
        .onFinalize(() => {
          'worklet';
          scrubbing.value = false;
          scrubRatio.value = -1;
        }),
    [barW, commitSeek, pan, previewSeek, scrubRatio, scrubbing],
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

  // Modal saydam: siyah zemin ayrı bir katmanda, kaydırma ilerledikçe solar;
  // boşluklardan alttaki akış görünür (Instagram'daki gibi beyaz flaş olmaz).
  const backdropStyle = useAnimatedStyle(() => ({
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: '#000000',
    opacity: rootOpacity.value * (1 - clamp(dragX.value / Math.max(W, 1), 0, 1)),
  }));

  // Sürükleme sırasında çubuk: normal dolgu gizlenir, scrub konumu gösterilir.
  const liveFillStyle = useAnimatedStyle(() => ({
    opacity: scrubRatio.value >= 0 ? 0 : 1,
  }));
  const scrubFillStyle = useAnimatedStyle(() => ({
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: '#FFFFFF',
    width: scrubRatio.value >= 0 ? clamp(scrubRatio.value, 0, 1) * barW.value : 0,
    opacity: scrubRatio.value >= 0 ? 1 : 0,
  }));
  const scrubKnobStyle = useAnimatedStyle(() => ({
    position: 'absolute',
    top: 8,
    left: 0,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: '#FFFFFF',
    opacity: scrubRatio.value >= 0 ? 1 : 0,
    transform: [
      {
        translateX:
          scrubRatio.value >= 0
            ? clamp(scrubRatio.value, 0, 1) * Math.max(barW.value, 1) - 7
            : -20,
      },
    ],
  }));

  // Sürükleme baloncuğu: tutamağın üstünde, o anın zamanını gösterir.
  const scrubBubbleStyle = useAnimatedStyle(() => {
    const w = Math.max(barW.value, 1);
    const bubbleW = 76;
    const x =
      scrubRatio.value >= 0
        ? clamp(clamp(scrubRatio.value, 0, 1) * w - bubbleW / 2, 0, Math.max(w - bubbleW, 0))
        : 0;
    return {
      position: 'absolute',
      bottom: 38,
      left: 0,
      width: bubbleW,
      alignItems: 'center',
      opacity: scrubRatio.value >= 0 ? 1 : 0,
      transform: [{ translateX: x }],
    };
  });

  const buffering = status === 'loading' || status === 'idle';

  return (
    <Modal
      visible
      transparent
      animationType="none"
      onRequestClose={requestClose}
      statusBarTranslucent
      presentationStyle="fullScreen"
    >
      <GestureHandlerRootView style={styles.flex}>
        <Animated.View style={backdropStyle} pointerEvents="none" />
        <Animated.View style={[styles.root, rootStyle]}>
          {/* Sağa kaydırma jesti tüm ekranı kapsar: letterbox boşluklarından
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
                  delayLongPress={300}
                  onPressIn={() => {
                    suppressTap.current = false;
                  }}
                  onLongPress={startFastForward}
                  onPressOut={stopFastForward}
                  onPress={() => {
                    // Basılı tutma sonrası gelen bırakma dokunuşu oynatmayı
                    // ters çevirmesin.
                    if (suppressTap.current) {
                      suppressTap.current = false;
                      return;
                    }
                    togglePlay();
                  }}
                  style={StyleSheet.absoluteFill}
                />
                {fastForwarding ? (
                  <View style={styles.ffBadge} pointerEvents="none">
                    <Ionicons name="play-forward" size={14} color="#FFFFFF" />
                    <AppText variant="caption" color="#FFFFFF">
                      {FAST_FORWARD_RATE}x
                    </AppText>
                  </View>
                ) : null}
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

                <GestureDetector gesture={seekPan}>
                  <View
                    accessibilityRole="adjustable"
                    accessibilityLabel="İlerleme çubuğu"
                    onLayout={(event) => {
                      barW.value = event.nativeEvent.layout.width;
                    }}
                    style={styles.seekWrap}
                  >
                    <View style={styles.seekTrack}>
                      <Animated.View
                        style={[
                          styles.seekFill,
                          { width: `${progress * 100}%` },
                          liveFillStyle,
                        ]}
                      />
                      <Animated.View style={scrubFillStyle} />
                    </View>
                    <Animated.View style={scrubKnobStyle} pointerEvents="none" />
                    <Animated.View style={scrubBubbleStyle} pointerEvents="none">
                      <View style={styles.scrubBubble}>
                        <AppText variant="caption" color="#FFFFFF">
                          {formatTime(scrubTime)}
                        </AppText>
                      </View>
                    </Animated.View>
                  </View>
                </GestureDetector>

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
  root: { flex: 1 },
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
  ffBadge: {
    position: 'absolute',
    top: 10,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  scrubBubble: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: 'rgba(0,0,0,0.72)',
  },
});
