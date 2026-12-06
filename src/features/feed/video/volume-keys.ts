import { AppState, NativeModules, Platform } from 'react-native';

import {
  getFeedVideoMuted,
  getFeedVideoSuspended,
  setFeedVideoMuted,
} from './feed-video-store';

/**
 * Instagram davranışı: feed'de sessiz oynayan video varken donanım
 * ses tuşuna basılınca videonun sesi açılır.
 *
 * Donanım ses tuşları JS'e görünmez; `react-native-volume-manager`
 * native modülü medya sesi değişimini bildirir. Modül tembel yüklenir —
 * eski dev-client/Expo Go derlemesinde köprü kurulmaz, uygulama yine
 * çalışır (tek yeni native bağımlılık; rebuild gerekir).
 *
 * Sadece "kullanıcı sessizken ses açmak ister" hareketi yorumlanır:
 * - Aktif (görünür+odaklı) feed videosu yoksa hiçbir şey yapılmaz —
 *   başka ekranlardaki ses değişimleri akışı etkilemez.
 * - Android'de zil/bildirim akışı değişimi elenir (yalnızca 'music').
 * - Arama/yayın oturumu askıya almışken veya uygulama arka plandayken
 *   çalışmaz. Kullanıcı düğmeyle yeniden susturabilir; bir sonraki
 *   ses tuşu basışı yine açar (Instagram ile aynı).
 */

type VolumeManagerModule = typeof import('react-native-volume-manager');
type VolumeSubscription = { remove: () => void };

let moduleCache: VolumeManagerModule | null | undefined;
let subscription: VolumeSubscription | null = null;
/** Native yoksa (eski build) sürekli denemesin diye tek seferlik deneme. */
let attempted = false;

/** Şu an 'active' durumdaki canlı yüzey sayısı (alwaysActive dahil). */
let activeSurfaces = 0;

function loadModule(): VolumeManagerModule | null {
  if (moduleCache !== undefined) {
    return moduleCache;
  }
  // Paket JS'i bundle'da olsa bile native modül eski dev-client'ta yoktur;
  // require() modül başında NativeEventEmitter kurduğu için fırlatır.
  // Önce native köprüyü yokla — yoksa paketi hiç yükleme.
  if (!NativeModules.VolumeManager) {
    moduleCache = null;
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- native modul yoksa statik import bundle'i cokertebilir; tembel yukleme zorunlu
    moduleCache = require('react-native-volume-manager') as VolumeManagerModule;
  } catch {
    moduleCache = null;
  }
  return moduleCache;
}

/** FeedVideoSurface'in 'active' geçiş/bırakış bildirimi. */
export function feedVideoSurfaceActiveChanged(active: boolean): void {
  activeSurfaces = Math.max(0, activeSurfaces + (active ? 1 : -1));
}

/** Köprüyü kurar; tekrar çağrı no-op. Modül yoksa sessizce pasif kalır. */
export function ensureFeedVolumeKeyBridge(): void {
  if (subscription || attempted) {
    return;
  }
  attempted = true;
  const mod = loadModule();
  if (!mod) {
    return;
  }
  try {
    // JS paketi yüklense bile native modül eski dev-build'da yoktur;
    // ilk çağrıda düşer — köprü kalıcı pasif kalır.
    subscription = mod.VolumeManager.addVolumeListener((result) => {
      // Android'de yalnızca medya akışı: zil/bildirim sesi değişimi
      // videoyu istemeden açmasın.
      if (Platform.OS !== 'ios' && result.type !== undefined && result.type !== 'music') {
        return;
      }
      if (!getFeedVideoMuted() || getFeedVideoSuspended()) {
        return;
      }
      if (AppState.currentState !== 'active' || activeSurfaces === 0) {
        return;
      }
      setFeedVideoMuted(false);
    });
  } catch {
    subscription = null;
  }
}
