import { useInfiniteQuery, useQuery, type QueryClient } from '@tanstack/react-query';

import { unwrap } from '@/utils/result';

import {
  exploreQueryKeys,
  fetchExploreNewCount,
  fetchExplorePage,
} from '../services/explore-service';

/** Sayfa başına kutu: 3 sütunlu ızgarada ~3 ekran dolusu içerik. */
const EXPLORE_PAGE_SIZE = 24;
/** Yeni içerik arka plan yoklaması — hap için yeterince taze, trafik için hafif. */
const EXPLORE_POLL_MS = 60_000;

/**
 * Keşfet ızgarası: sunucu tarafı seçim+sıralama (explore_list RPC, 0405).
 * Offset sayfalı — sıralama puanlı olduğundan sayfa sınırında seyrek
 * tekrar olabilir; çağıran taraf id ile tekilleştirir (discover zaten yapar).
 */
export function useExploreFeed() {
  return useInfiniteQuery({
    queryKey: exploreQueryKeys.grid,
    queryFn: ({ pageParam }) =>
      unwrap(fetchExplorePage({ offset: pageParam, limit: EXPLORE_PAGE_SIZE })),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) =>
      lastPage.has_more
        ? allPages.reduce((count, page) => count + page.items.length, 0)
        : undefined,
    staleTime: 30_000,
  });
}

/**
 * Keşfet sekmesini uygulama açılırken arka planda ısıtır: sekmeye ilk
 * basışta ızgara beklemeden gelir (prefetchReelsFeed kalıbı).
 */
export function prefetchExploreFeed(queryClient: QueryClient) {
  return queryClient.prefetchInfiniteQuery({
    queryKey: exploreQueryKeys.grid,
    queryFn: ({ pageParam }) =>
      unwrap(fetchExplorePage({ offset: pageParam, limit: EXPLORE_PAGE_SIZE })),
    initialPageParam: 0,
    staleTime: 30_000,
  });
}

/**
 * En yeni gösterilen içerikten sonra gelen uygun gönderi sayısını periyodik
 * yoklar. `since` null iken (liste henüz boş/yükleniyor) sorgu atılmaz.
 */
export function useExploreNewCount(since: string | null, enabled: boolean) {
  return useQuery({
    queryKey: exploreQueryKeys.newCount(since ?? ''),
    queryFn: () => unwrap(fetchExploreNewCount(since ?? '')),
    enabled: enabled && Boolean(since),
    refetchInterval: EXPLORE_POLL_MS,
    staleTime: EXPLORE_POLL_MS,
  });
}
