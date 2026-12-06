import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '@/utils/result';

import * as help from '../services/help-service';
import type { HelpCreateInput, HelpDiscoverFilters } from '../types';

export function useHelpStats(enabled = true) {
  return useQuery({
    queryKey: help.helpQueryKeys.stats,
    queryFn: () => unwrap(help.getHelpStats()),
    enabled,
    staleTime: 60_000,
  });
}

/** Yakındaki / filtreli çağrılar — imleç sayfalaması. */
export function useHelpDiscover(filters: HelpDiscoverFilters, enabled = true) {
  return useInfiniteQuery({
    queryKey: help.helpQueryKeys.discover(filters),
    queryFn: ({ pageParam }) =>
      unwrap(help.discoverHelpRequests(filters, pageParam ?? null)),
    initialPageParam: null as { at: string; id: string } | null,
    getNextPageParam: (page) =>
      page.next_cursor && page.next_cursor_id
        ? { at: page.next_cursor, id: page.next_cursor_id }
        : null,
    enabled,
    staleTime: 20_000,
  });
}

export function useHelpRequest(id: string | null, enabled = true) {
  return useQuery({
    queryKey: help.helpQueryKeys.detail(id ?? 'none'),
    queryFn: () => unwrap(help.getHelpRequest(id!)),
    enabled: enabled && Boolean(id),
    staleTime: 10_000,
  });
}

export function useHelpTimeline(id: string | null, enabled = true) {
  return useQuery({
    queryKey: help.helpQueryKeys.timeline(id ?? 'none'),
    queryFn: () => unwrap(help.getHelpTimeline(id!)),
    enabled: enabled && Boolean(id),
    staleTime: 15_000,
  });
}

export function useMyHelpRequests(scope: 'active' | 'done' | 'cancelled' | 'all' = 'active') {
  return useQuery({
    queryKey: help.helpQueryKeys.myRequests(scope),
    queryFn: () => unwrap(help.getMyHelpRequests(scope)),
    staleTime: 15_000,
  });
}

export function useMyHelpOffers(scope: 'active' | 'done' | 'all' = 'all') {
  return useQuery({
    queryKey: help.helpQueryKeys.myOffers(scope),
    queryFn: () => unwrap(help.getMyHelpOffers(scope)),
    staleTime: 15_000,
  });
}

/** Oturumdaki kullanıcının admin izin listesi (yoksa boş dizi). */
export function useHelpAdminPerms(enabled = true) {
  return useQuery({
    queryKey: ['help', 'my-admin-perms'] as const,
    queryFn: () => unwrap(help.helpMyAdminPermissions()),
    enabled,
    staleTime: 60_000,
  });
}

export function useHelpNotices(enabled = true) {
  return useQuery({
    queryKey: help.helpQueryKeys.notices,
    queryFn: () => unwrap(help.getHelpNotices()),
    enabled,
    staleTime: 60_000,
  });
}

function useInvalidateHelp() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['help'] });
  };
}

export function useCreateHelpRequest() {
  const invalidate = useInvalidateHelp();
  return useMutation({
    mutationFn: (input: HelpCreateInput) => unwrap(help.createHelpRequest(input)),
    onSuccess: invalidate,
  });
}

export function useCreateHelpOffer(requestId: string) {
  const invalidate = useInvalidateHelp();
  return useMutation({
    mutationFn: (input: {
      kind: string;
      message?: string;
      eta_minutes?: number | null;
      contact_pref?: string;
    }) => unwrap(help.createHelpOffer(requestId, input)),
    onSuccess: invalidate,
  });
}

export function useRespondHelpOffer() {
  const invalidate = useInvalidateHelp();
  return useMutation({
    mutationFn: ({ offerId, action }: { offerId: string; action: 'accept' | 'decline' }) =>
      unwrap(help.respondHelpOffer(offerId, action)),
    onSuccess: invalidate,
  });
}

export function useWithdrawHelpOffer() {
  const invalidate = useInvalidateHelp();
  return useMutation({
    mutationFn: (offerId: string) => unwrap(help.withdrawHelpOffer(offerId)),
    onSuccess: invalidate,
  });
}

export function useCancelHelpRequest() {
  const invalidate = useInvalidateHelp();
  return useMutation({
    mutationFn: (requestId: string) => unwrap(help.cancelHelpRequest(requestId)),
    onSuccess: invalidate,
  });
}

export function useReopenHelpRequest() {
  const invalidate = useInvalidateHelp();
  return useMutation({
    mutationFn: (requestId: string) => unwrap(help.reopenHelpRequest(requestId)),
    onSuccess: invalidate,
  });
}

export function useUpdateHelpRequest() {
  const invalidate = useInvalidateHelp();
  return useMutation({
    mutationFn: ({
      requestId,
      patch,
    }: {
      requestId: string;
      patch: Parameters<typeof help.updateHelpRequest>[1];
    }) => unwrap(help.updateHelpRequest(requestId, patch)),
    onSuccess: invalidate,
  });
}

export function useDeleteHelpRequest() {
  const invalidate = useInvalidateHelp();
  return useMutation({
    mutationFn: (requestId: string) => unwrap(help.deleteHelpRequest(requestId)),
    onSuccess: invalidate,
  });
}

/** Uygulama içi admin moderasyonu — çağrı silme + kullanıcı yaptırımı. */
export function useHelpAdminModeration() {
  const invalidate = useInvalidateHelp();
  const requestAction = useMutation({
    mutationFn: ({
      requestId,
      action,
      reason,
    }: {
      requestId: string;
      action: Parameters<typeof help.helpAdminRequestAction>[1];
      reason?: string;
    }) => unwrap(help.helpAdminRequestAction(requestId, action, reason)),
    onSuccess: invalidate,
  });
  const requestDelete = useMutation({
    mutationFn: ({ requestId, reason }: { requestId: string; reason?: string }) =>
      unwrap(help.helpAdminRequestDelete(requestId, reason)),
    onSuccess: invalidate,
  });
  const userAction = useMutation({
    mutationFn: ({
      userId,
      action,
      reason,
      days,
    }: {
      userId: string;
      action: 'warn' | 'suspend' | 'ban' | 'restrict';
      reason: string;
      days?: number | null;
    }) => unwrap(help.helpAdminUserAction(userId, action, reason, days)),
  });
  return { requestAction, requestDelete, userAction };
}

export function useConfirmHelpRequest() {
  const invalidate = useInvalidateHelp();
  return useMutation({
    mutationFn: ({
      requestId,
      role,
      outcome = 'resolved',
    }: {
      requestId: string;
      role: 'requester' | 'helper';
      outcome?: 'resolved' | 'still_needed';
    }) => unwrap(help.confirmHelpRequest(requestId, role, outcome)),
    onSuccess: invalidate,
  });
}

export function useSubmitHelpReview() {
  const invalidate = useInvalidateHelp();
  return useMutation({
    mutationFn: ({
      requestId,
      helped,
      rating,
      comment,
    }: {
      requestId: string;
      helped: boolean;
      rating?: number | null;
      comment?: string | null;
    }) => unwrap(help.submitHelpReview(requestId, { helped, rating, comment })),
    onSuccess: invalidate,
  });
}
