import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';

import { unwrap } from '@/utils/result';

import {
  bulkClearViews,
  bulkDeleteComments,
  bulkDeleteReposts,
  bulkUnlike,
  bulkUnsave,
  editComment,
  fetchMyComments,
  fetchMyLikes,
  fetchMyReposts,
  fetchMySaved,
  fetchMyViews,
  MY_ACTIVITY_PAGE_SIZE,
} from '../services/my-activity-service';
import type { ActivityPage, ActivityRef, ActivityTab } from '../types';

export const myActivityKeys = {
  all: ['my-activity'] as const,
  tab: (tab: ActivityTab) => ['my-activity', tab] as const,
};

const FETCHERS = {
  comments: fetchMyComments,
  likes: fetchMyLikes,
  saved: fetchMySaved,
  views: fetchMyViews,
  reposts: fetchMyReposts,
} as const;

export function useMyActivity(tab: ActivityTab, enabled = true) {
  return useInfiniteQuery({
    queryKey: myActivityKeys.tab(tab),
    queryFn: ({ pageParam }) => unwrap(FETCHERS[tab](MY_ACTIVITY_PAGE_SIZE, pageParam)),
    initialPageParam: 0,
    getNextPageParam: (lastPage: ActivityPage, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.items.length, 0);
      return loaded < lastPage.total ? loaded : undefined;
    },
    enabled,
    staleTime: 30_000,
  });
}

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: myActivityKeys.all });
    // Akıştaki beğeni/kaydet rozetleri de tazelensin.
    void queryClient.invalidateQueries({ queryKey: ['feed'] });
  };
}

export function useBulkUnlike() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (items: ActivityRef[]) => unwrap(bulkUnlike(items)),
    onSuccess: invalidate,
  });
}

export function useBulkUnsave() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (items: ActivityRef[]) => unwrap(bulkUnsave(items)),
    onSuccess: invalidate,
  });
}

export function useBulkDeleteComments() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (items: ActivityRef[]) => unwrap(bulkDeleteComments(items)),
    onSuccess: invalidate,
  });
}

export function useBulkClearViews() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (items: ActivityRef[] | null) => unwrap(bulkClearViews(items)),
    onSuccess: invalidate,
  });
}

export function useBulkDeleteReposts() {
  const invalidate = useInvalidate();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => unwrap(bulkDeleteReposts(ids)),
    onSuccess: () => {
      invalidate();
      void queryClient.invalidateQueries({ queryKey: ['feed', 'profile'] });
    },
  });
}

export function useEditMyComment() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (input: { kind: 'post' | 'reel' | 'video'; commentId: string; body: string }) =>
      unwrap(editComment(input.kind, input.commentId, input.body)),
    onSuccess: invalidate,
  });
}
