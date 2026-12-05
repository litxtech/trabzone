import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import { supabase } from '@/services/supabase/client';
import { useSession } from '@/stores/auth-store';

/**
 * Uygulama kullanım süresi takibi — cihazdan bağımsız, kümülatif.
 *
 * - Süre yalnızca uygulama ÖNDEYKEN ve kullanıcı aktifken sayılır:
 *   son etkileşimden (dokunma/giriş) 3 dk geçmişse sayaç durur, ilk
 *   etkileşimde devam eder.
 * - Biriken saniyeler `usage_ping` RPC'siyle sunucudaki günlük satıra
 *   eklenir → toplam kullanıcıya aittir; cihaz değişince SIFIRLANMAZ
 *   (admin oturum takibi `user_sessions`'tan bağımsız ayrı sayaçtır).
 * - Etkileşim sinyali: kök View'ın onTouchStart'ı (native) veya window
 *   pointer/key/scroll olayları (web) `recordUsageInteraction`'ı çağırır.
 * - Hatalar yutulur; izleme asla uygulama akışını etkilemez.
 */

const TICK_MS = 5_000;
const FLUSH_EVERY_S = 60;
const IDLE_LIMIT_MS = 3 * 60_000;

let lastInteractionAt = Date.now();
let pendingSeconds = 0;
let lastFlushAt = Date.now();
let hiddenAt: number | null = null;

/** Son kullanıcı etkileşimini işaretler (dokunma, tuş, scroll). */
export function recordUsageInteraction(): void {
  lastInteractionAt = Date.now();
}

function isForegrounded(): boolean {
  if (Platform.OS === 'web') {
    return typeof document === 'undefined' || !document.hidden;
  }
  return AppState.currentState === 'active';
}

function isIdle(): boolean {
  return Date.now() - lastInteractionAt > IDLE_LIMIT_MS;
}

function flush() {
  const seconds = pendingSeconds;
  if (seconds <= 0) {
    return;
  }
  pendingSeconds = 0;
  void supabase
    .rpc('usage_ping', { p_seconds: seconds })
    .then(({ error }) => {
      // Ağ hatasında birikim kaybolmasın: geri ekle (tek seferlik, taşmaz).
      if (error) {
        pendingSeconds = Math.min(pendingSeconds + seconds, 3600);
      }
    });
}

/** AuthGate içinde, yalnızca oturum açıkken mount edilir. */
export function UsageTracker() {
  const session = useSession();
  const userId = session?.user?.id ?? null;

  useEffect(() => {
    if (!userId) {
      return;
    }
    pendingSeconds = 0;
    lastInteractionAt = Date.now();
    lastFlushAt = Date.now();

    const tick = setInterval(() => {
      if (!isForegrounded() || isIdle()) {
        return;
      }
      pendingSeconds += TICK_MS / 1000;
      if ((Date.now() - lastFlushAt) / 1000 >= FLUSH_EVERY_S) {
        lastFlushAt = Date.now();
        flush();
      }
    }, TICK_MS);

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        // Öne dönüş bir etkileşimdir; arka planda geçen süre sayılmaz.
        lastInteractionAt = Date.now();
        lastFlushAt = Date.now();
      } else if (hiddenAt === null) {
        hiddenAt = Date.now();
        lastFlushAt = Date.now();
        flush();
      }
    });

    let listeners: [string, () => void][] = [];
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const bump = () => recordUsageInteraction();
      const onVisibility = () => {
        if (document.hidden) {
          lastFlushAt = Date.now();
          flush();
        } else {
          lastInteractionAt = Date.now();
          lastFlushAt = Date.now();
        }
      };
      const onHide = () => flush();
      listeners = [
        ['pointerdown', bump],
        ['keydown', bump],
        ['wheel', bump],
        ['touchstart', bump],
        ['visibilitychange', onVisibility],
        ['pagehide', onHide],
      ];
      for (const [event, handler] of listeners) {
        window.addEventListener(event, handler, { passive: true });
      }
    }

    return () => {
      clearInterval(tick);
      sub.remove();
      for (const [event, handler] of listeners) {
        window.removeEventListener(event, handler);
      }
      flush();
    };
  }, [userId]);

  return null;
}
