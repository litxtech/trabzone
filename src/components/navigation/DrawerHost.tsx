import { useIsFocused, usePathname } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { BackHandler, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DrawerMenu } from '@/components/navigation/DrawerMenu';
import { ProfileMenu } from '@/components/navigation/ProfileMenu';
import { setFeedVideoSuspended } from '@/features/feed/video/feed-video-store';
import {
  DrawerContext,
  type DrawerContextValue,
  type DrawerVariant,
} from '@/features/navigation/drawer-context';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

const PANEL_MAX_WIDTH = 380;
const PANEL_WIDTH_RATIO = 0.84;
const EDGE_WIDTH = 22;
/** Uygulama açıldıktan bu kadar sonra menüler arka planda bir kez kurulur. */
const PREWARM_DELAY_MS = 1200;

/**
 * X uygulamasindaki gibi: hizli, kisa ve hafif yayli bir acilis. 200 ms
 * araliginda tutuluyor; daha uzunu gecikme, daha kisasi "ziplama" hissi verir.
 */
const OPEN_TIMING = { duration: 205, easing: Easing.out(Easing.cubic) };
// Kapanista ease-in (once yavas sonra firlayis) orta/son bolumde takilma
// hissi veriyordu; acilisla ayni ease-out egrisi iki yonu de kayar gibi yapar.
const CLOSE_TIMING = { duration: 190, easing: Easing.out(Easing.cubic) };

/**
 * Jest guncellemeleri UI runtime'da calisir. Bu yardimci fonksiyon `worklet`
 * olarak isaretlenmezse React Native Worklets onu "remote function" sayar ve
 * UI thread'inden senkron cagrilamaz (bkz. DrawerHost clamp hatasi).
 */
function clamp(value: number, min: number, max: number): number {
  'worklet';
  return Math.min(Math.max(value, min), max);
}

// These destinations reuse the tabs screen rather than covering it.
const TAB_PATHS = new Set(['/feed', '/discover', '/reels', '/profile']);

export function DrawerHost({ children }: PropsWithChildren) {
  const { theme } = useTheme();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const focused = useIsFocused();

  /**
   * Kenardan kaydirarak menu acmak yalnizca akis ve profil ekranlarinda
   * calisir. Diger ekranlarda ayni hareket isletim sisteminin "geri" jestine
   * aittir; burada yakalanirsa kullanici geri donemez ve hamburger
   * beklenmedik sekilde acilir. Profilde 'profile' varyanti acilir.
   */
  const edgeVariant: DrawerVariant | null =
    pathname === '/feed' ? 'main' : pathname === '/profile' ? 'profile' : null;
  const edgeEnabled = edgeVariant !== null;

  const [mounted, setMounted] = useState(false);
  // Menü ağacı (onlarca satır + sorgular) açılış animasyonu sırasında
  // kurulursa panel kaymanın ortasında belirir ve titrer. Bu yüzden menüler
  // açılıştan kısa süre sonra ekran dışında bir kez kurulur ve kurulu kalır;
  // açılış yalnızca UI thread'inde yürüyen bir kaydırmadır.
  const [warm, setWarm] = useState(false);
  const warmRef = useRef(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      warmRef.current = true;
      setWarm(true);
    }, PREWARM_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  const [isOpen, setIsOpen] = useState(false);
  const [variant, setVariant] = useState<DrawerVariant>('main');
  const panelWidth = Math.round(Math.min(width * PANEL_WIDTH_RATIO, PANEL_MAX_WIDTH));
  const closedX = -panelWidth;

  const translateX = useSharedValue(closedX);
  const startX = useSharedValue(closedX);
  // Paneli kapanis animasyonu bitince sokmek icin JS zamanlayicisi kullanilir;
  // animasyon callback'ine bagimli olmak platformlar arasi tutarsiz.
  const unmountTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelUnmount = useCallback(() => {
    if (unmountTimer.current) {
      clearTimeout(unmountTimer.current);
      unmountTimer.current = null;
    }
  }, []);

  useEffect(() => cancelUnmount, [cancelUnmount]);

  const openPanel = useCallback(
    (next: DrawerVariant = 'main') => {
      cancelUnmount();
      setVariant(next);
      setMounted(true);
      setIsOpen(true);
      if (warmRef.current) {
        translateX.set(withTiming(0, OPEN_TIMING));
        return;
      }
      // Ön kurulumdan önce açıldıysa: önce menü kurulsun, kayma sonraki
      // karelerde başlasın (kurulumla aynı anda başlarsa panel sıçrar).
      warmRef.current = true;
      setWarm(true);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          translateX.set(withTiming(0, OPEN_TIMING));
        });
      });
    },
    [cancelUnmount, translateX],
  );

  const open = useCallback(
    (next: DrawerVariant = 'main') => {
      haptics.tap();
      openPanel(next);
    },
    [openPanel],
  );

  const close = useCallback(() => {
    setIsOpen(false);
    translateX.set(withTiming(closedX, CLOSE_TIMING));
    cancelUnmount();
    unmountTimer.current = setTimeout(() => {
      setMounted(false);
    }, CLOSE_TIMING.duration + 60);
  }, [cancelUnmount, closedX, translateX]);

  // Stack destinations cover this mounted drawer; popping only uncovers it.
  const closeForMenu = useCallback((href?: string) => {
    if (!href || TAB_PATHS.has(href.split(/[?#]/)[0] ?? '')) close();
  }, [close]);

  const prepareDrag = useCallback(
    (next: DrawerVariant) => {
      cancelUnmount();
      setVariant(next);
      setMounted(true);
      warmRef.current = true;
      setWarm(true);
      translateX.set(closedX);
    },
    [cancelUnmount, closedX, translateX],
  );

  // Panel mount oldugu surece (acilis/kaydirma dahil) akis videosu sessiz
  // bekler; menu kapaninca oynatma kaldigi yerden devam eder.
  useEffect(() => {
    if (!mounted) {
      return;
    }
    setFeedVideoSuspended(true, 'drawer');
    return () => setFeedVideoSuspended(false, 'drawer');
  }, [mounted]);

  // Rotation / split-view changes must not leave a half-open panel behind.
  // Yalnızca panelWidth (closedX) değiştiğinde sıfırlanır: kapanışta isOpen
  // false'a düştüğü için effect'in tekrar çalışması, uçuştaki withTiming
  // animasyonunu iptal edip paneli aniden sıçratıyordu (titreme).
  const prevClosedX = useRef(closedX);
  useEffect(() => {
    if (closedX === prevClosedX.current) {
      return;
    }
    prevClosedX.current = closedX;
    if (!isOpen) {
      translateX.set(closedX);
    }
  }, [closedX, isOpen, translateX]);

  useEffect(() => {
    if (Platform.OS !== 'android' || !focused || (!isOpen && pathname !== '/feed')) {
      return;
    }
    // Android can consume the edge swipe as system Back before the pan sees it.
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (isOpen) {
        close();
      } else {
        open('main');
      }
      return true;
    });
    return () => subscription.remove();
  }, [close, focused, isOpen, open, pathname]);

  const edgeGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-16, 16])
        .failOffsetY([-18, 18])
        // SharedValue'lar ref gibi davranir; bu callback'ler render sirasinda
        // degil, yalnizca kullanici hareketi sirasinda calisir.
        // eslint-disable-next-line react-hooks/refs
        .onBegin(() => {
          startX.set(translateX.get());
          runOnJS(prepareDrag)(edgeVariant ?? 'main');
        })
        .onUpdate((event) => {
          translateX.set(clamp(startX.get() + event.translationX, closedX, 0));
        })
        // eslint-disable-next-line react-hooks/refs
        .onEnd((event) => {
          const shouldOpen = event.translationX > panelWidth * 0.26 || event.velocityX > 620;
          if (shouldOpen) {
            runOnJS(openPanel)(edgeVariant ?? 'main');
          } else {
            runOnJS(close)();
          }
        }),
    [closedX, close, edgeVariant, openPanel, panelWidth, prepareDrag, startX, translateX],
  );

  const panelGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-16, 16])
        .failOffsetY([-20, 20])
        .onBegin(() => {
          startX.set(translateX.get());
        })
        .onUpdate((event) => {
          translateX.set(clamp(startX.get() + event.translationX, closedX, 0));
        })
        // eslint-disable-next-line react-hooks/refs
        .onEnd((event) => {
          const shouldClose = event.translationX < -panelWidth * 0.2 || event.velocityX < -520;
          if (shouldClose) {
            runOnJS(close)();
          } else {
            translateX.set(withTiming(0, OPEN_TIMING));
          }
        }),
    [closedX, close, panelWidth, startX, translateX],
  );

  // Acikken karartmanin uzerinden sola kaydirma: panel + ana icerik birlikte
  // kapanir. Boylece kullanici sadece menunun kenarindan degil, ekranin her
  // yerinden dogal bir jestle menuyu kapatabilir.
  const backdropGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-12, 12])
        .failOffsetY([-16, 16])
        .onBegin(() => {
          startX.set(translateX.get());
        })
        .onUpdate((event) => {
          translateX.set(clamp(startX.get() + event.translationX, closedX, 0));
        })
        // eslint-disable-next-line react-hooks/refs
        .onEnd((event) => {
          const shouldClose = event.translationX < -panelWidth * 0.16 || event.velocityX < -480;
          if (shouldClose) {
            runOnJS(close)();
          } else {
            translateX.set(withTiming(0, OPEN_TIMING));
          }
        }),
    [closedX, close, panelWidth, startX, translateX],
  );

  const panelStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.get() }],
  }));

  // X'te oldugu gibi ana sayfa menunun altinda kalmaz: panel genisligi kadar
  // saga kayar. Donusum native thread'de calisir, JS thread'i bloklanmaz.
  const contentStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.get() + panelWidth }],
  }));

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateX.get(), [closedX, 0], [0, 0.34], Extrapolation.CLAMP),
  }));

  const context = useMemo<DrawerContextValue>(
    () => ({ open, close, isOpen, variant }),
    [close, isOpen, open, variant],
  );

  return (
    <DrawerContext.Provider value={context}>
      <View style={[styles.root, { backgroundColor: theme.colors.background }]}>
        <Animated.View
          style={[styles.content, contentStyle]}
          // Panelle birlikte kayan tum uygulama agacinin her karede yeniden
          // cizilmesini onler; kaydirma GPU dokusunda yurur (orta takilma).
          // Yalnizca menu acik/hareket halindeyken: surekli acik kalirsa akis
          // kaydirilirken her karede tum ekran yeniden dokuya cizilir ve
          // liste titrer.
          shouldRasterizeIOS={mounted}
          renderToHardwareTextureAndroid={mounted}
          pointerEvents={isOpen ? 'none' : 'auto'}
          accessibilityElementsHidden={isOpen}
          importantForAccessibility={isOpen ? 'no-hide-descendants' : 'auto'}
        >
          {children}
        </Animated.View>

        {!isOpen && edgeEnabled ? (
          <GestureDetector gesture={edgeGesture}>
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={[styles.edge, { width: EDGE_WIDTH }]}
            />
          </GestureDetector>
        ) : null}

        {mounted || warm ? (
          <View
            style={StyleSheet.absoluteFill}
            pointerEvents={isOpen ? 'auto' : 'none'}
            accessibilityElementsHidden={!isOpen}
            importantForAccessibility={isOpen ? 'auto' : 'no-hide-descendants'}
          >
            <GestureDetector gesture={backdropGesture}>
              <Animated.View
                style={[
                  StyleSheet.absoluteFill,
                  {
                    // Menude yalnizca gerekli karartma: agir scrim yok.
                    backgroundColor: theme.scheme === 'dark' ? '#03070E' : '#0B1220',
                    opacity: 0,
                  },
                  backdropStyle,
                ]}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Menüyü kapat"
                  onPress={close}
                  style={StyleSheet.absoluteFill}
                />
              </Animated.View>
            </GestureDetector>

            <GestureDetector gesture={panelGesture}>
              <Animated.View
                accessibilityViewIsModal={isOpen}
                shouldRasterizeIOS
                renderToHardwareTextureAndroid
                style={[
                  styles.panel,
                  {
                    width: panelWidth,
                    backgroundColor: theme.colors.background,
                    borderTopRightRadius: theme.radius.xl,
                    borderBottomRightRadius: theme.radius.xl,
                    paddingTop: insets.top,
                  },
                  panelStyle,
                ]}
              >
                {/* İki menü de kurulu kalır; yalnızca etkin olan görünür. */}
                <View style={variant === 'main' ? styles.menu : styles.menuHidden}>
                  <DrawerMenu onClose={closeForMenu} />
                </View>
                <View style={variant === 'main' ? styles.menuHidden : styles.menu}>
                  <ProfileMenu onClose={closeForMenu} />
                </View>
              </Animated.View>
            </GestureDetector>
          </View>
        ) : null}
      </View>
    </DrawerContext.Provider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, overflow: 'hidden' },
  content: { flex: 1 },
  menu: { flex: 1 },
  menuHidden: { display: 'none' },
  edge: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    zIndex: 40,
  },
  panel: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    zIndex: 50,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: 'rgba(120, 140, 180, 0.25)',
  },
});
