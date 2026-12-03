import { useQuery, type QueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import { usePost } from '@/features/feed/hooks/use-feed';
import type { FeedPost } from '@/features/feed/services/feed-service';
import { unwrap } from '@/utils/result';

import {
  buildShareCardData,
  fetchShareCardRpc,
  shareCardRpcKind,
  type ShareCardRpcKind,
} from '../services/share-card-service';

/**
 * Paylaşım menüsü açılır açılmaz kart RPC'si önceden istenir; kullanıcı
 * "Görsel kart" seçeneğine bastığında veri çoğu zaman hazır olur.
 */
export function prefetchShareCardRpc(
  queryClient: QueryClient,
  postId: string,
  kind: ShareCardRpcKind,
) {
  void queryClient.prefetchQuery({
    queryKey: ['share-card', 'rpc', postId, kind],
    queryFn: () => unwrap(fetchShareCardRpc(kind, postId)),
    staleTime: 30_000,
  });
}

export function useShareCardSource(postId: string, knownPost?: FeedPost | null) {
  // Akışta/profilde zaten elde olan gönderi tekrar çekilmez; kart anında boyanır.
  const fetched = usePost(postId, !knownPost);
  const postData = knownPost ?? fetched.data ?? null;
  const eligible = Boolean(
    postData &&
    postData.visibility === 'public' &&
    postData.moderation_status === 'visible' &&
    !postData.media?.some((item) => item.media_type === 'video'),
  );
  const rpcKind = shareCardRpcKind(postData);

  const rpc = useQuery({
    queryKey: ['share-card', 'rpc', postId, rpcKind],
    queryFn: () => unwrap(fetchShareCardRpc(rpcKind, postId)),
    enabled: eligible && Boolean(postId),
    staleTime: 30_000,
    retry: false,
  });

  const data = useMemo(
    () => (postData && rpc.data ? buildShareCardData(postData, rpc.data) : null),
    [postData, rpc.data],
  );

  const blocked = Boolean(postData && (!eligible || rpc.data === null));

  return {
    post: { ...fetched, data: postData ?? undefined, isLoading: fetched.isLoading && !knownPost },
    rpc,
    data,
    blocked,
    eligible,
  };
}
