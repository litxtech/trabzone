import { appError } from '@/services/errors';
import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

import type {
  CategoryPage,
  FollowedTag,
  LocationKind,
  LocationPage,
  MediaTagPoint,
  MentionUser,
  MyMention,
  TagCategory,
  TagFeedTab,
  TagPage,
  TagSearchResult,
  TrendingTag,
} from '../types';

export async function searchTags(query: string, limit = 8): Promise<Result<TagSearchResult>> {
  const { data, error } = await supabase.rpc('tag_search', {
    p_query: query,
    p_limit: limit,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const payload = (data ?? {}) as TagSearchResult;
  return ok({ items: payload.items ?? [], normalized: payload.normalized ?? null });
}

export async function searchMentions(
  query: string,
  limit = 8,
): Promise<Result<MentionUser[]>> {
  const { data, error } = await supabase.rpc('tag_mention_search', {
    p_query: query,
    p_limit: limit,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(((data as { items?: MentionUser[] } | null)?.items ?? []) as MentionUser[]);
}

export async function fetchTagPage(slug: string): Promise<Result<TagPage | null>> {
  const { data, error } = await supabase.rpc('tag_page', { p_slug: slug });
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data as TagPage | null) ?? null);
}

export type TagFeedPage<T> = { items: T[]; has_more: boolean; next_offset: number | null };

export async function fetchTagFeed<T>(params: {
  slug: string;
  tab?: TagFeedTab;
  offset?: number;
  limit?: number;
}): Promise<Result<TagFeedPage<T>>> {
  const { data, error } = await supabase.rpc('tag_feed', {
    p_slug: params.slug,
    p_tab: params.tab ?? 'latest',
    p_offset: params.offset ?? 0,
    p_limit: params.limit ?? 12,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const page = (data ?? {}) as TagFeedPage<T>;
  return ok({
    items: page.items ?? [],
    has_more: Boolean(page.has_more),
    next_offset: page.next_offset ?? null,
  });
}

export async function followTag(tagId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('tag_follow', { p_tag_id: tagId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}

export async function unfollowTag(tagId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('tag_unfollow', { p_tag_id: tagId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}

export async function setTagFollowPrefs(
  tagId: string,
  prefs: { notify?: boolean; muted?: boolean },
): Promise<Result<null>> {
  const { error } = await supabase.rpc('tag_follow_prefs', {
    p_tag_id: tagId,
    p_notify: prefs.notify ?? null,
    p_muted: prefs.muted ?? null,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}

export async function fetchFollowedTags(): Promise<Result<FollowedTag[]>> {
  const { data, error } = await supabase.rpc('tag_followed_list');
  if (error) {
    return fail(rpcError(error));
  }
  return ok(((data as { items?: FollowedTag[] } | null)?.items ?? []) as FollowedTag[]);
}

export async function fetchTrendingTags(
  window: 'day' | 'week' = 'day',
  limit = 10,
): Promise<Result<TrendingTag[]>> {
  const { data, error } = await supabase.rpc('tag_trending', {
    p_window: window,
    p_limit: limit,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(((data as { items?: TrendingTag[] } | null)?.items ?? []) as TrendingTag[]);
}

export async function fetchTagCategories(): Promise<Result<TagCategory[]>> {
  const { data, error } = await supabase.rpc('tag_categories_list');
  if (error) {
    return fail(rpcError(error));
  }
  return ok(((data as { items?: TagCategory[] } | null)?.items ?? []) as TagCategory[]);
}

export async function fetchCategoryPage(slug: string): Promise<Result<CategoryPage | null>> {
  const { data, error } = await supabase.rpc('tag_category_page', { p_slug: slug });
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data as CategoryPage | null) ?? null);
}

export async function fetchCategoryFeed<T>(params: {
  slug: string;
  offset?: number;
  limit?: number;
}): Promise<Result<TagFeedPage<T>>> {
  const { data, error } = await supabase.rpc('tag_category_feed', {
    p_slug: params.slug,
    p_offset: params.offset ?? 0,
    p_limit: params.limit ?? 12,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const page = (data ?? {}) as TagFeedPage<T>;
  return ok({
    items: page.items ?? [],
    has_more: Boolean(page.has_more),
    next_offset: page.next_offset ?? null,
  });
}

export async function setContentTopics(
  contentType: 'post' | 'reel' | 'story',
  contentId: string,
  categoryIds: string[],
): Promise<Result<null>> {
  const { error } = await supabase.rpc('tag_set_topics', {
    p_content_type: contentType,
    p_content_id: contentId,
    p_category_ids: categoryIds,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}

export async function setContentLocation(
  contentType: 'post' | 'reel' | 'story',
  contentId: string,
  location: { kind: LocationKind; id: string } | null,
): Promise<Result<null>> {
  const { error } = await supabase.rpc('tag_set_location', {
    p_content_type: contentType,
    p_content_id: contentId,
    p_kind: location?.kind ?? null,
    p_id: location?.id ?? null,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}

export async function fetchLocationPage(
  kind: LocationKind,
  id: string,
): Promise<Result<LocationPage | null>> {
  const { data, error } = await supabase.rpc('location_page', { p_kind: kind, p_id: id });
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data as LocationPage | null) ?? null);
}

export async function fetchLocationFeed<T>(params: {
  kind: LocationKind;
  id: string;
  offset?: number;
  limit?: number;
}): Promise<Result<TagFeedPage<T>>> {
  const { data, error } = await supabase.rpc('location_feed', {
    p_kind: params.kind,
    p_id: params.id,
    p_offset: params.offset ?? 0,
    p_limit: params.limit ?? 12,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const page = (data ?? {}) as TagFeedPage<T>;
  return ok({
    items: page.items ?? [],
    has_more: Boolean(page.has_more),
    next_offset: page.next_offset ?? null,
  });
}

export async function followLocation(
  kind: LocationKind,
  id: string,
): Promise<Result<null>> {
  const { error } = await supabase.rpc('location_follow', { p_kind: kind, p_id: id });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}

export async function unfollowLocation(
  kind: LocationKind,
  id: string,
): Promise<Result<null>> {
  const { error } = await supabase.rpc('location_unfollow', { p_kind: kind, p_id: id });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}

export async function reportTag(tagId: string, reason: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('tag_report', {
    p_tag_id: tagId,
    p_reason: reason,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}

export async function fetchMyMentions(limit = 30, offset = 0): Promise<Result<MyMention[]>> {
  const { data, error } = await supabase.rpc('mention_list_mine', {
    p_limit: limit,
    p_offset: offset,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(((data as { items?: MyMention[] } | null)?.items ?? []) as MyMention[]);
}

export async function removeMention(mentionId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('mention_remove', { p_mention_id: mentionId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}

export async function setMediaTagPoints(
  mediaId: string,
  points: { user_id: string; x: number; y: number }[],
): Promise<Result<null>> {
  const { error } = await supabase.rpc('media_tag_points_set', {
    p_media_id: mediaId,
    p_points: points,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}

export async function fetchMediaTagPoints(mediaId: string): Promise<Result<MediaTagPoint[]>> {
  const { data, error } = await supabase.rpc('media_tag_points_list', {
    p_media_id: mediaId,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(((data as { items?: MediaTagPoint[] } | null)?.items ?? []) as MediaTagPoint[]);
}

/** Mention tercihini profile_settings.allow_mentions üzerinden günceller. */
export async function setMentionPolicy(policy: 'everyone' | 'following' | 'nobody') {
  const { data: auth } = await supabase.auth.getUser();
  const uid = auth.user?.id;
  if (!uid) {
    return fail(appError('session_missing'));
  }
  const { error } = await supabase
    .from('profile_settings')
    .update({ allow_mentions: policy })
    .eq('user_id', uid);
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}

export async function fetchMentionPolicy() {
  const { data: auth } = await supabase.auth.getUser();
  const uid = auth.user?.id;
  if (!uid) {
    return fail(appError('session_missing'));
  }
  const { data, error } = await supabase
    .from('profile_settings')
    .select('allow_mentions')
    .eq('user_id', uid)
    .maybeSingle();
  if (error) {
    return fail(rpcError(error));
  }
  return ok(((data as { allow_mentions?: string } | null)?.allow_mentions ?? 'everyone') as
    | 'everyone'
    | 'following'
    | 'nobody');
}

export const tagQueryKeys = {
  search: (q: string) => ['tags', 'search', q] as const,
  mentions: (q: string) => ['tags', 'mentions', q] as const,
  page: (slug: string) => ['tags', 'page', slug] as const,
  feed: (slug: string, tab: TagFeedTab) => ['tags', 'feed', slug, tab] as const,
  followed: ['tags', 'followed'] as const,
  trending: (window: 'day' | 'week') => ['tags', 'trending', window] as const,
  categories: ['tags', 'categories'] as const,
  category: (slug: string) => ['tags', 'category', slug] as const,
  categoryFeed: (slug: string) => ['tags', 'category-feed', slug] as const,
  location: (kind: LocationKind, id: string) => ['tags', 'location', kind, id] as const,
  locationFeed: (kind: LocationKind, id: string) =>
    ['tags', 'location-feed', kind, id] as const,
  myMentions: ['tags', 'my-mentions'] as const,
  mentionPolicy: ['tags', 'mention-policy'] as const,
  mediaPoints: (mediaId: string) => ['tags', 'media-points', mediaId] as const,
};
