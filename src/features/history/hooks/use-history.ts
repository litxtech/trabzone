import { useQuery } from '@tanstack/react-query';

import { unwrap } from '@/utils/result';

import { fetchHistoryAtlas, historyQueryKeys } from '../services/history-service';

/**
 * Türk Tarih Atlası verisi. Statik referans içeriği olduğu için uzun
 * staleTime ile saklanır; harita her açılışta yeniden istek atmaz.
 */
export function useHistoryAtlas(enabled = true) {
  return useQuery({
    queryKey: historyQueryKeys.atlas,
    queryFn: () => unwrap(fetchHistoryAtlas()),
    enabled,
    staleTime: 30 * 60_000,
    gcTime: 24 * 60 * 60_000,
  });
}
