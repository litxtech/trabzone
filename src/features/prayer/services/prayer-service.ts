import { appError } from '@/services/errors';
import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

import type {
  PrayerMonth,
  PrayerPrefs,
  PrayerPrefsInput,
  PrayerSound,
} from '../types';

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<Result<T>> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as T);
}

/** Kullanıcı tercihleri + varsayılan/kişisel ses + ses listesi tek yanıtta. */
export function fetchPrayerPrefs(): Promise<Result<PrayerPrefs>> {
  return rpc<PrayerPrefs>('prayer_prefs_get');
}

export function savePrayerPrefs(input: PrayerPrefsInput): Promise<Result<PrayerPrefs>> {
  return rpc<PrayerPrefs>('prayer_prefs_set', { p_payload: input });
}

/** Dokunulan yerel ezan bildirimini Bildirimler akışına kaydeder (günde/vakit bir kez). */
export function logPrayerNotification(
  prayer: string,
  firedAt?: Date,
): Promise<Result<{ ok: boolean; inserted: boolean }>> {
  return rpc<{ ok: boolean; inserted: boolean }>('prayer_log_notification', {
    p_prayer: prayer,
    p_fired_at: (firedAt ?? new Date()).toISOString(),
  });
}

export type PrayerTimesQuery = {
  lat: number;
  lng: number;
  year: number;
  month: number;
};

/**
 * Ayın namaz vakitlerini `prayer-times` edge function'ından alır.
 * Sunucu `prayer_time_cache` üzerinden ay başına tek AlAdhan çağrısı yapar.
 */
export async function fetchPrayerMonth(query: PrayerTimesQuery): Promise<Result<PrayerMonth>> {
  try {
    const { data, error } = await supabase.functions.invoke<{
      ok?: boolean;
      cache?: string;
      error?: string;
      data?: PrayerMonth;
    }>('prayer-times', {
      body: { action: 'month', ...query },
    });
    if (error) {
      return fail(appError('network', error.message));
    }
    if (!data?.ok || !data.data) {
      return fail(
        appError(
          data?.error === 'rate_limited' ? 'rate_limited' : 'network',
          'Namaz vakitleri alınamadı. Daha sonra tekrar dene.',
        ),
      );
    }
    return ok(data.data);
  } catch {
    return fail(appError('network'));
  }
}

/** Ses dosyasının public oynatma adresi (`prayer-audio` kovası public). */
export function prayerSoundUrl(sound: Pick<PrayerSound, 'path'>): string | null {
  const { data } = supabase.storage.from('prayer-audio').getPublicUrl(sound.path);
  return data?.publicUrl ?? null;
}
