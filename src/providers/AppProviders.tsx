import {
  focusManager,
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { useEffect, useState, type PropsWithChildren } from 'react';
import { AppState, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ActiveCallProvider } from '@/features/calls/ActiveCallProvider';
import { useAccountStore } from '@/features/accounts/account-sessions';
import { DocumentViewerProvider } from '@/features/documents/viewer';
import { ReportSheetProvider } from '@/features/safety/components/ReportSheetProvider';
import { useSubscriptionStore } from '@/features/subscription/subscription-store';
import { useAuthStore } from '@/stores/auth-store';
import { KeyboardProvider } from '@/providers/keyboard';
import { restoreQueryCache, startQueryCacheSync } from '@/providers/query-persistence';
import { WebSafeAreaGuard } from '@/providers/web-safe-area';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { installWebAlertFallback } from '@/utils/platform-alert';

// Web'de `Alert.alert` sessizce yutuluyordu (silme/onay akışları çalışmıyordu).
// Ekranlardan önce bir kez kurulur.
installWebAlertFallback();

/**
 * Uygulama tekrar öne geldiğinde bayat sorgular arka planda tazelenir.
 *
 * React Native'de pencere odağı olmadığı için TanStack Query'nin odak
 * yöneticisi elle AppState'e bağlanır. Böylece kullanıcı uygulamaya döndüğünde
 * ekran önce cihazdaki veriyle çizilir, yeni veri varsa sessizce üstüne yazılır
 * (spinner/bekleme ekranı yok).
 */
focusManager.setEventListener((handleFocus) => {
  const subscription = AppState.addEventListener('change', (state) => {
    handleFocus(state === 'active');
  });
  return () => subscription.remove();
});

export function AppProviders({ children }: PropsWithChildren) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        queryCache: new QueryCache({
          onError: (error) => {
            const code = (error as { code?: string })?.code;
            if (code === 'subscription_required' || code === 'message_daily_limit') {
              useSubscriptionStore.getState().openGate();
            }
          },
        }),
        mutationCache: new MutationCache({
          onError: (error) => {
            const code = (error as { code?: string })?.code;
            if (code === 'subscription_required' || code === 'message_daily_limit') {
              useSubscriptionStore.getState().openGate();
            }
          },
        }),
        defaultOptions: {
          queries: {
            // Sekme degisimi ve geri donuslerde gereksiz istek atilmaz;
            // veri tazeyse bellekten okunur, ekran aninda boyanir.
            staleTime: 60_000,
            gcTime: 10 * 60_000,
            retry: 1,
            // Öne gelişte yalnızca bayat veri tazelenir (`staleTime` süzgeci).
            refetchOnWindowFocus: true,
            refetchOnReconnect: true,
            // Ağ yokken hata ekranı yerine önbellekteki veri gösterilir.
            networkMode: 'offlineFirst',
          },
          mutations: {
            retry: 0,
          },
        },
      }),
  );

  /**
   * Diskteki önbellek, ekranlar kurulmadan önce geri yüklenir. Aksi hâlde her
   * sorgu boş başlar ve açılışta aynı veri için tekrar ağa çıkılır. Yükleme
   * birkaç on milisaniye sürer ve üst sınırlıdır; native splash bu sırada açık
   * kalır, kullanıcı boş kare görmez.
   */
  const [cacheRestored, setCacheRestored] = useState(false);
  // Hesap değişiminde tüm ekran ağacı yeniden mount edilir. React Query
  // `clear()` yok edilen sorguları temizler ama mount'taki ekranlar eski
  // veriyi göstermeye devam ederdi; key değişimi ekran state'ini de
  // sıfırlayarak hesaplar arası veri sızıntısını kökten kapatır.
  const sessionUserId = useAuthStore((state) => state.session?.user?.id ?? null);

  useEffect(() => {
    let active = true;
    void restoreQueryCache(queryClient).finally(() => {
      if (active) {
        setCacheRestored(true);
      }
    });
    const stopSync = startQueryCacheSync(queryClient);
    // Çoklu hesap kayıt defteri açılışta yüklenir; profil sekmesine çift
    // dokunuşla hesap geçişi AsyncStorage beklemeden anında başlar.
    void useAccountStore.getState().hydrate();
    return () => {
      active = false;
      stopSync();
    };
  }, [queryClient]);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <WebSafeAreaGuard>
          <KeyboardProvider>
            <ThemeProvider>
              <QueryClientProvider client={queryClient}>
                {cacheRestored ? (
                  /* Belgeler (kimlik, ruhsat, destek eki) tarayıcıya çıkmadan
                     uygulama içinde açılır; sağlayıcı tüm ekranlara hizmet eder. */
                  <ReportSheetProvider>
                    <DocumentViewerProvider>
                      {/* Sesli/görüntülü görüşme tüm ekranların üstünde yaşar:
                          küçültülünce baloncuğa döner, kapatılınca iki tarafta
                          da kart kendiliğinden kapanır. */}
                      <ActiveCallProvider>
                        <View key={sessionUserId ?? 'anonymous'} style={{ flex: 1 }}>
                          {children}
                        </View>
                      </ActiveCallProvider>
                    </DocumentViewerProvider>
                  </ReportSheetProvider>
                ) : null}
              </QueryClientProvider>
            </ThemeProvider>
          </KeyboardProvider>
        </WebSafeAreaGuard>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
