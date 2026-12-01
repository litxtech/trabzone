import { env } from '@/config/env';
import { appError } from '@/services/errors';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

import type { AudioRoomAccess } from '../types';

type TokenResponse = Partial<AudioRoomAccess> & { error?: string };

const MESSAGES: Record<string, string> = {
  unauthorized: 'Oturum bulunamadı. Tekrar giriş yap.',
  invalid_body: 'Oda bilgisi geçersiz.',
  invalid_room_id: 'Oda bilgisi geçersiz.',
  room_not_found: 'Oda bulunamadı.',
  room_not_active: 'Oda artık aktif değil.',
  not_in_room: 'Bu odanın üyesi değilsin.',
  room_banned: 'Bu odadan engellendin.',
  livekit_not_configured: 'Ses sunucusu yapılandırılmamış.',
};

function statusOf(error: unknown): number {
  const context = (error as { context?: { status?: number } } | null)?.context;
  return typeof context?.status === 'number' ? context.status : 0;
}

/**
 * Ses odası için LiveKit katılım anahtarı ister. Rol (owner/cohost/
 * speaker/listener) sunucuda `audio_room_members` üzerinden belirlenir;
 * istemci rol seçemez. Yeni konuşmacılar `micMuted=true` döner.
 */
export async function fetchAudioRoomAccessToken(roomId: string): Promise<Result<AudioRoomAccess>> {
  const fallbackUrl = env.livekitUrl;
  if (!fallbackUrl) {
    return fail(appError('unknown', 'Ses sunucusu yapılandırılmamış.'));
  }

  let response: { data: TokenResponse | null; error: unknown };
  try {
    response = await supabase.functions.invoke<TokenResponse>('audio-room-token', {
      body: { room_id: roomId },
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
          'forbidden',
          MESSAGES[code as keyof typeof MESSAGES] ?? 'Odaya katılınamadı.',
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
    seat: (data.seat as AudioRoomAccess['seat']) ?? 'listener',
    canPublish: Boolean(data.canPublish),
    micMuted: Boolean(data.micMuted),
    expiresIn: data.expiresIn ?? 0,
  });
}
