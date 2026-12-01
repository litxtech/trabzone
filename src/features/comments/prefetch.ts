import type { QueryClient } from '@tanstack/react-query';

import { unwrap } from '@/utils/result';

import { fetchCommentPage } from './services/comment-service';
import {
  commentQueryKeys,
  type CommentContentType,
  type CommentSort,
} from './types';

/**
 * Yorum kartı açılmadan önce ilk sayfayı ısıtır. `CommentsSheet` mount
 * olduğunda `useComments` aynı queryKey'i bulur veSkeleton yerine hazır
 * veriyle açılır; kullanici "Yorum"a dokunduğu anda istek çoktan yoldadır.
 *
 * `useComments` ile aynı key/staleTime kullanılır; taze önbellek varken
 * tekrar istek atılmaz.
 */
export function prefetchComments(
  queryClient: QueryClient,
  contentType: CommentContentType,
  contentId: string,
  sort: CommentSort = 'supporters',
): void {
  if (!contentId) {
    return;
  }
  void queryClient.prefetchInfiniteQuery({
    queryKey: commentQueryKeys.list(contentType, contentId, sort),
    queryFn: ({ pageParam }) =>
      unwrap(
        fetchCommentPage({
          contentType,
          contentId,
          offset: pageParam as number,
          limit: 20,
          sort,
        }),
      ),
    initialPageParam: 0,
    staleTime: 15_000,
  });
}
