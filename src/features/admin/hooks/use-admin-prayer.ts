import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '@/utils/result';

import * as svc from '../services/prayer-admin-service';
import type { PrayerAudioSaveInput, PrayerSettingsInput } from '../services/prayer-admin-service';

export const prayerAdminKeys = {
  all: ['admin', 'prayer'] as const,
  overview: ['admin', 'prayer', 'overview'] as const,
  audio: ['admin', 'prayer', 'audio'] as const,
};

export function usePrayerOverview() {
  return useQuery({
    queryKey: prayerAdminKeys.overview,
    queryFn: async () => unwrap(await svc.fetchPrayerOverview()),
    staleTime: 30_000,
  });
}

export function usePrayerAudioList() {
  return useQuery({
    queryKey: prayerAdminKeys.audio,
    queryFn: async () => unwrap(await svc.fetchPrayerAudioList()),
    staleTime: 15_000,
  });
}

export function usePrayerAudioMutations() {
  const queryClient = useQueryClient();
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: prayerAdminKeys.all });
  };
  return {
    save: useMutation({
      mutationFn: (input: PrayerAudioSaveInput) => unwrap(svc.savePrayerAudio(input)),
      onSuccess: invalidate,
    }),
    remove: useMutation({
      mutationFn: ({ id, reason }: { id: string; reason: string }) =>
        unwrap(svc.deletePrayerAudio(id, reason)),
      onSuccess: invalidate,
    }),
    setDefault: useMutation({
      mutationFn: ({ id, reason }: { id: string; reason: string }) =>
        unwrap(svc.setDefaultPrayerAudio(id, reason)),
      onSuccess: invalidate,
    }),
    setSettings: useMutation({
      mutationFn: ({ input, reason }: { input: PrayerSettingsInput; reason: string }) =>
        unwrap(svc.setPrayerSettings(input, reason)),
      onSuccess: invalidate,
    }),
  };
}
