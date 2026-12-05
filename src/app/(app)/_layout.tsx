import { useQueryClient } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { useEffect } from 'react';
import { View } from 'react-native';

import { DrawerHost } from '@/components/navigation/DrawerHost';
import { AuthGate } from '@/features/auth/components/AuthGate';
import { LegalConsentGate } from '@/features/legal/components/LegalConsentGate';
import { SubscriptionGateHost } from '@/features/subscription/SubscriptionGateHost';
import {
  exploreKeys,
  fetchExploreBootstrap,
  fetchGeoCities,
} from '@/features/explore/services/explore-service';
import {
  fetchMarketHome,
  marketCatalogKeys,
} from '@/features/marketplace/services/marketplace-catalog-service';
import {
  DEFAULT_CATALOG_PARAMS,
  prefetchMarketCatalog,
} from '@/features/marketplace/hooks/use-marketplace-catalog';
import { ShareCenterHost } from '@/features/share-center/components/ShareCenterHost';
import { InAppShareHost } from '@/features/share/in-app/InAppShareHost';
import { KonseyHost } from '@/features/konsey/components/KonseyHost';
import { UpdateCampaignHost } from '@/features/updates/UpdateCampaignHost';
import { VoicePostPlayerProvider } from '@/features/voice-post/player';
import { SessionTracker } from '@/features/monitor/session-tracker';
import { recordUsageInteraction, UsageTracker } from '@/features/monitor/usage-tracker';
import { perf } from '@/perf';
import { useReduceMotion } from '@/perf/use-reduce-motion';
import { useTheme } from '@/theme/ThemeProvider';

export default function AppLayout() {
  const { theme } = useTheme();
  const reduceMotion = useReduceMotion();
  const client = useQueryClient();

  // Marketplace/emlak girişlerinin soğuk kalmasını önle: sıcak veri oturum
  // açılırken arka planda yüklenir, sayfa açıldığında cache'ten gelir.
  useEffect(() => {
    void client.prefetchQuery({
      queryKey: marketCatalogKeys.home(),
      queryFn: async () => {
        const result = await fetchMarketHome();
        if (!result.ok) throw result.error;
        return result.data;
      },
      staleTime: 30_000,
    });
    void client.prefetchQuery({
      queryKey: exploreKeys.bootstrap,
      queryFn: async () => {
        const result = await fetchExploreBootstrap();
        if (!result.ok) throw result.error;
        return result.data;
      },
      staleTime: 30 * 60_000,
    });
    void client.prefetchQuery({
      queryKey: exploreKeys.geoCities,
      queryFn: async () => {
        const result = await fetchGeoCities();
        if (!result.ok) throw result.error;
        return result.data;
      },
      staleTime: 24 * 60 * 60_000,
    });
    // "Tumu"/"Sana Ozel" ve "Populer Ilanlar" catalog girisleri icin ilk sayfayi isit.
    void prefetchMarketCatalog(client);
    void prefetchMarketCatalog(client, { ...DEFAULT_CATALOG_PARAMS, sort: 'popular' });
  }, [client]);

  return (
    <AuthGate>
      <SessionTracker />
      <UsageTracker />
      <LegalConsentGate>
        {/* onTouchStart responder'i calmadan her dokunusu gozlemler —
            kullanim suresinin "3 dk hareketsizlikte dur" kuralini besler. */}
        <View style={{ flex: 1 }} onTouchStart={recordUsageInteraction}>
          <DrawerHost>
            <VoicePostPlayerProvider>
              <SubscriptionGateHost />
              <ShareCenterHost />
              <InAppShareHost />
              <KonseyHost />
              <UpdateCampaignHost />
              <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: theme.colors.background },
                // Detay ekranlari sagdan sola, native hizda acilir. Sekme kabugu
                // ayri bir ekran oldugu icin gecis yalnizca bu yigin icinde olur;
                // cift navigasyon veya header ziplamasi olusmaz.
                animation: reduceMotion ? 'none' : 'slide_from_right',
                animationDuration: perf.screenTransitionMs,
                gestureEnabled: !reduceMotion,
                fullScreenGestureEnabled: !reduceMotion,
                animationMatchesGesture: !reduceMotion,
              }}
            >
              <Stack.Screen name="(tabs)" options={{ animation: 'none' }} />
            </Stack>
            </VoicePostPlayerProvider>
          </DrawerHost>
        </View>
      </LegalConsentGate>
    </AuthGate>
  );
}
