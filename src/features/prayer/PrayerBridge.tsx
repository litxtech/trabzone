import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { useAuthStatus } from '@/stores/auth-store';

import { usePrayerTimes } from './hooks/use-prayer-times';
import { cancelPrayerNotifications } from './services/prayer-scheduler';

/**
 * Ezan bildirimlerinin uygulama-geneli planlayıcısı.
 *
 * `/namaz` ekranı açılmadan da ayarlardaki vakit bildirimleri cihazda
 * planlı kalsın diye kök düzeyde `usePrayerTimes`'ı çalıştırır: tercihler
 * → konum → ay takvimi → `expo-notifications` DATE tetikleyicileri.
 *
 * `module.prayer` veya `prayer.notifications` bayrağı kapatılırsa planlar
 * temizlenir; tercihler silinmez, bayrak yeniden açılınca bir sonraki
 * planlama turunda eski ayarlar geçerli olur.
 */
export function PrayerBridge() {
  const status = useAuthStatus();
  const moduleOn = useFeature('module.prayer');
  const notifyOn = useFeature('prayer.notifications');
  // Web'de yerel bildirim planlama yok (expo-notifications desteklenmiyor);
  // köprü yalnızca native'de çalışır, web'de sıfır ek yük.
  const enabled =
    Platform.OS !== 'web' && status === 'authenticated' && moduleOn && notifyOn;

  // Bayrak/modül kapanınca bekleyen ezan bildirimlerini iptal et.
  const wasEnabled = useRef(false);
  useEffect(() => {
    if (wasEnabled.current && !enabled) {
      void cancelPrayerNotifications();
    }
    wasEnabled.current = enabled;
  }, [enabled]);

  usePrayerTimes(enabled);
  return null;
}
