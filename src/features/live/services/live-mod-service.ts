import { appError } from '@/services/errors';
import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

export type LiveModAction =
  | 'kick'
  | 'ban_stream'
  | 'ban_comment'
  | 'remove_guest'
  | 'mute_mic'
  | 'unmute_mic'
  | 'mute_cam'
  | 'unmute_cam';

export type LiveReportCategory =
  | 'inappropriate'
  | 'harassment'
  | 'hate'
  | 'violence'
  | 'sexual'
  | 'spam'
  | 'copyright'
  | 'other';

const MOD_MESSAGES: Record<string, string> = {
  unauthorized: 'Oturum bulunamadı. Tekrar giriş yap.',
  invalid_body: 'İşlem bilgisi geçersiz.',
  invalid_action: 'Geçersiz moderasyon işlemi.',
  cannot_target_self: 'Kendini bu işlemle hedefleyemezsin.',
  cannot_target_host: 'Yayıncıyı bu işlemle hedefleyemezsin.',
  stream_not_found: 'Yayın bulunamadı veya sona erdi.',
  not_allowed: 'Bu yayın üzerinde işlem yetkin yok.',
  ban_failed: 'Yasak kaydedilemedi. Tekrar dene.',
  remove_failed: 'Kullanıcı odadan ayrılamadı. Tekrar dene.',
  no_track: 'Kullanıcının aktif ses/görüntü izi bulunamadı.',
  media_failed: 'İz durumu değiştirilemedi. Tekrar dene.',
};

/**
 * İzleyici moderasyonu: kick / yayında engelle / yorum engelle.
 * Yetki ve ban kaydı `live-stream-mod` edge function'ında sunucuda
 * doğrulanır; odadan atma LiveKit RoomService üzerinden yapılır.
 */
export async function moderateLiveStream(input: {
  streamId: string;
  targetId: string;
  action: LiveModAction;
  reason?: string;
}): Promise<Result<{ action: LiveModAction; kind: string }>> {
  let response: { data: { ok?: boolean; action?: string; kind?: string; error?: string } | null; error: unknown };
  try {
    response = await supabase.functions.invoke('live-stream-mod', {
      body: {
        stream_id: input.streamId,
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
    if (status === 403 || status === 404 || status === 400 || status === 502) {
      return fail(appError(status === 403 ? 'forbidden' : 'unknown', MOD_MESSAGES[code] ?? 'İşlem yapılamadı.'));
    }
    if (status === 0) {
      return fail(appError('network'));
    }
    return fail(appError('unknown', MOD_MESSAGES[code] ?? 'İşlem yapılamadı.'));
  }

  return ok({
    action: (data.action as LiveModAction) ?? input.action,
    kind: data.kind ?? 'stream',
  });
}

/**
 * Canlı yayını (veya yayındaki bir kullanıcıyı) bildirir.
 * Kategori listesi sunucuda check constraint ile zorlanır.
 */
export async function reportLiveStream(input: {
  streamId: string;
  category: LiveReportCategory;
  description?: string;
  subjectId?: string | null;
}): Promise<Result<{ id: string }>> {
  const { data, error } = await supabase.rpc('live_stream_report_add', {
    p_stream_id: input.streamId,
    p_category: input.category,
    p_description: input.description?.trim() || null,
    p_subject_id: input.subjectId ?? null,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const row = (data as { id?: string } | null) ?? null;
  if (!row?.id) {
    return fail(appError('unknown'));
  }
  return ok({ id: row.id });
}
