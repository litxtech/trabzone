import { appError } from '@/services/errors';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

export type AudioRoomModAction = 'mute_mic' | 'unmute_mic' | 'kick' | 'ban';

const MOD_MESSAGES: Record<string, string> = {
  unauthorized: 'Oturum bulunamadı. Tekrar giriş yap.',
  invalid_body: 'İşlem bilgisi geçersiz.',
  invalid_action: 'Geçersiz moderasyon işlemi.',
  cannot_target_self: 'Kendini bu işlemle hedefleyemezsin.',
  cannot_target_owner: 'Oda sahibini bu işlemle hedefleyemezsin.',
  room_not_found: 'Oda bulunamadı veya sona erdi.',
  not_allowed: 'Bu oda üzerinde işlem yetkin yok.',
  target_not_found: 'Kullanıcı odada bulunamadı.',
  not_on_stage: 'Kullanıcı sahnede değil.',
  remove_failed: 'Kullanıcı odadan ayrılamadı. Tekrar dene.',
  no_track: 'Kullanıcının aktif mikrofon izi bulunamadı.',
  media_failed: 'Mikrofon durumu değiştirilemedi. Tekrar dene.',
};

/**
 * Canlı medya gerektiren moderasyon: uzak mikrofon susturma, odadan
 * atma (kick) ve odaya giriş engelleme (ban). Yetki `audio-room-mod`
 * edge function'ında sunucuda doğrulanır; LiveKit RoomService ile
 * uygulanır. DB tarafındaki işlemler (koltuk, chat, anket) RPC'lidir.
 */
export async function moderateAudioRoom(input: {
  roomId: string;
  targetId: string;
  action: AudioRoomModAction;
  reason?: string;
}): Promise<Result<{ action: AudioRoomModAction }>> {
  let response: {
    data: { ok?: boolean; action?: string; error?: string } | null;
    error: unknown;
  };
  try {
    response = await supabase.functions.invoke('audio-room-mod', {
      body: {
        room_id: input.roomId,
        target_id: input.targetId,
        action: input.action,
        reason: input.reason ?? null,
      },
    });
  } catch {
    return fail(appError('network'));
  }

  const { data, error } = response;
  if (error || !data?.ok) {
    const status = (error as { context?: { status?: number } } | null)?.context?.status ?? 0;
    const code = data?.error ?? '';
    if (status === 401) {
      return fail(appError('session_missing'));
    }
    return fail(
      appError(
        status === 403 ? 'forbidden' : 'unknown',
        MOD_MESSAGES[code] ?? 'İşlem yapılamadı.',
      ),
    );
  }

  return ok({ action: (data.action as AudioRoomModAction) ?? input.action });
}
