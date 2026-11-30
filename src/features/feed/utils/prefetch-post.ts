import type { QueryClient } from '@tanstack/react-query';

import { unwrap } from '@/utils/result';

import { feedQueryKeys, fetchPost } from '../services/feed-service';

/**
 * Gönderi detayını önceden getirir.
 *
 * Profil ızgarasında bir hücreye dokunulduğunda çağrılır; detay ekranı
 * açılırken veri çoğunlukla hazır olur. Önbellekte taze kayıt varsa istek
 * atılmaz (`prefetchQuery` davranışı).
 */
export function prefetchPostDetail(queryClient: QueryClient, postId: string) {
  if (!postId) {
    return;
  }
  void queryClient.prefetchQuery({
    queryKey: feedQueryKeys.post(postId),
    queryFn: () => unwrap(fetchPost(postId)),
    staleTime: 15_000,
  });
}
