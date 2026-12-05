import { useEffect, useSyncExternalStore } from 'react';

/**
 * Sekme swipe'ını geçici olarak kapatan bayrak.
 *
 * `feed-video-store`'daki "dış ses oturumu" kalıbının aynısı: Buradayım
 * ekranındaki interaktif harita (MapCanvas) görünürken yatay kaydırmayla
 * sekme değiştirme kapanır — haritayı kaydıran kullanıcı yanlışlıkla
 * başka sekmeye gönderilmez. Harita kapanınca bayrak düşer.
 */
let blocked = false;
const listeners = new Set<() => void>();

export function setTabSwipeBlocked(value: boolean) {
  if (blocked === value) {
    return;
  }
  blocked = value;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTabSwipeBlocked() {
  return useSyncExternalStore(
    subscribe,
    () => blocked,
    () => blocked,
  );
}

/**
 * Ekran tarafı hook: `active` olduğu sürece sekme swipe'ı kapalı kalır;
 * ekran sökülünce veya koşul kalkınca otomatik temizlenir.
 */
export function useBlockTabSwipe(active: boolean) {
  useEffect(() => {
    if (!active) {
      return;
    }
    setTabSwipeBlocked(true);
    return () => setTabSwipeBlocked(false);
  }, [active]);
}

/** Bu mesafe altında bırakılan hareket mevcut sekmede kalır. */
export const TAB_SWIPE_DISTANCE = 56;
/** Kısa ama hızlı fiske hareketleri de sekme değiştirir. */
export const TAB_SWIPE_VELOCITY = 650;
/** Art arda swipe'larda navigasyonlar çakışmasın diye kısa bekleme. */
const TAB_SWIPE_COOLDOWN_MS = 350;

/**
 * Son sekme-swipe navigasyonunun zamanı. Ekran gövdesindeki jest ile
 * sekme çubuğundaki jest aynı dokunuşta ikisi birden tetiklenebilir;
 * paylaşılan sayaç sayesinde ilk talep kazanır, ikincisi bekleme
 * süresine takılır ve çift sekme atlaması olmaz.
 */
let lastNavAt = 0;

export function claimTabSwipeNav(minIntervalMs = TAB_SWIPE_COOLDOWN_MS) {
  const now = Date.now();
  if (now - lastNavAt < minIntervalMs) {
    return false;
  }
  lastNavAt = now;
  return true;
}
