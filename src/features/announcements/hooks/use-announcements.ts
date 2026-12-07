import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '@/utils/result';

import {
  announcementQueryKeys,
  fetchAnnouncementDetail,
  fetchAnnouncements,
  fetchAnnouncementsUnreadCount,
  setAnnouncementState,
  trackAnnouncement,
} from '../services/announcements-service';

export function useAnnouncements(tab: 'all' | 'unread' | 'saved' = 'all') {
  return useInfiniteQuery({
    queryKey: announcementQueryKeys.list(tab),
    queryFn: ({ pageParam }) => unwrap(fetchAnnouncements(pageParam, 20, tab)),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.has_more ? last.next_cursor : undefined),
    staleTime: 30_000,
  });
}

export function useAnnouncementsUnreadCount() {
  return useQuery({
    queryKey: announcementQueryKeys.unread,
    queryFn: () => unwrap(fetchAnnouncementsUnreadCount()),
    staleTime: 30_000,
  });
}

export function useAnnouncementDetail(id: string | undefined) {
  return useQuery({
    queryKey: announcementQueryKeys.detail(id ?? 'none'),
    queryFn: () => unwrap(fetchAnnouncementDetail(id as string)),
    enabled: Boolean(id),
    staleTime: 60_000,
  });
}

function useInvalidateAnnouncements() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['announcements'] });
  };
}

export function useTrackAnnouncement(id: string | undefined) {
  return useMutation({
    mutationFn: (input: {
      event: 'read' | 'completed' | 'link_click' | 'shared' | 'feedback';
      linkKey?: string;
      linkUrl?: string;
      meta?: Record<string, unknown>;
    }) => unwrap(trackAnnouncement(id as string, input.event, input)),
  });
}

export function useAnnouncementState(id: string | undefined) {
  const invalidate = useInvalidateAnnouncements();
  return useMutation({
    mutationFn: (state: { favorite?: boolean; hidden?: boolean; unread?: boolean }) =>
      unwrap(setAnnouncementState(id as string, state)),
    onSettled: invalidate,
  });
}
