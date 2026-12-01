import { env } from '@/config/env';
import { appError } from '@/services/errors';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

import type { LiveStreamAccess } from '../types';

type TokenResponse = Partial<LiveStreamAccess> & { error?: string };

const MESSAGES: Record<string, string> = {
  unauthorized: 'Oturum bulunamadı. Tekrar giriş yap.',
  invalid_body: 'Yayın bilgisi geçersiz.',
  invalid_stream_id: 'Yayın bilgisi geçersiz.',
  stream_not_found: 'Yayın bulunamadı veya sona erdi.',
  stream_not_active: 'Yayın artık yayında değil.',
  livekit_not_configured: 'Yayın sunucusu yapılandırılmamış.',
  stream_banned: 'Bu yayından engellendin.',
};

function statusOf(error: unknown): number {
  const context = (error as { context?: { status?: number } } | null)?.context;
  return typeof context?.status === 'number' ? context.status : 0;
}

/**
 * Canlı yayın odası için katılım anahtarı ister. Rol (host/viewer)
 * sunucuda `host_id` üzerinden belirlenir; istemci rol seçemez.
 */
export async function fetchLiveStreamAccessToken(
  streamId: string,
): Promise<Result<LiveStreamAccess>> {
  const fallbackUrl = env.livekitUrl;
  if (!fallbackUrl) {
    return fail(appError('unknown', 'Yayın sunucusu yapılandırılmamış.'));
  }

  let response: { data: TokenResponse | null; error: unknown };
  try {
    response = await supabase.functions.invoke<TokenResponse>('live-stream-token', {
      body: { stream_id: streamId },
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
      if (code === 'stream_banned') {
        return fail(appError('forbidden', MESSAGES.stream_banned));
      }
      return fail(
        appError(
          'not_found',
          MESSAGES[code as keyof typeof MESSAGES] ?? 'Yayına katılınamadı.',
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
    room: data.room ?? '',
    identity: data.identity ?? '',
    role: data.role === 'host' ? 'host' : data.role === 'guest' ? 'guest' : 'viewer',
    expiresIn: data.expiresIn ?? 0,
  });
}
