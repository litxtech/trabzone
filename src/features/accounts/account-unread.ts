import type { Session } from '@supabase/supabase-js';

import { env } from '@/config/env';
import {
  dropAccountSession,
  loadAccountSession,
  saveAccountSession,
  useAccountStore,
} from './account-sessions';

/**
 * Hesap seçicideki "okunmamış bildirim" rozetleri.
 *
 * Supabase Auth tek aktif oturum kullandığı için diğer hesapların sayısı
 * ancak kendi saklı oturumlarıyla sorgulanabilir. Burada her bağlı hesabın
 * SecureStore'daki oturumu kullanılır: access token süresi dolduysa refresh
 * token ile yenilenir ve yeni jetonlar aynı anahtara geri yazılır (rotasyon
 * güvenli). Sayaç `notifications_unread_count` RPC'sinden gelir; aktif hesap
 * bu fonksiyona dahil edilmez — onun sayacı zaten canlı sorgudan beslenir.
 */

const THROTTLE_MS = 90_000;
let lastRunAt = 0;

function isExpired(session: Session): boolean {
  const expiresAt = session.expires_at ?? 0;
  return expiresAt - 60 <= Math.floor(Date.now() / 1000);
}

/** Refresh token grant — supabase-js depolamasına dokunmadan hesap başına çalışır. */
async function refreshSession(
  refreshToken: string,
): Promise<{ session: Session | null; invalidGrant: boolean }> {
  try {
    const response = await fetch(
      `${env.supabaseUrl}/auth/v1/token?grant_type=refresh_token`,
      {
        method: 'POST',
        headers: {
          apikey: env.supabasePublishableKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ refresh_token: refreshToken }),
      },
    );
    if (!response.ok) {
      return { session: null, invalidGrant: response.status === 400 || response.status === 401 };
    }
    const data = (await response.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      token_type?: string;
      user?: Session['user'];
    };
    if (!data.access_token || !data.refresh_token || !data.user) {
      return { session: null, invalidGrant: false };
    }
    const session: Session = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_in: data.expires_in ?? 3600,
      expires_at:
        typeof data.expires_in === 'number'
          ? Math.floor(Date.now() / 1000) + data.expires_in
          : Math.floor(Date.now() / 1000) + 3600,
      token_type: 'bearer',
      user: data.user,
    };
    return { session, invalidGrant: false };
  } catch {
    return { session: null, invalidGrant: false };
  }
}

async function fetchUnreadCount(accessToken: string): Promise<number | null> {
  try {
    const response = await fetch(
      `${env.supabaseUrl}/rest/v1/rpc/notifications_unread_count`,
      {
        method: 'POST',
        headers: {
          apikey: env.supabasePublishableKey,
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
      },
    );
    if (!response.ok) {
      return null;
    }
    const data: unknown = await response.json();
    return typeof data === 'number' ? data : null;
  } catch {
    return null;
  }
}

/**
 * Bağlı hesapların okunmamış bildirim sayılarını tazeler.
 * `activeUserId` atlanır; çağrılar 90 sn içinde tekrar throttle edilir.
 */
export async function refreshLinkedUnreadCounts(activeUserId: string | null): Promise<void> {
  if (Date.now() - lastRunAt < THROTTLE_MS) {
    return;
  }
  lastRunAt = Date.now();

  const accounts = useAccountStore
    .getState()
    .accounts.filter((account) => account.hasSession && account.userId !== activeUserId);
  if (accounts.length === 0) {
    return;
  }

  await Promise.all(
    accounts.map(async (account) => {
      try {
        let session = await loadAccountSession(account.userId);
        if (!session) {
          return;
        }
        if (isExpired(session)) {
          const refreshed = await refreshSession(session.refresh_token);
          if (!refreshed.session) {
            if (refreshed.invalidGrant) {
              // Yenileme jetonu kalıcı olarak öldüyse hesap oturumsuz sayılır.
              await dropAccountSession(account.userId);
            }
            return;
          }
          // Rotasyon: yeni refresh token'ı aynı SecureStore anahtarına yaz.
          await saveAccountSession(refreshed.session);
          session = refreshed.session;
        }
        const count = await fetchUnreadCount(session.access_token);
        if (count !== null) {
          useAccountStore.getState().setUnreadCount(account.userId, count);
        }
      } catch {
        // Tek hesap hatası diğerlerini durdurmaz.
      }
    }),
  );
}
