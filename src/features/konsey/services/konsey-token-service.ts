import { env } from '@/config/env';
import { appError } from '@/services/errors';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

import type { KonseyAccess } from '../types';

type TokenResponse = Partial<KonseyAccess> & { error?: string };

const MESSAGES: Record<string, string> = {
  unauthorized: 'Oturum bulunamadı. Tekrar giriş yap.',
  konsey_banned: 'Konseye katılman engellendi.',
  not_a_member: 'Önce Konseye katılmalısın.',
  livekit_not_configured: 'Ses sunucusu yapılandırılmamış.',
};

function statusOf(error: unknown): number {
  const context = (error as { context?: { status?: number } } | null)?.context;
  return typeof context?.status === 'number' ? context.status : 0;
}

/**
 * KONSEY odası için LiveKit katılım anahtarı ister. 'join' banı ve üyelik
 * sunucuda doğrulanır; 'speak' banlı üyeye canPublish=false döner.
 */
export async function fetchKonseyAccessToken(): Promise<Result<KonseyAccess>> {
  const fallbackUrl = env.livekitUrl;
  if (!fallbackUrl) {
    return fail(appError('unknown', 'Ses sunucusu yapılandırılmamış.'));
  }

  let response: { data: TokenResponse | null; error: unknown };
  try {
    response = await supabase.functions.invoke<TokenResponse>('konsey-token', {
      body: {},
    });
  } catch {
    return fail(appError('network'));
  }

  const { data, error } = response;
  if (error || !data?.token) {
    const status = statusOf(error);
    if (status === 401) {
      return fail(appError('session_missing'));
    }
    if (status === 403 || status === 404 || status === 409) {
      const code = data?.error ?? '';
      return fail(
        appError(
          code === 'konsey_banned' ? 'forbidden' : 'not_found',
          MESSAGES[code] ?? 'Konseye katılınamadı.',
        ),
      );
    }
    if (status === 0) {
      return fail(appError('network'));
    }
    return fail(appError('unknown'));
  }

  return ok({
    token: data.token,
    url: data.url || fallbackUrl,
    room: data.room ?? 'konsey-main',
    identity: data.identity ?? '',
    canPublish: data.canPublish !== false,
    expiresIn: data.expiresIn ?? 0,
  });
}
