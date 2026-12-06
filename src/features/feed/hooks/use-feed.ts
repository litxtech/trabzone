import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';

import {
  addComment,
  deleteComment,
  deletePost,
  feedQueryKeys,
  fetchComments,
  fetchFeed,
  fetchPost,
  fetchPostLikers,
  fetchProfilePosts,
  fetchSavedPosts,
  pinFeedPost,
  setPostArchived,
  setPostCommentsLocked,
  sharePost,
  unpinFeedPost,
  togglePostLike,
  togglePostSave,
  updatePost,
  createPost,
  type FeedCursor,
  type FeedFilter,
  type FeedPage,
  type FeedPost,
  type PostComment,
  type PostMediaInput,
  type PostVisibility,
} from '../services/feed-service';
import { unwrap } from '@/utils/result';

type InfiniteFeed = InfiniteData<FeedPage, FeedCursor | null>;

/** Sunucu keyset imlecini tam döndüremezse (eski fonksiyon) sonsuz
    "aynı sayfayı tekrar çek" döngüsüne girilmesin diye cursor şart. */
function nextFeedPage(lastPage: FeedPage): FeedCursor | undefined {
  if (!lastPage.has_more || !lastPage.next_cursor) {
    return undefined;
  }
  return {
    cursor: lastPage.next_cursor,
    score: lastPage.next_score ?? null,
    id: lastPage.next_id ?? null,
  };
}

function mapPostInPages<T extends InfiniteData<{ items: FeedPost[] }, unknown> | undefined>(
  data: T,
  postId: string,
  fn: (post: FeedPost) => FeedPost,
): T {
  if (!data) {
    return data;
  }
  let changed = false;
  const pages = data.pages.map((page) => {
    if (!page.items.some((item) => item.id === postId)) {
      return page;
    }
    changed = true;
    return {
      ...page,
      items: page.items.map((item) => (item.id === postId ? fn(item) : item)),
    };
  });
  return (changed ? { ...data, pages } : data) as T;
}

/** Akis listelerinde (tumu/yakinimda/takip/populer) tek bir gonderiyi gunceller. */
function patchPostEverywhere(
  queryClient: ReturnType<typeof useQueryClient>,
  postId: string,
  fn: (post: FeedPost) => FeedPost,
) {
  queryClient.setQueriesData<InfiniteFeed>({ queryKey: ['feed', 'list'] }, (data) =>
    mapPostInPages(data, postId, fn),
  );

  // Keşfet ızgarası da aynı sayfalı yapı — beğeni/kaydetme iyimser
  // güncellemeleri keşfete de yansısın (görüntüleyicideki aksiyonlar).
  queryClient.setQueriesData<InfiniteFeed>({ queryKey: ['explore', 'grid'] }, (data) =>
    mapPostInPages(data, postId, fn),
  );

  queryClient.setQueriesData<FeedPost[]>({ queryKey: feedQueryKeys.saved }, (data) =>
    data?.map((post) => (post.id === postId ? fn(post) : post)),
  );

  queryClient.setQueriesData<FeedPost[]>({ queryKey: ['feed', 'profile'] }, (data) =>
    data?.map((post) => (post.id === postId ? fn(post) : post)),
  );

  queryClient.setQueryData<FeedPost | null>(feedQueryKeys.post(postId), (data) =>
    data ? fn(data) : data,
  );
}

/** Önbellekteki listelerde (akış, kaydedilenler, profil) gönderiyi arar. */
export function findCachedPost(
  queryClient: ReturnType<typeof useQueryClient>,
  postId: string,
): FeedPost | undefined {
  if (!postId) {
    return undefined;
  }

  const own = queryClient.getQueryData<FeedPost | null>(feedQueryKeys.post(postId));
  if (own) {
    return own;
  }

  const lists = [
    ...queryClient.getQueriesData<InfiniteFeed>({ queryKey: ['feed', 'list'] }),
    ...queryClient.getQueriesData<InfiniteFeed>({ queryKey: ['explore', 'grid'] }),
  ];
  for (const [, data] of lists) {
    const found = data?.pages.flatMap((page) => page.items).find((item) => item.id === postId);
    if (found) {
      return found;
    }
  }

  const flat = [
    ...queryClient.getQueriesData<FeedPost[]>({ queryKey: ['feed', 'profile'] }),
    ...queryClient.getQueriesData<FeedPost[]>({ queryKey: feedQueryKeys.saved }),
  ];
  for (const [, data] of flat) {
    const found = data?.find((item) => item.id === postId);
    if (found) {
      return found;
    }
  }

  return undefined;
}

export function useFeed(filter: FeedFilter, city: string | null) {
  return useInfiniteQuery({
    queryKey: feedQueryKeys.feed(filter, city),
    // Sayfa başına 16 kart: 12'ye göre %33 daha az sayfalama isteği; uzun
    // kaydırmalarda "yükleniyor" boşlukları seyrekleşir.
    queryFn: ({ pageParam }) => unwrap(fetchFeed({ filter, city, cursor: pageParam, limit: 16 })),
    initialPageParam: null as FeedCursor | null,
    getNextPageParam: nextFeedPage,
    staleTime: 30_000,
  });
}

export function usePost(postId: string, enabled = true) {
  const queryClient = useQueryClient();

  return useQuery({
    queryKey: feedQueryKeys.post(postId),
    queryFn: () => unwrap(fetchPost(postId)),
    enabled: enabled && Boolean(postId),
    staleTime: 15_000,
    // Akışta/profil listesinde zaten yüklü olan gönderi detay ekranında anında
    // boyanır; RPC yanıtı gelene kadar boş spinner gösterilmez.
    placeholderData: () => findCachedPost(queryClient, postId),
  });
}

export function useSavedPosts(enabled = true) {
  return useQuery({
    queryKey: feedQueryKeys.saved,
    queryFn: () => unwrap(fetchSavedPosts()),
    enabled,
    staleTime: 30_000,
  });
}

export function useProfilePosts(
  username: string,
  kind: 'posts' | 'media' | 'news' | 'archive' = 'posts',
  limit = 18,
  enabled = true,
) {
  return useQuery({
    queryKey: feedQueryKeys.profile(username, kind),
    queryFn: () => unwrap(fetchProfilePosts({ username, kind, limit })),
    enabled: enabled && Boolean(username),
    staleTime: 60_000,
  });
}

export function useCreatePost() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: {
      body: string | null;
      media: PostMediaInput[];
      visibility: PostVisibility;
      city: string | null;
      commentsLocked?: boolean;
    }) => unwrap(createPost(input)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['feed', 'list'] });
      void queryClient.invalidateQueries({ queryKey: ['feed', 'profile'] });
      void queryClient.invalidateQueries({ queryKey: ['my-profile'] });
    },
  });
}

export function useUpdatePost() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: {
      postId: string;
      body: string | null;
      visibility?: PostVisibility;
      topics?: string[];
      location?: { kind: string; id: string } | 'clear';
      commentsLocked?: boolean;
    }) => unwrap(updatePost(input)),
    onSuccess: (post) => {
      patchPostEverywhere(queryClient, post.id, () => post);
      void queryClient.invalidateQueries({ queryKey: ['feed', 'list'] });
    },
  });
}

/** Gönderi sahibinin yorum kilidini açıp kapatması (kart menüsünden). */
export function useSetCommentsLocked() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ postId, locked }: { postId: string; locked: boolean }) =>
      unwrap(setPostCommentsLocked(postId, locked)),
    onSuccess: (post) => {
      patchPostEverywhere(queryClient, post.id, () => post);
      void queryClient.invalidateQueries({ queryKey: ['feed', 'list'] });
    },
  });
}

export function useDeletePost() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (postId: string) => unwrap(deletePost(postId)),
    onSuccess: (_data, postId) => {
      queryClient.setQueriesData<InfiniteFeed>({ queryKey: ['feed', 'list'] }, (data) => {
        if (!data) return data;
        return {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.filter((item) => item.id !== postId),
          })),
        };
      });
      queryClient.setQueriesData<FeedPost[]>({ queryKey: feedQueryKeys.saved }, (data) =>
        data?.filter((post) => post.id !== postId),
      );
      queryClient.setQueriesData<FeedPost[]>({ queryKey: ['feed', 'profile'] }, (data) =>
        data?.filter((post) => post.id !== postId),
      );
      queryClient.removeQueries({ queryKey: feedQueryKeys.post(postId) });
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
      void queryClient.invalidateQueries({ queryKey: ['my-profile'] });
    },
  });
}

/**
 * Gönderiyi arşivler/çıkarır. Arşivlenen gönderi profil sekmelerinden ve
 * akıştan düşer; sahibin "Arşiv" sekmesinde görünmeye devam eder.
 */
export function useSetPostArchived() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ postId, archived }: { postId: string; archived: boolean }) =>
      unwrap(setPostArchived(postId, archived)),
    onSuccess: () => {
      // Aktif sekme anında tazelenir; diğer sekmeler stale işaretlenir ve
      // açıldıklarında yeniden çekilir.
      void queryClient.invalidateQueries({ queryKey: ['feed', 'profile'] });
      void queryClient.invalidateQueries({ queryKey: ['feed', 'list'] });
    },
  });
}

/**
 * Gönderiyi 'all' akışının başına sabitler veya sabitlemeyi kaldırır —
 * yalnız admin/yetkili. `hours` null = süresiz, aksi halde saat bazlı.
 */
export function usePinFeedPost() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ postId, hours }: { postId: string; hours: number | null }) =>
      unwrap(pinFeedPost(postId, hours)),
    onSuccess: (_data, { postId }) => {
      queryClient.setQueriesData<InfiniteFeed>({ queryKey: ['feed', 'list'] }, (data) => {
        if (!data) return data;
        return {
          ...data,
          pages: data.pages.map((page, index) =>
            index === 0
              ? {
                  ...page,
                  items: page.items.map((item) =>
                    item.id === postId ? { ...item, pinned: true } : item,
                  ),
                }
              : page,
          ),
        };
      });
      void queryClient.invalidateQueries({ queryKey: ['feed', 'list'] });
    },
  });
}

export function useUnpinFeedPost() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (postId: string) => unwrap(unpinFeedPost(postId)),
    onSuccess: (_data, postId) => {
      queryClient.setQueriesData<InfiniteFeed>({ queryKey: ['feed', 'list'] }, (data) => {
        if (!data) return data;
        return {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.map((item) =>
              item.id === postId ? { ...item, pinned: false } : item,
            ),
          })),
        };
      });
      void queryClient.invalidateQueries({ queryKey: ['feed', 'list'] });
    },
  });
}

export function useTogglePostLike() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (postId: string) => unwrap(togglePostLike(postId)),
    onMutate: async (postId) => {
      await queryClient.cancelQueries({ queryKey: ['feed'] });

      patchPostEverywhere(queryClient, postId, (post) => ({
        ...post,
        liked: !post.liked,
        like_count: Math.max(0, post.like_count + (post.liked ? -1 : 1)),
      }));
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
    },
    onSuccess: (result, postId) => {
      patchPostEverywhere(queryClient, postId, (post) => ({
        ...post,
        liked: result.liked,
        like_count: result.like_count,
      }));
    },
  });
}

export function useTogglePostSave() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (postId: string) => unwrap(togglePostSave(postId)),
    onMutate: async (postId) => {
      await queryClient.cancelQueries({ queryKey: ['feed'] });
      patchPostEverywhere(queryClient, postId, (post) => ({ ...post, saved: !post.saved }));
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
    },
    onSuccess: (result, postId) => {
      patchPostEverywhere(queryClient, postId, (post) => ({ ...post, saved: result.saved }));
      void queryClient.invalidateQueries({ queryKey: feedQueryKeys.saved });
      void queryClient.invalidateQueries({ queryKey: ['my-profile'] });
    },
  });
}

export function useSharePost() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (postId: string) => unwrap(sharePost(postId)),
    onSuccess: (_data, postId) => {
      patchPostEverywhere(queryClient, postId, (post) => ({
        ...post,
        share_count: post.share_count + 1,
      }));
    },
  });
}

export function useComments(postId: string, enabled = true) {
  return useQuery({
    queryKey: feedQueryKeys.comments(postId),
    queryFn: () => unwrap(fetchComments(postId)),
    enabled: enabled && Boolean(postId),
    staleTime: 10_000,
  });
}

export function useAddComment(postId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: { body: string; parentId?: string | null }) =>
      unwrap(addComment({ postId, ...input })),
    onSuccess: (comment) => {
      queryClient.setQueryData<PostComment[]>(feedQueryKeys.comments(postId), (data) =>
        data ? [...data, comment] : [comment],
      );
      patchPostEverywhere(queryClient, postId, (post) => ({
        ...post,
        comment_count: post.comment_count + 1,
      }));
    },
  });
}

export function usePostLikers(postId: string, enabled = true) {
  return useQuery({
    queryKey: feedQueryKeys.likers(postId),
    queryFn: () => unwrap(fetchPostLikers(postId)),
    enabled: enabled && Boolean(postId),
    staleTime: 15_000,
  });
}

export function useDeleteComment(postId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (commentId: string) => unwrap(deleteComment(commentId)),
    onSuccess: (_data, commentId) => {
      queryClient.setQueryData<PostComment[]>(feedQueryKeys.comments(postId), (data) =>
        data?.filter((comment) => comment.id !== commentId),
      );
      patchPostEverywhere(queryClient, postId, (post) => ({
        ...post,
        comment_count: Math.max(0, post.comment_count - 1),
      }));
    },
  });
}
