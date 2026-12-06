import type { Activity } from '@/features/activity/types';
import { appError } from '@/services/errors';
import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

export type FeedFilter = 'all' | 'nearby' | 'following' | 'popular';
export type PostVisibility = 'public' | 'followers';
/** Gönderi yüzeyi: 'feed' normal akış, 'community' Topluluk Masası. */
export type PostSurface = 'feed' | 'community';

export type PostMedia = {
  id: string;
  storage_path: string;
  thumbnail_path: string | null;
  media_type: 'image' | 'video' | 'audio';
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  /** Sesli gönderilerde kayıt sırasındaki normalize tepe değerleri (0..1). */
  waveform?: number[] | null;
  /** Sunucunun önerdiği çerçeveleme; 'auto' ise istemci orana göre karar verir. */
  display_fit?: 'auto' | 'cover' | 'contain' | null;
};

export type PostNewsMeta = {
  post_id?: string;
  kind: 'ai' | 'source' | string;
  slug?: string | null;
  title: string;
  subtitle?: string | null;
  spot?: string | null;
  lead?: string | null;
  preview?: string | null;
  body_format?: 'short' | 'standard' | 'extended' | string | null;
  word_count?: number | null;
  reading_minutes?: number | null;
  /** Admin > Haber kalitesi ayarından gelen akış önizleme satır sayısı. */
  preview_lines?: number | null;
  category_slug?: string | null;
  category_name?: string | null;
  district?: string | null;
  published_at?: string | null;
  updated_at?: string | null;
  ai_generated?: boolean;
  source_count?: number | null;
  sources?:
    | {
        domain: string;
        kind: string;
        url: string;
        title: string | null;
        retrieved_at?: string | null;
      }[]
    | null;
};

export type PostSource = {
  name: string;
  username: string | null;
  domain: string | null;
  url: string | null;
  logo_url: string | null;
  verified: boolean;
  author: string | null;
  mode: string | null;
  attribution: string | null;
  license_status: string | null;
  same_as_author: boolean;
  published_at: string | null;
  /** Kaynak haberlerinde akış kartı için birleşik haber meta'sı. */
  post_id?: string;
  kind?: string;
  slug?: string | null;
  title?: string | null;
  subtitle?: string | null;
  spot?: string | null;
  lead?: string | null;
  preview?: string | null;
  body_format?: string | null;
  word_count?: number | null;
  preview_lines?: number | null;
  category_slug?: string | null;
  category_name?: string | null;
  district?: string | null;
  updated_at?: string | null;
  ai_generated?: boolean;
  source_count?: number | null;
};

/**
 * Anlık gelişme özeti. `posts` kaydına 1:1 bağlı `live_news` satırıdır; aynı
 * kanonik `post_id` akışta, Reels'te, ilçe akışında ve web sayfasında kullanılır.
 */
export type PostLiveNewsMeta = {
  post_id: string;
  canonical_id: string;
  title: string;
  summary: string | null;
  category: string;
  city: string;
  district: string | null;
  location_precision: 'none' | 'district' | 'city' | 'approximate';
  media_kind: 'text' | 'photo' | 'video' | 'mixed';
  publish_targets: string[];
  cross_post_reel: boolean;
  reel_id: string | null;
  verification_status:
    'citizen' | 'reviewing' | 'verified' | 'corrected' | 'unverified' | 'removed';
  verification_note: string | null;
  verified_at: string | null;
  moderation_status: 'pending' | 'visible' | 'hidden' | 'removed';
  risk_level: 'low' | 'medium' | 'high' | null;
  risk_flags: string[];
  usage_consent: boolean;
  newsroom_state: string;
  published_at: string | null;
  reports_count: number;
  is_mine: boolean;
  is_admin: boolean;
  created_at: string;
  updated_at: string;
};

export type PostTopicRef = {
  id: string;
  slug: string;
  name: string;
  icon: string | null;
  tone: string | null;
};

export type PostLocationRef = {
  kind: 'city' | 'district' | 'neighborhood';
  id: string;
  name: string | null;
};

export type FeedPost = {
  id: string;
  author_id: string;
  author_username: string;
  author_first_name: string | null;
  author_last_name: string | null;
  author_avatar_path: string | null;
  author_is_verified: boolean;
  author_is_supporter?: boolean;
  author_is_founder?: boolean;
  /** Platform yetkilisi (moderatör/yönetici) — rozet backend doğrular. */
  author_is_staff?: boolean;
  /**
   * Yazar 18 yaş altı (kısıtlanmış hesap) mı?
   *
   * Sunucu bu alanı yalnızca gönderiyi görebilen kişilere döner; çocuk
   * hesapların gönderileri zaten arkadaş dışına kapalıdır.
   */
  author_is_child_protected?: boolean;
  body: string | null;
  visibility: PostVisibility;
  /** 'community' → Topluluk Masası gönderisi. */
  surface?: PostSurface;
  city: string | null;
  moderation_status: string;
  like_count: number;
  comment_count: number;
  save_count: number;
  share_count: number;
  /** Hesap bazlı tekil görüntüleme (cihazdan bağımsız). */
  view_count?: number;
  /** Geçmişte tekil doğrulanmamış toplam; ayrı metrik olarak tutulur. */
  view_legacy_count?: number;
  is_edited: boolean;
  created_at: string;
  updated_at: string;
  liked: boolean;
  saved: boolean;
  is_mine: boolean;
  news?: PostNewsMeta | null;
  source?: PostSource | null;
  /** Varsa içerik anlık gelişmedir (vatandaş muhabirliği). */
  live_news?: PostLiveNewsMeta | null;
  /** Yalnızca `live_news_list` yakınımda filtresinde döner. */
  distance_km?: number | null;
  /** Gönderi bir "Ben Buradayım"/check-in ise aktivite yükü; değilse null. */
  activity?: Activity | null;
  /** Seçilen konu kategorileri (en fazla 3). */
  topics?: PostTopicRef[];
  /** İlçe/mahalle/şehir konum etiketi; mekân bağlantısı ayrı yerde tutulur. */
  location?: PostLocationRef | null;
  media: PostMedia[];
  /** Gönderi sahibi yorumları kapattıysa true — sahip dışındakiler yazamaz. */
  comments_locked?: boolean;
  /** Admin/yetkili tarafından akışa sabitlenmiş mi? (süresi dolmamış) */
  pinned?: boolean;
  /** Akışta yeniden paylaşım mı? */
  is_repost?: boolean;
  /** Yeniden paylaşımın kaynak gönderisi (kök gönderi); silindiyse null. */
  repost_of_id?: string | null;
  repost_of?: FeedPost | null;
};

export type FeedPage = {
  /** 'all' filtresinin ilk sayfasında dönen sabitlenmiş gönderiler. */
  pinned?: FeedPost[];
  items: FeedPost[];
  next_cursor: string | null;
  /** 'popular' keyset imlecinin skor bileşeni (sunucu 0403+). */
  next_score?: number | null;
  /** Keyset imlecinin gönderi kimliği bileşeni (tie-break). */
  next_id?: string | null;
  has_more: boolean;
};

/**
 * Sayfalama imleci — sunucudaki sıralama anahtarının birebir karşılığı:
 * 'popular' için (score, created_at, id), diğer filtrelerde (created_at, id).
 * Yalnızca created_at taşıyan eski imleç popüler akışta gönderi atlatıyor
 * ve sınır ötesi yüksek skorluları tekrar getiriyordu.
 */
export type FeedCursor = {
  cursor: string | null;
  score?: number | null;
  id?: string | null;
};

export type PostComment = {
  id: string;
  post_id: string;
  parent_id: string | null;
  body: string;
  created_at: string;
  is_mine: boolean;
  can_delete: boolean;
  /** Gönderi sahibi tarafından sabitlenmiş mi? */
  pinned?: boolean;
  author_id: string;
  author_username: string;
  author_first_name: string | null;
  author_last_name: string | null;
  author_avatar_path: string | null;
  author_is_verified: boolean;
  author_is_supporter?: boolean;
  author_is_founder?: boolean;
};

export type PostMediaInput = {
  storage_path: string;
  thumbnail_path?: string | null;
  media_type: 'image' | 'video' | 'audio';
  width?: number | null;
  height?: number | null;
  duration_ms?: number | null;
  /** Sesli gönderilerde normalize tepe dizisi (0..1). */
  waveform?: number[] | null;
};

export const feedQueryKeys = {
  feed: (filter: FeedFilter, city: string | null) => ['feed', 'list', filter, city] as const,
  post: (postId: string) => ['feed', 'post', postId] as const,
  comments: (postId: string) => ['feed', 'comments', postId] as const,
  saved: ['feed', 'saved'] as const,
  profile: (username: string, kind: 'posts' | 'media' | 'news' | 'archive') =>
    ['feed', 'profile', username, kind] as const,
  storyFeed: ['stories', 'feed'] as const,
  storyUser: (userId: string) => ['stories', 'user', userId] as const,
  storyViewers: (storyId: string) => ['stories', 'viewers', storyId] as const,
  likers: (postId: string) => ['feed', 'likers', postId] as const,
};

// -----------------------------------------------------------------------------
// Feed
// -----------------------------------------------------------------------------

export async function fetchFeed(params: {
  filter?: FeedFilter;
  city?: string | null;
  cursor?: FeedCursor | null;
  limit?: number;
}): Promise<Result<FeedPage>> {
  const { data, error } = await supabase.rpc('feed_list', {
    p_filter: params.filter ?? 'all',
    p_city: params.city ?? null,
    p_cursor: params.cursor?.cursor ?? null,
    p_limit: params.limit ?? 12,
    p_score: params.cursor?.score ?? null,
    p_post_id: params.cursor?.id ?? null,
  });

  if (error) {
    return fail(rpcError(error));
  }

  const page = (data ?? {}) as FeedPage;
  return ok({
    // Sabitlenmişler yalnızca ilk sayfada gelir ve sunucu tarafında temel
    // listeden hariç tutulur — burada başa eklemek çakışma yaratmaz.
    items: [...(page.pinned ?? []), ...(page.items ?? [])],
    next_cursor: page.next_cursor ?? null,
    next_score: page.next_score ?? null,
    next_id: page.next_id ?? null,
    has_more: Boolean(page.has_more),
  });
}

export async function fetchPost(postId: string): Promise<Result<FeedPost | null>> {
  const { data, error } = await supabase.rpc('feed_get_post', { p_post_id: postId });

  if (error) {
    return fail(rpcError(error));
  }
  return ok((data as FeedPost | null) ?? null);
}

export async function createPost(input: {
  body: string | null;
  media: PostMediaInput[];
  visibility: PostVisibility;
  city: string | null;
  /** Konu kategorisi id'leri (en fazla 3). */
  topics?: string[] | null;
  /** Konum etiketi: {kind:'district'|'neighborhood'|'city', id} — mekân için place_link_content kullanılır. */
  location?: { kind: string; id: string } | null;
  /** true ise gönderi yorumlara kapalı paylaşılır. */
  commentsLocked?: boolean;
}): Promise<Result<string>> {
  const { data, error } = await supabase.rpc('feed_create_post', {
    p_body: input.body,
    p_media: input.media,
    p_visibility: input.visibility,
    p_city: input.city,
    p_topics: input.topics ?? null,
    p_location: input.location ?? null,
    p_comments_locked: input.commentsLocked ?? false,
  });

  if (error) {
    return fail(rpcError(error));
  }

  const id = (data as { id?: string } | null)?.id;
  if (!id) {
    return fail(appError('unknown'));
  }
  return ok(id);
}

export async function updatePost(input: {
  postId: string;
  body: string | null;
  visibility?: PostVisibility;
  /** Gönderilmezse (undefined) konular dokunulmaz; dizi varsa liste yenilenir. */
  topics?: string[];
  /** undefined: dokunma · null/'clear': konum etiketini kaldır · {kind,id}: yaz. */
  location?: { kind: string; id: string } | 'clear';
  /** undefined: dokunma · boolean: yorum kilidi güncellenir. */
  commentsLocked?: boolean;
}): Promise<Result<FeedPost>> {
  const { data, error } = await supabase.rpc('feed_update_post', {
    p_post_id: input.postId,
    p_body: input.body,
    p_visibility: input.visibility ?? null,
    p_topics: input.topics ?? null,
    p_location:
      input.location === undefined
        ? null
        : input.location === 'clear'
          ? {}
          : input.location,
    p_comments_locked: input.commentsLocked ?? null,
  });

  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as FeedPost);
}

export async function deletePost(postId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('feed_delete_post', { p_post_id: postId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}

/**
 * Gönderiyi 'all' akışının başına sabitler — yalnız admin/yetkili.
 * `hours` null ise süresiz; süresi dolan pin kendiliğinden düşer.
 */
export async function pinFeedPost(
  postId: string,
  hours: number | null,
): Promise<Result<{ pinned_until: string | null }>> {
  const { data, error } = await supabase.rpc('feed_pin', {
    p_post_id: postId,
    p_hours: hours,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as { pinned_until: string | null });
}

/** Akış sabitlemesini kaldırır — yalnız admin/yetkili. */
export async function unpinFeedPost(postId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('feed_unpin', { p_post_id: postId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}

/** Gönderinin yorum kilidini açar/kapatır — yalnızca gönderi sahibi. */
export async function setPostCommentsLocked(
  postId: string,
  locked: boolean,
): Promise<Result<FeedPost>> {
  const { data, error } = await supabase.rpc('feed_set_comments_locked', {
    p_post_id: postId,
    p_locked: locked,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as FeedPost);
}

/** Gönderiyi arşivler (true) veya arşivden çıkarır (false); yalnızca yazar. */
export async function setPostArchived(
  postId: string,
  archived: boolean,
): Promise<Result<FeedPost>> {
  const { data, error } = await supabase.rpc('feed_set_post_archived', {
    p_post_id: postId,
    p_archived: archived,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as FeedPost);
}

export async function togglePostLike(
  postId: string,
): Promise<Result<{ liked: boolean; like_count: number }>> {
  const { data, error } = await supabase.rpc('feed_toggle_like', { p_post_id: postId });

  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as { liked: boolean; like_count: number });
}

export async function togglePostSave(postId: string): Promise<Result<{ saved: boolean }>> {
  const { data, error } = await supabase.rpc('feed_toggle_save', { p_post_id: postId });

  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as { saved: boolean });
}

export async function sharePost(postId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('feed_share_post', { p_post_id: postId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}

/** Başka bir kullanıcının gönderisini akışa yeniden paylaşır (repost). */
export async function repostPost(
  postId: string,
  body?: string | null,
): Promise<Result<FeedPost | null>> {
  const { data, error } = await supabase.rpc('feed_repost', {
    p_post_id: postId,
    p_body: body?.trim() ? body.trim() : null,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data as FeedPost | null) ?? null);
}

export type PostLiker = {
  user_id: string;
  username: string;
  first_name: string | null;
  last_name: string | null;
  avatar_path: string | null;
  city: string | null;
  is_verified: boolean;
  is_supporter?: boolean;
  is_founder?: boolean;
  liked_at: string;
};

export async function fetchPostLikers(postId: string): Promise<Result<PostLiker[]>> {
  const { data, error } = await supabase.rpc('post_likers', { p_post_id: postId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(((data as { items?: PostLiker[] } | null)?.items ?? []) as PostLiker[]);
}

export async function fetchSavedPosts(limit = 18, offset = 0): Promise<Result<FeedPost[]>> {
  const { data, error } = await supabase.rpc('feed_list_saved', {
    p_limit: limit,
    p_offset: offset,
  });

  if (error) {
    return fail(rpcError(error));
  }
  return ok(((data as { items?: FeedPost[] } | null)?.items ?? []) as FeedPost[]);
}

// -----------------------------------------------------------------------------
// Comments
// -----------------------------------------------------------------------------

export async function fetchComments(
  postId: string,
  limit = 40,
  offset = 0,
  sort: 'supporters' | 'newest' = 'supporters',
): Promise<Result<PostComment[]>> {
  const { data, error } = await supabase.rpc('feed_list_comments', {
    p_post_id: postId,
    p_limit: limit,
    p_offset: offset,
    p_sort: sort,
  });

  if (error) {
    return fail(rpcError(error));
  }
  return ok(((data as { items?: PostComment[] } | null)?.items ?? []) as PostComment[]);
}

export async function addComment(input: {
  postId: string;
  body: string;
  parentId?: string | null;
}): Promise<Result<PostComment>> {
  const { data, error } = await supabase.rpc('feed_add_comment', {
    p_post_id: input.postId,
    p_body: input.body,
    p_parent: input.parentId ?? null,
  });

  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as PostComment);
}

export async function deleteComment(commentId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('feed_delete_comment', { p_comment_id: commentId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}

export async function fetchProfilePosts(params: {
  username: string;
  kind?: 'posts' | 'media' | 'news' | 'archive';
  limit?: number;
  offset?: number;
}): Promise<Result<FeedPost[]>> {
  const { data, error } = await supabase.rpc('feed_profile_posts', {
    p_username: params.username,
    p_kind: params.kind ?? 'posts',
    p_limit: params.limit ?? 18,
    p_offset: params.offset ?? 0,
  });

  if (error) {
    return fail(rpcError(error));
  }
  return ok(((data as { items?: FeedPost[] } | null)?.items ?? []) as FeedPost[]);
}
