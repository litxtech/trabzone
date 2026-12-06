import { useEffect } from 'react';
import { Platform } from 'react-native';

/**
 * expo-screen-capture yerel modülüdür; web'de ve modülün henüz derlenmediği
 * ortamlarda (eski geliştirme istemcisi) sessizce devre dışı kalır.
 */
let capture: typeof import('expo-screen-capture') | null = null;
try {
  if (Platform.OS !== 'web') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    capture = require('expo-screen-capture');
  }
} catch {
  capture = null;
}

/**
 * Mount edildiği sürece ekran koruması uygular (sohbet odası, tek
 * görüntülük medya görüntüleyicisi).
 *
 * - Android: FLAG_SECURE ekran görüntüsünü ve kaydı sistem düzeyinde
 *   engeller — alınan kare siyah çıkar.
 * - iOS: işletim sistemi engellemeye izin vermez; deneme
 *   `addScreenshotListener` ile yakalanır ve `onScreenshot` çağrılır
 *   (uygulama sohbete "platform engelledi" uyarısı düşer).
 * - Web: donanım bayrağı yoktur; algılama/engelleme çalışmaz.
 *
 * `guardKey` ayrı koruma bölgelerini birbirinden ayırır: bir bölge
 * kapanırken diğerinin bayrağı açık kalır.
 */
export function ScreenCaptureGuard({
  guardKey = 'screen',
  onScreenshot,
}: {
  guardKey?: string;
  onScreenshot?: () => void;
}) {
  useEffect(() => {
    if (!capture) {
      return;
    }
    void capture.preventScreenCaptureAsync(guardKey).catch(() => undefined);
    const subscription = capture.addScreenshotListener(() => {
      onScreenshot?.();
    });
    return () => {
      subscription.remove();
      void capture?.allowScreenCaptureAsync(guardKey).catch(() => undefined);
    };
  }, [guardKey, onScreenshot]);

  return null;
}
