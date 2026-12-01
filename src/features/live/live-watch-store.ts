import { useSyncExternalStore } from 'react';

/**
 * Tam ekran izlenen canlı yayınların küçük bir oturum-içi kaydı.
 *
 * Feed'deki ve `/live` listesindeki önizleme kartları her biri izleyici
 * rolüyle LiveKit odasına bağlanır; aynı kimlikle tam ekran yayın açıkken
 * iki bağlantı çakışır (sunucu "duplicate identity" ile birini düşürür) ve
 * kartın önizlemesi geri dönüldüğünde ölü kalır. İzlenen yayın işaretlenir,
 * önizleme kartları bu süre boyunca sökülür; ekran kapanınca yayın tekrar
 * listelenir ve önizleme temiz bağlanır.
 */
const watching = new Set<string>();
let snapshot = new Set<string>();
const listeners = new Set<() => void>();

function emit() {
  snapshot = new Set(watching);
  for (const listener of listeners) {
    listener();
  }
}

export function markLiveWatching(streamId: string) {
  if (watching.has(streamId)) {
    return;
  }
  watching.add(streamId);
  emit();
}

export function unmarkLiveWatching(streamId: string) {
  if (!watching.delete(streamId)) {
    return;
  }
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** İzlenen yayın id'lerinin değişmez anlık görüntüsü. */
export function useWatchedLiveIds(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => snapshot);
}
