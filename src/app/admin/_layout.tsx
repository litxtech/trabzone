import { Stack } from 'expo-router';

/**
 * Native (iOS/Android) yönetim yuvası.
 *
 * Panelin kendisi `_layout.web.tsx` + `*.web.tsx` dosyalarında yaşar ve
 * native pakete dahil edilmez. Buradaki ekran yedekleri `/admin/*`
 * bağlantılarını ana sayfaya yönlendirir; uygulama içinde yönetim
 * arayüzüne erişim yoktur.
 */
export default function AdminNativeLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
