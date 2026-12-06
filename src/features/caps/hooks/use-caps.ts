import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '@/utils/result';

import {
  addCapsComment,
  addToCapsCollection,
  adminCapsPostAction,
  capsCanManage,
  capsQueryKeys,
  createCapsCollection,
  deleteCaps,
  deleteCapsCollection,
  deleteCapsComment,
  deleteCapsTemplate,
  fetchAdminCapsPosts,
  fetchAdminCapsTemplates,
  fetchCapsAdminStats,
  fetchCapsCategories,
  fetchCapsCollectionIds,
  fetchCapsCollectionItems,
  fetchCapsCollections,
  fetchCapsComments,
  fetchCapsFeed,
  fetchCapsPost,
  fetchCapsTemplate,
  fetchCapsTemplates,
  fetchCapsTopUsed,
  fetchMyCaps,
  fetchSavedCaps,
  recordCapsShare,
  recordCapsView,
  removeFromCapsCollection,
  reorderCaps,
  repostCaps,
  toggleCapsLike,
  toggleCapsSave,
  updateCaps,
  updateCapsCollection,
  upsertCapsTemplate,
  type CapsFeedParams,
  type CapsTemplateUpsert,
} from '../services/caps-service';
import type { CapsPost, CapsSort } from '../types';

export function useCapsCategories(enabled = true) {
  return useQuery({
    queryKey: capsQueryKeys.categories,
    queryFn: async () => unwrap(await fetchCapsCategories()),
    staleTime: 5 * 60_000,
    enabled,
  });
}

export function useCapsTemplates(category: string | null, enabled = true) {
  return useQuery({
    queryKey: capsQueryKeys.templates(category),
    queryFn: async () => unwrap(await fetchCapsTemplates(category)),
    staleTime: 2 * 60_000,
    enabled,
  });
}

export function useCapsTemplate(id: string, enabled = true) {
  return useQuery({
    queryKey: capsQueryKeys.template(id),
    queryFn: async () => unwrap(await fetchCapsTemplate(id)),
    enabled: enabled && Boolean(id),
  });
}

type FeedKey = readonly unknown[];

function useCapsPager(
  key: FeedKey,
  fetcher: (cursor: string | null) => ReturnType<typeof fetchCapsFeed>,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: key,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => unwrap(await fetcher(pageParam)),
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled,
  });
}

export function useCapsFeed(
  sort: CapsSort,
  category: string | null,
  query: string,
  authorId?: string,
  enabled = true,
) {
  const params: Omit<CapsFeedParams, 'cursor'> = { sort, category, query, authorId };
  return useCapsPager(
    capsQueryKeys.feed(sort, category, query + (authorId ?? '')),
    (cursor) => fetchCapsFeed({ ...params, cursor }),
    enabled,
  );
}

export function useCapsPost(id: string) {
  return useQuery({
    queryKey: capsQueryKeys.detail(id),
    queryFn: async () => unwrap(await fetchCapsPost(id)),
    enabled: Boolean(id),
  });
}

export function useCapsComments(postId: string) {
  return useInfiniteQuery({
    queryKey: capsQueryKeys.comments(postId),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => unwrap(await fetchCapsComments(postId, pageParam)),
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled: Boolean(postId),
  });
}

export function useMyCaps() {
  return useCapsPager(capsQueryKeys.mine, (cursor) => fetchMyCaps(cursor));
}

export function useSavedCaps() {
  return useCapsPager(capsQueryKeys.saved, (cursor) => fetchSavedCaps(cursor));
}

/** Sevilen Capslar: kaç farklı kişinin kullandığına göre sıralı caps listesi. */
export function useCapsTopUsed(limit = 20, enabled = true) {
  return useQuery({
    queryKey: [...capsQueryKeys.topUsed, limit],
    queryFn: async () => (await unwrap(fetchCapsTopUsed(limit))).items,
    enabled,
    staleTime: 60_000,
  });
}

export function useCapsCollections(enabled = true) {
  return useQuery({
    queryKey: capsQueryKeys.collections,
    queryFn: async () => unwrap(await fetchCapsCollections()),
    enabled,
  });
}

/** Bir caps'in sahibin hangi koleksiyonlarında olduğu — seçici işaretleri. */
export function useCapsCollectionIds(postId: string, enabled = true) {
  return useQuery({
    queryKey: capsQueryKeys.collectionIds(postId),
    queryFn: async () => unwrap(await fetchCapsCollectionIds(postId)),
    enabled: enabled && Boolean(postId),
  });
}

export function useCapsCollectionItems(id: string) {
  return useCapsPager(capsQueryKeys.collectionItems(id), (cursor) =>
    fetchCapsCollectionItems(id, cursor),
  );
}

/** Görüntüleme sayacı — detay açılınca bir kez çağrılır. */
export function useRecordCapsView() {
  return useMutation({
    mutationFn: async (id: string) => recordCapsView(id),
  });
}

function patchPostInCaches(
  queryClient: ReturnType<typeof useQueryClient>,
  postId: string,
  patch: (post: CapsPost) => CapsPost,
) {
  queryClient.setQueriesData<{ pages?: { items: CapsPost[]; next_cursor: string | null }[] }>(
    { queryKey: ['caps'], exact: false },
    (old) => {
      if (!old?.pages) {
        return old;
      }
      return {
        ...old,
        pages: old.pages.map((page) => ({
          ...page,
          items: page.items.map((item) => (item.id === postId ? patch(item) : item)),
        })),
      };
    },
  );
  queryClient.setQueryData<CapsPost>(capsQueryKeys.detail(postId), (old) =>
    old ? patch(old) : old,
  );
}

export function useToggleCapsLike() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap(await toggleCapsLike(id)),
    onMutate: async (id) => {
      patchPostInCaches(queryClient, id, (post) => ({
        ...post,
        liked: !post.liked,
        like_count: Math.max(0, post.like_count + (post.liked ? -1 : 1)),
      }));
    },
    onSuccess: (data, id) => {
      patchPostInCaches(queryClient, id, (post) => ({
        ...post,
        liked: data.liked,
        like_count: data.like_count,
      }));
    },
  });
}

/** Gönderiyi önbellekte ara — detay sorgusu ya da herhangi bir caps listesi. */
function findCapsPostInCaches(
  queryClient: ReturnType<typeof useQueryClient>,
  postId: string,
): CapsPost | undefined {
  const detail = queryClient.getQueryData<CapsPost>(capsQueryKeys.detail(postId));
  if (detail) {
    return detail;
  }
  for (const [, data] of queryClient.getQueriesData<{
    pages?: { items: CapsPost[] }[];
  }>({ queryKey: ['caps'], exact: false })) {
    const found = data?.pages?.flatMap((page) => page.items).find((item) => item.id === postId);
    if (found) {
      return found;
    }
  }
  return undefined;
}

/** Kaydedilenler sayfalarına anlık ekle/çıkar; `post.saved` yeni durumdur. */
function patchSavedPages(
  queryClient: ReturnType<typeof useQueryClient>,
  post: CapsPost | undefined,
) {
  if (!post) {
    return;
  }
  queryClient.setQueryData<{ pages?: { items: CapsPost[]; next_cursor: string | null }[] }>(
    capsQueryKeys.saved,
    (old) => {
      if (!old?.pages?.length) {
        return old;
      }
      const has = old.pages.some((page) => page.items.some((item) => item.id === post.id));
      const first = old.pages[0];
      if (post.saved && !has && first) {
        return {
          ...old,
          pages: [{ ...first, items: [post, ...first.items] }, ...old.pages.slice(1)],
        };
      }
      if (!post.saved && has) {
        return {
          ...old,
          pages: old.pages.map((page) => ({
            ...page,
            items: page.items.filter((item) => item.id !== post.id),
          })),
        };
      }
      return old;
    },
  );
}

export function useToggleCapsSave() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap(await toggleCapsSave(id)),
    onMutate: async (id) => {
      patchPostInCaches(queryClient, id, (post) => ({
        ...post,
        saved: !post.saved,
        save_count: Math.max(0, post.save_count + (post.saved ? -1 : 1)),
      }));
      // "Caps'lerime ekle" anlık görünsün: gövde önbellekteyse Kaydedilenler'in
      // başına düşer; orada yoksa onSuccess'teki invalidate listeyi tazeler.
      patchSavedPages(queryClient, findCapsPostInCaches(queryClient, id));
    },
    onSuccess: (data, id) => {
      patchPostInCaches(queryClient, id, (post) => ({ ...post, saved: data.saved }));
      void queryClient.invalidateQueries({ queryKey: capsQueryKeys.saved });
    },
  });
}

export function useCapsShare() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => recordCapsShare(id),
    onSuccess: (_data, id) => {
      patchPostInCaches(queryClient, id, (post) => ({
        ...post,
        share_count: post.share_count + 1,
      }));
    },
  });
}

/**
 * Caps'i kendi caps'lerime ekle (repost). Oluşan kopya Caps'lerim listesinin
 * başına anlık düşer; invalidate yetkili sırayı arka planda tazeler.
 * Kendi caps'inde sunucu `cannot_repost_own` döndürür.
 */
export function useCapsRepost() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap(await repostCaps(id)),
    onSuccess: (created) => {
      queryClient.setQueryData<{
        pages?: { items: CapsPost[]; next_cursor: string | null }[];
      }>(capsQueryKeys.mine, (old) => {
        if (!old?.pages?.length) {
          return old;
        }
        const has = old.pages.some((page) => page.items.some((item) => item.id === created.id));
        const first = old.pages[0];
        if (has || !first) {
          return old;
        }
        return {
          ...old,
          pages: [{ ...first, items: [created, ...first.items] }, ...old.pages.slice(1)],
        };
      });
      void queryClient.invalidateQueries({ queryKey: ['caps'] });
    },
  });
}

export function useCapsPostMutations() {
  const queryClient = useQueryClient();
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['caps'] });
  };
  const remove = useMutation({
    mutationFn: async (id: string) => unwrap(await deleteCaps(id)),
    onSuccess: invalidate,
  });
  const repost = useCapsRepost();
  const update = useMutation({
    mutationFn: async (input: { id: string; caption: string; category?: string | null }) =>
      unwrap(await updateCaps(input.id, { caption: input.caption, category: input.category })),
    onSuccess: invalidate,
  });
  return { remove, repost, update };
}

/** Caps'lerim'de manuel sıralama — yeni sıranın tamamı id listesiyle yazılır. */
export function useCapsReorder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => unwrap(await reorderCaps(ids)),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: capsQueryKeys.mine });
    },
  });
}

export function useCapsCommentMutations(postId: string) {
  const queryClient = useQueryClient();
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: capsQueryKeys.comments(postId) });
    patchPostInCaches(queryClient, postId, (post) => post);
  };
  const add = useMutation({
    mutationFn: async (input: { body: string; parentId: string | null }) =>
      unwrap(await addCapsComment(postId, input.body, input.parentId)),
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: async (commentId: string) => unwrap(await deleteCapsComment(commentId)),
    onSuccess: invalidate,
  });
  return { add, remove };
}

export function useCapsCollectionMutations() {
  const queryClient = useQueryClient();
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: capsQueryKeys.collections });
  };
  const create = useMutation({
    mutationFn: async (input: { name: string; isPublic: boolean }) =>
      unwrap(await createCapsCollection(input.name, input.isPublic)),
    onSuccess: invalidate,
  });
  const update = useMutation({
    mutationFn: async (input: { id: string; name?: string; isPublic?: boolean }) =>
      unwrap(await updateCapsCollection(input.id, input)),
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: async (id: string) => unwrap(await deleteCapsCollection(id)),
    onSuccess: invalidate,
  });
  const addItem = useMutation({
    mutationFn: async (input: { collectionId: string; postId: string }) =>
      unwrap(await addToCapsCollection(input.collectionId, input.postId)),
    onSuccess: (_d, input) => {
      invalidate();
      void queryClient.invalidateQueries({
        queryKey: capsQueryKeys.collectionItems(input.collectionId),
      });
    },
  });
  const removeItem = useMutation({
    mutationFn: async (input: { collectionId: string; postId: string }) =>
      unwrap(await removeFromCapsCollection(input.collectionId, input.postId)),
    onSuccess: (_d, input) => {
      invalidate();
      void queryClient.invalidateQueries({
        queryKey: capsQueryKeys.collectionItems(input.collectionId),
      });
    },
  });
  return { create, update, remove, addItem, removeItem };
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

export function useCapsCanManage() {
  return useQuery({
    queryKey: capsQueryKeys.canManage,
    queryFn: async () => unwrap(await capsCanManage()),
    staleTime: 5 * 60_000,
  });
}

export function useAdminCapsTemplates(enabled = true) {
  return useQuery({
    queryKey: capsQueryKeys.adminTemplates,
    queryFn: async () => unwrap(await fetchAdminCapsTemplates()),
    enabled,
  });
}

export function useAdminCapsPosts(status: string | null, enabled = true) {
  return useQuery({
    queryKey: capsQueryKeys.adminPosts(status),
    queryFn: async () => unwrap(await fetchAdminCapsPosts(status)),
    enabled,
  });
}

export function useCapsAdminStats(enabled = true) {
  return useQuery({
    queryKey: capsQueryKeys.adminStats,
    queryFn: async () => unwrap(await fetchCapsAdminStats()),
    enabled,
  });
}

export function useCapsAdminMutations() {
  const queryClient = useQueryClient();
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['caps'] });
  };
  const upsertTemplate = useMutation({
    mutationFn: async (input: CapsTemplateUpsert) => unwrap(await upsertCapsTemplate(input)),
    onSuccess: invalidate,
  });
  const deleteTemplate = useMutation({
    mutationFn: async (id: string) => unwrap(await deleteCapsTemplate(id)),
    onSuccess: invalidate,
  });
  const postAction = useMutation({
    mutationFn: async (input: { id: string; action: 'remove' | 'restore' | 'delete' }) =>
      unwrap(await adminCapsPostAction(input.id, input.action)),
    onSuccess: invalidate,
  });
  return { upsertTemplate, deleteTemplate, postAction };
}
