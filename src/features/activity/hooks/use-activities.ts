import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useScreenActive } from '@/hooks/use-screen-active';

import type { ActivityEntry, ActivitySort } from '../types';
import {
  cancelJoin,
  createActivity,
  endActivity,
  joinActivity,
  listActivities,
  listJoinRequests,
  listMyActivities,
  listVenuePeople,
  respondJoinRequest,
} from '../services/activity-service';
import type { ActivityDuration, ActivityItem } from '../types';

export const activityKeys = {
  all: ['activity'] as const,
  list: (sort: ActivitySort) => ['activity', 'list', sort] as const,
  mine: ['activity', 'mine'] as const,
  joins: (postId: string) => ['activity', 'joins', postId] as const,
  venue: (placeId: string) => ['activity', 'venue', placeId] as const,
};

export function useActivities(sort: ActivitySort = 'new', coords?: { lat: number; lng: number } | null) {
  // Ekran arkasındayken dakikalık tazeleme çalışmasın.
  const active = useScreenActive();
  return useInfiniteQuery({
    queryKey: activityKeys.list(sort),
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
  });
}

/** Mekân sayfasındaki "şu an burada" bölümü: görünür aktif check-in'ler. */
export function useVenuePeople(placeId: string | null, enabled = true) {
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
    refetchInterval: active ? 60_000 : false,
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
