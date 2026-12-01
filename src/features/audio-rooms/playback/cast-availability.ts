import { NativeModules, Platform, TurboModuleRegistry } from 'react-native';

let cached: boolean | null = null;

/**
 * "Oda yansıt" oynatıcısı react-native-webview (RNCWebViewModule) native
 * modülüne bağlı. Eski dev build'lerde modül yoksa bileşen hiç monte
 * edilmemeli — webview paketi modül yüklenirken getEnforcing ile patlar.
 * Yeni build alınınca bu kontrol kendiliğinden true döner; bayrak gerekmez.
 */
export function isRoomCastAvailable(): boolean {
  if (cached !== null) {
    return cached;
  }
  if (Platform.OS === 'web') {
    cached = false;
    return false;
  }
  const turbo = TurboModuleRegistry.get('RNCWebViewModule');
  const legacy =
    NativeModules.RNCWebViewModule ?? NativeModules.RNCWebView ?? null;
  cached = Boolean(turbo ?? legacy);
  return cached;
}
