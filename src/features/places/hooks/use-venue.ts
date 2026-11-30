import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { Result } from '@/utils/result';

import {
  addVenueMedia,
  discoverVenues,
  fetchVenueDetail,
  fetchVenueMedia,
  fetchVenuePosts,
  fetchVenueStats,
  toggleVenueFollow,
} from '../services/venue-service';
import type { VenueDiscoveryMode } from '../types';

export function useVenueDetail(placeId: string | null, enabled = true) {
  return useQuery({
    queryKey: ['venue-detail', placeId],
    enabled: Boolean(placeId) && enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await fetchVenueDetail(placeId!);
      if (!res.ok) throw res.error;
      return res.data;
    },
  });
}

export function useVenueStats(placeId: string | null, enabled = true) {
  return useQuery({
    queryKey: ['venue-stats', placeId],
    enabled: Boolean(placeId) && enabled,
    staleTime: 300_000,
    queryFn: async () => {
      const res = await fetchVenueStats(placeId!);
      if (!res.ok) throw res.error;
      return res.data;
    },
  });
}

export function useVenueMedia(placeId: string | null, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['venue-media', placeId],
    enabled: Boolean(placeId) && enabled,
    staleTime: 60_000,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const res = await fetchVenueMedia(placeId!, pageParam);
      if (!res.ok) throw res.error;
      return res.data;
    },
    getNextPageParam: (last) => last.next_cursor,
  });
}

export function useVenuePosts(placeId: string | null, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['venue-posts', placeId],
    enabled: Boolean(placeId) && enabled,
    staleTime: 60_000,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const res = await fetchVenuePosts(placeId!, pageParam);
      if (!res.ok) throw res.error;
      return res.data;
    },
    getNextPageParam: (last) => last.next_cursor,
  });
}

export function useToggleVenueFollow(placeId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const res = await toggleVenueFollow(placeId);
      if (!res.ok) throw res.error;
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['venue-detail', placeId] });
    },
  });
}

export function useAddVenueMedia(placeId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      caption?: string | null;
      media: unknown[];
    }) => {
      const res: Result<{ post_id: string; photos: number }> = await addVenueMedia({
        placeId,
        caption: input.caption ?? null,
        media: input.media,
      });
      if (!res.ok) throw res.error;
      return res.data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['venue-media', placeId] });
      void queryClient.invalidateQueries({ queryKey: ['venue-detail', placeId] });
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
    },
  });
}

export function useVenueDiscovery(input: {
  lat?: number | null;
  lng?: number | null;
  mode: VenueDiscoveryMode;
  radiusM?: number;
  enabled?: boolean;
}) {
  return useQuery({
    queryKey: ['venue-discovery', input.mode, input.lat ?? null, input.lng ?? null, input.radiusM ?? null],
    enabled: input.enabled !== false,
    staleTime: 60_000,
    queryFn: async () => {
      const res = await discoverVenues({
        lat: input.lat ?? null,
        lng: input.lng ?? null,
        mode: input.mode,
        radiusM: input.radiusM ?? 10000,
      });
      if (!res.ok) throw res.error;
      return res.data;
    },
  });
}
