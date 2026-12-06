export type CommentContentType = 'post' | 'reel';

export type CommentMediaItem = {
  id: string;
  media_type: 'image' | 'video';
  storage_path: string;
  thumbnail_path: string | null;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  sort_order: number;
};

export type CommentNode = {
  id: string;
  content_type: CommentContentType;
  content_id: string;
  parent_id: string | null;
  body: string;
  created_at: string;
  updated_at: string;
  edited_at: string | null;
  like_count: number;
  liked: boolean;
  reply_count: number;
  is_mine: boolean;
  can_edit: boolean;
  can_delete: boolean;
  /** Gönderi sahibi tarafından sabitlenmiş üst-seviye yorum mu? */
  pinned?: boolean;
  /** İzleyen kişi bu yorumu sabitleyebilir mi (gönderi sahibi ya da admin)? */
  can_pin?: boolean;
  moderation_status: string;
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
  media: CommentMediaItem[];
  replies: CommentNode[];
};

/** RPC'ye gönderilecek medya tanımı (yükleme tamamlandıktan sonra). */
export type CommentMediaInput = {
  media_type: 'image' | 'video';
  storage_path: string;
  thumbnail_path?: string | null;
  width?: number | null;
  height?: number | null;
  duration_ms?: number | null;
};

export type CommentPage = {
  items: CommentNode[];
  has_more: boolean;
};

export type CommentSort = 'supporters' | 'newest';

export type ThreadShareAuthor = {
  id: string;
  username: string;
  display_name: string | null;
  first_name: string | null;
  last_name: string | null;
  avatar_path: string | null;
  is_verified: boolean;
};

export type ThreadShare = {
  context: { kind: 'post' | 'reel'; title: string; subtitle?: string; route: string };
  root_id: string;
  items: {
    id: string;
    body: string;
    created_at: string;
    like_count: number;
    is_root: boolean;
    author: ThreadShareAuthor | null;
  }[];
};

export const commentQueryKeys = {
  list: (contentType: CommentContentType, contentId: string, sort: CommentSort = 'supporters') =>
    ['comments', contentType, contentId, sort] as const,
  replies: (contentType: CommentContentType, parentId: string) =>
    ['comments', 'replies', contentType, parentId] as const,
};
