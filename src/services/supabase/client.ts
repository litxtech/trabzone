import { createClient } from '@supabase/supabase-js';
import { AppState, Platform, type AppStateStatus } from 'react-native';

import { env } from '@/config/env';
import { secureStorage } from '@/services/storage/secure-storage';
import { installWebCryptoPolyfill } from '@/services/supabase/web-crypto';

// PKCE kod sorgusu (S256) ve CSPRNG doğrulayıcı için gerekli; istemci
// oluşturulmadan önce kurulmalı.
installWebCryptoPolyfill();

/**
 * Supabase HTTP çağrılarına üst sınır. Varsayılan fetch'te zaman aşımı yok;
 * tek bir takılan istek (kötü ağ, GoTrue/PostgREST soğuk başlangıcı) supabase-js
 * kilidini süresiz tutar ve auth kilidi üzerinden bekleyen TÜM sorgular
 * sonsuza dek askıda kalır — panel "yükleniyor"da donmuş görünür. Sınır
 * sayesinde takılan istek iptal olur, kilit salınır, sorgular hata alıp
 * yeniden dener.
 */
const SUPABASE_FETCH_TIMEOUT_MS = 30_000;
/** Edge function'lar (DeepSeek editörü, haber üretimi) uzun sürebilir. */
const SUPABASE_FUNCTIONS_TIMEOUT_MS = 120_000;

function supabaseFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url =
    typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  // Depolama uçları büyük dosya yükleme/indirme taşır; onlara sınır konmaz.
  if (url.includes('/storage/v1/')) {
    return fetch(input, init);
  }
  if (typeof AbortController === 'undefined') {
    return fetch(input, init);
  }
  const timeoutMs = url.includes('/functions/v1/')
    ? SUPABASE_FUNCTIONS_TIMEOUT_MS
    : SUPABASE_FETCH_TIMEOUT_MS;

  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error('Supabase isteği zaman aşımına uğradı'));
  }, timeoutMs);

  const callerSignal =
    init?.signal ??
    (typeof Request !== 'undefined' && input instanceof Request ? input.signal : null);
  const forwardAbort = () => controller.abort(callerSignal?.reason);
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else if (typeof callerSignal.addEventListener === 'function') {
      callerSignal.addEventListener('abort', forwardAbort, { once: true });
    }
  }

  return fetch(input, { ...init, signal: controller.signal }).finally(() => {
    clearTimeout(timer);
    if (callerSignal && typeof callerSignal.removeEventListener === 'function') {
      callerSignal.removeEventListener('abort', forwardAbort);
    }
  });
}

export const supabase = createClient(env.supabaseUrl, env.supabasePublishableKey, {
  auth: {
    storage: secureStorage,
    storageKey: 'trabzone.auth.session',
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
    flowType: 'pkce',
  },
  global: {
    fetch: supabaseFetch as typeof fetch,
    headers: {
      'x-application-name': 'trabzone-mobile',
    },
  },
});

let appStateSubscription: { remove: () => void } | null = null;

/**
 * Oturum koruma: sekme tekrar görünür olduğunda yenileme zamanlayıcısını
 * yeniden başlatır. Tarayıcılar arka plandaki sekmelerin zamanlayıcılarını
 * kıstığı için bu olmadan jeton süresi dolabiliyor ve kullanıcı durup
 * dururken giriş ekranına düşüyordu.
 */
function startWebVisibilityRefresh(): () => void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') {
    return () => undefined;
  }
  const handleVisibility = () => {
    if (document.visibilityState === 'visible') {
      supabase.auth.startAutoRefresh();
    } else {
      supabase.auth.stopAutoRefresh();
    }
  };
  document.addEventListener('visibilitychange', handleVisibility);
  return () => document.removeEventListener('visibilitychange', handleVisibility);
}

/**
 * Supabase refresh timers must pause while the app is backgrounded, otherwise
 * iOS throttles them and the session silently expires.
 */
export function startAutoRefresh(): () => void {
  const handleAppState = (state: AppStateStatus) => {
    if (state === 'active') {
      supabase.auth.startAutoRefresh();
    } else {
      supabase.auth.stopAutoRefresh();
    }
  };

  if (AppState.currentState === 'active') {
    supabase.auth.startAutoRefresh();
  } else {
    supabase.auth.stopAutoRefresh();
  }
  appStateSubscription = AppState.addEventListener('change', handleAppState);
  const stopWebVisibility = startWebVisibilityRefresh();

  return () => {
    appStateSubscription?.remove();
    appStateSubscription = null;
    stopWebVisibility();
  };
}
