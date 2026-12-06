import { Tabs } from 'expo-router/js-tabs';
import { usePathname } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';

import { AppTabBar } from '@/components/navigation/AppTabBar';
import { DrawerHost } from '@/components/navigation/DrawerHost';
import {
  claimTabSwipeNav,
  TAB_SWIPE_DISTANCE,
  TAB_SWIPE_VELOCITY,
  useTabSwipeBlocked,
} from '@/features/navigation/tab-swipe';
import { prefetchCommunityFeed } from '@/features/community/hooks/use-community';
import { prefetchExploreFeed } from '@/features/discovery/hooks/use-explore';
import { useFeature, useFeatureFlags } from '@/features/flags/hooks/use-feature-flags';
import { prefetchReelsFeed } from '@/features/reels/hooks/use-reels';
import { useKeyboard } from '@/providers/keyboard';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

/**
 * Yatay kaydırarak sekme geçişi. Oluştur (+) bir sekme değildir; gerçek
 * sıra: Akış → Keşfet → Reels → Profil.
 */
const SWIPE_ORDER = ['feed', 'discover', 'reels', 'profile'] as const;

export default function TabsLayout() {
  const { theme } = useTheme();
  const router = useRouter();
  const pathname = usePathname();
  const { isVisible: keyboardVisible } = useKeyboard();
  const queryClient = useQueryClient();

  // Reels akışı uygulama açılır açılmaz arka planda ısıtılır: Reels sekmesine
  // basıldığında veri hazır olur, yükleniyor ekranı görünmez (Instagram gibi).
  useEffect(() => {
    void prefetchReelsFeed(queryClient);
    // Keşfet sekmesi 'popular' akışını kullanır; aynı sebeple ısıtılır.
    void prefetchExploreFeed(queryClient);
  }, [queryClient]);

  // Topluluk Masası da aynı şekilde ısıtılır: menüden ilk girişte akış
  // önbellekten anında boyanır.
  const communityOn = useFeature('module.community');
  useEffect(() => {
    if (communityOn) {
      void prefetchCommunityFeed(queryClient);
    }
  }, [communityOn, queryClient]);

  // Itinlenmiş ekranlar (post detayı vb.) bu ağacın dışındadır; burada
  // pathname yalnızca sekme yollarından biridir.
  const current = `/${pathname.split('/').filter(Boolean).pop() ?? 'feed'}`;

  // `tab.*` bayrağı kapalı sekme gövde kaydırmasıyla da atlanır — sıra
  // AppTabBar'daki `tab.*` filtresiyle aynı kuralı izler.
  const flags = useFeatureFlags().data;
  const swipeOrder = useMemo(
    () => SWIPE_ORDER.filter((name) => flags?.[`tab.${name}`] !== false),
    [flags],
  );

  // Sekme swipe'ını kapatan yüzeyler: Buradayım haritası (stack'e itilir,
  // kapalıyken jest zaten buraya ulaşmaz; sökülünce bayrak temizlenir) ve
  // Keşfet tam ekran görüntüleyicisi (yatay galerisi sekme geçişiyle
  // çakışmasın diye açıkken kilitler).
  const swipeBlocked = useTabSwipeBlocked();

  /**
   * Sekme pan'ı (RNGH 3 hook API): net yatay hareket şart, dikey baskınlıkta
   * anında başarısız olur — dikey liste kaydırması ve Reels dikey geçişi
   * etkilenmez. Android'de ScrollView'un touch interception'ı yatay
   * carousel'ları da doğal olarak kazanır; harita gibi yatay sürüklenen
   * yüzeyler `useBlockTabSwipe` ile swipe'ı tamamen kapatır. Klavye
   * açıkken yanlışlıkla sekme değişmez. `runOnJS` ile callback'ler JS
   * thread'inde çalışır; router/haptics doğrudan çağrılabilir.
   */
  const swipeConfig = useMemo(
    () => ({
      enabled: !swipeBlocked && !keyboardVisible,
      activeOffsetX: [-30, 30] as [number, number],
      failOffsetY: [-24, 24] as [number, number],
      minPointers: 1,
      maxPointers: 1,
      runOnJS: true,
      onDeactivate: (event: { canceled: boolean; translationX: number; velocityX: number }) => {
        if (event.canceled) {
          return;
        }
        const index = swipeOrder.indexOf(current as (typeof swipeOrder)[number]);
        if (index < 0) {
          return;
        }
        const dir =
          event.translationX <= -TAB_SWIPE_DISTANCE || event.velocityX <= -TAB_SWIPE_VELOCITY
            ? 1
            : event.translationX >= TAB_SWIPE_DISTANCE || event.velocityX >= TAB_SWIPE_VELOCITY
              ? -1
              : 0;
        if (!dir) {
          return;
        }
        const target = swipeOrder[index + dir];
        if (!target || !claimTabSwipeNav()) {
          return;
        }
        haptics.selection();
        router.navigate(`/${target}` as never);
      },
    }),
    [swipeBlocked, keyboardVisible, current, router, swipeOrder],
  );
  const swipePan = usePanGesture(swipeConfig);

  return (
    <DrawerHost>
    <GestureDetector gesture={swipePan}>
      <View collapsable={false} style={{ flex: 1 }}>
        <Tabs
          tabBar={(props) => <AppTabBar {...props} />}
          screenOptions={{
            headerShown: false,
            sceneStyle: { backgroundColor: theme.colors.background },
            // Sekme değişimi kaydırma yönüyle uyumlu kısa 'shift' geçişiyle
            // yapılır. Ekranlar `lazy` ile bir kez kurulur ve bağlı kalır,
            // böylece sekmeye geri dönüşte yeniden yükleme/istek olmaz.
            animation: 'shift',
            lazy: true,
            /**
             * NOT: expo-router'ın js-tabs'ı `freezeOnBlur`'u yok sayar
             * (ScreenFallback'de `freezeOnBlur: false` sabittir) — odak dışı
             * sekmenin React ağacı dondurulmaz, interval'lar/realtime/
             * sonsuz animasyonlar çalışmaya devam eder. Bu yüzden arka plan
             * işleri `useScreenActive` bayrağına bağlanır; bu seçenek yalnızca
             * gelecekte native Tabs'a geçilirse etkili olur diye duruyor.
             *
             * Android'de arka planda kalan sekme (acilmis profil/market
             * listeleri, akistaki 20+ kart) React Query guncellemelerinde hala
             * yeniden ciziliyordu. JS is parcacigi ana sekmede kaydirma ile
             * paylasildigi icin bu, dogrudan kare dusmesi ve titreme olarak
             * gorunuyordu. Görünmeyen iş odağa bağlanarak durdurulur; sekme
             * geri dönüldüğünde tek seferde tazelenir (yeniden yükleme yok).
             */
            freezeOnBlur: true,
          }}
        >
          <Tabs.Screen name="feed" options={{ title: 'Akış' }} />
          <Tabs.Screen name="discover" options={{ title: 'Keşfet' }} />
          {/* Reels kendi odak takibini yapar (video oynat/duraklat). Dondurma
              acikken bir karenin eski `focused` degeriyle cizilmesi videoyu
              geciktirebiliyor; oynatici akisini riske atmiyoruz. */}
          <Tabs.Screen name="reels" options={{ title: 'Reels', freezeOnBlur: false }} />
          <Tabs.Screen name="profile" options={{ title: 'Profil' }} />
        </Tabs>
      </View>
    </GestureDetector>
    </DrawerHost>
  );
}
