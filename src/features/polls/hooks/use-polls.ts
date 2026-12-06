import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '@/utils/result';

import {
  createPoll,
  fetchActivePolls,
  fetchAdminPolls,
  fetchMyPolls,
  fetchPoll,
  fetchPollVoters,
  pollAdminAction,
  pollQueryKeys,
  pollsCanManage,
  updatePoll,
  votePoll,
  type PollAdminAction,
  type PollCreateInput,
  type PollUpdateInput,
} from '../services/polls-service';
import type { Poll, PollVoters } from '../types';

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
      queryClient.setQueriesData<Poll[]>({ queryKey: pollQueryKeys.mine }, (list) =>
        list?.map((item) => (item.id === poll.id ? poll : item)),
      );
      queryClient.setQueryData<Poll>(pollQueryKeys.detail(poll.id), poll);
      void queryClient.invalidateQueries({ queryKey: pollQueryKeys.admin });
    },
  });
}

/** "Anketlerim" listesi. */
export function useMyPolls() {
  return useQuery<Poll[]>({
    queryKey: pollQueryKeys.mine,
    queryFn: () => unwrap(fetchMyPolls()),
    staleTime: 15_000,
  });
}

/** Tekil anket (detay/paylaşım ekranı). */
export function usePoll(pollId: string | undefined) {
  return useQuery<Poll | null>({
    queryKey: pollQueryKeys.detail(pollId ?? ''),
    queryFn: () => unwrap(fetchPoll(pollId!)),
    enabled: Boolean(pollId),
    staleTime: 15_000,
  });
}

/** Sahip/admin: oy verenler (istatistik ekranı). */
export function usePollVoters(pollId: string | undefined, enabled = true) {
  return useQuery<PollVoters>({
    queryKey: pollQueryKeys.voters(pollId ?? ''),
    queryFn: () => unwrap(fetchPollVoters(pollId!)),
    enabled: enabled && Boolean(pollId),
    staleTime: 15_000,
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
      void queryClient.invalidateQueries({ queryKey: pollQueryKeys.mine });
      void queryClient.invalidateQueries({ queryKey: pollQueryKeys.active });
    },
  });
}

/** Sahip/admin: anket düzenleme. */
export function usePollUpdate() {
  const queryClient = useQueryClient();
  return useMutation<Poll, Error, { pollId: string; input: PollUpdateInput }>({
    mutationFn: ({ pollId, input }) => unwrap(updatePoll(pollId, input)),
    onSuccess: (poll) => {
      queryClient.setQueryData<Poll>(pollQueryKeys.detail(poll.id), poll);
      queryClient.setQueriesData<Poll[]>({ queryKey: pollQueryKeys.mine }, (list) =>
        list?.map((item) => (item.id === poll.id ? poll : item)),
      );
      queryClient.setQueriesData<Poll[]>({ queryKey: pollQueryKeys.active }, (list) =>
        list?.map((item) => (item.id === poll.id ? poll : item)),
      );
      void queryClient.invalidateQueries({ queryKey: pollQueryKeys.admin });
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
      void queryClient.invalidateQueries({ queryKey: pollQueryKeys.mine });
      if (variables.action === 'delete') {
        queryClient.removeQueries({ queryKey: pollQueryKeys.detail(variables.pollId) });
        queryClient.removeQueries({ queryKey: pollQueryKeys.voters(variables.pollId) });
        queryClient.setQueryData<Poll[]>(pollQueryKeys.admin, (list) =>
          list?.filter((item) => item.id !== variables.pollId),
        );
      } else {
        void queryClient.invalidateQueries({ queryKey: pollQueryKeys.detail(variables.pollId) });
      }
    },
  });
}
