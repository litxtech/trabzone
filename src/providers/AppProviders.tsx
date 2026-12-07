import {
  focusManager,
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect, useState, type PropsWithChildren } from 'react';
import { AppState, Platform, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ActiveCallProvider } from '@/features/calls/ActiveCallProvider';
import { useAccountStore } from '@/features/accounts/account-sessions';
import { hydrateChatThemeCache } from '@/features/chat-theme/chat-theme-cache';
import { DocumentViewerProvider } from '@/features/documents/viewer';
import { ReportSheetProvider } from '@/features/safety/components/ReportSheetProvider';
import { useSubscriptionStore } from '@/features/subscription/subscription-store';
import { useAuthStore } from '@/stores/auth-store';
import { KeyboardProvider } from '@/providers/keyboard';
import { restoreQueryCache, startQueryCacheSync } from '@/providers/query-persistence';
import { WebSafeAreaGuard } from '@/providers/web-safe-area';
import { reportClientError } from '@/features/monitor/error-reporter';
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

/**
 * Askıda kalan sorgu dedektörü. Supabase fetch'ine zaman aşımı konmasına
 * rağmen bir sorgu hâlâ 2 dakikadan uzun "fetching/paused" durumda kalıyorsa
 * (kilit, iptal edilmeyen promise, çökmüş ağ yığını) kullanıcı sonsuz
 * spinner görür ve hiçbir hata kaydı oluşmaz. Bu gözlemci takılan sorguyu
 * `client_errors`'a bildirir; hata sessiz kalmaz.
 */
const STUCK_QUERY_MS = 120_000;
const STUCK_SCAN_MS = 20_000;

function QueryStuckWatchdog() {
  const client = useQueryClient();
  useEffect(() => {
    const fetchingSince = new Map<string, number>();
    const reported = new Set<string>();
    const scan = () => {
      const now = Date.now();
      for (const query of client.getQueryCache().getAll()) {
        const hash = query.queryHash;
        const stuck =
          query.state.fetchStatus === 'fetching' || query.state.fetchStatus === 'paused';
        if (!stuck) {
          fetchingSince.delete(hash);
          reported.delete(hash);
          continue;
        }
        const since = fetchingSince.get(hash) ?? now;
        fetchingSince.set(hash, since);
        if (reported.has(hash) || now - since < STUCK_QUERY_MS) {
          continue;
        }
        reported.add(hash);
        const key = JSON.stringify(query.queryKey).slice(0, 160);
        reportClientError(
          'query-stuck',
          `sorgu ${Math.round((now - since) / 1000)}sn askıda: ${key}`,
          {
            signature:
              `cli:query-stuck:${Platform.OS}:${String(query.queryKey[0] ?? 'x')}:${String(
                query.queryKey[1] ?? '',
              ).slice(0, 40)}`.slice(0, 190),
          },
        );
      }
    };
    const timer = setInterval(scan, STUCK_SCAN_MS);
    return () => clearInterval(timer);
  }, [client]);
  return null;
}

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
    // Sohbet tema önbelleği de aynı kapıda yüklenir: ekranlar ilk kareden
    // itibaren seçili temayla boyanır, ağ yanıtı beklenirken varsayılan
    // arka plan görünüp sonra renk sıçraması olmaz.
    void Promise.all([restoreQueryCache(queryClient), hydrateChatThemeCache()]).finally(() => {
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
                <QueryStuckWatchdog />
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
