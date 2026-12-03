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
