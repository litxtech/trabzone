import { Platform } from 'react-native';

import { env } from '@/config/env';

export type SocialAvailability = {
  apple: boolean;
  google: boolean;
  any: boolean;
};

/**
 * Sosyal girişin kullanıldığı bağlam.
 *
 * - `signin`: giriş/kayıt ekranları. Web'de de açıktır; akış tarayıcıda
 *   sağlayıcı sayfasına gider ve `/auth/callback` rotasına döner.
 * - `link`: mevcut hesaba kimlik bağlama (Hesap ve güvenlik). Bağlama akışı
 *   dönüşte oturumu yeniden kurmayı gerektirdiği için web'de desteklenmez.
 */
export type SocialContext = 'signin' | 'link';

/**
 * Bir sosyal giriş yönteminin bu platformda gerçekten açılabilir olup
 * olmadığını tek yerden belirler.
 *
 * - Apple: iOS'ta sistemin native oturum sayfası, Android'de Apple'ın web
 *   yetkilendirmesi (uygulama içi WebView kartı) kullanılır. Apple mobil için
 *   native bir Android SDK'sı sunmadığı için Android'de tek yol budur.
 * - Google: native uygulamada hesap seçici (Android'de varsayılan) ya da
 *   uygulama içi WebView kartı çalışır; bu yüzden istemci kimliği tanımlı
 *   olmasa da buton gösterilir.
 * - Web: iki sağlayıcı da tarayıcı akışıyla (Supabase PKCE) çalışır.
 *
 * Ekranlar bu yardımcıyı kullanarak butonu ve "veya" ayırıcısını birlikte
 * gizler; böylece bayrak açık ama sağlayıcı yapılandırılmamışken boş bir
 * ayırıcı görünmez.
 */
export function socialAvailability(
  os: string = Platform.OS,
  context: SocialContext = 'signin',
): SocialAvailability {
  if (!env.enableSocialAuth) {
    return { apple: false, google: false, any: false };
  }

  if (os === 'web') {
    const supported = context === 'signin';
    return { apple: supported, google: supported, any: supported };
  }

  const apple = os === 'ios' || os === 'android';
  const google = true;
  return { apple, google, any: apple || google };
}
