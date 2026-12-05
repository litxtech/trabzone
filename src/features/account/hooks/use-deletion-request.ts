import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '@/utils/result';

import {
  adminAccountRestore,
  adminDeletedAccountDetail,
  adminDeletedAccountsList,
  adminFetchDeletionRequests,
  adminUpdateDeletionRequest,
  createDeletionRequest,
  executeDeletionRequest,
  fetchDeletionRequestStatus,
  type AdminDeletionRequest,
  type DeletedAccountArchive,
  type DeletionRequestReceipt,
  type DeletionRequestStatus,
} from '../services/deletion-request-service';

export const deletionAdminKeys = {
  list: (status: string | null, search: string) =>
    ['deletion-requests', 'admin', status, search] as const,
};

export function useCreateDeletionRequest() {
  return useMutation<DeletionRequestReceipt, Error, { email: string; reason?: string | null }>({
    mutationFn: async (input) => unwrap(await createDeletionRequest(input)),
  });
}

export function useDeletionRequestStatus() {
  return useMutation<DeletionRequestStatus, Error, { requestNo: string; email: string }>({
    mutationFn: async (input) => unwrap(await fetchDeletionRequestStatus(input)),
  });
}

export function useAdminDeletionRequests(input: {
  status: string | null;
  search: string;
  enabled?: boolean;
}) {
  return useQuery<AdminDeletionRequest[], Error>({
    queryKey: deletionAdminKeys.list(input.status, input.search),
    queryFn: async () =>
      unwrap(
        await adminFetchDeletionRequests({ status: input.status, search: input.search }),
      ),
    staleTime: 20_000,
    enabled: input.enabled ?? true,
  });
}

export function useAdminUpdateDeletionRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      id: string;
      status: 'received' | 'processing' | 'completed' | 'failed';
      note?: string | null;
      verifyIdentity?: boolean | null;
    }) => unwrap(await adminUpdateDeletionRequest(input)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['deletion-requests', 'admin'] });
    },
  });
}

/**
 * Talebi gerçekten uygular: hedef kullanıcının medyası (R2 + eski Storage
 * nesneleri) temizlenir, ardından profil/hesap sunucuda kalıcı olarak silinir.
 * Yalnızca kimliği doğrulanmış talepler için çalışır.
 */
export function useExecuteDeletionRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { id: string; userId: string | null }) =>
      unwrap(await executeDeletionRequest(input)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['deletion-requests', 'admin'] });
    },
  });
}

export function useAdminDeletedAccounts(search?: string) {
  return useQuery<DeletedAccountArchive[], Error>({
    queryKey: ['deletion-requests', 'admin', 'archive', search ?? ''],
    queryFn: async () => unwrap(await adminDeletedAccountsList({ search })),
  });
}

export function useAdminAccountRestore() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (userId: string) => unwrap(await adminAccountRestore(userId)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['deletion-requests', 'admin'] });
    },
  });
}

export function useAdminDeletedAccountDetail(userId: string | null) {
  return useQuery({
    queryKey: ['deletion-requests', 'admin', 'archive-detail', userId],
    enabled: Boolean(userId),
    queryFn: async () => unwrap(await adminDeletedAccountDetail(userId as string)),
  });
}
