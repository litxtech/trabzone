import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '@/utils/result';

import { newsReaderKeys } from '../query-keys';
import {
  fetchNewsDetail,
  fetchNewsPublicList,
  fetchNewsRelated,
  setNewsNotifications,
} from '../services/news-reader-service';

export { newsReaderKeys };

export function useNewsDetail(postId: string, enabled = true) {
  return useQuery({
    queryKey: newsReaderKeys.detail(postId),
    queryFn: () => unwrap(fetchNewsDetail(postId)),
    // Normal gönderilerde `news_post_detail` ağır bir RPC'dir; detay ekranı
    // haber olmadığı bilindiğinde bu çağrıyı hiç yapmaz.
    enabled: enabled && postId.length > 0,
    staleTime: 60_000,
  });
}

export function useNewsRelated(postId: string, enabled = true) {
  return useQuery({
    queryKey: newsReaderKeys.related(postId),
    queryFn: () => unwrap(fetchNewsRelated(postId, 6)),
    enabled: enabled && postId.length > 0,
    staleTime: 120_000,
  });
}

export function useNewsPublicList(citySlug = 'trabzon', limit = 24) {
  return useQuery({
    queryKey: newsReaderKeys.publicList(citySlug),
    queryFn: () => unwrap(fetchNewsPublicList(citySlug, limit)),
    staleTime: 30_000,
    // "Anlık" akış: kullanıcı sayfada beklerken yeni haberler kendiliğinden düşer.
    refetchInterval: 60_000,
  });
}

export function useNewsNotifications() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => unwrap(setNewsNotifications(enabled)),
    onSuccess: (enabled) => {
      queryClient.setQueryData<boolean>(newsReaderKeys.notifications, enabled);
      void queryClient.invalidateQueries({ queryKey: ['profile-view'] });
    },
  });
}
