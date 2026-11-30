import Constants from 'expo-constants';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import { supabase } from '@/services/supabase/client';
import { useSession } from '@/stores/auth-store';

/**
 * Kullanıcı oturum takibi (admin paneli "son giriş / kalış süresi" için).
 *
 * - Uygulama açılışında ve uygulama öndeyken 60 sn'de bir `session_ping` atar.
 * - Her soğuk açılışta yeni session_key üretilir; uygulama 30 dk'dan uzun
 *   arka plana atılıp dönerse de yeni oturum sayılır → "kaç kez girdi,
 *   her seferinde ne kadar kaldı" admin panelinde görünür.
 * - Hatalar yutulur; izleme asla uygulama akışını etkilemez.
 */

const PING_INTERVAL_MS = 60_000;
const SESSION_GAP_MS = 30 * 60_000;

let sessionKey: string | null = null;
let hiddenAt: number | null = null;

function newSessionKey(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function isHidden(): boolean {
  if (Platform.OS === 'web') {
    return typeof document !== 'undefined' && document.hidden;
  }
  return AppState.currentState !== 'active';
}

function ping() {
  if (!sessionKey) {
    sessionKey = newSessionKey();
  }
  void (async () => {
    try {
      await supabase.rpc('session_ping', {
        p_session_key: sessionKey,
        p_platform: Platform.OS,
        p_app_version: Constants.expoConfig?.version ?? null,
        p_user_agent:
          Platform.OS === 'web' && typeof navigator !== 'undefined'
            ? navigator.userAgent
            : null,
      });
    } catch {
      // İzleme hatası asla uygulama akışını etkilemez.
    }
  })();
}

/** AuthGate içinde, yalnızca oturum açıkken mount edilir. */
export function SessionTracker() {
  const session = useSession();
  const userId = session?.user?.id ?? null;

  useEffect(() => {
    if (!userId) {
      return;
    }
    // Hesap değişiminde önceki anahtar taşınmasın.
    sessionKey = null;
    hiddenAt = null;
    ping();

    const interval = setInterval(() => {
      if (!isHidden()) {
        ping();
      }
    }, PING_INTERVAL_MS);

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        if (hiddenAt !== null && Date.now() - hiddenAt > SESSION_GAP_MS) {
          sessionKey = null;
        }
        hiddenAt = null;
        ping();
      } else if (state === 'background' || state === 'inactive') {
        hiddenAt = Date.now();
      }
    });

    let onVisibility: (() => void) | null = null;
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      onVisibility = () => {
        if (document.hidden) {
          hiddenAt = Date.now();
        } else {
          if (hiddenAt !== null && Date.now() - hiddenAt > SESSION_GAP_MS) {
            sessionKey = null;
          }
          hiddenAt = null;
          ping();
        }
      };
      document.addEventListener('visibilitychange', onVisibility);
    }

    return () => {
      clearInterval(interval);
      sub.remove();
      if (onVisibility) {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [userId]);

  return null;
}
