import { useEffect } from 'react';
import { useSyncExternalStore } from 'react';

import { useScreenActive } from '@/hooks/use-screen-active';

/**
 * Akış kartlarında "Tümünü göster" gövde genişletme durumunun kart bazlı
 * dış depoya taşınmış hali.
 *
 * Eskiden `PostCard` `useIsFocused()` abonesiydi: sekme/ekran odağı her
 * değiştiğinde `IsFocusedContext` `memo`'yu delip mount'taki TÜM kartları
 * aynı commit'te yeniden render ediyordu — üstelik tek amaç "genişletilmiş
 * metni blur'da kapatmak"tı. Bu store ile PostCard'ın context aboneliği
 * yoktur; blur'da `clearPostBodyExpansions()` yalnızca genişletilmiş
 * kartların snapshot'ını değiştirir ve `useSyncExternalStore` yalnızca
 * gerçekten değişen kartları render eder.
 *
 * Abonelik kart kimliği (`post.id`) bazlıdır: A kartının açılması B
 * kartını etkilemez — Set değişse bile snapshot'ı sabit kalan kartlar
 * `Object.is` karşılaştırmasıyla render dışı kalır.
 */

const expanded = new Set<string>();
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

export function setPostBodyExpanded(postId: string, next: boolean): void {
  if (expanded.has(postId) === next) {
    return;
  }
  if (next) {
    expanded.add(postId);
  } else {
    expanded.delete(postId);
  }
  emit();
}

export function togglePostBodyExpanded(postId: string): void {
  setPostBodyExpanded(postId, !expanded.has(postId));
}

/**
 * Ekran odağı kaybedince çağrılır (eskiden kart başına `useIsFocused`
 * effect'inin yaptığı iş). Yalnızca açık kartlar daralır; kapalı kartlar
 * snapshot'ı değişmediği için hiç render olmaz.
 */
export function clearPostBodyExpansions(): void {
  if (expanded.size === 0) {
    return;
  }
  expanded.clear();
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Kartın gövdesinin genişletilmiş olup olmadığı (render'a bağlı). */
export function usePostBodyExpanded(postId: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => expanded.has(postId),
    () => false,
  );
}

/**
 * PostCard kullanan ekranlar için tek satırlık blur temizliği. Eskiden
 * her kart kendi `useIsFocused` effect'iyle sıfırlıyordu; artık ekran
 * başına bir abone yeterli. Odak false'a düştüğünde store temizlenir —
 * aynı anda yalnızca bir route odakta olabildiği için global temizlik
 * eski davranışla eşdeğerdir.
 */
export function useClearPostBodyExpansionsOnBlur(): void {
  const active = useScreenActive();
  useEffect(() => {
    if (!active) {
      clearPostBodyExpansions();
    }
  }, [active]);
}
