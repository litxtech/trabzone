import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

/**
 * Ana akıştaki video gönderilerinin oynatıcı durum kaydı.
 *
 * `feed.tsx` görünürlük değişimlerinde `setFeedVideoStates` ile hangi video
 * gönderisinin `active` (sesli oynayan tek video), `warm` (sıradaki/önceki,
 * önbelleğe alınan) veya `hidden` olduğunu bildirir. `FeedVideoSurface`
 * bu duruma göre oynatıcıyı kurar, oynatır veya duraklatır.
 */
export type FeedVideoState = 'hidden' | 'warm' | 'active';

const states = new Map<string, FeedVideoState>();
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

export function setFeedVideoStates(entries: { id: string; state: FeedVideoState }[]) {
  let changed = entries.length !== states.size;
  if (!changed) {
    for (const entry of entries) {
      if (states.get(entry.id) !== entry.state) {
        changed = true;
        break;
      }
    }
  }
  if (!changed) {
    return;
  }
  states.clear();
  for (const entry of entries) {
    states.set(entry.id, entry.state);
  }
  emit();
}

export function clearFeedVideoStates() {
  if (states.size === 0) {
    return;
  }
  states.clear();
  emit();
}

/* ------------------------------------------------------------------ */
/* Dış ses oturumu: arama/canlı yayın gibi LiveKit oturumu aktifken    */
/* feed videoları arka planda çalmaya devam etmesin diye oynatma        */
/* askıya alınır. `shouldPlay` bu bayrağı da kontrol eder; elle         */
/* başlatılmış (nativeControls) oynatıcılar da etkiyle duraklatılır.    */
/* ------------------------------------------------------------------ */

let suspended = false;

export function setFeedVideoSuspended(next: boolean) {
  if (suspended === next) {
    return;
  }
  suspended = next;
  emit();
}

export function getFeedVideoSuspended(): boolean {
  return suspended;
}

export function useFeedVideoSuspended(): boolean {
  return useSyncExternalStore(subscribe, () => suspended, () => false);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getState(id: string): FeedVideoState {
  return states.get(id) ?? 'hidden';
}

export function useFeedVideoState(id: string): FeedVideoState {
  return useSyncExternalStore(subscribe, () => getState(id), () => 'hidden' as const);
}

/* ------------------------------------------------------------------ */
/* Ses tercihi: varsayılan kapalı (otomatik oynatma sessiz başlar).    */
/* Kullanıcı hoparlör düğmesiyle değiştirir; seçim kalıcıdır.          */
/* ------------------------------------------------------------------ */

const MUTED_KEY = 'trabzone.feedVideoMuted';
let muted = true;
let mutedLoaded = false;
const mutedListeners = new Set<() => void>();

function emitMuted() {
  mutedListeners.forEach((listener) => listener());
}

export function getFeedVideoMuted(): boolean {
  return muted;
}

export function setFeedVideoMuted(next: boolean) {
  if (muted === next) {
    return;
  }
  muted = next;
  emitMuted();
  void AsyncStorage.setItem(MUTED_KEY, next ? '1' : '0').catch(() => {});
}

export function useFeedVideoMuted(): boolean {
  return useSyncExternalStore(
    (listener) => {
      mutedListeners.add(listener);
      return () => {
        mutedListeners.delete(listener);
      };
    },
    () => muted,
    () => true,
  );
}

export async function loadFeedVideoMuted(): Promise<void> {
  if (mutedLoaded) {
    return;
  }
  mutedLoaded = true;
  try {
    const stored = await AsyncStorage.getItem(MUTED_KEY);
    if (stored !== null) {
      muted = stored === '1';
      emitMuted();
    }
  } catch {
    // Depolama okunamazsa varsayılan (sessiz) kullanılır.
  }
}
