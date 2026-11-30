import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { VideoSort, VideoVisibility } from '../types';
import {
  addVideoComment,
  deleteVideo,
  deleteVideoComment,
  editVideoComment,
  getVideo,
  fetchVideoLikers,
  fetchVideoViewers,
  getVideoStats,
  listMyVideos,
  listVideoComments,
  listVideos,
  shareVideo,
  toggleVideoLike,
  toggleVideoSave,
  updateVideo,
} from '../services/video-service';

export const videoKeys = {
  all: ['videos'] as const,
  list: (sort: VideoSort, category: string | null, query: string | null) =>
    ['videos', 'list', sort, category, query] as const,
  detail: (id: string) => ['videos', 'detail', id] as const,
  mine: ['videos', 'mine'] as const,
  comments: (id: string) => ['videos', 'comments', id] as const,
  stats: (id: string) => ['videos', 'stats', id] as const,
  likers: (id: string) => ['videos', 'likers', id] as const,
  viewers: (id: string) => ['videos', 'viewers', id] as const,
};

export function useVideos(input: {
  sort?: VideoSort;
  category?: string | null;
  query?: string | null;
  author?: string | null;
  limit?: number;
}) {
  const sort = input.sort ?? 'recommended';
  const category = input.category ?? null;
  const query = input.query ?? null;
  return useInfiniteQuery({
    queryKey: videoKeys.list(sort, category, query),
    queryFn: async ({ pageParam }) => {
      const result = await listVideos({
        sort,
        category,
        query,
        author: input.author ?? null,
        cursor: pageParam,
        limit: input.limit ?? 20,
      });
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    initialPageParam: 0,
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    staleTime: 60_000,
  });
}

export function useVideo(videoId: string | null) {
  return useQuery({
    queryKey: videoKeys.detail(videoId ?? 'none'),
    enabled: !!videoId,
    queryFn: async () => {
      const result = await getVideo(videoId as string);
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    staleTime: 30_000,
  });
}

export function useMyVideos() {
  return useInfiniteQuery({
    queryKey: videoKeys.mine,
    queryFn: async ({ pageParam }) => {
      const result = await listMyVideos({ cursor: pageParam, limit: 20 });
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    initialPageParam: 0,
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    staleTime: 60_000,
  });
}

export function useVideoComments(videoId: string | null, enabled = true) {
  return useQuery({
    queryKey: videoKeys.comments(videoId ?? 'none'),
    enabled: enabled && !!videoId,
    queryFn: async () => {
      const result = await listVideoComments({ videoId: videoId as string });
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    staleTime: 30_000,
  });
}

export function useVideoLikers(videoId: string | null, enabled = true) {
  return useQuery({
    queryKey: videoKeys.likers(videoId ?? 'none'),
    queryFn: async () => {
      const result = await fetchVideoLikers(videoId as string);
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    enabled: enabled && !!videoId,
    staleTime: 30_000,
  });
}

export function useVideoViewers(videoId: string | null, enabled = true) {
  return useQuery({
    queryKey: videoKeys.viewers(videoId ?? 'none'),
    queryFn: async () => {
      const result = await fetchVideoViewers(videoId as string);
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    enabled: enabled && !!videoId,
    staleTime: 30_000,
  });
}

export function useVideoStats(videoId: string | null, enabled = true) {
  return useQuery({
    queryKey: videoKeys.stats(videoId ?? 'none'),
    enabled: enabled && !!videoId,
    queryFn: async () => {
      const result = await getVideoStats(videoId as string);
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    staleTime: 30_000,
  });
}

function useInvalidate() {
  const queryClient = useQueryClient();
  return (videoId?: string) => {
    void queryClient.invalidateQueries({ queryKey: videoKeys.all });
    if (videoId) {
      void queryClient.invalidateQueries({ queryKey: videoKeys.comments(videoId) });
    }
  };
}

export function useToggleVideoLike() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (videoId: string) => {
      const result = await toggleVideoLike(videoId);
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    onSuccess: (_data, videoId) => invalidate(videoId),
  });
}

export function useToggleVideoSave() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (videoId: string) => {
      const result = await toggleVideoSave(videoId);
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    onSuccess: (_data, videoId) => invalidate(videoId),
  });
}

export function useShareVideo() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (videoId: string) => {
      const result = await shareVideo(videoId);
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    onSuccess: (_data, videoId) => invalidate(videoId),
  });
}

export function useAddVideoComment() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (input: { videoId: string; body: string; parentId?: string | null }) => {
      const result = await addVideoComment(input);
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    onSuccess: (_data, input) => invalidate(input.videoId),
  });
}

export function useEditVideoComment() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (input: { commentId: string; videoId: string; body: string }) => {
      const result = await editVideoComment({ commentId: input.commentId, body: input.body });
      if (!result.ok) {
        throw result.error;
      }
    },
    onSuccess: (_data, input) => invalidate(input.videoId),
  });
}

export function useDeleteVideoComment() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (input: { commentId: string; videoId: string }) => {
      const result = await deleteVideoComment(input.commentId);
      if (!result.ok) {
        throw result.error;
      }
    },
    onSuccess: (_data, input) => invalidate(input.videoId),
  });
}

export function useUpdateVideo() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (input: {
      videoId: string;
      title?: string;
      description?: string | null;
      coverPath?: string | null;
      category?: string;
      tags?: string[];
      visibility?: VideoVisibility;
      commentsLocked?: boolean;
    }) => {
      const result = await updateVideo(input);
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    onSuccess: (_data, input) => invalidate(input.videoId),
  });
}

export function useDeleteVideo() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (videoId: string) => {
      const result = await deleteVideo(videoId);
      if (!result.ok) {
        throw result.error;
      }
    },
    onSuccess: () => invalidate(),
  });
}
