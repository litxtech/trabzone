import type { FeedPost } from '@/features/feed/services/feed-service';
import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

/**
 * Keşfet ızgarası sayfası. feed_list'ten farklı olarak içerik seçimi ve
 * sıralama sunucuda yapılır (0405): coğrafi öncelik (Trabzon > ilçeler >
 * Karadeniz > Türkiye), etkileşim × tazelik puanı, yazar/medya-türü
 * çeşitliliği ve izlenme geçmişi düşüşü. Offset sayfalıdır; sıralama
 * deterministik olduğu için istemci id ile tekilleştirir.
 */
export type ExplorePage = {
  items: FeedPost[];
  has_more: boolean;
  total: number;
};

export const exploreQueryKeys = {
  grid: ['explore', 'grid'] as const,
  newCount: (since: string) => ['explore', 'new-count', since] as const,
};

export async function fetchExplorePage(params: {
  offset: number;
  limit: number;
}): Promise<Result<ExplorePage>> {
  const { data, error } = await supabase.rpc('explore_list', {
    p_offset: params.offset,
    p_limit: params.limit,
  });

  if (error) {
    return fail(rpcError(error));
  }

  const payload = (data ?? {}) as { items?: FeedPost[]; has_more?: boolean; total?: number };
  return ok({
    items: payload.items ?? [],
    has_more: Boolean(payload.has_more),
    total: payload.total ?? 0,
  });
}

/**
 * Son gösterilen içerikten sonra gelen uygun gönderi sayısı — "Yeni
 * gönderiler" hapının verisi. `newest` sayılan en yeni adayın sunucu
 * zamanı: hap dokununca basamak buna çekilir ki ilk sayfaya giremeyen
 * veya istemci filtrelerinde elenen gönderiler hapı yapışkan yapmasın.
 */
export type ExploreNewCount = { count: number; newest: string | null };

export async function fetchExploreNewCount(
  since: string,
): Promise<Result<ExploreNewCount>> {
  const { data, error } = await supabase.rpc('explore_new_count', {
    p_since: since,
  });

  if (error) {
    return fail(rpcError(error));
  }

  const payload = (data ?? {}) as { count?: number; newest?: string | null };
  return ok({
    count: payload.count ?? 0,
    newest: payload.newest ?? null,
  });
}
