import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

import type { ActivityPage, ActivityRef } from '../types';

export const MY_ACTIVITY_PAGE_SIZE = 40;

type PageRpc =
  | 'my_activity_comments'
  | 'my_activity_likes'
  | 'my_activity_saved'
  | 'my_activity_views'
  | 'my_activity_reposts';

async function fetchPage(rpc: PageRpc, limit: number, offset: number): Promise<Result<ActivityPage>> {
  const { data, error } = await supabase.rpc(rpc, { p_limit: limit, p_offset: offset });
  if (error) {
    return fail(rpcError(error));
  }
  const page = (data as ActivityPage | null) ?? { items: [], total: 0 };
  return ok({ items: page.items ?? [], total: page.total ?? 0 });
}

export const fetchMyComments = (limit: number, offset: number) =>
  fetchPage('my_activity_comments', limit, offset);

export const fetchMyLikes = (limit: number, offset: number) =>
  fetchPage('my_activity_likes', limit, offset);

export const fetchMySaved = (limit: number, offset: number) =>
  fetchPage('my_activity_saved', limit, offset);

export const fetchMyViews = (limit: number, offset: number) =>
  fetchPage('my_activity_views', limit, offset);

export const fetchMyReposts = (limit: number, offset: number) =>
  fetchPage('my_activity_reposts', limit, offset);

export type BulkResult = { removed: number; failed?: number };

/** Toplu beğeni geri alma; sunucu yalnızca çağıranın satırlarını siler. */
export async function bulkUnlike(items: ActivityRef[]): Promise<Result<BulkResult>> {
  const { data, error } = await supabase.rpc('my_activity_unlike', { p_items: items });
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data as BulkResult) ?? { removed: 0 });
}

export async function bulkUnsave(items: ActivityRef[]): Promise<Result<BulkResult>> {
  const { data, error } = await supabase.rpc('my_activity_unsave', { p_items: items });
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data as BulkResult) ?? { removed: 0 });
}

/** Yalnızca kendi yorumlarım; `id` yorum id'si (ref_id). */
export async function bulkDeleteComments(items: ActivityRef[]): Promise<Result<BulkResult>> {
  const { data, error } = await supabase.rpc('my_activity_delete_comments', { p_items: items });
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data as BulkResult) ?? { removed: 0 });
}

/** items null → tüm izleme geçmişi temizlenir. */
export async function bulkClearViews(items: ActivityRef[] | null): Promise<Result<BulkResult>> {
  const { data, error } = await supabase.rpc('my_activity_clear_views', { p_items: items });
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data as BulkResult) ?? { removed: 0 });
}

/** Kendi repost gönderilerini kaldırır (id = repost gönderi id'si). */
export async function bulkDeleteReposts(ids: string[]): Promise<Result<BulkResult>> {
  const { data, error } = await supabase.rpc('my_activity_delete_posts', { p_ids: ids });
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data as BulkResult) ?? { removed: 0 });
}

/** Tekli yorum düzenleme; post/reel ortak `comment_update`, video kendi RPC'si. */
export async function editComment(
  kind: 'post' | 'reel' | 'video',
  commentId: string,
  body: string,
): Promise<Result<null>> {
  const trimmed = body.trim();
  if (!trimmed) {
    return fail(rpcError({ message: 'invalid_comment' } as never));
  }
  if (kind === 'video') {
    const { error } = await supabase.rpc('video_edit_comment', {
      p_comment_id: commentId,
      p_body: trimmed,
    });
    if (error) {
      return fail(rpcError(error));
    }
    return ok(null);
  }
  const { error } = await supabase.rpc('comment_update', {
    p_content_type: kind,
    p_comment_id: commentId,
    p_body: trimmed,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}
