import { Redirect } from 'expo-router';
import { Platform } from 'react-native';

import { WebAuthCallbackPage } from '@/features/web/components/WebAuthCallbackPage';

/**
 * Sosyal giriş dönüş rotası.
 *
 * Native uygulamada akış `trabzone://auth/callback` şemasıyla uygulamaya
 * döner ve bu rota kullanılmaz; web'de sağlayıcı tarayıcıyı bu sayfaya
 * yönlendirir ve yetki kodu burada oturuma çevrilir.
 */
export default function AuthCallbackRoute() {
  if (Platform.OS !== 'web') {
    return <Redirect href="/login" />;
  }
  return <WebAuthCallbackPage />;
}
