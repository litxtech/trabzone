import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';

import { unwrap } from '@/utils/result';

import { notificationQueryKeys } from '@/features/notifications/services/notifications-service';

import {
  ackCommunityIntro,
  communityQueryKeys,
  fetchCommunityFeed,
  fetchCommunityIntroSeen,
  fetchCommunityNotifyEnabled,
  setCommunityNotify,
} from '../services/community-service';

const FEED_STALE_MS = 30_000;
/** Oturum içinde ekrana dönüşlerde bellek önbelleği kalsın (anında boyanır). */
const FEED_GC_MS = 30 * 60_000;

export function useCommunityFeed(enabled = true) {
  return useInfiniteQuery({
    queryKey: communityQueryKeys.feed,
    queryFn: ({ pageParam }) =>
      unwrap(fetchCommunityFeed({ cursor: pageParam, limit: 16 })),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => (lastPage.has_more ? lastPage.next_cursor : undefined),
    enabled,
    // Bayat veri arka planda sessizce tazelenir; ekran önbellekteki son
    // görünümle anında açılır (stale-while-revalidate).
    staleTime: FEED_STALE_MS,
    gcTime: FEED_GC_MS,
  });
}

/**
 * Masa açılmadan önce akışı arka planda ısıtır (sekme düzeni açılışta çağırır).
 * Sorgu yapılandırması `useCommunityFeed` ile birebir aynı tutulur.
 */
export function prefetchCommunityFeed(queryClient: QueryClient) {
  return queryClient.prefetchInfiniteQuery({
    queryKey: communityQueryKeys.feed,
    queryFn: ({ pageParam }) =>
      unwrap(fetchCommunityFeed({ cursor: pageParam, limit: 16 })),
    initialPageParam: null as string | null,
    staleTime: FEED_STALE_MS,
    gcTime: FEED_GC_MS,
  });
}

/**
 * Bilgilendirme kartının gösterim durumu hesaba bağlıdır
 * (`user_preferences.community_intro_seen_at`); cihazdan bağımsız olarak
 * yalnızca bir kez gösterilir.
 */
export function useCommunityIntroSeen() {
  return useQuery({
    queryKey: communityQueryKeys.intro,
    queryFn: () => unwrap(fetchCommunityIntroSeen()),
    staleTime: 60_000,
  });
}

/** Masa bildirim anahtarı (sağ üstteki zil). Varsayılan açık. */
export function useCommunityNotifyEnabled() {
  return useQuery({
    queryKey: communityQueryKeys.notify,
    queryFn: () => unwrap(fetchCommunityNotifyEnabled()),
    staleTime: 60_000,
  });
}

export function useSetCommunityNotify() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (enabled: boolean) => unwrap(setCommunityNotify(enabled)),
    onSuccess: (_data, enabled) => {
      queryClient.setQueryData(communityQueryKeys.notify, enabled);
      // Bildirim ayarları ekranındaki Topluluk satırı da aynı muted_kinds
      // verisini okur; orada da tutarlı görünsün diye tazelenir.
      void queryClient.invalidateQueries({ queryKey: notificationQueryKeys.prefs });
    },
  });
}

export function useAckCommunityIntro() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => unwrap(ackCommunityIntro()),
    onSuccess: () => {
      queryClient.setQueryData(communityQueryKeys.intro, true);
    },
  });
}
