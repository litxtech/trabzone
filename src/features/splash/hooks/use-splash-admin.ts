import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '@/utils/result';

import * as service from '../services/splash-service';
import type { SplashContent, SplashContentRow, SplashTransition } from '../types';

export const splashAdminKeys = {
  all: ['admin', 'splash'] as const,
  list: ['admin', 'splash', 'list'] as const,
};

export function useAdminSplashList(enabled = true) {
  return useQuery({
    queryKey: splashAdminKeys.list,
    queryFn: async () => unwrap(await service.adminSplashList()),
    enabled,
    staleTime: 15_000,
  });
}

export function useAdminSplashSave() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: Parameters<typeof service.adminSplashSave>[0]) =>
      unwrap(await service.adminSplashSave(input)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: splashAdminKeys.all });
    },
  });
}

export function useAdminSplashPublish() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: { id: string; reason?: string | null }) =>
      unwrap(await service.adminSplashPublish(input.id, input.reason)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: splashAdminKeys.all });
    },
  });
}

export function useAdminSplashArchive() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: { id: string; reason?: string | null }) =>
      unwrap(await service.adminSplashArchive(input.id, input.reason)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: splashAdminKeys.all });
    },
  });
}

export function useAdminSplashDelete() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: { id: string; reason?: string | null }) =>
      unwrap(await service.adminSplashDelete(input.id, input.reason)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: splashAdminKeys.all });
    },
  });
}

export type { SplashContent, SplashContentRow, SplashTransition };
