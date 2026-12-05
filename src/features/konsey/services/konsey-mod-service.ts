import { appError } from '@/services/errors';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

import type { KonseyModAction } from '../types';

const MOD_MESSAGES: Record<string, string> = {
  unauthorized: 'Oturum bulunamadı. Tekrar giriş yap.',
  invalid_body: 'İşlem bilgisi geçersiz.',
  invalid_action: 'Geçersiz moderasyon işlemi.',
  cannot_target_self: 'Kendini bu işlemle hedefleyemezsin.',
  not_allowed: 'Bu işlem için yetkin yok.',
  ban_failed: 'Yasak kaydedilemedi. Tekrar dene.',
  remove_failed: 'Kullanıcı topluluktan çıkarılamadı. Tekrar dene.',
  media_failed: 'Mikrofon durumu değiştirilemedi. Tekrar dene.',
};

/**
 * KONSEY yetkili moderasyonu: anlık susturma, konuşma/katılım engelleri,
 * topluluktan çıkarma ve engel kaldırma. Yetki `konsey-mod` edge
 * function'ında sunucuda doğrulanır (admin/super_admin/moderator).
 */
export async function moderateKonsey(input: {
  targetId: string;
  action: KonseyModAction;
  reason?: string;
}): Promise<Result<{ action: KonseyModAction; kind: string }>> {
  let response: {
    data: { ok?: boolean; action?: string; kind?: string; error?: string } | null;
    error: unknown;
  };
  try {
    response = await supabase.functions.invoke('konsey-mod', {
      body: {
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
    if (status === 0) {
      return fail(appError('network'));
    }
    return fail(
      appError(
        status === 403 ? 'forbidden' : 'unknown',
        MOD_MESSAGES[code] ?? 'İşlem yapılamadı.',
      ),
    );
  }

  return ok({
    action: (data.action as KonseyModAction) ?? input.action,
    kind: data.kind ?? 'member',
  });
}
