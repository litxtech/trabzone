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

type AnimatedSplashProps = {
  /** True once fonts, theme and the auth session are restored. */
  ready: boolean;
  onFinish: () => void;
};

/**
 * Brand intro played once, on top of the first rendered route.
 * Total blocking time is kept under ~450ms: the intro never waits for the
 * network and hands over as soon as fonts + session are restored.
 *
 * Android'de intro daha kisa (perf.splashIntroMs) tutulur; animasyonlari
 * kaldiran kullanicilarda hic oynatilmaz.
 */
export function AnimatedSplash({ ready, onFinish }: AnimatedSplashProps) {
  const { theme } = useTheme();
  const { width } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const [introFinished, setIntroFinished] = useState(false);
  // Animasyonlari kaldiran kullanicilarda intro tamamlanmis sayilir; ekstra
  // state gecisi (effect icinde setState) olusmaz.
  const introDone = introFinished || reduceMotion;

  const glow = useSharedValue(0.3);
  const progress = useSharedValue(0);
  const overlayOpacity = useSharedValue(1);
  const overlayScale = useSharedValue(1);

  useEffect(() => {
    if (reduceMotion) {
      // Animasyonlar kapali: intro bekletmeden tamamlanir.
      glow.set(0.5);
      progress.set(1);
      return;
    }

    glow.set(withTiming(0.5, { duration: perf.splashIntroMs, easing: Easing.out(Easing.quad) }));
    progress.set(
      withTiming(1, { duration: perf.splashIntroMs, easing: Easing.out(Easing.quad) }, (finished) => {
        if (finished) {
          runOnJS(setIntroFinished)(true);
        }
      }),
    );
    // Brand intro intentionally runs once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduceMotion]);

  // Emniyet: `withTiming` geri cagrisi (uygulama arka planda acildi, JS is
  // parcacigi yogundu, yenileme sirasinda animasyon dusuruldu) gelmezse intro
  // hic "bitmedi" kalirdi; perde opak halde ustte kalip uygulama gorunur ama
  // kullanilamaz olurdu. Zaman asimi introyu her kosulda bitirir.
  useEffect(() => {
    if (reduceMotion) {
      return;
    }
    const safety = setTimeout(() => setIntroFinished(true), perf.splashIntroMs + 350);
    return () => clearTimeout(safety);
  }, [reduceMotion]);

  useEffect(() => {
    if (!ready || !introDone) {
      return;
    }
    if (reduceMotion) {
      onFinish();
      return;
    }
    overlayScale.set(withTiming(1.02, { duration: perf.splashExitMs, easing: Easing.in(Easing.cubic) }));
    overlayOpacity.set(
      withTiming(0, { duration: perf.splashExitMs, easing: Easing.in(Easing.quad) }, (finished) => {
        if (finished) {
          runOnJS(onFinish)();
        }
      }),
    );
    // Emniyet: animasyon geri cagrisi (arka plana gecis, JS is parcacigi
    // yogunlugu) kaybolursa tam ekran katman gorunmez sekilde ustte kalip
    // tum dokunuslari yutabilirdi. Kisa bir zaman asimi katmanin kapanmasini
    // garanti eder.
    const safety = setTimeout(onFinish, 400);
    return () => clearTimeout(safety);
  }, [ready, introDone, overlayOpacity, overlayScale, onFinish, reduceMotion]);

  // Giris perdesi dokunuslari HIC yakalamaz: uygulama hazir degilken altinda
  // etkilesimli bir ekran yok; hazir olduktan sonra kapanis animasyonu sirasinda
  // parmak dogrudan uygulamaya ulasmali. Daha once perde `pointerEvents="auto"`
  // ile duruyordu; yenileme sonrasi kapanis gecikirse ilk dokunuslari yutuyordu.
  const overlayPointerEvents = 'none' as const;

  const overlayStyle = useAnimatedStyle(() => ({
    opacity: overlayOpacity.get(),
    transform: [{ scale: overlayScale.get() }],
  }));

  const glowStyle = useAnimatedStyle(() => ({
    opacity: glow.get(),
    transform: [{ scale: 0.9 + glow.get() * 0.35 }],
  }));

  const progressStyle = useAnimatedStyle(() => ({
    width: progress.get() * 132,
  }));

  return (
    <Animated.View
      pointerEvents={overlayPointerEvents}
      style={[StyleSheet.absoluteFill, styles.container, overlayStyle]}
    >
      <LinearGradient
        colors={theme.gradients.splash}
        start={{ x: 0.1, y: 0 }}
        end={{ x: 0.9, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      <View style={styles.center}>
        <Animated.View
          style={[
            styles.glow,
            {
              width: width * 0.68,
              height: width * 0.68,
              borderRadius: width * 0.34,
              backgroundColor: 'rgba(159, 196, 255, 0.55)',
            },
            glowStyle,
          ]}
        />
      </View>

      <View style={styles.progressTrack}>
        <Animated.View style={[styles.progressFill, progressStyle]} />
      </View>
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
  glow: {
    opacity: 0.4,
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
