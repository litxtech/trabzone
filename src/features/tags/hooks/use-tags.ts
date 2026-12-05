import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import type { FeedPost } from '@/features/feed/services/feed-service';
import type { Reel } from '@/features/reels/services/reels-service';
import type { Result } from '@/utils/result';
import { useDebouncedValue } from '@/hooks/use-debounced-value';

import { tagQueryKeys as keys, tagQueryKeys } from '../services/tag-service';
import * as api from '../services/tag-service';
import { findActiveToken } from '../tag-text';
import type {
  LocationKind,
  MentionPolicy,
  TagFeedTab,
} from '../types';

async function unwrap<T>(promise: Promise<Result<T>>): Promise<T> {
  const result = await promise;
  if (!result.ok) {
    throw result.error;
  }
  return result.data;
}

// -----------------------------------------------------------------------------
// Öneriler (composer içi '#' ve '@' araması)
// -----------------------------------------------------------------------------

export function useTagSearch(query: string, enabled = true) {
  return useQuery({
    queryKey: [...keys.search(query)],
    queryFn: () => unwrap(api.searchTags(query)),
    enabled: enabled && query.length >= 1,
    staleTime: 30_000,
  });
}

export function useMentionSearch(query: string, enabled = true) {
  return useQuery({
    queryKey: [...keys.mentions(query)],
    queryFn: () => unwrap(api.searchMentions(query)),
    enabled: enabled && query.length >= 1,
    staleTime: 30_000,
  });
}

/**
 * Composer metin alanı için açık token tespiti + uygun öneri kaynağı.
 * `onSelect(replacement)`: token'ın tamamı (önceki metin + seçim + boşluk).
 */
export function useTagSuggest(body: string, cursor: number, enabled = true) {
  const token = useMemo(() => findActiveToken(body, cursor), [body, cursor]);
  const debouncedQuery = useDebouncedValue(token?.query ?? '', 220);
  const queryReady = token != null && token.query === debouncedQuery;

  const hashtags = useTagSearch(debouncedQuery, enabled && token?.kind === 'hashtag');
  const mentions = useMentionSearch(
    debouncedQuery,
    enabled && token?.kind === 'mention' && queryReady,
  );

  return {
    token,
    hashtagItems: token?.kind === 'hashtag' && queryReady ? (hashtags.data?.items ?? []) : [],
    hashtagNormalized:
      token?.kind === 'hashtag' && queryReady ? (hashtags.data?.normalized ?? null) : null,
    mentionItems: token?.kind === 'mention' && queryReady ? (mentions.data ?? []) : [],
    loading:
      token != null &&
      ((token.kind === 'hashtag' && hashtags.isFetching) ||
        (token.kind === 'mention' && mentions.isFetching)),
  };
}

// -----------------------------------------------------------------------------
// Etiket sayfası
// -----------------------------------------------------------------------------

export function useTagPage(slug: string) {
  return useQuery({
    queryKey: [...keys.page(slug)],
    queryFn: () => unwrap(api.fetchTagPage(slug)),
    enabled: slug.length > 0,
    staleTime: 30_000,
  });
}

export function useTagFeed(slug: string, tab: TagFeedTab) {
  return useInfiniteQuery({
    queryKey: [...keys.feed(slug, tab)],
    queryFn: ({ pageParam }) =>
      unwrap(api.fetchTagFeed<FeedPost>({ slug, tab, offset: pageParam, limit: 12 })),
    initialPageParam: 0,
    getNextPageParam: (last) => last.next_offset,
    enabled: slug.length > 0,
    staleTime: 30_000,
  });
}

export function useToggleTagFollow(slug: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ tagId, follow }: { tagId: string; follow: boolean }) =>
      unwrap(follow ? api.followTag(tagId) : api.unfollowTag(tagId)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.page(slug) });
      void client.invalidateQueries({ queryKey: keys.followed });
    },
  });
}

export function useTagFollowPrefs(slug: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { tagId: string; notify?: boolean; muted?: boolean }) =>
      unwrap(api.setTagFollowPrefs(input.tagId, input)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.page(slug) });
      void client.invalidateQueries({ queryKey: keys.followed });
    },
  });
}

export function useFollowedTags() {
  return useQuery({
    queryKey: keys.followed,
    queryFn: () => unwrap(api.fetchFollowedTags()),
    staleTime: 60_000,
  });
}

export function useTrendingTags(window: 'day' | 'week' = 'day') {
  return useQuery({
    queryKey: keys.trending(window),
    queryFn: () => unwrap(api.fetchTrendingTags(window)),
    staleTime: 120_000,
  });
}

// -----------------------------------------------------------------------------
// Konu kategorileri + konum
// -----------------------------------------------------------------------------

export function useTagCategories() {
  return useQuery({
    queryKey: keys.categories,
    queryFn: () => unwrap(api.fetchTagCategories()),
    staleTime: 300_000,
  });
}

export function useCategoryPage(slug: string) {
  return useQuery({
    queryKey: keys.category(slug),
    queryFn: () => unwrap(api.fetchCategoryPage(slug)),
    enabled: slug.length > 0,
    staleTime: 60_000,
  });
}

export function useCategoryFeed(slug: string) {
  return useInfiniteQuery({
    queryKey: keys.categoryFeed(slug),
    queryFn: ({ pageParam }) =>
      unwrap(api.fetchCategoryFeed<FeedPost>({ slug, offset: pageParam, limit: 12 })),
    initialPageParam: 0,
    getNextPageParam: (last) => last.next_offset,
    enabled: slug.length > 0,
    staleTime: 30_000,
  });
}

export function useLocationPage(kind: LocationKind, id: string) {
  return useQuery({
    queryKey: keys.location(kind, id),
    queryFn: () => unwrap(api.fetchLocationPage(kind, id)),
    enabled: id.length > 0,
    staleTime: 30_000,
  });
}

export function useLocationFeed(kind: LocationKind, id: string) {
  return useInfiniteQuery({
    queryKey: keys.locationFeed(kind, id),
    queryFn: ({ pageParam }) =>
      unwrap(api.fetchLocationFeed<FeedPost | Reel>({ kind, id, offset: pageParam, limit: 12 })),
    initialPageParam: 0,
    getNextPageParam: (last) => last.next_offset,
    enabled: id.length > 0,
    staleTime: 30_000,
  });
}

export function useToggleLocationFollow(kind: LocationKind, id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ follow }: { follow: boolean }) =>
      unwrap(follow ? api.followLocation(kind, id) : api.unfollowLocation(kind, id)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.location(kind, id) });
    },
  });
}

// -----------------------------------------------------------------------------
// Mention yönetimi + tercih
// -----------------------------------------------------------------------------

export function useMyMentions() {
  return useQuery({
    queryKey: keys.myMentions,
    queryFn: () => unwrap(api.fetchMyMentions()),
    staleTime: 30_000,
  });
}

export function useRemoveMention() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (mentionId: string) => unwrap(api.removeMention(mentionId)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.myMentions });
    },
  });
}

export function useMentionPolicy() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: keys.mentionPolicy,
    queryFn: () => unwrap(api.fetchMentionPolicy()),
    staleTime: 60_000,
  });
  const mutation = useMutation({
    mutationFn: (policy: MentionPolicy) => unwrap(api.setMentionPolicy(policy)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.mentionPolicy });
    },
  });
  return { policy: query.data ?? 'everyone', setPolicy: mutation.mutate, ...query };
}

export function useReportTag() {
  return useMutation({
    mutationFn: (input: { tagId: string; reason: string }) =>
      unwrap(api.reportTag(input.tagId, input.reason)),
  });
}

// -----------------------------------------------------------------------------
// Görsel üzerinde kişi etiketi
// -----------------------------------------------------------------------------

export function useMediaTagPoints(mediaId: string | null, enabled = true) {
  return useQuery({
    queryKey: keys.mediaPoints(mediaId ?? ''),
    queryFn: () => unwrap(api.fetchMediaTagPoints(mediaId!)),
    enabled: enabled && Boolean(mediaId),
    staleTime: 30_000,
  });
}

export function useSetMediaTagPoints() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { mediaId: string; points: { user_id: string; x: number; y: number }[] }) =>
      unwrap(api.setMediaTagPoints(input.mediaId, input.points)),
    onSuccess: (_d, input) => {
      void client.invalidateQueries({ queryKey: tagQueryKeys.mediaPoints(input.mediaId) });
    },
  });
}
