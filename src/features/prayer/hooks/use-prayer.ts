import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useSession } from '@/stores/auth-store';
import { unwrap } from '@/utils/result';

import {
  fetchPrayerMonth,
  fetchPrayerPrefs,
  logPrayerNotification,
  savePrayerPrefs,
  type PrayerTimesQuery,
} from '../services/prayer-service';
import type { PrayerPrefsInput } from '../types';

export const prayerQueryKeys = {
  prefs: ['prayer', 'prefs'] as const,
  month: (q: PrayerTimesQuery) => ['prayer', 'month', q.lat, q.lng, q.year, q.month] as const,
};

export function usePrayerPrefs(enabled = true) {
  const session = useSession();
  return useQuery({
    queryKey: prayerQueryKeys.prefs,
    queryFn: () => unwrap(fetchPrayerPrefs()),
    enabled: enabled && Boolean(session?.user?.id),
    staleTime: 60_000,
  });
}

export function useSavePrayerPrefs() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: PrayerPrefsInput) => unwrap(savePrayerPrefs(input)),
    onSuccess: (prefs) => {
      queryClient.setQueryData(prayerQueryKeys.prefs, prefs);
    },
  });
}

export function usePrayerMonth(query: PrayerTimesQuery | null) {
  return useQuery({
    queryKey: query ? prayerQueryKeys.month(query) : ['prayer', 'month', 'none'],
    queryFn: () => unwrap(fetchPrayerMonth(query!)),
    enabled: query !== null,
    staleTime: 6 * 60 * 60 * 1000,
    retry: 1,
  });
}

export function useLogPrayerNotification() {
  return useMutation({
    mutationFn: ({ prayer, firedAt }: { prayer: string; firedAt?: Date }) =>
      unwrap(logPrayerNotification(prayer, firedAt)),
  });
}
