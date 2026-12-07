import { Stack } from 'expo-router';

import { AuthGate } from '@/features/auth/components/AuthGate';
import { AdminGate } from '@/features/admin/components/AdminGate';
import { AdminToastProvider } from '@/features/admin/components/AdminToast';

/**
 * Native (iOS/Android) yönetim yuvası.
 *
 * Panelin kendisi `_layout.web.tsx` + `*.web.tsx` dosyalarında yaşar.
 * Native tarafta yalnızca mobilde de açılması istenen sayfalar
 * (şu an AI Editör ayarları) gerçek bileşenini gösterir; geri kalan
 * `/admin/*` rotaları `web-only-fallback` ekranına düşer.
 *
 * AuthGate + AdminToastProvider tüm yönetim rotalarını sarar — panel
 * kodu oturum ve admin RPC'si olmadan zaten çalışmaz.
 */
export default function AdminNativeLayout() {
  return (
    <AuthGate>
      <AdminGate>
        <AdminToastProvider>
          <Stack screenOptions={{ headerShown: false }} />
        </AdminToastProvider>
      </AdminGate>
    </AuthGate>
  );
}
