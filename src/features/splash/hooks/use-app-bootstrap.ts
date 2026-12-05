import { useEffect, useState } from 'react';

import { useDraftStore } from '@/features/messaging/drafts/draft-store';
import { startAutoRefresh } from '@/services/supabase/client';
import { useAuthStatus, useAuthStore } from '@/stores/auth-store';
import { useBrandFonts } from '@/theme/fonts';

/**
 * Oturum okuması için üst sınır. `supabase.auth.getSession()` içindeki jeton
 * yenileme isteğinin zaman aşımı yoktur; ağ takılırsa (kötü bağlantı, captive
 * portal, IPv6 karadeliği) promise sonsuza dek bekler ve uygulama logoda
 * kilitli kalır. Süre dolunca açılış oturumsuz sürdürülür; geciken
 * `initialize` sonra dönerse gerçek durumu yazar.
 */
const BOOT_SESSION_TIMEOUT_MS = 10_000;
/** Font yüklemesi de sınırsız bekleyebilir (bozuk/erişilemeyen varlık). */
const BOOT_FONT_TIMEOUT_MS = 8_000;

/**
 * Restores everything the first frame depends on: brand fonts and the stored
 * Supabase session. Runs in parallel with the native splash screen.
 */
export function useAppBootstrap(): { ready: boolean } {
  const [fontsLoaded, fontError] = useBrandFonts();
  const status = useAuthStatus();
  const initialize = useAuthStore((state) => state.initialize);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [fontTimedOut, setFontTimedOut] = useState(false);

  useEffect(() => {
    let cancelled = false;

    initialize()
      .catch(() => {
        // A failed session read is treated as "signed out" - the user can
        // always sign in again.
      })
      .finally(() => {
        if (!cancelled) {
          setSessionChecked(true);
        }
      });

    const sessionTimeout = setTimeout(() => {
      if (cancelled) {
        return;
      }
      setSessionChecked(true);
      if (useAuthStore.getState().status === 'booting') {
        if (__DEV__) {
          console.warn(
            '[bootstrap] oturum okumasi zaman asimina ugradi; acilis oturumsuz devam ediyor',
          );
        }
        useAuthStore.setState({ session: null, status: 'unauthenticated' });
      }
    }, BOOT_SESSION_TIMEOUT_MS);

    const fontTimeout = setTimeout(() => {
      if (!cancelled) {
        if (__DEV__) {
          console.warn(
            '[bootstrap] fontlar zaman asimina ugradi; sistem fontlariyla aciliyor',
          );
        }
        setFontTimedOut(true);
      }
    }, BOOT_FONT_TIMEOUT_MS);

    const stopAutoRefresh = startAutoRefresh();

    // Yazılmış ama gönderilmemiş mesajlar açılışta hazır olsun.
    void useDraftStore.getState().hydrate();

    return () => {
      cancelled = true;
      clearTimeout(sessionTimeout);
      clearTimeout(fontTimeout);
      stopAutoRefresh();
    };
  }, [initialize]);

  const fontsReady = fontsLoaded || Boolean(fontError) || fontTimedOut;

  return { ready: fontsReady && (sessionChecked || status !== 'booting') };
}
