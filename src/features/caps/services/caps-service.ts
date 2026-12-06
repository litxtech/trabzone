import { supabase } from '@/services/supabase/client';
import { rpcError } from '@/services/rpc';
import { fail, ok, type Result } from '@/utils/result';

import type {
  CapsAdminStats,
  CapsCategory,
  CapsCollection,
  CapsCommentsPage,
  CapsFeedPage,
  CapsPost,
  CapsSort,
  CapsTemplate,
  CapsTopUsedPost,
} from '../types';

export const capsQueryKeys = {
  categories: ['caps', 'categories'] as const,
  templates: (category: string | null) => ['caps', 'templates', category ?? 'all'] as const,
  template: (id: string) => ['caps', 'template', id] as const,
  feed: (sort: CapsSort, category: string | null, query: string) =>
    ['caps', 'feed', sort, category ?? 'all', query] as const,
  detail: (id: string) => ['caps', 'detail', id] as const,
  comments: (id: string) => ['caps', 'comments', id] as const,
  mine: ['caps', 'mine'] as const,
  topUsed: ['caps', 'top-used'] as const,
  saved: ['caps', 'saved'] as const,
  userPosts: (authorId: string) => ['caps', 'user', authorId] as const,
  collections: ['caps', 'collections'] as const,
  collectionItems: (id: string) => ['caps', 'collection-items', id] as const,
  collectionIds: (postId: string) => ['caps', 'collection-ids', postId] as const,
  canManage: ['caps', 'can-manage'] as const,
  adminTemplates: ['caps', 'admin', 'templates'] as const,
  adminPosts: (status: string | null) => ['caps', 'admin', 'posts', status ?? 'all'] as const,
  adminStats: ['caps', 'admin', 'stats'] as const,
};

async function callCapsRpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<Result<T>> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as T);
}

// ---------------------------------------------------------------------------
// Kategoriler + şablonlar
// ---------------------------------------------------------------------------

export function fetchCapsCategories(): Promise<Result<CapsCategory[]>> {
  return callCapsRpc<CapsCategory[]>('caps_categories_list');
}

export function fetchCapsTemplates(
  category: string | null = null,
): Promise<Result<CapsTemplate[]>> {
  return callCapsRpc<CapsTemplate[]>('caps_templates_list', { p_category: category });
}

export function fetchCapsTemplate(id: string): Promise<Result<CapsTemplate | null>> {
  return callCapsRpc<CapsTemplate | null>('caps_template_get', { p_id: id });
}

// ---------------------------------------------------------------------------
// Akış + detay
// ---------------------------------------------------------------------------

export type CapsFeedParams = {
  sort?: CapsSort;
  category?: string | null;
  query?: string;
  authorId?: string;
  limit?: number;
  cursor?: string | null;
};

export function fetchCapsFeed(params: CapsFeedParams): Promise<Result<CapsFeedPage>> {
  return callCapsRpc<CapsFeedPage>('caps_feed', {
    p_limit: params.limit ?? 24,
    p_cursor: params.cursor ?? null,
    p_category: params.category ?? null,
    p_sort: params.sort ?? 'explore',
    p_query: params.query?.trim() ? params.query.trim() : null,
    p_author: params.authorId ?? null,
  });
}

export function fetchCapsPost(id: string): Promise<Result<CapsPost>> {
  return callCapsRpc<CapsPost>('caps_get', { p_id: id });
}

export function recordCapsView(id: string): Promise<Result<unknown>> {
  return callCapsRpc<unknown>('caps_view', { p_id: id });
}

// ---------------------------------------------------------------------------
// Yayınlama + düzenleme
// ---------------------------------------------------------------------------

export type CapsPublishInput = {
  /** Şablon caps'i için şablon kimliği; kullanıcı yüklemesinde null. */
  templateId: string | null;
  imagePath: string;
  /** Video caps'te oynatılan mp4'nin depo yolu. */
  videoPath?: string | null;
  thumbPath?: string | null;
  width?: number | null;
  height?: number | null;
  caption?: string;
  topText?: string;
  bottomText?: string;
  category?: string | null;
  idempotencyKey: string;
};

export function publishCaps(input: CapsPublishInput): Promise<Result<CapsPost>> {
  return callCapsRpc<CapsPost>('caps_publish', {
    p_template_id: input.templateId,
    p_image_path: input.imagePath,
    p_thumb_path: input.thumbPath ?? null,
    p_video_path: input.videoPath ?? null,
    p_width: input.width ?? null,
    p_height: input.height ?? null,
    p_caption: input.caption ?? '',
    p_top_text: input.topText ?? '',
    p_bottom_text: input.bottomText ?? '',
    p_category: input.category ?? null,
    p_idempotency_key: input.idempotencyKey,
  });
}

export function updateCaps(
  id: string,
  input: { caption: string; category?: string | null },
): Promise<Result<CapsPost>> {
  return callCapsRpc<CapsPost>('caps_update', {
    p_id: id,
    p_caption: input.caption,
    p_category: input.category ?? null,
  });
}

export function deleteCaps(id: string): Promise<Result<unknown>> {
  return callCapsRpc<unknown>('caps_delete', { p_id: id });
}

/** Caps'lerim manuel sıralaması — görünen tüm id'ler yeni sırasıyla gönderilir. */
export function reorderCaps(ids: string[]): Promise<Result<unknown>> {
  return callCapsRpc('caps_reorder', { p_ids: ids });
}

export function repostCaps(id: string): Promise<Result<CapsPost>> {
  return callCapsRpc<CapsPost>('caps_repost', { p_id: id });
}

// ---------------------------------------------------------------------------
// Etkileşimler
// ---------------------------------------------------------------------------

export function toggleCapsLike(
  id: string,
): Promise<Result<{ liked: boolean; like_count: number }>> {
  return callCapsRpc('caps_like_toggle', { p_id: id });
}

export function toggleCapsSave(id: string): Promise<Result<{ saved: boolean }>> {
  return callCapsRpc('caps_save_toggle', { p_id: id });
}

export function recordCapsShare(id: string): Promise<Result<unknown>> {
  return callCapsRpc('caps_share', { p_id: id });
}

// ---------------------------------------------------------------------------
// Yorumlar
// ---------------------------------------------------------------------------

export function fetchCapsComments(
  postId: string,
  cursor: string | null = null,
): Promise<Result<CapsCommentsPage>> {
  return callCapsRpc<CapsCommentsPage>('caps_comments_list', {
    p_post: postId,
    p_limit: 30,
    p_cursor: cursor,
  });
}

export function addCapsComment(
  postId: string,
  body: string,
  parentId: string | null = null,
): Promise<Result<{ id: string }>> {
  return callCapsRpc('caps_comment_add', {
    p_post: postId,
    p_body: body,
    p_parent: parentId,
  });
}

export function deleteCapsComment(id: string): Promise<Result<unknown>> {
  return callCapsRpc('caps_comment_delete', { p_id: id });
}

// ---------------------------------------------------------------------------
// Kullanıcı listeleri
// ---------------------------------------------------------------------------

export function fetchMyCaps(cursor: string | null = null): Promise<Result<CapsFeedPage>> {
  return callCapsRpc<CapsFeedPage>('caps_mine', { p_limit: 24, p_cursor: cursor });
}

export function fetchSavedCaps(cursor: string | null = null): Promise<Result<CapsFeedPage>> {
  return callCapsRpc<CapsFeedPage>('caps_saved_list', { p_limit: 24, p_cursor: cursor });
}

/** Sevilen Capslar — en çok kullanılanlar (kaç farklı kişi repost etti). */
export function fetchCapsTopUsed(limit = 20): Promise<Result<{ items: CapsTopUsedPost[] }>> {
  return callCapsRpc<{ items: CapsTopUsedPost[] }>('caps_top_used', { p_limit: limit });
}

// ---------------------------------------------------------------------------
// Koleksiyonlar
// ---------------------------------------------------------------------------

export function fetchCapsCollections(): Promise<Result<CapsCollection[]>> {
  return callCapsRpc<CapsCollection[]>('caps_collections_mine');
}

export function createCapsCollection(
  name: string,
  isPublic: boolean,
): Promise<Result<{ id: string }>> {
  return callCapsRpc('caps_collection_create', { p_name: name, p_public: isPublic });
}

export function updateCapsCollection(
  id: string,
  input: { name?: string; isPublic?: boolean },
): Promise<Result<unknown>> {
  return callCapsRpc('caps_collection_update', {
    p_id: id,
    p_name: input.name ?? null,
    p_public: input.isPublic ?? null,
  });
}

export function deleteCapsCollection(id: string): Promise<Result<unknown>> {
  return callCapsRpc('caps_collection_delete', { p_id: id });
}

export function fetchCapsCollectionIds(postId: string): Promise<Result<string[]>> {
  return callCapsRpc<string[]>('caps_post_collection_ids', { p_post: postId });
}

export function fetchCapsCollectionItems(
  id: string,
  cursor: string | null = null,
): Promise<Result<CapsFeedPage>> {
  return callCapsRpc<CapsFeedPage>('caps_collection_items', {
    p_collection: id,
    p_limit: 24,
    p_cursor: cursor,
  });
}

export function addToCapsCollection(
  collectionId: string,
  postId: string,
): Promise<Result<unknown>> {
  return callCapsRpc('caps_collection_add', { p_collection: collectionId, p_post: postId });
}

export function removeFromCapsCollection(
  collectionId: string,
  postId: string,
): Promise<Result<unknown>> {
  return callCapsRpc('caps_collection_remove', {
    p_collection: collectionId,
    p_post: postId,
  });
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

export function capsCanManage(): Promise<Result<boolean>> {
  return callCapsRpc<boolean>('caps_can_manage');
}

export function fetchAdminCapsTemplates(): Promise<Result<CapsTemplate[]>> {
  return callCapsRpc<CapsTemplate[]>('caps_admin_templates', { p_limit: 200 });
}

export type CapsTemplateUpsert = {
  id?: string | null;
  title?: string;
  category?: string;
  imagePath?: string;
  width?: number | null;
  height?: number | null;
  zones?: unknown;
  style?: unknown;
  active?: boolean;
  featured?: boolean;
};

export function upsertCapsTemplate(input: CapsTemplateUpsert): Promise<Result<{ id: string }>> {
  return callCapsRpc('caps_admin_template_upsert', {
    p_id: input.id ?? null,
    p_title: input.title ?? null,
    p_category: input.category ?? null,
    p_image: input.imagePath ?? null,
    p_width: input.width ?? null,
    p_height: input.height ?? null,
    p_zones: input.zones ?? null,
    p_style: input.style ?? null,
    p_active: input.active ?? null,
    p_featured: input.featured ?? null,
  });
}

export function deleteCapsTemplate(id: string): Promise<Result<unknown>> {
  return callCapsRpc('caps_admin_template_delete', { p_id: id });
}

export function fetchAdminCapsPosts(
  status: string | null = 'active',
  cursor: string | null = null,
): Promise<Result<{ items: CapsPost[] }>> {
  return callCapsRpc('caps_admin_posts', {
    p_limit: 40,
    p_cursor: cursor,
    p_status: status,
    p_author: null,
  });
}

export function adminCapsPostAction(
  id: string,
  action: 'remove' | 'restore' | 'delete',
): Promise<Result<unknown>> {
  return callCapsRpc('caps_admin_post_action', { p_id: id, p_action: action });
}

export function fetchCapsAdminStats(): Promise<Result<CapsAdminStats>> {
  return callCapsRpc<CapsAdminStats>('caps_admin_stats');
}
