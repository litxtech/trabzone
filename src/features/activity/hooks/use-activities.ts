import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useScreenActive } from '@/hooks/use-screen-active';

import type { ActivityDuration, ActivityEntry, ActivityItem, ActivitySort } from '../types';
import {
  cancelJoin,
  createActivity,
  endActivity,
  fetchUserCheckinHistory,
  joinActivity,
  listActivities,
  listJoinRequests,
  listMyActivities,
  listVenuePeople,
  respondJoinRequest,
} from '../services/activity-service';


export const activityKeys = {
  all: ['activity'] as const,
  list: (sort: ActivitySort, coords?: { lat: number; lng: number } | null) =>
    [
      'activity',
      'list',
      sort,
      (coords?.lat ?? 0).toFixed(3),
      (coords?.lng ?? 0).toFixed(3),
    ] as const,
  mine: ['activity', 'mine'] as const,
  userHistory: (username: string) => ['activity', 'user-history', username] as const,
  joins: (postId: string) => ['activity', 'joins', postId] as const,
  venue: (placeId: string) => ['activity', 'venue', placeId] as const,
};

export function useActivities(
  sort: ActivitySort = 'new',
  coords?: { lat: number; lng: number } | null,
  options?: { enabled?: boolean },
) {
  // Ekran arkasındayken dakikalık tazeleme çalışmasın.
  const active = useScreenActive();
  return useInfiniteQuery({
    // Koordinat key'in parçası: haritada kamera kayınca 'nearby' listesi
    // eski merkezde kalmaz; keepPreviousData ile pinler tazelenirken
    // kaybolup geri gelmez.
    queryKey: activityKeys.list(sort, coords),
    queryFn: async ({ pageParam }) => {
      const result = await listActivities({
        sort,
        cursor: pageParam ?? null,
        lat: coords?.lat ?? null,
        lng: coords?.lng ?? null,
      });
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    // Aktiviteler dakikalar içinde eskir; kısa stale-time canlı tutar.
    staleTime: 30_000,
    refetchInterval: active ? 60_000 : false,
    placeholderData: keepPreviousData,
    enabled: options?.enabled ?? true,
  });
}

/**
 * Mekân sayfasındaki "şu an burada" bölümü: görünür aktif check-in'ler.
 * `pollMs`: detay ekranları 60 sn'de tazeler; feed'deki aktivite kartları
 * `false` geçer — kart başına sürekli RPC yerine mount'ta tek okuma yapılır
 * (aynı mekân queryKey üzerinden dedupe edilir; katıl/bitir mutasyonları
 * `activityKeys.all` invalidasyonuyla zaten tazeler).
 */
export function useVenuePeople(
  placeId: string | null,
  enabled = true,
  pollMs: number | false = 60_000,
) {
  // Ekran arkasındayken dakikalık tazeleme çalışmasın.
  const active = useScreenActive();
  return useQuery({
    queryKey: activityKeys.venue(placeId ?? 'none'),
    enabled: enabled && !!placeId,
    queryFn: async () => {
      const result = await listVenuePeople(placeId as string);
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    staleTime: 30_000,
    refetchInterval: pollMs === false ? false : active ? pollMs : false,
  });
}

/**
 * Profil Check-in sekmesi: hesabın görünür check-in geçmişi. 6'şarlık
 * sayfalar halinde gelir — sayfa sonuna yaklaşıldıkça `fetchNextPage` ile
 * bir sonraki grup istenir; tüm geçmiş tek seferde yüklenmez.
 */
const USER_HISTORY_PAGE = 6;

export function useUserCheckinHistory(username: string | null, enabled = true) {
  return useInfiniteQuery({
    queryKey: activityKeys.userHistory(username ?? 'none'),
    enabled: enabled && Boolean(username),
    queryFn: async ({ pageParam }) => {
      const result = await fetchUserCheckinHistory(
        username as string,
        USER_HISTORY_PAGE,
        pageParam,
      );
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    initialPageParam: 0,
    getNextPageParam: (page, pages) => {
      const loaded = pages.reduce((sum, item) => sum + item.items.length, 0);
      return loaded < page.total ? loaded : undefined;
    },
    staleTime: 60_000,
  });
}

export function useMyActivities() {
  return useQuery({
    queryKey: activityKeys.mine,
    queryFn: async () => {
      const result = await listMyActivities();
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    staleTime: 60_000,
  });
}

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: activityKeys.all });
    void queryClient.invalidateQueries({ queryKey: ['feed'] });
  };
}

export function useCreateActivity() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (input: {
      items: ActivityItem[];
      body?: string | null;
      media?: unknown[];
      visibility?: 'public' | 'followers';
      placeLabel?: string | null;
      placeLat?: number | null;
      placeLng?: number | null;
      shareLocation?: boolean;
      durationMinutes?: ActivityDuration | 0;
      placeId?: string | null;
      hideFromProfile?: boolean;
    }) => {
      const result = await createActivity(input);
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    onSuccess: invalidate,
  });
}

export function useEndActivity() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (postId: string) => {
      const result = await endActivity(postId);
      if (!result.ok) {
        throw result.error;
      }
    },
    onSuccess: invalidate,
  });
}

export function useJoinActivity() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (postId: string) => {
      const result = await joinActivity(postId);
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    onSuccess: invalidate,
  });
}

export function useCancelJoin() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (postId: string) => {
      const result = await cancelJoin(postId);
      if (!result.ok) {
        throw result.error;
      }
    },
    onSuccess: invalidate,
  });
}

export function useJoinRequests(postId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: activityKeys.joins(postId ?? 'none'),
    enabled: enabled && !!postId,
    queryFn: async () => {
      const result = await listJoinRequests(postId as string);
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
  });
}

export function useRespondJoin() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (input: { requestId: string; action: 'accept' | 'decline' }) => {
      const result = await respondJoinRequest(input.requestId, input.action);
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    onSuccess: invalidate,
  });
}

/** Aktivite kartına gömülü post'a beğeni/yorum yapıldığında listeyi tazeler. */
export function useTouchActivityList() {
  const queryClient = useQueryClient();
  return (entry: ActivityEntry) => {
    void entry;
    void queryClient.invalidateQueries({ queryKey: activityKeys.all });
  };
}
