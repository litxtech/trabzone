import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '@/utils/result';
import {
  adminDeleteUpdateCampaign,
  adminFetchUpdateCampaigns,
  adminNotifyOutdatedUsers,
  adminResetUpdateCampaignInteractions,
  adminSaveUpdateCampaign,
  adminSetUpdateCampaignStatus,
  dismissUpdateCampaign,
  fetchActiveUpdateCampaign,
  postponeUpdateCampaign,
} from './update-service';
import { fetchReleaseNotesDraft, type ReleaseNotesDraftInput } from './release-notes-service';
import type { UpdateCampaignInput } from './types';

export const updateKeys = {
  active: ['updates', 'active'] as const,
  adminList: ['updates', 'admin', 'list'] as const,
};

/**
 * Uygulama açılışında ve arka plandan dönüşte çağrılan aktif güncelleme sorgusu.
 * Ekran değişimlerinde gereksiz istek atmaması için 5 dakikalık staleTime verilir.
 */
export function useActiveUpdateCampaign(enabled = true) {
  return useQuery({
    queryKey: updateKeys.active,
    queryFn: async () => unwrap(await fetchActiveUpdateCampaign()),
    enabled,
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
  });
}

export function useDismissUpdateCampaign() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (campaignId: string) => dismissUpdateCampaign(campaignId),
    onSuccess: () => {
      queryClient.setQueryData(updateKeys.active, null);
    },
  });
}

export function usePostponeUpdateCampaign() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ campaignId, postponeHours }: { campaignId: string; postponeHours: number }) =>
      postponeUpdateCampaign(campaignId, postponeHours),
    onSuccess: () => {
      queryClient.setQueryData(updateKeys.active, null);
    },
  });
}

// -----------------------------------------------------------------------------
// Admin Hooks
// -----------------------------------------------------------------------------

export function useAdminUpdateCampaigns() {
  return useQuery({
    queryKey: updateKeys.adminList,
    queryFn: async () => unwrap(await adminFetchUpdateCampaigns()),
    staleTime: 30 * 1000,
  });
}

export function useAdminSaveUpdateCampaign() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateCampaignInput) => unwrap(adminSaveUpdateCampaign(input)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: updateKeys.adminList });
      void queryClient.invalidateQueries({ queryKey: updateKeys.active });
    },
  });
}

export function useAdminSetUpdateCampaignStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      campaignId,
      status,
    }: {
      campaignId: string;
      status: 'draft' | 'published' | 'paused' | 'archived';
    }) => unwrap(adminSetUpdateCampaignStatus(campaignId, status)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: updateKeys.adminList });
      void queryClient.invalidateQueries({ queryKey: updateKeys.active });
    },
  });
}

export function useAdminNotifyOutdatedUsers() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (campaignId: string) => unwrap(adminNotifyOutdatedUsers(campaignId)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: updateKeys.adminList });
    },
  });
}

export function useAdminDeleteUpdateCampaign() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (campaignId: string) => unwrap(adminDeleteUpdateCampaign(campaignId)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: updateKeys.adminList });
      void queryClient.invalidateQueries({ queryKey: updateKeys.active });
    },
  });
}

export function useAdminResetUpdateCampaignInteractions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (campaignId: string) => unwrap(adminResetUpdateCampaignInteractions(campaignId)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: updateKeys.adminList });
      void queryClient.invalidateQueries({ queryKey: updateKeys.active });
    },
  });
}

/**
 * Sürüm kartı için AI yenilik notu taslağı üretir (release-notes edge
 * function). Sonucu yazmaz; admin panelinde düzenlenip ayrıca kaydedilir.
 */
export function useReleaseNotesDraft() {
  return useMutation({
    mutationFn: (input: ReleaseNotesDraftInput) => unwrap(fetchReleaseNotesDraft(input)),
  });
}
