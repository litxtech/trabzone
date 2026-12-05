import { publicMediaUrl } from '@/features/media/media-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import type { FeedPost, PostMedia } from '@/features/feed/services/feed-service';
import { previewText, resolveNewsMeta } from '@/features/feed/utils/post-news-meta';
import {
  categoryLabel,
  LIVE_NEWS_VERIFICATION_LABELS,
} from '@/features/live-news/services/live-news-service';
import { liveNewsShareLink, postShareLink } from '@/features/share/links';
import { appError } from '@/services/errors';
import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

import type { ShareCardData, ShareCardKind, ShareCardMediaOption } from '../types';

export type ShareCardRpc = {
  type?: string | null;
  label?: string | null;
  title?: string | null;
  description?: string | null;
  path?: string | null;
  deep_link?: string | null;
  bucket?: string | null;
  image_path?: string | null;
  author_name?: string | null;
  author_username?: string | null;
  avatar_path?: string | null;
  published_at?: string | null;
  location?: string | null;
  metrics?: string | null;
  verification_status?: string | null;
  news?: boolean | null;
  live_news?: boolean | null;
};

export type ShareCardRpcKind = 'post' | 'live';

/**
 * Paylaşım kartının güvenli veri kaynağı.
 *
 * `share_card` RPC'si herkese açık, moderasyondan geçmiş ve profil gizliliği
 * açık içerik için veri döndürür; followers-only/gizli/silinmiş içerikte null
 * döner. Bu yanıt olmadan kart üretilmez.
 */
export async function fetchShareCardRpc(
  kind: ShareCardRpcKind,
  postId: string,
): Promise<Result<ShareCardRpc | null>> {
  const { data, error } = await supabase.rpc('share_card', {
    p_type: kind,
    p_key: postId,
  });

  if (error) {
    return fail(rpcError(error));
  }
  if (!data || typeof data !== 'object') {
    return ok(null);
  }
  return ok(data as ShareCardRpc);
}

export function shareCardRpcKind(post: FeedPost | null | undefined): ShareCardRpcKind {
  return post?.live_news ? 'live' : 'post';
}

function cardMediaOptions(post: FeedPost, rpc: ShareCardRpc | null): ShareCardMediaOption[] {
  const options: ShareCardMediaOption[] = [];
  const seen = new Set<string>();

  const push = (item: PostMedia, index: number, uri: string | null) => {
    if (!uri || seen.has(uri)) return;
    seen.add(uri);
    options.push({
      id: item.id,
      uri,
      width: item.width,
      height: item.height,
      isVideo: item.media_type === 'video',
      label: item.media_type === 'video' ? `Video kapağı ${index + 1}` : `Fotoğraf ${index + 1}`,
    });
  };

  post.media.forEach((item, index) => {
    if (item.media_type === 'audio') return;
    if (item.media_type === 'video') {
      // Video dosyasının kendisi karta basılamaz; yalnızca kapak görseli kullanılır.
      push(item, index, publicMediaUrl('posts', item.thumbnail_path));
      return;
    }
    push(item, index, publicMediaUrl('posts', item.storage_path));
  });

  if (options.length === 0 && rpc?.image_path && (rpc.bucket ?? 'posts') === 'posts') {
    const uri = publicMediaUrl('posts', rpc.image_path);
    if (uri) {
      options.push({
        id: 'rpc-cover',
        uri,
        width: null,
        height: null,
        isVideo: false,
        label: 'Kapak görseli',
      });
    }
  }

  return options;
}

function clean(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

function authorName(post: FeedPost, rpc: ShareCardRpc | null): string {
  const rpcName = clean(rpc?.author_name);
  if (rpcName) return rpcName;
  const fullName = `${post.author_first_name ?? ''} ${post.author_last_name ?? ''}`.trim();
  return fullName || post.author_username;
}

export function buildShareCardData(post: FeedPost, rpc: ShareCardRpc): ShareCardData {
  const newsMeta = resolveNewsMeta(post);
  const liveNews = post.live_news ?? null;
  const kind: ShareCardKind = liveNews
    ? 'live'
    : newsMeta || rpc.news || rpc.live_news
      ? 'news'
      : 'post';

  const headline = liveNews
    ? liveNews.title
    : kind === 'news'
      ? (newsMeta?.title ?? rpc.title ?? null)
      : null;

  const newsPreview = newsMeta ? previewText(newsMeta) : null;
  const body = liveNews
    ? (liveNews.summary ?? liveNews.title)
    : kind === 'news'
      ? (newsMeta?.spot ?? newsPreview ?? rpc.description ?? '')
      : (post.body ?? rpc.description ?? '');

  const categoryLabelText = liveNews
    ? categoryLabel(liveNews.category)
    : kind === 'news'
      ? (newsMeta?.category_name ?? null)
      : null;

  const verificationLabel = liveNews
    ? (LIVE_NEWS_VERIFICATION_LABELS[liveNews.verification_status] ?? null)
    : null;

  const publishedAt =
    liveNews?.published_at ??
    liveNews?.created_at ??
    newsMeta?.published_at ??
    rpc.published_at ??
    post.created_at;

  const location =
    rpc.location ?? liveNews?.district ?? liveNews?.city ?? newsMeta?.district ?? post.city ?? null;

  const avatarPath = rpc.avatar_path ?? post.author_avatar_path;

  return {
    postId: post.id,
    kind,
    headline,
    body: clean(body),
    authorName: authorName(post, rpc),
    username: rpc.author_username?.trim() || post.author_username,
    avatarUrl: mediaPublicUrl('avatar', avatarPath),
    verified: post.author_is_verified,
    isFounder: post.author_is_founder ?? false,
    isSupporter: post.author_is_supporter ?? false,
    categoryLabel: categoryLabelText,
    location,
    publishedAt,
    metrics: rpc.metrics ?? null,
    verificationLabel,
    sourceName: post.source?.name ?? null,
    media: cardMediaOptions(post, rpc),
    link: liveNews ? liveNewsShareLink(post.id) : postShareLink(post.id),
    deepLink: rpc.deep_link ?? null,
  };
}

export function shareCardNotFoundError() {
  return appError('unknown', 'Bu içerik kart olarak paylaşılamıyor.');
}
