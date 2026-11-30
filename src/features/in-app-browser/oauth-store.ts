import { create } from 'zustand';

import { loadWebView } from './native';

/**
 * Uygulama içi sosyal giriş kartının sonucu.
 *
 * - `success`: sağlayıcı dönüş adresine (`trabzone://auth/callback?...`) ulaştı;
 *   adres yetki kodunu ya da sağlayıcı hatasını taşır.
 * - `cancel`: kullanıcı kartı kapattı.
 * - `unavailable`: yerel derlemede WebView modülü yok; çağıran tarayıcı akışına
 *   düşer (uygulama kilitlenmez).
 */
export type InAppOAuthResult =
  | { type: 'success'; url: string }
  | { type: 'cancel' }
  | { type: 'unavailable' };

export type InAppOAuthRequest = {
  url: string;
  /** Akış bittiğinde yakalanacak dönüş adresi (ör. `trabzone://auth/callback`). */
  redirectUrl: string;
  /** Kart başlığı (ör. "Apple ile giriş"). */
  title: string;
  /** Aynı adres yeniden açıldığında WebView'ın sıfırlanması için artar. */
  key: number;
};

type InAppOAuthState = {
  request: InAppOAuthRequest | null;
  open: (url: string, redirectUrl: string, title: string) => Promise<InAppOAuthResult>;
  settle: (result: InAppOAuthResult) => void;
};

/**
 * Bekleyen akışın sözünü tutan çözümleyici. Zustand durumunda tutulmaz:
 * fonksiyonlar durum güncellemesinde yeniden yaratılıp söz kimliği bozulmasın.
 */
let pending: ((result: InAppOAuthResult) => void) | null = null;
let session = 0;

/**
 * Google/Apple gibi sağlayıcıların yetkilendirme sayfasını uygulamanın içinde
 * (WebView kartında) açar ve dönüş adresini bekler.
 *
 * Kart `InAppOAuthHost` tarafından çizilir; kök düzende bir kez bağlanır.
 */
export const useInAppOAuthStore = create<InAppOAuthState>()((set) => ({
  request: null,
  open: (url, redirectUrl, title) => {
    // Yerel derlemede `react-native-webview` yoksa hiçbir şey açılmaz; çağıran
    // sistem tarayıcısı akışına düşer.
    if (!loadWebView()) {
      return Promise.resolve({ type: 'unavailable' as const });
    }

    // Aynı anda tek akış yürür: önceki bekleyen istek iptal sayılır.
    pending?.({ type: 'cancel' });

    session += 1;
    return new Promise<InAppOAuthResult>((resolve) => {
      pending = resolve;
      set({ request: { url, redirectUrl, title, key: session } });
    });
  },
  settle: (result) => {
    const resolve = pending;
    pending = null;
    set({ request: null });
    resolve?.(result);
  },
}));

/** Yetkilendirme sayfasını uygulama içinde aç; dönüş adresini döndür. */
export function openInAppOAuth(
  url: string,
  redirectUrl: string,
  title = 'Giriş yap',
): Promise<InAppOAuthResult> {
  return useInAppOAuthStore.getState().open(url, redirectUrl, title);
}
