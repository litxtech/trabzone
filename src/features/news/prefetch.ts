import type { QueryClient } from '@tanstack/react-query';

import { unwrap } from '@/utils/result';

import { newsReaderKeys } from './query-keys';
import { fetchNewsDetail, fetchNewsRelated } from './services/news-reader-service';

/**
 * Haber detayını önceden getirir.
 *
 * Kullanıcı akışta habere dokunduğunda (`onPressIn`) çağrılır: yığın geçişi ve
 * okuyucu modülünün değerlendirilmesi ağ turuyla örtüşür. Böylece detay ekranı
 * açıldığında gövde çoğu zaman hazır olur; olmazsa iskelet gösterilir.
 *
 * Önbellekte taze veri varsa `prefetchQuery` istek atmaz.
 */
export function prefetchNewsDetail(queryClient: QueryClient, postId: string) {
  if (!postId) {
    return;
  }
  void queryClient.prefetchQuery({
    queryKey: newsReaderKeys.detail(postId),
    queryFn: () => unwrap(fetchNewsDetail(postId)),
    staleTime: 60_000,
  });
}

/** Okumanın altındaki "İlgili haberler" şeridi de aynı anda hazırlanır. */
export function prefetchNewsRelated(queryClient: QueryClient, postId: string) {
  if (!postId) {
    return;
  }
  void queryClient.prefetchQuery({
    queryKey: newsReaderKeys.related(postId),
    queryFn: () => unwrap(fetchNewsRelated(postId, 6)),
    staleTime: 120_000,
  });
}

export function prefetchNews(postId: string, queryClient: QueryClient) {
  prefetchNewsDetail(queryClient, postId);
  prefetchNewsRelated(queryClient, postId);
}
