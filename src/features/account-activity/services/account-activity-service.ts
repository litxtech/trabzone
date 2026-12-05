import type { PostgrestError } from '@supabase/supabase-js';

import { exportPdfDocument, type PdfExportResult } from '@/features/documents';
import { appError, type AppError } from '@/services/errors';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

import type { AccountActivityPdfInput } from '../types';

/**
 * Hesap verisi servisleri: işlem geçmişi (activity_events, sunucuda
 * Türkçe title/body render edilir), kullanım süresi özeti ve PDF dışa
 * aktarım akışı (report_jobs üzerinden — dışa aktarım olayın kendisi de
 * `account.data_exported` olarak geçmişe yazılır).
 */

export type ActivityItem = {
  event_id: string;
  event_type: string;
  category: string;
  occurred_at: string;
  outcome: string;
  title: string;
  body: string;
};

export type MyActivityPage = {
  items: ActivityItem[];
  total: number;
  limit: number;
  offset: number;
  locale: string;
  timezone: string;
  retention_started_at: string | null;
};

export type UsageSummary = {
  today: number;
  week: number;
  month: number;
  total: number;
  daily: { day: string; seconds: number }[];
};

function mapError(error: PostgrestError | Error | null | undefined): AppError {
  if (!error) {
    return appError('unknown');
  }
  const raw = ('message' in error ? String(error.message ?? '') : '').trim();
  if (raw === 'not_authenticated') {
    return appError('session_missing');
  }
  if (raw === 'rate_limited') {
    return appError('rate_limited');
  }
  if (raw === 'date_range_too_large' || raw === 'invalid_date_range') {
    return appError('invalid_input');
  }
  const code = 'code' in error ? String(error.code ?? '') : '';
  if (code === 'PGRST202' || code === '42883') {
    return appError('unknown', 'Sunucu güncel değil. Lütfen daha sonra tekrar dene.');
  }
  if (raw.includes('Failed to fetch') || raw.includes('Network request failed')) {
    return appError('network');
  }
  return appError('unknown');
}

export async function fetchMyActivity(input: {
  limit?: number;
  offset?: number;
} = {}): Promise<Result<MyActivityPage>> {
  const { data, error } = await supabase.rpc('get_my_activity', {
    p_limit: input.limit ?? 40,
    p_offset: input.offset ?? 0,
  });
  if (error) {
    return fail(mapError(error));
  }
  return ok(data as unknown as MyActivityPage);
}

export async function fetchUsageSummary(): Promise<Result<UsageSummary>> {
  const { data, error } = await supabase.rpc('usage_mine');
  if (error) {
    return fail(mapError(error));
  }
  return ok(data as unknown as UsageSummary);
}

/**
 * Profil ziyareti olayını işlem geçmişine yazar (fire-and-forget).
 * Saatlik idempotency anahtarı aynı profilin art arda açılışlarında
 * satır yağmurunu engeller; hatalar yutulur.
 */
export function logProfileView(username: string): void {
  const hourBucket = Math.floor(Date.now() / 3_600_000);
  void supabase
    .rpc('log_activity_event', {
      p_event_type: 'profile.viewed',
      p_metadata: { username },
      p_source: 'app',
      p_idempotency_key: `profile.viewed:${username}:${hourBucket}`,
    })
    .then(() => undefined);
}

/**
 * İşlem geçmişinin tamamını PDF'e döker ve paylaşım sayfasını açar.
 * Export job satırı hem `account.data_exported` olayını geçmişe işler
 * hem de dönem bilgisini sunucuda sabitler.
 */
export async function exportActivityPdf(): Promise<Result<PdfExportResult>> {
  // Sunucu dışa aktarım dönemini en fazla 3660 günle sınırlar; tüm geçmişi
  // kapsamak için güvenli tamponla "şimdi - 3650 gün" gönderilir.
  const EXPORT_WINDOW_MS = 3650 * 24 * 60 * 60 * 1000;
  const to = new Date();
  const jobKey = `pdf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const { data: jobId, error: jobError } = await supabase.rpc('activity_create_export_job', {
    p_from: new Date(to.getTime() - EXPORT_WINDOW_MS).toISOString(),
    p_to: to.toISOString(),
    p_idempotency_key: jobKey,
  });
  if (jobError || !jobId) {
    return fail(mapError(jobError));
  }

  const pages: ActivityItem[] = [];
  let offset = 0;
  let total = 0;
  let timezone = 'Europe/Istanbul';
  let displayName = '';
  let period: { from: string; to: string } | null = null;

  // Sayfalama güvenliği: en fazla 10 istek × 1000 satır.
  for (let page = 0; page < 10; page += 1) {
    const { data, error } = await supabase.rpc('activity_export_rows', {
      p_job_id: jobId,
      p_limit: 1000,
      p_offset: offset,
    });
    if (error) {
      return fail(mapError(error));
    }
    const payload = data as unknown as {
      items: ActivityItem[];
      total: number;
      timezone: string;
      display_name: string | null;
      period: { from: string; to: string } | null;
    };
    pages.push(...(payload.items ?? []));
    total = payload.total ?? 0;
    timezone = payload.timezone ?? timezone;
    displayName = payload.display_name ?? '';
    period = payload.period;
    offset += payload.items?.length ?? 0;
    if (pages.length >= total || (payload.items?.length ?? 0) === 0) {
      break;
    }
  }

  const usage = await fetchUsageSummary();

  const input: AccountActivityPdfInput = {
    displayName,
    period,
    timezone,
    total,
    items: pages,
    usage: usage.ok
      ? { today: usage.data.today, week: usage.data.week, total: usage.data.total }
      : null,
  };
  const { buildAccountActivitySpec } = await import(
    '@/features/documents/templates/account-activity'
  );
  return exportPdfDocument(buildAccountActivitySpec(input), {
    fileName: 'trabzone-hesap-verileri',
    dialogTitle: 'Hesap verilerini paylaş',
  });
}
