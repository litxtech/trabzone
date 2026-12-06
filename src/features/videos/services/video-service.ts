import AsyncStorage from '@react-native-async-storage/async-storage';

import { r2PublicUrl } from '@/features/media/r2-service';
import { rpcError } from '@/services/rpc';
import { appError } from '@/services/errors';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

import { VIDEO_BUCKET } from '../constants';
import type {
  VideoCard,
  VideoComment,
  VideoDetail,
  VideoListResult,
  VideoSort,
  VideoSource,
  VideoStats,
  VideoVisibility,
} from '../types';

/** R2 public adresi; görünürlük koruması route düzeyinde uygulanır. */
export function videoFileUrl(video: { storage_bucket?: string; video_path: string }): string | null {
  return r2PublicUrl(video.storage_bucket || VIDEO_BUCKET, video.video_path);
}

export function videoCoverUrl(video: { storage_bucket?: string; cover_path?: string | null }): string | null {
  if (!video.cover_path) {
    return null;
  }
  return r2PublicUrl(video.storage_bucket || VIDEO_BUCKET, video.cover_path);
}

const VIEWER_KEY_STORAGE = 'video-viewer-key';
let cachedViewerKey: string | null = null;

/**
 * Oturumsuz izleyiciler için tekil anahtar. Girişli kullanıcıda sunucu
 * auth.uid() kullanır; bu anahtar yalnızca anonim izlenmeleri gruplar.
 * Cihaz parmak izi değildir — rastgele UUID, kişisel veri taşımaz.
 */
export async function getViewerKey(): Promise<string> {
  if (cachedViewerKey) {
    return cachedViewerKey;
  }
  try {
    const stored = await AsyncStorage.getItem(VIEWER_KEY_STORAGE);
    if (stored) {
      cachedViewerKey = stored;
      return stored;
    }
    const generated = `anon-${crypto.randomUUID()}`;
    cachedViewerKey = generated;
    void AsyncStorage.setItem(VIEWER_KEY_STORAGE, generated).catch(() => undefined);
    return generated;
  } catch {
    cachedViewerKey = `anon-${Date.now()}`;
    return cachedViewerKey;
  }
}

export async function createVideo(input: {
  title: string;
  description?: string | null;
  videoPath: string;
  coverPath?: string | null;
  durationMs?: number | null;
  width?: number | null;
  height?: number | null;
  sizeBytes?: number | null;
  visibility?: VideoVisibility;
  category?: string;
  tags?: string[];
}): Promise<Result<VideoCard>> {
  const { data, error } = await supabase.rpc('video_create', {
    p_title: input.title,
    p_description: input.description ?? null,
    p_video_path: input.videoPath,
    p_cover_path: input.coverPath ?? null,
    p_duration_ms: input.durationMs ?? null,
    p_width: input.width ?? null,
    p_height: input.height ?? null,
    p_size_bytes: input.sizeBytes ?? null,
    p_visibility: input.visibility ?? 'public',
    p_category: input.category ?? 'other',
    p_tags: input.tags ?? [],
    p_status: 'ready',
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as VideoCard);
}

export async function listVideos(input: {
  sort?: VideoSort;
  category?: string | null;
  query?: string | null;
  author?: string | null;
  cursor?: number | null;
  limit?: number;
}): Promise<Result<VideoListResult>> {
  const { data, error } = await supabase.rpc('video_list', {
    p_sort: input.sort ?? 'recommended',
    p_category: input.category ?? null,
    p_query: input.query ?? null,
    p_author: input.author ?? null,
    p_cursor: input.cursor ?? 0,
    p_limit: input.limit ?? 20,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const row = (data ?? {}) as { items?: VideoCard[]; next_cursor?: number | null };
  return ok({ items: row.items ?? [], next_cursor: row.next_cursor ?? null });
}

export async function getVideo(videoId: string): Promise<Result<VideoDetail>> {
  const { data, error } = await supabase.rpc('video_get', { p_video_id: videoId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as VideoDetail);
}

export async function listMyVideos(input: {
  cursor?: number | null;
  limit?: number;
}): Promise<Result<VideoListResult>> {
  const { data, error } = await supabase.rpc('video_mine', {
    p_cursor: input.cursor ?? 0,
    p_limit: input.limit ?? 20,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const row = (data ?? {}) as { items?: VideoCard[]; next_cursor?: number | null };
  return ok({ items: row.items ?? [], next_cursor: row.next_cursor ?? null });
}

export async function toggleVideoLike(videoId: string): Promise<Result<{ liked: boolean; like_count: number }>> {
  const { data, error } = await supabase.rpc('video_toggle_like', { p_video_id: videoId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as { liked: boolean; like_count: number });
}

export async function toggleVideoSave(videoId: string): Promise<Result<{ saved: boolean; save_count: number }>> {
  const { data, error } = await supabase.rpc('video_toggle_save', { p_video_id: videoId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as { saved: boolean; save_count: number });
}

export async function shareVideo(videoId: string): Promise<Result<{ share_count: number }>> {
  const { data, error } = await supabase.rpc('video_share', { p_video_id: videoId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as { share_count: number });
}

export async function listVideoComments(input: {
  videoId: string;
  cursor?: string | null;
  limit?: number;
}): Promise<Result<{ items: VideoComment[]; has_more: boolean }>> {
  const { data, error } = await supabase.rpc('video_list_comments', {
    p_video_id: input.videoId,
    p_cursor: input.cursor ?? null,
    p_limit: input.limit ?? 50,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const row = (data ?? {}) as { items?: VideoComment[]; has_more?: boolean };
  return ok({ items: row.items ?? [], has_more: row.has_more ?? false });
}

export async function addVideoComment(input: {
  videoId: string;
  body: string;
  parentId?: string | null;
}): Promise<Result<VideoComment>> {
  const { data, error } = await supabase.rpc('video_add_comment', {
    p_video_id: input.videoId,
    p_body: input.body,
    p_parent: input.parentId ?? null,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as VideoComment);
}

export async function editVideoComment(input: {
  commentId: string;
  body: string;
}): Promise<Result<null>> {
  const { error } = await supabase.rpc('video_edit_comment', {
    p_comment_id: input.commentId,
    p_body: input.body,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function deleteVideoComment(commentId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('video_delete_comment', { p_comment_id: commentId });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function updateVideo(input: {
  videoId: string;
  title?: string;
  description?: string | null;
  coverPath?: string | null;
  category?: string;
  tags?: string[];
  visibility?: VideoVisibility;
  commentsLocked?: boolean;
}): Promise<Result<VideoCard>> {
  const { data, error } = await supabase.rpc('video_update', {
    p_video_id: input.videoId,
    p_title: input.title ?? null,
    p_description: input.description ?? null,
    p_cover_path: input.coverPath ?? null,
    p_category: input.category ?? null,
    p_tags: input.tags ?? null,
    p_visibility: input.visibility ?? null,
    p_comments_locked: input.commentsLocked ?? null,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as VideoCard);
}

export async function deleteVideo(videoId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('video_delete', { p_video_id: videoId });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function getVideoStats(videoId: string): Promise<Result<VideoStats>> {
  const { data, error } = await supabase.rpc('video_stats', { p_video_id: videoId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as VideoStats);
}

/**
 * Oynatma başladığında bir kez çağrılır. Sunucu 4 saatlik pencerede aynı
 * izleyiciyi tekrar saymaz; kartın görünmesi tek başına sayılmaz.
 */
export function startVideoView(videoId: string, source: VideoSource): void {
  void getViewerKey().then((viewerKey) => {
    supabase
      .rpc('video_view_start', {
        p_video_id: videoId,
        p_viewer_key: viewerKey,
        p_source: source,
      })
      .then(() => undefined);
  });
}

/** İzleme sinyali; delta sunucuda 30 sn ile sınırlanır. */
export function pingVideoWatch(videoId: string, positionMs: number, deltaSeconds: number): void {
  void getViewerKey().then((viewerKey) => {
    supabase
      .rpc('video_watch_ping', {
        p_video_id: videoId,
        p_viewer_key: viewerKey,
        p_position_ms: Math.max(0, Math.round(positionMs)),
        p_delta_seconds: Math.max(0, Math.round(deltaSeconds)),
      })
      .then(() => undefined);
  });
}

export type VideoLiker = {
  user_id: string;
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  avatar_path: string | null;
  city: string | null;
  is_verified: boolean;
  is_supporter?: boolean;
  is_founder?: boolean;
  liked_at: string;
};

export async function fetchVideoLikers(videoId: string): Promise<Result<VideoLiker[]>> {
  const { data, error } = await supabase.rpc('video_likers', { p_video_id: videoId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(((data as { items?: VideoLiker[] } | null)?.items ?? []) as VideoLiker[]);
}

export type VideoViewer = {
  user_id: string;
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  avatar_path: string | null;
  is_verified?: boolean | null;
  viewed_at: string;
  /** Yalnızca yönetici sorgularında döner (0308). */
  watch_seconds?: number | null;
  completed?: boolean | null;
};

export async function fetchVideoViewers(videoId: string): Promise<Result<VideoViewer[]>> {
  const { data, error } = await supabase.rpc('video_viewers', { p_video_id: videoId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(((data as { items?: VideoViewer[] } | null)?.items ?? []) as VideoViewer[]);
}

export function videoNotFoundError(error: unknown) {
  return appError('not_found', error instanceof Error ? error.message : undefined);
}
