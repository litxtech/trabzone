import { publicMediaUrl } from '@/features/media/media-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { shareSnippet } from '@/features/share/links';
import type { FeedPost } from '@/features/feed/services/feed-service';
import { reelUrl, type Reel } from '@/features/reels/services/reels-service';

import type { ShareableContent } from './share-store';

/** Panel, DM kartı ve hikâye kartı için ortak içerik özeti. */
export type ShareMeta = {
  type: 'post' | 'reel' | 'caps';
  id: string;
  kindLabel: string;
  title: string;
  subtitle: string;
  authorName: string;
  authorUsername: string;
  avatarUrl: string | null;
  /** Büyük önizleme görseli (kapak/ilk medya). */
  imageUrl: string | null;
  /** Önizleme en-boy oranı (genişlik/yükseklik); bilinmiyorsa null. */
  ratio: number | null;
  isVideo: boolean;
  /**
   * Oynatılabilir asıl medya (video dosyası veya görsel). Hikâye paylaşım
   * önizlemesi bunu şeffaf pencerede oynatır; `null` ise yalnızca kapak
   * görseli vardır (sesli gönderi vb.).
   */
  mediaUrl: string | null;
  mediaType: 'image' | 'video' | 'audio' | null;
  /**
   * Hikâyeye doğrudan referans verilebilecek storage yolu + bucket'ı.
   * Medya yeniden yüklenmeden hikâyede oynatılır (Instagram davranışı).
   */
  mediaPath: string | null;
  mediaBucket: 'posts' | 'reels' | null;
};

function fullName(first: string | null, last: string | null, username: string): string {
  return `${first ?? ''} ${last ?? ''}`.trim() || `@${username}`;
}

function postImage(post: FeedPost): { url: string | null; ratio: number | null; isVideo: boolean } {
  const first = post.media[0];
  if (!first) {
    return { url: null, ratio: null, isVideo: false };
  }
  const path = first.media_type === 'video' ? (first.thumbnail_path ?? first.storage_path) : first.storage_path;
  const url = publicMediaUrl('posts', path);
  const ratio = first.width && first.height ? first.width / first.height : null;
  return { url, ratio, isVideo: first.media_type === 'video' };
}

function reelImage(reel: Reel): { url: string | null; ratio: number | null; isVideo: boolean } {
  const bucket = reel.storage_bucket ?? 'reels';
  const url = publicMediaUrl(bucket, reel.cover_path ?? null);
  const ratio = reel.width && reel.height ? reel.width / reel.height : null;
  return { url, ratio: ratio ?? 9 / 16, isVideo: true };
}

function reelUrlFor(reel: Reel): string | null {
  return reel.video_path ? reelUrl(reel.video_path, reel.storage_bucket ?? 'reels') : null;
}

/** Oynatılabilir dosya: video için asıl video, görsel için görselin kendisi. */
function postMediaFile(post: FeedPost): {
  url: string | null;
  type: 'image' | 'video' | 'audio' | null;
  path: string | null;
} {
  const first = post.media[0];
  if (!first) {
    return { url: null, type: null, path: null };
  }
  return {
    url: publicMediaUrl('posts', first.storage_path),
    type: first.media_type,
    path: first.storage_path,
  };
}

export function shareMetaFor(content: ShareableContent): ShareMeta {
  if (content.kind === 'caps') {
    const { caps } = content;
    const authorName = fullName(caps.author_first_name, caps.author_last_name, caps.author_username);
    const imageUrl = publicMediaUrl('caps', caps.image_path);
    const isVideo = caps.media_type === 'video' && Boolean(caps.video_path);
    const videoUrl = isVideo ? publicMediaUrl('caps', caps.video_path) : null;
    const ratio = caps.width && caps.height ? caps.width / caps.height : 1;
    return {
      type: 'caps',
      id: caps.id,
      kindLabel: 'Caps',
      title: shareSnippet(caps.caption, 140) || 'Bir caps',
      subtitle: `${authorName} · @${caps.author_username}`,
      authorName,
      authorUsername: caps.author_username,
      avatarUrl: mediaPublicUrl('avatar', caps.author_avatar_path),
      imageUrl,
      ratio,
      isVideo,
      mediaUrl: videoUrl ?? imageUrl,
      mediaType: isVideo ? 'video' : 'image',
      mediaPath: caps.image_path,
      mediaBucket: null,
    };
  }

  if (content.kind === 'reel') {
    const { reel } = content;
    const authorName = fullName(reel.author_first_name, reel.author_last_name, reel.author_username);
    const image = reelImage(reel);
    return {
      type: 'reel',
      id: reel.id,
      kindLabel: 'Reels',
      title: shareSnippet(reel.caption, 140) || 'Bir Reels videosu',
      subtitle: `${authorName} · @${reel.author_username}`,
      authorName,
      authorUsername: reel.author_username,
      avatarUrl: mediaPublicUrl('avatar', reel.author_avatar_path),
      imageUrl: image.url,
      ratio: image.ratio,
      isVideo: true,
      mediaUrl: reelUrlFor(reel),
      mediaType: 'video',
      mediaPath: reel.video_path ?? null,
      mediaBucket: reel.video_path ? ((reel.storage_bucket ?? 'reels') as 'posts' | 'reels') : null,
    };
  }

  const { post } = content;
  const authorName = fullName(post.author_first_name, post.author_last_name, post.author_username);
  const image = postImage(post);
  const mediaFile = postMediaFile(post);
  const snippet = shareSnippet(post.body, 140);
  return {
    type: 'post',
    id: post.id,
    kindLabel: 'Gönderi',
    title: snippet || (image.url ? 'Bir gönderi' : 'Bir gönderi'),
    subtitle: `${authorName} · @${post.author_username}`,
    authorName,
    authorUsername: post.author_username,
    avatarUrl: mediaPublicUrl('avatar', post.author_avatar_path),
    imageUrl: image.url,
    ratio: image.ratio,
    isVideo: image.isVideo,
    mediaUrl: mediaFile.url,
    mediaType: mediaFile.type,
    mediaPath: mediaFile.path,
    mediaBucket: mediaFile.path ? 'posts' : null,
  };
}

/** DM `media_meta.share` yükü — `chat_send_message` bunu doğrular. */
export function sharePayload(meta: ShareMeta): Record<string, unknown> {
  return {
    type: meta.type,
    id: meta.id,
    title: meta.title,
    subtitle: meta.subtitle,
    author_name: meta.authorName,
    author_username: meta.authorUsername,
    avatar_url: meta.avatarUrl,
    image_url: meta.imageUrl,
    kind_label: meta.kindLabel,
    ratio: meta.ratio,
    is_video: meta.isVideo,
    media_url: meta.mediaUrl,
    media_type: meta.mediaType,
  };
}
