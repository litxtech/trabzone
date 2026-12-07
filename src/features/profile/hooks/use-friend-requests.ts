import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useSession } from '@/stores/auth-store';
import {
  cancelFriendRequest,
  fetchFriendRequests,
  respondFriendRequest,
  removeFriend,
  sendFriendRequest,
  type FriendRequestItem,
} from '../services/social-service';
import { useFriendRequestsSeenStore } from '../store/friend-requests-seen-store';

export const friendRequestKeys = {
  list: ['friend-requests'] as const,
};

export function useFriendRequests() {
  return useQuery<FriendRequestItem[]>({
    queryKey: friendRequestKeys.list,
    queryFn: async () => {
      const result = await fetchFriendRequests();
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    staleTime: 30_000,
  });
}

/**
 * Rozet icin: son "istekler" sayfasi ziyafetinden sonra gelen, henuz
 * gorulmemis istek sayisi. Sayfayi acmak rozeti sondurur; istekler
 * islenmese bile sayfa bir kez gorulmustur.
 */
export function useUnseenFriendRequestCount() {
  const { data } = useFriendRequests();
  const userId = useSession()?.user?.id ?? null;
  const seenAt = useFriendRequestsSeenStore((state) =>
    userId ? state.seenAtByUser[userId] : undefined,
  );
  if (!data || !userId) {
    return 0;
  }
  const seenMs = seenAt ? new Date(seenAt).getTime() : 0;
  return data.filter(
    (item) =>
      item.direction === 'in' &&
      new Date(item.created_at).getTime() > seenMs,
  ).length;
}

/** Istekler sayfasi acildiginda cagrilir: gorunen istekler "goruldu" sayilir. */
export function useMarkFriendRequestsSeen() {
  const userId = useSession()?.user?.id ?? null;
  const markSeen = useFriendRequestsSeenStore((state) => state.markSeen);
  return useCallback(() => {
    if (userId) {
      markSeen(userId);
    }
  }, [markSeen, userId]);
}

function useInvalidateProfileQueries() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: friendRequestKeys.list });
    void queryClient.invalidateQueries({ queryKey: ['profile-view'] });
    void queryClient.invalidateQueries({ queryKey: ['profile-connections'] });
    void queryClient.invalidateQueries({ queryKey: ['friends'] });
    void queryClient.invalidateQueries({ queryKey: ['friend-count'] });
    void queryClient.invalidateQueries({ queryKey: ['social', 'following'] });
    void queryClient.invalidateQueries({ queryKey: ['my-profile'] });
  };
}

export function useSendFriendRequest() {
  const invalidate = useInvalidateProfileQueries();
  return useMutation({
    mutationFn: async (input: { userId: string; message?: string }) => {
      const result = await sendFriendRequest(input.userId, input.message);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
    },
    onSuccess: invalidate,
  });
}

export function useRespondFriendRequest() {
  const invalidate = useInvalidateProfileQueries();
  return useMutation({
    mutationFn: async (input: { requestId: string; action: 'accepted' | 'rejected' }) => {
      const result = await respondFriendRequest(input.requestId, input.action);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
    },
    onSuccess: invalidate,
  });
}

export function useCancelFriendRequest() {
  const invalidate = useInvalidateProfileQueries();
  return useMutation({
    mutationFn: async (requestId: string) => {
      const result = await cancelFriendRequest(requestId);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
    },
    onSuccess: invalidate,
  });
}

export function useRemoveFriend() {
  const invalidate = useInvalidateProfileQueries();
  return useMutation({
    mutationFn: async (userId: string) => {
      const result = await removeFriend(userId);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
    },
    onSuccess: invalidate,
  });
}
