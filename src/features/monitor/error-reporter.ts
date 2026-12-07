import Constants from 'expo-constants';
import { ErrorUtils, Platform } from 'react-native';

import { env } from '@/config/env';

/**
 * İstemci hata raporlama → POST /api/error → client_errors + Telegram.
 *
 * - Web: window 'error' ve 'unhandledrejection' dinleyicileri.
 * - Native: ErrorUtils global handler zincirlenir (önceki handler korunur).
 * - Oturum başına en fazla 20 rapor; aynı imza ikinci kez gönderilmez.
 * - Hatalar yutulur — izleme asla uygulamayı etkilemez.
 *
 * KVKK: parola/token/kişisel veri summary'ye yazılmamalı.
 */

const MAX_REPORTS_PER_SESSION = 20;
const sentSignatures = new Set<string>();
let installed = false;

// İmza izinli karakterler: ^[a-zA-Z0-9_:./ -]{4,190}$ (api/error.js + RPC).
function sanitizeSignature(value: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9_:.\-/ ]+/g, '-').trim();
  return cleaned.length >= 4 ? cleaned.slice(0, 190) : '';
}

function endpoint(): string {
  if (Platform.OS === 'web') {
    return '/api/error';
  }
  return `${env.appUrl.replace(/\/+$/, '')}/api/error`;
}

function currentPath(): string | null {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    return window.location.pathname.slice(0, 200);
  }
  return null;
}

export function reportClientError(
  service: string,
  summary: string,
  options?: { signature?: string; http_code?: number },
) {
  try {
    if (sentSignatures.size >= MAX_REPORTS_PER_SESSION) {
      return;
    }
    const signature =
      sanitizeSignature(options?.signature ?? '') ||
      sanitizeSignature(`cli:${Platform.OS}:${service}:${summary.slice(0, 80)}`) ||
      `cli:${Platform.OS}:${Date.now().toString(36)}`;
    if (sentSignatures.has(signature)) {
      return;
    }
    sentSignatures.add(signature);

    const payload = JSON.stringify({
      service: service.slice(0, 60),
      summary: summary.slice(0, 400),
      signature,
      path: currentPath(),
      platform: Platform.OS,
      app_version: Constants.expoConfig?.version ?? null,
      http_code: options?.http_code ?? null,
    });

    void fetch(endpoint(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: payload,
    }).catch(() => {});
  } catch {
    /* raporlama hatası asla uygulamayı bozmaz */
  }
}

/** Uygulama açılışında bir kez çağrılır; tekrar çağrılar no-op. */
export function installErrorReporter() {
  if (installed) {
    return;
  }
  installed = true;

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.addEventListener('error', (event) => {
      const err = event.error as { name?: string; message?: string } | undefined;
      const name = err?.name || 'Error';
      const message = err?.message || event.message || 'window.error';
      reportClientError(
        'web-window',
        `${name}: ${message}`.slice(0, 400),
        { signature: `cli:web:${name}:${message.slice(0, 80)}` },
      );
    });
    window.addEventListener('unhandledrejection', (event) => {
      const reason = event.reason as { name?: string; message?: string } | undefined;
      const message = reason?.message || String(reason ?? 'unhandledrejection');
      reportClientError(
        'web-promise',
        `${reason?.name || 'UnhandledRejection'}: ${message}`.slice(0, 400),
        { signature: `cli:web:promise:${message.slice(0, 80)}` },
      );
    });
    return;
  }

  // Native: mevcut global handler'ı zincirle — crash davranışı değişmez.
  const previous = ErrorUtils?.getGlobalHandler?.();
  ErrorUtils?.setGlobalHandler?.((error: unknown, isFatal?: boolean) => {
    try {
      const err = error as { name?: string; message?: string } | undefined;
      const name = err?.name || 'Error';
      const message = err?.message || String(error ?? 'unknown');
      reportClientError(
        isFatal ? 'native-fatal' : 'native',
        `${name}: ${message}`.slice(0, 400),
        { signature: `cli:${Platform.OS}:${name}:${message.slice(0, 80)}` },
      );
    } catch {
      /* yoksay */
    }
    previous?.(error, isFatal);
  });
}
