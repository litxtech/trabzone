import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '@/utils/result';

import {
  createPoll,
  fetchActivePolls,
  fetchAdminPolls,
  pollAdminAction,
  pollQueryKeys,
  pollsCanManage,
  votePoll,
  type PollAdminAction,
  type PollCreateInput,
} from '../services/polls-service';
import type { Poll } from '../types';

/** Feed'deki aktif genel anketler. */
export function useActivePolls(limit = 10) {
  return useQuery<Poll[]>({
    queryKey: [...pollQueryKeys.active, limit],
    queryFn: () => unwrap(fetchActivePolls(limit)),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}

/** Oy ver / değiştir; dönen anket sunucu durumuyla listeyi günceller. */
export function useVotePoll() {
  const queryClient = useQueryClient();
  return useMutation<Poll, Error, { pollId: string; optionId: string }>({
    mutationFn: ({ pollId, optionId }) => unwrap(votePoll(pollId, optionId)),
    onSuccess: (poll) => {
      // Aktif liste key'i ['polls','active',limit] şeklinde; prefix ile eşleşir.
      queryClient.setQueriesData<Poll[]>({ queryKey: pollQueryKeys.active }, (list) =>
        list?.map((item) => (item.id === poll.id ? poll : item)),
      );
      void queryClient.invalidateQueries({ queryKey: pollQueryKeys.admin });
    },
  });
}

/** Ayarlar → Anket yönetimi görünürlüğü (admin.manage). */
export function usePollsCanManage() {
  return useQuery<boolean>({
    queryKey: pollQueryKeys.canManage,
    queryFn: () => unwrap(pollsCanManage()),
    staleTime: 60_000,
  });
}

/** Yönetim paneli listesi. */
export function useAdminPolls(enabled: boolean) {
  return useQuery<Poll[]>({
    queryKey: pollQueryKeys.admin,
    queryFn: () => unwrap(fetchAdminPolls()),
    enabled,
    staleTime: 15_000,
  });
}

export function usePollCreate() {
  const queryClient = useQueryClient();
  return useMutation<Poll, Error, PollCreateInput>({
    mutationFn: (input) => unwrap(createPoll(input)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: pollQueryKeys.admin });
      void queryClient.invalidateQueries({ queryKey: pollQueryKeys.active });
    },
  });
}

export function usePollAction() {
  const queryClient = useQueryClient();
  return useMutation<unknown, Error, { pollId: string; action: PollAdminAction }>({
    mutationFn: ({ pollId, action }) => unwrap(pollAdminAction(pollId, action)),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: pollQueryKeys.admin });
      void queryClient.invalidateQueries({ queryKey: pollQueryKeys.active });
      if (variables.action === 'delete') {
        queryClient.setQueryData<Poll[]>(pollQueryKeys.admin, (list) =>
          list?.filter((item) => item.id !== variables.pollId),
        );
      }
    },
  });
}
