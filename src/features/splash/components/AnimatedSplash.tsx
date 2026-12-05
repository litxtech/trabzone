import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { perf } from '@/perf';
import { useReduceMotion } from '@/perf/use-reduce-motion';
import { useTheme } from '@/theme/ThemeProvider';

import { fontFamilies } from '@/theme/typography';

import { DynamicSplashMedia } from './DynamicSplashMedia';
import type { SplashMedia } from '../hooks/use-splash-content';

type AnimatedSplashProps = {
  /** True once fonts, theme and the auth session are restored. */
  ready: boolean;
  onFinish: () => void;
  /**
   * Yönetim panelinden gelen dinamik açılış içeriği. `null` ise marka
   * intro'su (gradyan + glow + progress) oynatılır.
   */
  media?: SplashMedia | null;
};

/**
 * Brand intro played once, on top of the first rendered route.
 * "TRABZONE" yazisi buyuyup oturur, sonra perde zoom ile acilarak feed'e
 * gecilir; toplam bloklama suresi kisa tutulur (~450ms).
 *
 * Android'de intro daha kisa (perf.splashIntroMs) tutulur; animasyonlari
 * kaldiran kullanicilarda hic oynatilmaz.
 */
export function AnimatedSplash({ ready, onFinish, media = null }: AnimatedSplashProps) {
  const { theme } = useTheme();
  const { width, height } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const [introFinished, setIntroFinished] = useState(false);
  const [mediaFailed, setMediaFailed] = useState(false);
  // Animasyonlari kaldiran kullanicilarda intro tamamlanmis sayilir; ekstra
  // state gecisi (effect icinde setState) olusmaz.
  const introDone = introFinished || reduceMotion;

  const progress = useSharedValue(0);
  const overlayOpacity = useSharedValue(1);
  const overlayTranslateY = useSharedValue(0);
  const overlayScale = useSharedValue(1);
  const mediaIn = useSharedValue(0);
  const wordmarkIn = useSharedValue(0);
  const wordmarkOpacity = useSharedValue(0);

  const activeMedia = media && !mediaFailed ? media : null;
  const holdMs = activeMedia ? activeMedia.content.duration_ms : perf.splashIntroMs;
  const exitMs = activeMedia
    ? activeMedia.content.transition_duration_ms
    : perf.splashExitMs;

  // Medya girisi: kısa fade + hafif zoom-out. İçerik önbellekten hemen
  // gelebileceği gibi ağdan da geç gelebilir; her iki durumda da aynı giriş
  // oynatılır.
  useEffect(() => {
    if (!activeMedia || reduceMotion) {
      mediaIn.set(activeMedia ? 1 : 0);
      return;
    }
    // Medya geç gelirse (ağ önbelleği) marka intro'su çoktan "bitti" sayılmış
    // olabilir; içeriğin kendi gösterim süresi yeniden başlasın, yoksa yalnızca
    // çıkış animasyonu kadar görünür ve hemen kaybolurdu.
    if (introFinished) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIntroFinished(false);
    }
    mediaIn.set(0);
    mediaIn.set(
      withTiming(1, { duration: Math.min(380, holdMs * 0.4), easing: Easing.out(Easing.cubic) }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMedia?.content.id, activeMedia?.content.version, reduceMotion]);

  useEffect(() => {
    if (reduceMotion) {
      // Animasyonlar kapali: intro bekletmeden tamamlanir.
      progress.set(1);
      wordmarkIn.set(1);
      wordmarkOpacity.set(1);
      return;
    }

    // Marka yazisi: once hizli belirir, sonra kameraya dogru yumusak sekilde
    // buyur. Opaklik ve olcek ayri degerlerde tutulur; tek degerde ikisini
    // birlestirmek kucuk olceklerde metin titremesine yol aciyordu.
    wordmarkOpacity.set(
      withTiming(1, { duration: 240, easing: Easing.out(Easing.cubic) }),
    );
    wordmarkIn.set(
      withTiming(1, { duration: Math.min(560, holdMs * 0.9), easing: Easing.out(Easing.quad) }),
    );
    progress.set(
      withTiming(1, { duration: holdMs, easing: Easing.linear }, (finished) => {
        if (finished) {
          runOnJS(setIntroFinished)(true);
        }
      }),
    );
    // Brand intro intentionally runs once; `holdMs` icerik degisiminde guncellenir
    // ve withTiming yeni sureyle yeniden kurulur.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduceMotion, holdMs]);

  // Emniyet: `withTiming` geri cagrisi (uygulama arka planda acildi, JS is
  // parcacigi yogundu, yenileme sirasinda animasyon dusuruldu) gelmezse intro
  // hic "bitmedi" kalirdi; perde opak halde ustte kalip uygulama gorunur ama
  // kullanilamaz olurdu. Zaman asimi introyu her kosulda bitirir.
  useEffect(() => {
    if (reduceMotion) {
      return;
    }
    const safety = setTimeout(() => setIntroFinished(true), holdMs + 600);
    return () => clearTimeout(safety);
  }, [reduceMotion, holdMs]);

  useEffect(() => {
    if (!ready || !introDone) {
      return;
    }
    if (reduceMotion) {
      onFinish();
      return;
    }

    // Çıkış animasyonu: yönetici içeriği fade/kayma/zoom seçer. Marka
    // intro'su her zaman zoom yapar — yazı ve perde büyüyerek feed'e
    // "yakınlaşır".
    const transition = activeMedia?.content.transition_type ?? 'zoom';
    const zoomTarget = activeMedia ? 1.12 : 1.18;
    overlayOpacity.set(
      withTiming(0, { duration: exitMs, easing: Easing.in(Easing.quad) }, (finished) => {
        if (finished) {
          runOnJS(onFinish)();
        }
      }),
    );
    switch (transition) {
      case 'slide_down':
        overlayTranslateY.set(
          withTiming(height + 40, { duration: exitMs, easing: Easing.in(Easing.cubic) }),
        );
        break;
      case 'slide_up':
        overlayTranslateY.set(
          withTiming(-(height + 40), { duration: exitMs, easing: Easing.in(Easing.cubic) }),
        );
        break;
      case 'zoom':
        overlayScale.set(withTiming(zoomTarget, { duration: exitMs, easing: Easing.in(Easing.cubic) }));
        break;
      default:
        break;
    }
    // Emniyet: animasyon geri cagrisi (arka plana gecis, JS is parcacigi
    // yogunlugu) kaybolursa tam ekran katman gorunmez sekilde ustte kalip
    // tum dokunuslari yutabilirdi. Kisa bir zaman asimi katmanin kapanmasini
    // garanti eder.
    const safety = setTimeout(onFinish, exitMs + 300);
    return () => clearTimeout(safety);
  }, [
    ready,
    introDone,
    activeMedia,
    exitMs,
    height,
    overlayOpacity,
    overlayScale,
    overlayTranslateY,
    onFinish,
    reduceMotion,
  ]);

  // Giris perdesi dokunuslari HIC yakalamaz: uygulama hazir degilken altinda
  // etkilesimli bir ekran yok; hazir olduktan sonra kapanis animasyonu sirasinda
  // parmak dogrudan uygulamaya ulasmali. Daha once perde `pointerEvents="auto"`
  // ile duruyordu; yenileme sonrasi kapanis gecikirse ilk dokunuslari yutuyordu.
  const overlayPointerEvents = 'none' as const;

  const overlayStyle = useAnimatedStyle(() => ({
    opacity: overlayOpacity.get(),
    transform: [
      { translateY: overlayTranslateY.get() },
      { scale: overlayScale.get() },
    ],
  }));

  const progressStyle = useAnimatedStyle(() => ({
    width: progress.get() * 132,
  }));

  const mediaStyle = useAnimatedStyle(() => ({
    opacity: mediaIn.get(),
    transform: [{ scale: 1.04 - mediaIn.get() * 0.04 }],
  }));

  const wordmarkStyle = useAnimatedStyle(() => ({
    opacity: wordmarkOpacity.get(),
    transform: [{ scale: 0.6 + wordmarkIn.get() * 0.55 }],
  }));

  return (
    <Animated.View
      pointerEvents={overlayPointerEvents}
      style={[StyleSheet.absoluteFill, styles.container, overlayStyle]}
    >
      {activeMedia ? (
        <>
          <View style={styles.mediaBackdrop} />
          <Animated.View style={[styles.mediaLayer, mediaStyle]}>
            <DynamicSplashMedia media={activeMedia} onError={() => setMediaFailed(true)} />
          </Animated.View>
        </>
      ) : (
        <>
          <LinearGradient
            colors={theme.gradients.splash}
            start={{ x: 0.1, y: 0 }}
            end={{ x: 0.9, y: 1 }}
            style={StyleSheet.absoluteFill}
          />

          <View style={styles.center}>
            <Animated.Text
              style={[
                styles.wordmark,
                { fontSize: Math.min(width * 0.14, 62) },
                wordmarkStyle,
              ]}
            >
              TRABZONE
            </Animated.Text>
          </View>

          <View style={styles.progressTrack}>
            <Animated.View style={[styles.progressFill, progressStyle]} />
          </View>
        </>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    zIndex: 100,
  },
  mediaBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: '#05070F',
  },
  mediaLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  center: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wordmark: {
    position: 'absolute',
    fontFamily: fontFamilies.displayBold,
    letterSpacing: 7,
    color: '#FFFFFF',
    textShadowColor: 'rgba(10, 20, 60, 0.45)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 12,
  },
  progressTrack: {
    position: 'absolute',
    bottom: 64,
    width: 132,
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.22)',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: '#FFFFFF',
  },
});
