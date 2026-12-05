import { registerGlobals, setLogLevel } from '@livekit/react-native';

import { installLiveKitLogFilter } from '@/utils/livekit-log-filter';

type WebRTCLoggerStatic = { ROOT_PREFIX: string; enable(namespaces: string): void };

let registered = false;

/**
 * WebRTC köprüsünü bir kez kurar ve LiveKit/WebRTC loglarını uyarı seviyesine indirir.
 * Varsayılan DEBUG/INFO çıktısı (SDP dökümleri dahil) Metro terminalini boğuyor.
 */
export function setupLiveKitGlobals() {
  if (registered) return;
  registered = true;
  registerGlobals();
  installLiveKitLogFilter();
  setLogLevel('warn');
  // Paket Logger'ı dışa aktarmıyor ve tipleri `debug` bildirimi istiyor; bu yüzden require.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const WebRTCLogger: WebRTCLoggerStatic = require('@livekit/react-native-webrtc/src/Logger').default;
  WebRTCLogger.enable(`${WebRTCLogger.ROOT_PREFIX}:*:WARN,${WebRTCLogger.ROOT_PREFIX}:*:ERROR`);
}
