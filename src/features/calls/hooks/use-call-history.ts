import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '@/utils/result';

import {
  blockCallsFrom,
  callHistoryQueryKeys,
  clearCallHistory,
  fetchCallBlocks,
  fetchCallHistory,
  hideCallHistoryItem,
  unblockCallsFrom,
  type CallHistoryItem,
  type CallHistoryPage,
} from '../services/call-history-service';

type HistoryPages = { pages: CallHistoryPage[]; pageParams: unknown[] };

/** Geçmiş sayfalarını yeniden eskiye tek listede birleştirir. */
export function flattenCallHistory(
  data: { pages: CallHistoryPage[] } | undefined,
): CallHistoryItem[] {
  if (!data) {
    return [];
  }
  return data.pages.flatMap((page) => page.items);
}

export function useCallHistory() {
  return useInfiniteQuery({
    queryKey: callHistoryQueryKeys.history,
    queryFn: ({ pageParam }) =>
      unwrap(
        fetchCallHistory({
          limit: 30,
          before: (pageParam as string | null | undefined) ?? null,
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_before ?? undefined,
    staleTime: 15_000,
  });
}

export function useCallBlocks() {
  return useQuery({
    queryKey: callHistoryQueryKeys.blocks,
    queryFn: () => unwrap(fetchCallBlocks()),
    staleTime: 30_000,
  });
}

export function useHideCallHistoryItem() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (callId: string) => unwrap(hideCallHistoryItem(callId)),
    onMutate: async (callId) => {
      await queryClient.cancelQueries({ queryKey: callHistoryQueryKeys.history });
      const previous = queryClient.getQueryData<HistoryPages>(callHistoryQueryKeys.history);
      queryClient.setQueryData<HistoryPages>(callHistoryQueryKeys.history, (data) =>
        data
          ? {
              ...data,
              pages: data.pages.map((page) => ({
                ...page,
                items: page.items.filter((item) => item.id !== callId),
              })),
            }
          : data,
      );
      return { previous };
    },
    onError: (_error, _callId, context) => {
      if (context?.previous) {
        queryClient.setQueryData(callHistoryQueryKeys.history, context.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: callHistoryQueryKeys.history });
    },
  });
}

export function useClearCallHistory() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => unwrap(clearCallHistory()),
    onSuccess: () => {
      queryClient.setQueryData<HistoryPages>(callHistoryQueryKeys.history, (data) =>
        data ? { ...data, pages: data.pages.map((page) => ({ ...page, items: [] })) } : data,
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: callHistoryQueryKeys.history });
    },
  });
}

/**
 * "Aramayı engelle": yalnızca karşı tarafın bu kullanıcıyı aramasını engeller.
 * Mesajlaşma ve profil görünürlüğü değişmez.
 */
export function useCallBlockToggle() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: { userId: string; blocked: boolean }) =>
      input.blocked ? unwrap(blockCallsFrom(input.userId)) : unwrap(unblockCallsFrom(input.userId)),
    onSuccess: (_data, input) => {
      queryClient.setQueryData<HistoryPages>(callHistoryQueryKeys.history, (data) =>
        data
          ? {
              ...data,
              pages: data.pages.map((page) => ({
                ...page,
                items: page.items.map((item) =>
                  item.peer_id === input.userId
                    ? { ...item, peer_call_blocked: input.blocked }
                    : item,
                ),
              })),
            }
          : data,
      );
      void queryClient.invalidateQueries({ queryKey: callHistoryQueryKeys.blocks });
    },
  });
}
