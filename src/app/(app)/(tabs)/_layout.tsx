import { Tabs } from 'expo-router/js-tabs';

import { AppTabBar } from '@/components/navigation/AppTabBar';
import { useTheme } from '@/theme/ThemeProvider';

export default function TabsLayout() {
  const { theme } = useTheme();

  return (
    <Tabs
      tabBar={(props) => <AppTabBar {...props} />}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: theme.colors.background },
        // Sekmeler arasi gecis beklemesiz olmali: fade/shift yerine dogrudan
        // degistir. Ekranlar `lazy` ile bir kez kurulur ve bagli kalir, boylece
        // sekmeye geri donuste yeniden yukleme/istek olmaz.
        animation: 'none',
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
  );
}
