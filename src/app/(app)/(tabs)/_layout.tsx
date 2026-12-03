import { Tabs } from 'expo-router/js-tabs';
import { usePathname } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef } from 'react';
import { View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';

import { AppTabBar } from '@/components/navigation/AppTabBar';
import { useTabSwipeBlocked } from '@/features/navigation/tab-swipe';
import { prefetchReelsFeed } from '@/features/reels/hooks/use-reels';
import { useKeyboard } from '@/providers/keyboard';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

/**
 * Yatay kaydırarak sekme geçişi. Oluştur (+) bir sekme değildir; gerçek
 * sıra: Akış → Buradayım → Reels → Profil.
 */
const SWIPE_ORDER = ['feed', 'checkin', 'reels', 'profile'] as const;
/** Bu mesafe altında bırakılan hareket mevcut sekmede kalır. */
const SWIPE_DISTANCE = 56;
/** Kısa ama hızlı fiske hareketleri de sekme değiştirir. */
const SWIPE_VELOCITY = 650;
/** Art arda swipe'larda navigasyonlar çakışmasın diye kısa bekleme. */
const SWIPE_COOLDOWN_MS = 350;

export default function TabsLayout() {
  const { theme } = useTheme();
  const router = useRouter();
  const pathname = usePathname();
  const rawSwipeBlocked = useTabSwipeBlocked();
  const { isVisible: keyboardVisible } = useKeyboard();
  // Son başarılı sekme geçişinin zamanı: art arda hızlı swipe'larda her
  // jestin ayrı navigasyon üretmesini engeller.
  const lastSwipeNavAt = useRef(0);
  const queryClient = useQueryClient();

  // Reels akışı uygulama açılır açılmaz arka planda ısıtılır: Reels sekmesine
  // basıldığında veri hazır olur, yükleniyor ekranı görünmez (Instagram gibi).
  useEffect(() => {
    void prefetchReelsFeed(queryClient);
  }, [queryClient]);

  // Itinlenmiş ekranlar (post detayı vb.) bu ağacın dışındadır; burada
  // pathname yalnızca sekme yollarından biridir.
  const current = `/${pathname.split('/').filter(Boolean).pop() ?? 'feed'}`;

  // Harita swipe kilidi yalnızca Buradayım sekmesindeyken anlamlıdır:
  // kullanıcı haritayı açık bırakıp başka sekmeye geçtiğinde checkin
  // ekranı freezeOnBlur ile donuk kalır ve `blocked` bayrağı hiç düşmezdi;
  // bu koşul bayrağın diğer sekmeleri kilitlemesini engeller.
  const swipeBlocked = rawSwipeBlocked && current === '/checkin';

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
        const index = SWIPE_ORDER.indexOf(current as (typeof SWIPE_ORDER)[number]);
        if (index < 0) {
          return;
        }
        const dir =
          event.translationX <= -SWIPE_DISTANCE || event.velocityX <= -SWIPE_VELOCITY
            ? 1
            : event.translationX >= SWIPE_DISTANCE || event.velocityX >= SWIPE_VELOCITY
              ? -1
              : 0;
        if (!dir) {
          return;
        }
        const target = SWIPE_ORDER[index + dir];
        if (!target) {
          return;
        }
        const now = Date.now();
        if (now - lastSwipeNavAt.current < SWIPE_COOLDOWN_MS) {
          return;
        }
        lastSwipeNavAt.current = now;
        haptics.selection();
        router.navigate(`/${target}` as never);
      },
    }),
    [swipeBlocked, keyboardVisible, current, router],
  );
  const swipePan = usePanGesture(swipeConfig);

  return (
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
             * Odakta olmayan sekmenin React agaci dondurulur.
             *
             * Android'de bu belirgin bir fark yaratir: arka planda kalan sekme
             * (acilmis profil/market listeleri, akistaki 20+ kart) React Query
             * guncellemelerinde hala yeniden ciziliyordu. JS is parcacigi ana
             * sekmede kaydirma ile paylasildigi icin bu, dogrudan kare dusmesi ve
             * titreme olarak gorunuyordu. Dondurulan ekran state'ini korur; geri
             * donuldugunde tek seferde guncel haliyle cizilir (yeniden yukleme yok).
             */
            freezeOnBlur: true,
          }}
        >
          <Tabs.Screen name="feed" options={{ title: 'Akış' }} />
          <Tabs.Screen name="checkin" options={{ title: 'Buradayım' }} />
          {/* Reels kendi odak takibini yapar (video oynat/duraklat). Dondurma
              acikken bir karenin eski `focused` degeriyle cizilmesi videoyu
              geciktirebiliyor; oynatici akisini riske atmiyoruz. */}
          <Tabs.Screen name="reels" options={{ title: 'Reels', freezeOnBlur: false }} />
          <Tabs.Screen name="profile" options={{ title: 'Profil' }} />
          {/* Market tab bar'dan kaldırıldı; rota deep link'ler için açık kalır. */}
          <Tabs.Screen name="marketplace" options={{ title: 'Market', href: null }} />
        </Tabs>
      </View>
    </GestureDetector>
  );
}
