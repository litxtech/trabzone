import { usePathname } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { router, type Href } from '@/utils/router';

export const OAUTH_CALLBACK_PATH = '/auth/callback';

/**
 * Adreste yetki kodu/hatası var mı? Supabase `?code=...` (PKCE) kullanır;
 * eski örtük akıştan kalan `#code=...` biçimi de yakalanır.
 */
function oauthReturnQuery(): string | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const search = window.location.search;
  if (/[?&](code|error|error_description)=/.test(search)) {
    return search;
  }
  const hash = window.location.hash;
  if (hash && /(^#|[&#])(code|error|error_description)=/.test(hash)) {
    return `?${hash.replace(/^#/, '')}`;
  }
  return null;
}

/**
 * Supabase yönlendirme izin listesinde dönüş adresi bulunmadığında projeyi
 * "Site URL"e (kök sayfa) gönderir ve adreste `?code=...` kalır. Bu durumda
 * giriş sessizce yarım kalıyordu; kod yakalanıp `/auth/callback` rotasına
 * taşınır ve akış yine tamamlanır.
 *
 * Doğru yapılandırmada bu koruma hiç devreye girmez.
 */
export function useOAuthReturnGuard() {
  const pathname = usePathname();

  useEffect(() => {
    if (Platform.OS !== 'web' || pathname === OAUTH_CALLBACK_PATH) {
      return;
    }
    const query = oauthReturnQuery();
    if (!query) {
      return;
    }
    // Kök düzenin ilk efektinde gezinti kullanıma hazır olmayabilir; bir tur
    // sonraya bırakılır.
    const timer = setTimeout(() => {
      router.replace(`${OAUTH_CALLBACK_PATH}${query}` as Href);
    }, 0);
    return () => clearTimeout(timer);
  }, [pathname]);
}
