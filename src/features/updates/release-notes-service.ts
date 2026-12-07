import { appError, errorMessage } from '@/services/errors';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

export type ReleaseNotesDraftInput = {
  /** Önceki üretimin commit sha'sı — verilirse GitHub compare API kullanılır. */
  sinceSha?: string | null;
  /** ISO tarih — sha yoksa commit'ler bu tarihten itibaren süzülür. */
  sinceDate?: string | null;
  limit?: number;
  extraInstructions?: string;
};

export type ReleaseNotesDraft = {
  version: string;
  notes: string[];
  commitsCount: number;
  range: string;
};

/**
 * `release-notes` edge function'ını çağırır: GitHub commit geçmişinden
 * sürüm kartı için AI yenilik notu taslağı üretir. Sonucu yazmaz; taslak
 * admin panelinde düzenlenip `admin_settings_set` ile yayınlanır.
 */
export async function fetchReleaseNotesDraft(
  input: ReleaseNotesDraftInput,
): Promise<Result<ReleaseNotesDraft>> {
  const { data, error } = await supabase.functions.invoke('release-notes', {
    body: {
      since_sha: input.sinceSha ?? undefined,
      since_date: input.sinceDate ?? undefined,
      limit: input.limit,
      extra_instructions: input.extraInstructions,
    },
  });

  if (error) {
    let detail = error.message;
    const context = (error as { context?: Response }).context;
    if (context) {
      try {
        const payload = (await context.json()) as { detail?: string; error?: string };
        detail = payload.detail || payload.error || detail;
      } catch {
        // Yanıt gövdesi okunamadıysa genel mesaj kullanılır.
      }
    }
    if (/forbidden|not_authenticated|auth_required/i.test(detail)) {
      return fail(appError('forbidden', 'Bu işlem için yönetici yetkisi gerekiyor.'));
    }
    if (/deepseek_key_missing/i.test(detail)) {
      return fail(appError('unknown', 'AI servisi yapılandırılmamış (DeepSeek anahtarı eksik).'));
    }
    if (/no_commits/i.test(detail)) {
      return fail(appError('not_found', 'Kapsam dahilinde commit bulunamadı.'));
    }
    return fail(appError('unknown', errorMessage(detail, 'Taslak oluşturulamadı.')));
  }

  const payload = data as {
    ok?: boolean;
    version?: unknown;
    notes?: unknown;
    commits_count?: unknown;
    range?: unknown;
  };
  if (!payload || payload.ok !== true || !Array.isArray(payload.notes)) {
    return fail(appError('unknown', 'AI yanıtı işlenemedi.'));
  }

  return ok({
    version: typeof payload.version === 'string' ? payload.version : '',
    notes: payload.notes.filter((note): note is string => typeof note === 'string'),
    commitsCount: typeof payload.commits_count === 'number' ? payload.commits_count : 0,
    range: typeof payload.range === 'string' ? payload.range : '',
  });
}
